import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSolariUsageResponse } from '../lib/solari.mjs';

test('Solari usage reader preserves the provider payload', async () => {
  const usage = { providerFields: [{ value: 0.2 }], totals: { customMetric: 0.04 } };
  assert.deepEqual(await readSolariUsageResponse(new Response(JSON.stringify(usage))), usage);
});

test('Solari usage reader rejects provider errors, invalid JSON, and oversized responses', async () => {
  await assert.rejects(readSolariUsageResponse(new Response('{}', { status: 403 })), /HTTP 403/);
  await assert.rejects(readSolariUsageResponse(new Response('not json')), /invalid JSON/);
  await assert.rejects(readSolariUsageResponse(new Response(Buffer.alloc(512 * 1024 + 1))), /exceeded 512 KiB/);
});
