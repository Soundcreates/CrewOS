import assert from 'node:assert/strict';
import test from 'node:test';
import { describeImage, embed, llmJson, transcribeAudio } from '../backend/lib/ai.mjs';

test('OpenAI adapters parse planner, embedding, image, and audio responses', async () => {
  const originalFetch = globalThis.fetch;
  const previousEmbeddingModel = process.env.OPENAI_EMBEDDING_MODEL;
  const previousOpenAIModel = process.env.OPENAI_MODEL;
  const usage = [];
  process.env.OPENAI_EMBEDDING_MODEL = 'embedding-test';
  process.env.OPENAI_MODEL = 'image-test';
  globalThis.fetch = async (input, options = {}) => {
    const endpoint = String(input);
    if (endpoint.endsWith('/chat/completions')) {
      const request = JSON.parse(options.body);
      const description = request.messages[0].content.startsWith('Describe');
      if (description) {
        const imageUrl = request.messages[1].content[1].image_url.url;
        assert.equal(imageUrl, 'data:image/png;base64,QQ==');
      }
      const content = description ? '{"description":"An annotated receipt."}' : '{"steps":[]}';
      return new Response(JSON.stringify({ model: request.model, usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }, choices: [{ message: { content } }] }));
    }
    if (endpoint.endsWith('/embeddings')) return new Response(JSON.stringify({ model: 'embedding-test', usage: { prompt_tokens: 3, total_tokens: 3 }, data: [{ embedding: [0.1, 0.2] }] }));
    if (endpoint.endsWith('/audio/transcriptions')) {
      const file = options.body.get('file');
      assert.equal(file.name, 'meeting.wav');
      return new Response(JSON.stringify({ text: 'Refunds above the limit need approval.' }));
    }
    throw new Error(`Unexpected provider URL ${endpoint}`);
  };
  try {
    assert.deepEqual(await llmJson('plan', 'task', { fallback: true }, null), { fallback: true });
    assert.deepEqual(await llmJson('plan', 'task', { fallback: true }, 'test-key', (record) => usage.push(record), 'planner-test'), { steps: [] });
    assert.deepEqual(await embed('policy text', 'test-key', (record) => usage.push(record)), [0.1, 0.2]);
    assert.equal(await describeImage(Buffer.from([65]), 'image/png', 'test-key', (record) => usage.push(record)), 'An annotated receipt.');
    assert.equal(await transcribeAudio(new Uint8Array([1, 2]), 'meeting.wav', 'test-key'), 'Refunds above the limit need approval.');
    assert.deepEqual(usage.map((item) => item.model), ['planner-test', 'embedding-test', 'image-test']);
    assert.equal(usage[0].totalTokens, 6);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousEmbeddingModel === undefined) delete process.env.OPENAI_EMBEDDING_MODEL;
    else process.env.OPENAI_EMBEDDING_MODEL = previousEmbeddingModel;
    if (previousOpenAIModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousOpenAIModel;
  }
});
