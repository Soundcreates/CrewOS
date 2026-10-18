import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'crewos-memory-'));
const envKeys = ['NODE_ENV', 'DATABASE_URL', 'DATABASE_FILE', 'NEON_AUTH_BASE_URL', 'OPENROUTER_API_KEY', 'OPENROUTER_EMBEDDING_MODEL', 'PINECONE_INDEX_HOST', 'PINECONE_API_KEY'];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
for (const key of envKeys) delete process.env[key];
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.DATABASE_FILE = join(directory, 'memory.sqlite');
process.env.NEON_AUTH_BASE_URL = '';

const originalFetch = globalThis.fetch;
const { all, closeDatabase, get, now, run } = await import('../backend/lib/db.mjs');
const { indexPersistedMemory, migrateLegacyMemoryVectors, persistMeetingMemoryRecord, retrieveMemories, storeMemory } = await import('../backend/build/memory.js');
const { buildMeetingMemoryBody } = await import('solari-crew-core');

const orgId = 'org_memory_a';
const otherOrgId = 'org_memory_b';
const employeeId = 'employee_memory_a';
const otherEmployeeId = 'employee_memory_b';
let clockOffset = 0;

await run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', orgId, 'Memory test workspace', now());
await run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', otherOrgId, 'Other memory workspace', now());
await run('INSERT INTO users(id,name,email,password_salt,password_hash,created_at) VALUES(?,?,?,?,?,?)', 'user_memory', 'Memory test user', 'memory@example.test', 'salt', 'hash', now());
for (const [id, owner] of [[employeeId, orgId], [otherEmployeeId, orgId]]) {
  await run('INSERT INTO employees(id,org_id,name,title,department,profile_id,state,avatar,x,y,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    id, owner, id, 'Analyst', 'Operations', null, 'active', 'A', 0.5, 0.5, now(), now());
}

after(async () => {
  await closeDatabase();
  rmSync(directory, { recursive: true, force: true });
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function configure({ openrouter = false, pinecone = false } = {}) {
  if (openrouter) {
    process.env.OPENROUTER_API_KEY = 'offline-memory-openrouter-key';
    process.env.OPENROUTER_EMBEDDING_MODEL = 'memory-test-embedding';
  } else {
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_EMBEDDING_MODEL;
  }
  if (pinecone) {
    process.env.PINECONE_INDEX_HOST = 'https://memory-index.mock';
    process.env.PINECONE_API_KEY = 'offline-memory-pinecone-key';
  } else {
    delete process.env.PINECONE_INDEX_HOST;
    delete process.env.PINECONE_API_KEY;
  }
}

async function withFetch(handler, callback) {
  const requests = [];
  globalThis.fetch = async (input, options = {}) => {
    const request = {
      url: new URL(String(input)),
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body ? JSON.parse(options.body) : undefined,
    };
    requests.push(request);
    return handler(request);
  };
  try { return await callback(requests); }
  finally { globalThis.fetch = originalFetch; }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function embeddingResponse(values = [0.9, 0.1]) {
  return jsonResponse({ model: 'mock-embedding-model', data: [{ embedding: values }], usage: { prompt_tokens: 8, total_tokens: 8 } });
}

async function insertMemory({ id, org = orgId, employee = null, title, body, source = 'test:fixture', kind = 'episodic', embedding = null }) {
  clockOffset += 1;
  await run('INSERT INTO memories(id,org_id,employee_id,kind,title,body,source,confidence,embedding,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    id, org, employee, kind, title, body, source, 1, embedding === null ? null : JSON.stringify(embedding), new Date(Date.now() + clockOffset).toISOString());
}

test('storeMemory writes vectors and usage metadata, while keeping workspace and employee scope', async () => {
  configure({ openrouter: true, pinecone: true });
  const usage = [];
  await withFetch(({ url, headers }) => {
    if (url.origin === 'https://openrouter.ai' && url.pathname === '/api/v1/embeddings') {
      assert.equal(headers.authorization, 'Bearer offline-memory-openrouter-key');
      return embeddingResponse([0.8, 0.2]);
    }
    if (url.origin === 'https://memory-index.mock' && url.pathname === '/vectors/upsert') return jsonResponse({ upsertedCount: 1 });
    throw new Error(`Unexpected mocked memory request: ${url.href}`);
  }, async (requests) => {
    const saved = await storeMemory({
      orgId, employeeId, title: '  Refund follow-up  ', body: '  Verify the refund receipt.  ', source: 'test:verified', confidence: 2,
      onUsage: async (entry) => usage.push(entry),
    });
    assert.equal(saved.title, 'Refund follow-up');
    assert.equal(saved.body, 'Verify the refund receipt.');
    assert.equal(saved.confidence, 1);
    assert.deepEqual(JSON.parse((await get('SELECT embedding FROM memories WHERE id=?', saved.id)).embedding),[0.8,0.2]);
    assert.deepEqual(usage, [{ model: 'mock-embedding-model', inputTokens: 8, outputTokens: 0, totalTokens: 8 }]);
    const upsert = requests.find(({ url }) => url.pathname === '/vectors/upsert');
    assert.equal(upsert.body.namespace, orgId);
    assert.deepEqual(upsert.body.vectors[0], {
      id: saved.id, values: [0.8, 0.2],
      metadata: { employeeId, visibility: 'employee', kind: 'episodic', title: 'Refund follow-up', source: 'test:verified', confidence: 1, createdAt: saved.created_at },
    });
    await run('DELETE FROM memories WHERE id=?', saved.id);
  });
});

test('storeMemory falls back to local vectors on index failure and stores without embeddings on OpenRouter failure', async () => {
  configure({ openrouter: true, pinecone: true });
  let openrouterMode = 'success';
  await withFetch(({ url }) => {
    if (url.origin === 'https://openrouter.ai') return openrouterMode === 'success' ? embeddingResponse([1, 0]) : jsonResponse({ error: 'offline' }, 503);
    if (url.pathname === '/vectors/upsert') return jsonResponse({ error: 'unavailable' }, 503);
    throw new Error(`Unexpected mocked memory request: ${url.href}`);
  }, async (requests) => {
    const fallback = await storeMemory({ orgId, title: 'Fallback vector', body: 'Locally retrievable', source: 'test:fallback' });
    assert.deepEqual(JSON.parse((await get('SELECT embedding FROM memories WHERE id=?', fallback.id)).embedding), [1, 0]);
    const requestsBeforeFailedEmbedding = requests.length;
    openrouterMode = 'failure';
    const saved = await storeMemory({ orgId, title: 'No embedding', body: 'Still durable', source: 'test:openrouter-failure' });
    assert.equal((await get('SELECT embedding FROM memories WHERE id=?', saved.id)).embedding, null);
    assert.equal(requests.length, requestsBeforeFailedEmbedding + 1);
  });
});

test('retrieveMemories keeps local lexical fallback and enforces workspace and employee filters', async () => {
  configure();
  await insertMemory({ id: 'mem_local_employee', employee: employeeId, title: 'Refund invoice review', body: 'Refund invoice needs follow-up.' });
  await insertMemory({ id: 'mem_local_org', title: 'Refund invoice policy', body: 'Refund invoices follow policy.', kind: 'policy', source: 'policy:refund' });
  await insertMemory({ id: 'mem_local_other_employee', employee: otherEmployeeId, title: 'Refund invoice secret', body: 'Refund invoice private note.' });
  await insertMemory({ id: 'mem_local_other_org', org: otherOrgId, title: 'Refund invoice elsewhere', body: 'Refund invoice from another workspace.' });

  const employeeResults = await retrieveMemories({ orgId, employeeId, query: 'refund invoice' });
  assert.deepEqual(new Set(employeeResults.map(({ id }) => id)), new Set(['mem_local_employee', 'mem_local_org']));
  assert.ok(employeeResults.every(({ org_id }) => org_id === orgId));
  const orgResults = await retrieveMemories({ orgId, query: 'refund invoice' });
  assert.ok(orgResults.some(({ id }) => id === 'mem_local_other_employee'));
  assert.ok(orgResults.every(({ org_id }) => org_id === orgId));
  assert.deepEqual(await retrieveMemories({ orgId, query: '  ' }), []);
});

test('retrieveMemories ignores malformed stored embedding JSON and still returns lexical matches', async () => {
  configure();
  await run('INSERT INTO memories(id,org_id,employee_id,kind,title,body,source,confidence,embedding,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    'mem_malformed_embedding', orgId, null, 'episodic', 'Durable delivery note', 'Delivery arrived intact.', 'test:corrupt-vector', 1, '{not-json', now());

  const results = await retrieveMemories({ orgId, query: 'durable delivery' });
  assert.ok(results.some(({ id }) => id === 'mem_malformed_embedding'));
});

test('retrieveMemories sends Pinecone employee filters and rejects cross-employee matches', async () => {
  configure({ openrouter: true, pinecone: true });
  await insertMemory({ id: 'mem_remote_a', employee: employeeId, title: 'Violet cavitation report', body: 'Violet cavitation evidence for employee A.' });
  await insertMemory({ id: 'mem_remote_b', employee: otherEmployeeId, title: 'Violet cavitation private', body: 'Violet cavitation evidence for employee B.' });
  await insertMemory({ id: 'mem_remote_org', title: 'Violet cavitation workspace note', body: 'Violet cavitation workspace evidence.' });

  await withFetch(({ url }) => {
    if (url.origin === 'https://openrouter.ai') return embeddingResponse([1, 0]);
    if (url.pathname === '/query') return jsonResponse({ matches: [
      { id: 'mem_remote_b', score: 0.99 }, { id: 'mem_remote_a', score: 0.85 },
    ] });
    throw new Error(`Unexpected mocked memory request: ${url.href}`);
  }, async (requests) => {
    const results = await retrieveMemories({ orgId, employeeId, query: 'violet cavitation' });
    assert.ok(results.some(({ id }) => id === 'mem_remote_a'));
    assert.ok(results.some(({ id }) => id === 'mem_remote_org'));
    assert.ok(results.every(({ id }) => id !== 'mem_remote_b'));
    const query = requests.find(({ url }) => url.pathname === '/query');
    assert.equal(query.body.namespace, orgId);
    assert.deepEqual(query.body.filter, { $or: [{ employeeId: { $eq: employeeId } }, { visibility: { $eq: 'org' } }] });
  });

  await withFetch(({ url }) => url.origin === 'https://openrouter.ai' ? embeddingResponse() : jsonResponse({}, 503), async () => {
    const fallback = await retrieveMemories({ orgId, employeeId, query: 'violet cavitation' });
    assert.ok(fallback.some(({ id }) => id === 'mem_remote_a'));
    assert.ok(fallback.every(({ id }) => id !== 'mem_remote_b'));
  });
});

test('indexPersistedMemory indexes existing records, records usage, and preserves local fallback on index outage', async () => {
  configure({ openrouter: true, pinecone: true });
  await insertMemory({ id: 'mem_to_index_success', employee: employeeId, title: 'Remote indexed memory', body: 'Index accepted this content.' });
  await insertMemory({ id: 'mem_to_index', employee: employeeId, title: 'Indexed memory', body: 'Existing content.' });
  const usage = [];
  const successUsage = [];
  await withFetch(({ url, body }) => {
    if (url.origin === 'https://openrouter.ai') return embeddingResponse([0.6, 0.4]);
    if (url.pathname === '/vectors/upsert') return body.vectors[0].id === 'mem_to_index_success' ? jsonResponse({}) : jsonResponse({}, 503);
    throw new Error(`Unexpected mocked memory request: ${url.href}`);
  }, async (requests) => {
    await indexPersistedMemory('missing_memory', orgId);
    assert.equal(requests.length, 0);
    await indexPersistedMemory('mem_to_index_success', orgId, undefined, (entry) => successUsage.push(entry));
    assert.deepEqual(JSON.parse((await get('SELECT embedding FROM memories WHERE id=?', 'mem_to_index_success')).embedding),[0.6,0.4]);
    assert.deepEqual(successUsage, [{ model: 'mock-embedding-model', inputTokens: 8, outputTokens: 0, totalTokens: 8 }]);
    await assert.rejects(indexPersistedMemory('mem_to_index', orgId, undefined, (entry) => usage.push(entry)),/Vector index unavailable/);
    assert.deepEqual(JSON.parse((await get('SELECT embedding FROM memories WHERE id=?', 'mem_to_index')).embedding), [0.6, 0.4]);
    assert.deepEqual(usage, [{ model: 'mock-embedding-model', inputTokens: 8, outputTokens: 0, totalTokens: 8 }]);
    const vector = requests.find(({ url, body }) => url.pathname === '/vectors/upsert' && body.vectors[0].id === 'mem_to_index_success').body.vectors[0];
    assert.equal(vector.metadata.employeeId, employeeId);
    assert.equal(vector.metadata.visibility, 'employee');
  });
});

test('persistMeetingMemoryRecord validates completed meeting evidence and remains idempotent', async () => {
  const meetingId = 'meeting_memory_record';
  const agenda = ['Review launch readiness'];
  const decisions = { positions: [], decisions: ['Ship after checklist'], actions: [{ title: 'Draft launch checklist' }] };
  await run('INSERT INTO meetings(id,org_id,title,agenda,participant_ids,status,decisions,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    meetingId, orgId, 'Launch review', JSON.stringify(agenda), '[]', 'completed', JSON.stringify(decisions), 'user_memory', now(), now());
  const body = buildMeetingMemoryBody({ agenda, ...decisions, messages: [] });
  const input = { orgId, title: 'Meeting: Launch review', body, source: `meeting:${meetingId}`, confidence: 1.5 };
  const id = await persistMeetingMemoryRecord(input);
  assert.equal(id, `mem_${meetingId}`);
  assert.equal(await persistMeetingMemoryRecord(input), id);
  const row = await get('SELECT kind,confidence,body FROM memories WHERE id=?', id);
  assert.equal(row.kind, 'meeting');
  assert.equal(row.confidence, 1);
  assert.equal(row.body, body);
  await assert.rejects(persistMeetingMemoryRecord({ ...input, body: 'fabricated meeting summary' }), /must match the recorded agenda/);
  await assert.rejects(persistMeetingMemoryRecord({ ...input, source: 'manual:meeting' }), /meeting source ID/);
  await assert.rejects(persistMeetingMemoryRecord({ ...input, title: ' ' }), /title, content, and a source/);
});

test('migrateLegacyMemoryVectors batches by workspace and only clears vectors after successful upserts', async () => {
  configure({ pinecone: true });
  await run('UPDATE memories SET embedding=NULL');
  await insertMemory({ id: 'mem_migrate_a1', employee: employeeId, title: 'A1', body: 'Legacy A1', embedding: [1, 0] });
  await insertMemory({ id: 'mem_migrate_a2', title: 'A2', body: 'Legacy A2', embedding: [0, 1] });
  await insertMemory({ id: 'mem_migrate_a3', title: 'A3', body: 'Legacy A3', embedding: [0.5, 0.5] });
  await insertMemory({ id: 'mem_migrate_b1', org: otherOrgId, title: 'B1', body: 'Legacy B1', embedding: [0.2, 0.8] });

  await withFetch(({ url }) => {
    if (url.pathname !== '/vectors/upsert') throw new Error(`Unexpected mocked memory request: ${url.href}`);
    return jsonResponse({ upsertedCount: 1 });
  }, async (requests) => {
    assert.deepEqual(await migrateLegacyMemoryVectors(2), { migrated: 4 });
    const batches = requests.map(({ body }) => ({ namespace: body.namespace, size: body.vectors.length }));
    assert.deepEqual(batches, [{ namespace: orgId, size: 2 }, { namespace: orgId, size: 1 }, { namespace: otherOrgId, size: 1 }]);
    const employeeVector = requests[0].body.vectors.find(({ id }) => id === 'mem_migrate_a1');
    assert.equal(employeeVector.metadata.visibility, 'employee');
    assert.equal(employeeVector.metadata.employeeId, employeeId);
  });
  assert.equal(await get('SELECT COUNT(*) AS count FROM memories WHERE id LIKE ?', 'mem_migrate_%').then(({ count }) => count), 4);
  assert.equal(await get('SELECT COUNT(*) AS count FROM memories WHERE id LIKE ? AND embedding IS NULL', 'mem_migrate_%').then(({ count }) => count), 4);

  await insertMemory({ id: 'mem_migrate_failure', title: 'Preserve me', body: 'Upsert must succeed first.', embedding: [1, 1] });
  await withFetch(() => jsonResponse({ error: 'index unavailable' }, 503), async () => {
    await assert.rejects(migrateLegacyMemoryVectors(1), /Pinecone request failed \(503\)/);
  });
  assert.deepEqual(JSON.parse((await get('SELECT embedding FROM memories WHERE id=?', 'mem_migrate_failure')).embedding), [1, 1]);
  await assert.rejects(migrateLegacyMemoryVectors(0), /batch size must be between 1 and 100/);
  configure();
  await assert.rejects(migrateLegacyMemoryVectors(), /Set PINECONE_INDEX_HOST and PINECONE_API_KEY/);
});
