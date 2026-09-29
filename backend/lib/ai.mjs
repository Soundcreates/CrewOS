const OPENAI_URL = 'https://api.openai.com/v1';

export async function llmJson(system, input, fallback, apiKey = process.env.OPENAI_API_KEY, onUsage, modelOverride) {
  if (!apiKey) return fallback;
  const model = modelOverride || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const response = await fetch(`${OPENAI_URL}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: input }],
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`LLM request failed (${response.status}). Check the server's OpenAI configuration.`);
  const data = await response.json();
  if (data.usage) await onUsage?.({ model: data.model || model, inputTokens: data.usage.prompt_tokens || 0, outputTokens: data.usage.completion_tokens || 0, totalTokens: data.usage.total_tokens || 0 });
  const raw = data?.choices?.[0]?.message?.content;
  if (!raw || typeof raw !== 'string') throw new Error('LLM returned no structured response.');
  try { return JSON.parse(raw); }
  catch { throw new Error('LLM response was not valid JSON.'); }
}

export async function embed(text, apiKey = process.env.OPENAI_API_KEY, onUsage) {
  if (!apiKey || !text.trim()) return null;
  const model = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';
  const response = await fetch(`${OPENAI_URL}/embeddings`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, input: text.slice(0, 8000) }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return null;
  const data = await response.json();
  if (data.usage) await onUsage?.({ model: data.model || model, inputTokens: data.usage.prompt_tokens || 0, outputTokens: 0, totalTokens: data.usage.total_tokens || 0 });
  return Array.isArray(data?.data?.[0]?.embedding) ? data.data[0].embedding : null;
}
