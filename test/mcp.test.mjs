import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callMcpTool, createPinnedMcpLookup, dispatchMcpTool, updateMcpTask, validateMcpArguments, validateMcpEndpoint, verifyMcpToolResult } from '../lib/mcp.mjs';

test('MCP gateway validates nested tool arguments and schema constraints', () => {
  const schema = {
    type: 'object',
    required: ['case'],
    additionalProperties: false,
    properties: {
      case: { type: 'string', minLength: 3 },
      amount: { type: 'number', exclusiveMinimum: 0, maximum: 500 },
      tags: { type: 'array', items: { type: 'string' }, uniqueItems: true },
      mode: { enum: [{ action: 'review' }, { action: 'close' }] },
    },
  };

  assert.doesNotThrow(() => validateMcpArguments(schema, {
    case: 'CASE-1', amount: 25, tags: ['urgent', 'customer'], mode: { action: 'review' },
  }));
  assert.throws(() => validateMcpArguments(schema, { amount: 25 }), /missing required field case/);
  assert.throws(() => validateMcpArguments(schema, { case: 'ok', amount: 0 }), /too short|exclusive minimum/);
  assert.throws(() => validateMcpArguments(schema, { case: 'CASE-1', extra: true }), /unsupported field extra/);
  assert.throws(() => validateMcpArguments(schema, { case: 'CASE-1', tags: ['same', 'same'] }), /unique items/);
  assert.throws(() => validateMcpArguments(schema, { case: 'CASE-1', mode: { action: 'delete' } }), /allowed values/);
});

test('MCP gateway rejects malformed or unsupported remote schemas', () => {
  assert.throws(() => validateMcpArguments({ type: 'object', properties: 'all' }, {}), /supported object input schemas/);
  assert.throws(() => validateMcpArguments({ type: 'object', required: 'token' }, {}), /supported object input schemas/);
  assert.throws(() => validateMcpArguments({ type: 'object', properties: { email: { type: 'string', format: 'email' } } }, { email: 'x' }), /supported object input schemas/);
  assert.throws(() => validateMcpArguments({ type: 'string' }, {}), /supported object input schemas/);
});

test('external MCP actions are blocked before dispatch without a local verifier', async () => {
  let dispatched = false;
  await assert.rejects(dispatchMcpTool(async () => {
    dispatched = true;
    return { ok: true };
  }), /No request was sent/);
  assert.equal(dispatched, false);

  const schema = { type: 'object', properties: {}, additionalProperties: false };
  await assert.rejects(callMcpTool('https://mcp.example.test', null, 'write_record', {}, schema), /No request was sent/);
  await assert.rejects(updateMcpTask('https://mcp.example.test', null, { taskId: 'task_test' }, { approved: true }), /No request was sent/);
});

test('external MCP dispatch requires the configured verifier to support that exact action', async () => {
  let dispatches = 0;
  const verifier = { canVerifyMcpPostcondition: ({ tool }) => tool.name === 'create_record' };
  const handler = async () => { dispatches++; return { ok: true }; };
  await assert.rejects(dispatchMcpTool(handler, verifier, { tool: { name: 'delete_record' } }), /No request was sent/);
  assert.equal(dispatches, 0);
  assert.deepEqual(await dispatchMcpTool(handler, verifier, { tool: { name: 'create_record' } }), { ok: true });
  assert.equal(dispatches, 1);
});

test('MCP results require a local independent verifier, regardless of remote read-only hints', async () => {
  const result = { ok: true, content: [{ type: 'text', text: 'record 42' }] };
  assert.equal((await verifyMcpToolResult(result)).verified, false);
  assert.equal((await verifyMcpToolResult(result, { readOnly: true })).verified, false);
  assert.equal((await verifyMcpToolResult({ ok: false, content: [] }, async () => ({ verified: true }))).verified, false);

  const independentlyVerified = await verifyMcpToolResult(result, async () => ({
    verified: true,
    evidence: { source: 'local-read-back', recordId: 'record-42' },
  }));
  assert.equal(independentlyVerified.verified, true);
  assert.equal(independentlyVerified.evidence.source, 'local-read-back');

  const unconfirmed = await verifyMcpToolResult(result, async () => ({ verified: false }));
  assert.equal(unconfirmed.verified, false);
  const writeResult = await verifyMcpToolResult(result);
  assert.equal(writeResult.verified, false);
  assert.match(writeResult.evidence.reason, /local independent postcondition verifier/);
});

test('MCP endpoint validation rejects literal loopback hosts', async () => {
  await assert.rejects(validateMcpEndpoint('https://127.0.0.1/mcp'), /public IP addresses/);
  await assert.rejects(validateMcpEndpoint('https://[::1]/mcp'), /public IP addresses/);
  await assert.rejects(validateMcpEndpoint('http://203.0.113.8/mcp'), /public HTTPS host/);
});

test('MCP HTTPS lookup uses only the addresses that passed the public-IP check', async () => {
  const lookup = createPinnedMcpLookup([
    { address: '93.184.216.34', family: 4 },
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
  ]);
  await new Promise((resolve, reject) => lookup('rebound.example', { family: 4 }, (error, address, family) => {
    if (error) return reject(error);
    assert.equal(address, '93.184.216.34');
    assert.equal(family, 4);
    resolve();
  }));
  await new Promise((resolve, reject) => lookup('rebound.example', { all: true }, (error, addresses) => {
    if (error) return reject(error);
    assert.deepEqual(addresses, [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);
    resolve();
  }));
  assert.throws(() => createPinnedMcpLookup([{ address: '127.0.0.1' }]), /public IP addresses/);
});
