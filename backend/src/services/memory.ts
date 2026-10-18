import { enqueueJob, registerJobHandler } from '../../lib/jobs.mjs';
import { getLlmModel } from '../../lib/llm-provider.mjs';
import { getSecret } from '../../lib/secrets.mjs';
import { embed } from '../../lib/ai.mjs';
import { all, get, id, now, run, transaction } from '../../lib/db.mjs';
import { buildMeetingMemoryBody, memoryRelevance } from 'solari-crew-core';

type UsageRecorder = (usage: {
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}) => Promise<unknown> | unknown;

interface MemoryRow {
  id: string;
  org_id: string;
  employee_id: string | null;
  kind: string;
  title: string;
  body: string;
  source: string;
  confidence: number;
  embedding: string | null;
  created_at: string;
}

interface MemoryResult {
  id: string;
  employee_id: string | null;
  kind: string;
  title: string;
  body: string;
  source: string;
  confidence: number;
  created_at: string;
}

interface MemoryInput {
  memoryId?: string;
  deferIndex?: boolean;
  orgId: string;
  employeeId?: string | null;
  kind?: string;
  title: string;
  body: string;
  source: string;
  confidence?: number;
  apiKey?: string | null;
  onUsage?: UsageRecorder;
}

interface MemoryQuery {
  orgId: string;
  employeeId?: string | null;
  query: string;
  limit?: number;
  apiKey?: string | null;
  onUsage?: UsageRecorder;
}

interface VectorIndex {
  host: string;
  apiKey: string;
}

interface MemoryMetadata {
  employeeId?: string;
  visibility: 'employee' | 'org';
  kind: string;
  title: string;
  source: string;
  confidence: number;
  createdAt: string;
}

interface PineconeMatch {
  id?: unknown;
  score?: unknown;
}

interface PineconeQueryResult {
  matches?: PineconeMatch[];
}

interface RankedMemory extends MemoryRow {
  relevance: number;
}

function vectorIndex(): VectorIndex | null {
  const env = (globalThis as typeof globalThis & { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  const host = env.PINECONE_INDEX_HOST?.trim();
  const apiKey = env.PINECONE_API_KEY;
  if (!host || !apiKey) return null;
  const url = new URL(host.includes('://') ? host : `https://${host}`);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('PINECONE_INDEX_HOST must be an HTTPS index host.');
  return { host: url.origin, apiKey };
}

async function pineconeRequest<T = unknown>(index: VectorIndex, path: string, body: unknown): Promise<T> {
  const response = await fetch(`${index.host}${path}`, {
    method: 'POST', headers: { 'Api-Key': index.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Pinecone request failed (${response.status}).`);
  return (response.status === 204 ? {} : await response.json()) as T;
}

function vectorMetadata(memory: Pick<MemoryInput, 'employeeId' | 'kind' | 'title' | 'source' | 'confidence'> & { createdAt: string }): MemoryMetadata {
  return {
    ...(memory.employeeId ? { employeeId: memory.employeeId } : {}), visibility: memory.employeeId ? 'employee' : 'org', kind: memory.kind ?? 'episodic', title: memory.title,
    source: memory.source, confidence: memory.confidence ?? 1, createdAt: memory.createdAt,
  };
}

async function upsertVectors(index: VectorIndex, orgId: string, vectors: Array<{ id: string; values: number[]; metadata: MemoryMetadata }>): Promise<unknown> {
  return pineconeRequest(index, '/vectors/upsert', { namespace: orgId, vectors });
}

async function validateKnownSource(orgId: string, source: string, body: string, title: string, kind: string): Promise<void> {
  if (source.startsWith('document:')) {
    const match = /^document:([^:]+):/.exec(source);
    const document = match && await get<{ extracted_text: string }>('SELECT extracted_text FROM documents WHERE id=? AND org_id=?', match[1], orgId);
    if (!document || !document.extracted_text.includes(body)) throw new Error('Document memory must quote text from a stored document in this organization.');
  } else if (source.startsWith('workflow-failure:')) {
    const match = /^workflow-failure:([^:]+)$/.exec(source);
    const workflow = match && await get<{ status: string; error: string | null; goal: string }>('SELECT status,error,goal FROM workflows WHERE id=? AND org_id=?', match[1], orgId);
    const reason = String(workflow?.error || '').slice(0, 500);
    const attemptedRows = workflow && await all<{ tool: string; status: string }>('SELECT tool,status FROM tool_runs WHERE org_id=? AND workflow_id=? ORDER BY created_at,id', orgId, match![1]);
    const attempted = (attemptedRows || []).map((step) => `${step.tool} (${step.status})`).join('; ').slice(0, 1500);
    const expected = `Failed task: ${workflow?.goal || ''}\nOutcome: failed.\nReason: ${reason}${attempted ? `\nAttempted actions: ${attempted}` : ''}`.slice(0, 6000);
    if (!workflow || workflow.status !== 'failed' || !reason || kind !== 'episodic' || title !== workflow.goal.slice(0, 160) || body !== expected) {
      throw new Error('Failure memory requires a failed workflow with its recorded reason.');
    }
  } else if (source.startsWith('workflow:')) {
    const match = /^workflow:([^:]+)$/.exec(source);
    const workflow = match && await get<{ status: string; goal: string; result: string | null }>('SELECT status,goal,result FROM workflows WHERE id=? AND org_id=?', match[1], orgId);
    let result: { verified?: unknown; steps?: unknown[]; evaluation?: { score?: unknown; summary?: unknown } } | null;
    try { result = typeof workflow?.result === 'string' ? JSON.parse(workflow.result) as typeof result : workflow?.result as typeof result; }
    catch { result = null; }
    const evaluation = result?.evaluation;
    const evidence = Array.isArray(result?.steps) ? JSON.stringify(result.steps).slice(0, 5000) : '';
    const details = `${evaluation ? `Independent score: ${evaluation.score}. ${evaluation.summary}\n` : ''}Evidence: ${evidence}`;
    const expected = `Completed task: ${workflow?.goal || ''}\nOutcome: verified.\n${details}`.slice(0, 6000);
    if (!workflow || workflow.status !== 'completed' || result?.verified !== true || !Array.isArray(result.steps) || kind !== 'episodic' || title !== workflow.goal.slice(0, 160) || body !== expected) throw new Error('Workflow memory requires the completed task outcome and its recorded evidence.');
  } else if (source.startsWith('meeting:')) {
    const match = /^meeting:([^:]+)$/.exec(source);
    const meeting = match && await get<{ status: string; title: string; agenda: string; decisions: string }>('SELECT status,title,agenda,decisions FROM meetings WHERE id=? AND org_id=?', match[1], orgId);
    const decisionData = meeting ? JSON.parse(meeting.decisions || '{}') : {};
    const messages = match && await all<{ body: string; kind: string; type: string; delegation_goal: string | null; from_name: string; to_name: string }>(`SELECT m.body,m.kind,m.type,m.delegation_goal,f.name AS from_name,t.name AS to_name FROM agent_messages m
      LEFT JOIN employees f ON f.id=m.from_employee_id AND f.org_id=m.org_id
      LEFT JOIN employees t ON t.id=m.to_employee_id AND t.org_id=m.org_id
      WHERE m.org_id=? AND m.meeting_id=? ORDER BY m.created_at,m.id`, orgId, match[1]);
    const expected = meeting && buildMeetingMemoryBody({
      agenda: JSON.parse(meeting.agenda || '[]'),
      positions: decisionData.positions || [],
      decisions: decisionData.decisions || [],
      actions: decisionData.actions || [],
      messages: messages || [],
    });
    if (!meeting || meeting.status !== 'completed' || kind !== 'meeting' || title !== `Meeting: ${meeting.title}` || body !== expected) throw new Error('Meeting memory must match the recorded agenda, decisions, actions, and transcript.');
  }
}

export async function storeMemory({ memoryId: providedId, deferIndex = false, orgId, employeeId = null, kind = 'episodic', title, body, source, confidence = 1, apiKey, onUsage }: MemoryInput): Promise<MemoryResult | undefined> {
  if (!String(title ?? '').trim() || !String(body ?? '').trim() || !String(source ?? '').trim()) throw new Error('Memory needs a title, content, and a source.');
  const normalizedBody = String(body).trim().slice(0, 12000);
  const embedding = deferIndex ? null : await embed(`${title}\n${normalizedBody}`, apiKey, onUsage).catch(() => null);
  const memoryId = providedId || id('mem');
  const timestamp = now();
  const memory = { id: memoryId, orgId, employeeId, kind, title: String(title).trim().slice(0, 200), body: normalizedBody, source: String(source).trim().slice(0, 500), confidence: Math.max(0, Math.min(1, Number(confidence) || 0)), createdAt: timestamp };
  const index = vectorIndex();
  await transaction(async () => {
    await validateKnownSource(orgId, memory.source, normalizedBody, memory.title, kind);
    await run('INSERT INTO memories(id,org_id,employee_id,kind,title,body,source,confidence,embedding,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING', memoryId, orgId, employeeId, kind, memory.title, normalizedBody, memory.source, memory.confidence, embedding ? JSON.stringify(embedding) : null, timestamp);
  });
  if (embedding && index) {
    try {
      await upsertVectors(index, orgId, [{ id: memoryId, values: embedding, metadata: vectorMetadata(memory) }]);
    } catch {
      (await run('UPDATE memories SET embedding=? WHERE id=? AND org_id=?', JSON.stringify(embedding), memoryId, orgId));
    }
  }
  if (deferIndex) await enqueueJob(orgId,'memory.index',{memoryId},`memory:index:${memoryId}`);
  else await run('UPDATE memories SET index_status=?,embedding_model=?,embedding_dimensions=? WHERE id=? AND org_id=?',embedding ? 'indexed' : 'lexical',getLlmModel('embedding') || null,embedding?.length || null,memoryId,orgId);
  return (await get<MemoryResult>('SELECT id,employee_id,kind,title,body,source,confidence,created_at FROM memories WHERE id=?', memoryId));
}

export async function persistMeetingMemoryRecord({ orgId, title, body, source, confidence = 1 }: Pick<MemoryInput, 'orgId' | 'title' | 'body' | 'source' | 'confidence'>): Promise<string> {
  if (!String(title ?? '').trim() || !String(body ?? '').trim() || !String(source ?? '').trim()) throw new Error('Memory needs a title, content, and a source.');
  const memoryTitle = String(title).trim().slice(0, 200);
  const memoryBody = String(body).trim().slice(0, 12000);
  const memorySource = String(source).trim().slice(0, 500);
  const meetingId = /^meeting:([A-Za-z0-9_-]{1,200})$/.exec(memorySource)?.[1];
  if (!meetingId) throw new Error('Meeting memory needs a meeting source ID.');
  const memoryId = `mem_${meetingId}`;
  const score = Math.max(0, Math.min(1, Number(confidence) || 0));
  await validateKnownSource(orgId, memorySource, memoryBody, memoryTitle, 'meeting');
  await run('INSERT OR IGNORE INTO memories(id,org_id,employee_id,kind,title,body,source,confidence,embedding,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', memoryId, orgId, null, 'meeting', memoryTitle, memoryBody, memorySource, score, null, now());
  const persisted = await get<{ id: string; org_id: string; kind: string; title: string; body: string; source: string }>('SELECT id,org_id,kind,title,body,source FROM memories WHERE id=?', memoryId);
  if (!persisted || persisted.org_id !== orgId || persisted.kind !== 'meeting' || persisted.title !== memoryTitle || persisted.body !== memoryBody || persisted.source !== memorySource) throw new Error('Meeting memory ID conflicts with another record.');
  return memoryId;
}

export async function indexPersistedMemory(memoryId: string, orgId: string, apiKey?: string | null, onUsage?: UsageRecorder): Promise<void> {
  const memory = await get<MemoryRow>('SELECT * FROM memories WHERE id=? AND org_id=?', memoryId, orgId);
  if (!memory) return;
  const embedding = await embed(`${memory.title}\n${memory.body}`, apiKey, onUsage).catch(() => null);
  if (!embedding) {
    await run("UPDATE memories SET index_status='lexical' WHERE id=? AND org_id=?",memoryId,orgId);
    if (apiKey && getLlmModel('embedding')) throw new Error('Embedding provider unavailable; indexing will retry.');
    return;
  }
  await run('UPDATE memories SET embedding_model=?,embedding_dimensions=? WHERE id=? AND org_id=?',getLlmModel('embedding') || null,embedding.length,memoryId,orgId);
  const index = vectorIndex();
  if (index) {
    try {
      if (!(await get('SELECT id FROM memories WHERE id=? AND org_id=?',memoryId,orgId))) return;
      await upsertVectors(index, orgId, [{ id: memory.id, values: embedding, metadata: vectorMetadata({ employeeId: memory.employee_id || undefined, kind: memory.kind, title: memory.title, source: memory.source, confidence: memory.confidence, createdAt: memory.created_at }) }]);
      if (!(await get('SELECT id FROM memories WHERE id=? AND org_id=?',memoryId,orgId))) { await enqueueJob(orgId,'memory.delete',{ids:[memoryId]},`memory:orphan:${memoryId}`); return; }
      await run("UPDATE memories SET embedding=?,index_status='indexed' WHERE id=? AND org_id=?",JSON.stringify(embedding),memoryId,orgId);
      return;
    } catch {
      await run("UPDATE memories SET embedding=?,index_status='retry' WHERE id=? AND org_id=?",JSON.stringify(embedding),memoryId,orgId);
      throw new Error('Vector index unavailable; indexing will retry.');
      // Keep a local embedding so retrieval still works if the vector index is unavailable.
    }
  }
  await run("UPDATE memories SET embedding=?,index_status='indexed' WHERE id=? AND org_id=?", JSON.stringify(embedding), memoryId, orgId);
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? dot / (Math.sqrt(aa) * Math.sqrt(bb)) : 0;
}

async function localCandidates(orgId: string, employeeId: string | null, query = ''): Promise<MemoryRow[]> {
  const terms=[...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].slice(0,8);
  const scope=employeeId ? 'org_id=? AND (employee_id=? OR employee_id IS NULL)' : 'org_id=?';
  const params=employeeId ? [orgId,employeeId] : [orgId];
  const recent=await all<MemoryRow>(`SELECT * FROM memories WHERE ${scope} ORDER BY created_at DESC LIMIT 100`,...params);
  if (!terms.length) return recent;
  const relevance=terms.map(() => "CASE WHEN LOWER(title || ' ' || body) LIKE ? THEN 1 ELSE 0 END").join('+');
  const relevant=await all<MemoryRow>(`SELECT * FROM memories WHERE ${scope} AND (${terms.map(() => "LOWER(title || ' ' || body) LIKE ?").join(' OR ')}) ORDER BY (${relevance}) DESC,created_at DESC LIMIT 700`,...params,...terms.map(term => `%${term}%`),...terms.map(term => `%${term}%`));
  return [...new Map([...recent,...relevant].map(row => [row.id,row])).values()];
}

function storedEmbedding(row: MemoryRow): number[] | null {
  try { const value: unknown = JSON.parse(row.embedding ?? 'null'); return Array.isArray(value) ? value as number[] : null; }
  catch { return null; }
}

export async function retrieveMemories({ orgId, employeeId = null, query, limit = 6, apiKey, onUsage }: MemoryQuery): Promise<RankedMemory[]> {
  const text = String(query ?? '').trim();
  if (!text) return [];
  const resultLimit = Math.max(1, Math.min(20, Math.floor(Number(limit) || 6)));
  const vector = await embed(text, apiKey, onUsage).catch(() => null);
  const index = vector && vectorIndex();
  if (index && vector) {
    try {
      const response = await pineconeRequest<PineconeQueryResult>(index, '/query', {
        namespace: orgId, vector, topK: Math.min(100, Math.max(resultLimit, resultLimit * 4)), includeMetadata: false,
        ...(employeeId ? { filter: { $or: [{ employeeId: { $eq: employeeId } }, { visibility: { $eq: 'org' } }] } } : {}),
      });
      const matches = Array.isArray(response.matches) ? response.matches : [];
      const ids = [...new Set(matches.map((match) => match.id).filter((value): value is string => typeof value === 'string'))];
      const localRows = (await localCandidates(orgId, employeeId, text));
      const remoteRows = ids.length ? (await all<MemoryRow>(`SELECT * FROM memories WHERE org_id=? AND id IN (${ids.map(() => '?').join(',')})`, orgId, ...ids)) : [];
      const rowById = new Map([...localRows, ...remoteRows].map((row) => [row.id, row]));
      const remoteScores = new Map(matches.filter((match) => typeof match.id === 'string').map((match) => [match.id as string, Number(match.score) || 0]));
      const terms = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
      return [...rowById.values()].map((row): RankedMemory | null => {
        if (employeeId && row.employee_id && row.employee_id !== employeeId) return null;
        const haystack = `${row.title} ${row.body}`.toLowerCase();
        const lexical = terms.length ? terms.reduce((count, term) => count + Number(haystack.includes(term)), 0) / terms.length : 0;
        const embedding = storedEmbedding(row);
        const semantic = remoteScores.has(row.id) ? remoteScores.get(row.id) ?? 0 : vector && embedding ? cosine(vector, embedding) : 0;
        return { ...row, relevance: memoryRelevance(row, semantic, lexical) };
      }).filter((row): row is RankedMemory => Boolean(row && row.relevance > 0.05)).sort((a, b) => b.relevance - a.relevance).slice(0, resultLimit);
    } catch {
      // Keep local retrieval available if the configured vector index is temporarily unavailable.
    }
  }
  const rows = (await localCandidates(orgId, employeeId, text));
  const terms = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
  // ponytail: lexical overlap is the no-key fallback; use the configured embedding service when a vector index is needed at scale.
  return rows.map((row): RankedMemory => {
    const haystack = `${row.title} ${row.body}`.toLowerCase();
    const lexical = terms.length ? terms.reduce((n, term) => n + (haystack.includes(term) ? 1 : 0), 0) / terms.length : 0;
    const embedding = storedEmbedding(row);
    const semantic = vector && embedding ? cosine(vector, embedding) : 0;
    return { ...row, relevance: memoryRelevance(row, semantic, lexical, Boolean(vector && embedding)) };
  }).filter((row) => row.relevance > 0.05).sort((a, b) => b.relevance - a.relevance).slice(0, resultLimit);
}

export async function migrateLegacyMemoryVectors(batchSize = 100): Promise<{ migrated: number }> {
  const index = vectorIndex();
  if (!index) throw new Error('Set PINECONE_INDEX_HOST and PINECONE_API_KEY before migrating memory vectors.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Migration batch size must be between 1 and 100.');
  const legacy = (await all<MemoryRow>('SELECT id,org_id,employee_id,kind,title,source,confidence,created_at,embedding FROM memories WHERE embedding IS NOT NULL ORDER BY org_id,created_at'));
  const groups = new Map<string, MemoryRow[]>();
  for (const row of legacy) {
    const rows = groups.get(row.org_id) || [];
    rows.push(row);
    groups.set(row.org_id, rows);
  }
  let migrated = 0;
  for (const [orgId, rows] of groups) {
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const batch = rows.slice(offset, offset + batchSize);
      const vectors = batch.map((row) => ({
        id: row.id, values: JSON.parse(row.embedding ?? 'null') as number[], metadata: vectorMetadata({ employeeId: row.employee_id, kind: row.kind, title: row.title, source: row.source, confidence: row.confidence, createdAt: row.created_at }),
      }));
      await upsertVectors(index, orgId, vectors);
      for (const row of batch) (await run('UPDATE memories SET embedding=NULL WHERE id=? AND org_id=?', row.id, orgId));
      migrated += batch.length;
    }
  }
  return { migrated };
}

registerJobHandler('memory.index',async (payload,job) => {
  const apiKey=await getSecret(job.org_id,'openrouter');
  await indexPersistedMemory(String(payload.memoryId),job.org_id,apiKey);
  return {indexed:true};
});

registerJobHandler('memory.delete',async (payload,job) => {
  const index=vectorIndex();
  if (!index) return {skipped:true};
  await pineconeRequest(index,'/vectors/delete',{namespace:job.org_id,ids:payload.ids});
  return {deleted:true};
});
