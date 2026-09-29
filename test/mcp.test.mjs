import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPinnedMcpLookup, validateMcpArguments, validateMcpEndpoint, verifyMcpToolResult } from '../lib/mcp.mjs';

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

test('MCP verifier only treats successful read-only responses as verified', () => {
  assert.equal(verifyMcpToolResult({ ok: true, content: [] }, { readOnly: true }).verified, true);
  assert.equal(verifyMcpToolResult({ ok: false, content: [] }, { readOnly: true }).verified, false);
  const writeResult = verifyMcpToolResult({ ok: true, content: [{ type: 'text', text: 'Created record 42' }] });
  assert.equal(writeResult.verified, false);
  assert.match(writeResult.evidence.reason, /independent postcondition verifier/);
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
