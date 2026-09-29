import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { isDeepStrictEqual } from 'node:util';

const protocolVersion = '2026-07-28';
const responseLimit = 1024 * 1024;

function isPublicAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 88 || b === 168)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0) || a >= 224);
  }
  if (version === 6) {
    const first = Number.parseInt(address.split(':')[0] || '0', 16);
    const normalized = address.toLowerCase();
    return !normalized.startsWith('::ffff:') && !normalized.startsWith('2001:db8:') && !normalized.startsWith('2001:0:') && first >= 0x2000 && first <= 0x3fff;
  }
  return false;
}

async function resolveMcpEndpoint(value) {
  let endpoint;
  try { endpoint = new URL(String(value || '')); }
  catch { throw new Error('MCP endpoint must be a valid HTTPS URL.'); }
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) throw new Error('MCP endpoint must use a public HTTPS host and cannot contain URL credentials, query parameters, or a fragment.');
  let addresses;
  if (isIP(hostname)) addresses = [{ address: hostname, family: isIP(hostname) }];
  else {
    try { addresses = await lookup(hostname, { all: true, verbatim: true }); }
    catch { throw new Error('MCP endpoint host could not be resolved.'); }
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('MCP endpoint must resolve only to public IP addresses.');
  return { url: endpoint.toString(), addresses };
}

export async function validateMcpEndpoint(value) {
  return (await resolveMcpEndpoint(value)).url;
}

async function readResponse(response) {
  const chunks = [];
  let size = 0;
  for await (const value of response) {
    size += value.byteLength;
    if (size > responseLimit) throw new Error('MCP response exceeded the 1 MB limit.');
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createPinnedMcpLookup(addresses) {
  const checked = addresses.map(({ address }) => ({ address, family: isIP(address) }));
  if (!checked.length || checked.some(({ address }) => !isPublicAddress(address))) throw new Error('MCP endpoint must resolve only to public IP addresses.');
  return (_hostname, options, callback) => {
    if (options?.all) return callback(null, checked);
    const address = checked.find((item) => !options?.family || item.family === options.family);
    if (!address) return callback(new Error('MCP endpoint has no validated address for this connection.'));
    return callback(null, address.address, address.family);
  };
}

function requestMcp(url, addresses, headers, body) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpsRequest(target, {
      method: 'POST', headers, servername: target.hostname.replace(/^\[|\]$/g, ''),
      signal: AbortSignal.timeout(20_000),
      lookup: createPinnedMcpLookup(addresses),
    }, resolve);
    request.on('error', reject);
    request.end(body);
  });
}

function requestSummary(method, params) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion };
  if (method === 'tools/list') return { cursor: Boolean(params.cursor) };
  if (method === 'tools/call') return { toolName: params.name };
  if (method.startsWith('tasks/')) return { taskId: params.taskId };
  return { notification: method.startsWith('notifications/') };
}
function responseSummary(method, result) {
  if (method === 'initialize') return { protocolVersion: result?.protocolVersion };
  if (method === 'tools/list') return { toolCount: Array.isArray(result?.tools) ? result.tools.length : 0, hasNextPage: Boolean(result?.nextCursor) };
  if (method === 'tools/call') return { resultType: result?.resultType || 'complete', isError: result?.isError === true };
  if (method === 'tasks/get') return { taskId: result?.taskId, status: result?.status };
  if (method.startsWith('tasks/')) return { resultType: result?.resultType || 'complete' };
  return { accepted: true };
}

function parseResponse(text, contentType, id) {
  const candidates = contentType.includes('text/event-stream')
    ? text.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [text];
  for (const candidate of candidates) {
    let value;
    try { value = JSON.parse(candidate); } catch { continue; }
    const messages = Array.isArray(value) ? value : [value];
    const match = messages.find((message) => message?.id === id);
    if (match) {
      if (match.error) throw new Error(String(match.error.message || 'MCP server returned an error.').slice(0, 500));
      return match.result;
    }
  }
  if (!text.trim()) return null;
  throw new Error('MCP server returned an invalid JSON-RPC response.');
}

async function createClient(endpoint, token, state = null, onAudit = async () => {}) {
  let sessionId = state?.sessionId || null;
  let negotiatedVersion = state?.protocolVersion || null;
  let requestId = 0;
  const post = async (method, params, notification = false) => {
    const id = notification ? undefined : ++requestId;
    const summary = requestSummary(method, params);
    await onAudit('request', method, summary);
    try {
      const { url, addresses } = await resolveMcpEndpoint(endpoint);
      const response = await requestMcp(url, addresses, {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': negotiatedVersion || protocolVersion,
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
          ...(method.startsWith('tasks/') ? { 'mcp-method': method, 'mcp-name': String(params.taskId || '') } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        }, JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, params }));
      sessionId = response.headers['mcp-session-id'] || sessionId;
      const text = await readResponse(response);
      if (response.statusCode < 200 || response.statusCode >= 300) throw new Error(`MCP server returned HTTP ${response.statusCode}.`);
      const result = notification ? null : parseResponse(text, String(response.headers['content-type'] || ''), id);
      await onAudit('response', method, responseSummary(method, result));
      return result;
    } catch (error) {
      await onAudit('response', method, { error: String(error.message || 'MCP request failed.').slice(0, 200) });
      throw error;
    }
  };
  if (!state?.taskId) {
    const initialized = await post('initialize', { protocolVersion, capabilities: { extensions: { 'io.modelcontextprotocol/tasks': {} } }, clientInfo: { name: 'crewos', version: '0.1.0' } });
    if (!initialized?.protocolVersion || !initialized?.capabilities) throw new Error('MCP server returned an invalid initialize result.');
    if (![protocolVersion, '2025-11-25'].includes(initialized.protocolVersion)) throw new Error('MCP server selected an unsupported protocol version.');
    negotiatedVersion = initialized.protocolVersion;
    await post('notifications/initialized', {}, true);
  }
  const taskCapabilities = { 'io.modelcontextprotocol/clientCapabilities': { extensions: { 'io.modelcontextprotocol/tasks': {} } } };
  return { post, get sessionId() { return sessionId; }, protocolVersion: negotiatedVersion, taskCapabilities };
}

export async function discoverMcpTools(endpoint, token, onAudit) {
  const client = await createClient(endpoint, token, null, onAudit);
  const tools = [];
  let cursor;
  for (let page = 0; page < 10; page++) {
    const result = await client.post('tools/list', cursor ? { cursor } : {});
    if (!Array.isArray(result?.tools)) throw new Error('MCP server returned an invalid tools/list result.');
    for (const tool of result.tools) {
      if (!tool || typeof tool.name !== 'string' || !/^[A-Za-z0-9_.-]{1,50}$/.test(tool.name)) continue;
      const inputSchema = tool.inputSchema;
      if (!isSupportedInputSchema(inputSchema) || JSON.stringify(inputSchema).length > 30000 || tools.some((item) => item.name === tool.name)) continue;
      tools.push({
        name: tool.name,
        description: String(tool.description || tool.name).slice(0, 1000),
        inputSchema,
        readOnly: tool.annotations?.readOnlyHint === true,
      });
      if (tools.length >= 300) break;
    }
    cursor = result.nextCursor;
    if (!cursor || tools.length >= 300) break;
  }
  return tools;
}

const schemaTypes = new Set(['null', 'object', 'array', 'integer', 'number', 'string', 'boolean']);
const schemaKeywords = new Set([
  '$schema', '$id', 'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly',
  'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'anyOf', 'oneOf', 'allOf',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems',
  'minProperties', 'maxProperties', 'uniqueItems',
]);
function isPlainObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function isSupportedInputSchema(schema, depth = 0) {
  if (!isPlainObject(schema) || depth > 12 || Object.keys(schema).some((key) => !schemaKeywords.has(key))) return false;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.length || types.some((type) => !schemaTypes.has(type))) return false;
  }
  if (schema.properties !== undefined && (!isPlainObject(schema.properties) || Object.values(schema.properties).some((item) => !isSupportedInputSchema(item, depth + 1)))) return false;
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== 'string'))) return false;
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean' && !isSupportedInputSchema(schema.additionalProperties, depth + 1)) return false;
  if (schema.items !== undefined && !isSupportedInputSchema(schema.items, depth + 1)) return false;
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.length > 256)) return false;
  for (const keyword of ['anyOf', 'oneOf', 'allOf']) {
    if (schema[keyword] !== undefined && (!Array.isArray(schema[keyword]) || !schema[keyword].length || schema[keyword].length > 32 || schema[keyword].some((item) => !isSupportedInputSchema(item, depth + 1)))) return false;
  }
  for (const keyword of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
    if (schema[keyword] !== undefined && !Number.isFinite(schema[keyword])) return false;
  }
  for (const keyword of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']) {
    if (schema[keyword] !== undefined && (!Number.isSafeInteger(schema[keyword]) || schema[keyword] < 0)) return false;
  }
  if (schema.uniqueItems !== undefined && typeof schema.uniqueItems !== 'boolean') return false;
  return true;
}

function schemaError(schema, value, path = 'input', depth = 0) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 12) return `${path} uses an unsupported input schema.`;
  if (schema.const !== undefined && !isDeepStrictEqual(value, schema.const)) return `${path} must match its allowed value.`;
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => isDeepStrictEqual(item, value))) return `${path} is outside its allowed values.`;
  for (const [keyword, matchCount] of [['anyOf', 1], ['oneOf', 1], ['allOf', null]]) {
    if (!Array.isArray(schema[keyword])) continue;
    const errors = schema[keyword].map((item) => schemaError(item, value, path, depth + 1));
    const valid = errors.filter((error) => error === null).length;
    if ((keyword === 'allOf' && valid !== errors.length) || (keyword === 'anyOf' && valid < matchCount) || (keyword === 'oneOf' && valid !== 1)) return `${path} does not match ${keyword}.`;
  }
  const type = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const typeMatches = (candidate) => candidate === 'null' ? value === null
    : candidate === 'object' ? Boolean(value) && typeof value === 'object' && !Array.isArray(value)
      : candidate === 'array' ? Array.isArray(value)
        : candidate === 'integer' ? Number.isSafeInteger(value)
          : candidate === 'number' ? typeof value === 'number' && Number.isFinite(value)
            : candidate === 'string' ? typeof value === 'string'
              : candidate === 'boolean' ? typeof value === 'boolean' : false;
  if (type.length && !type.some(typeMatches)) return `${path} has the wrong type.`;
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path} is too short.`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} is too long.`;
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} is below the minimum.`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} is above the maximum.`;
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) return `${path} is below the exclusive minimum.`;
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) return `${path} is above the exclusive maximum.`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} has too few items.`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} has too many items.`;
    if (schema.uniqueItems && value.some((item, index) => value.slice(index + 1).some((next) => isDeepStrictEqual(item, next)))) return `${path} must contain unique items.`;
    if (schema.items) for (let index = 0; index < value.length; index++) {
      const error = schemaError(schema.items, value[index], `${path}[${index}]`, depth + 1);
      if (error) return error;
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties) ? schema.properties : {};
    if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) return `${path} has too few fields.`;
    if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) return `${path} has too many fields.`;
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) return `${path} is missing required field ${key}.`;
    for (const [key, item] of Object.entries(value)) {
      const childSchema = properties[key] || (schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null);
      if (!childSchema && schema.additionalProperties === false) return `${path} contains unsupported field ${key}.`;
      if (childSchema) {
        const error = schemaError(childSchema, item, `${path}.${key}`, depth + 1);
        if (error) return error;
      }
    }
  }
  return null;
}

export function validateMcpArguments(schema, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 30000) throw new Error('MCP tool input must be a JSON object smaller than 30 KB.');
  if (!isSupportedInputSchema(schema) || (schema.type && schema.type !== 'object' && !(Array.isArray(schema.type) && schema.type.includes('object')))) throw new Error('Only supported object input schemas can be used for connected MCP tools.');
  const error = schemaError(schema, input);
  if (error) throw new Error(error);
}

export async function verifyMcpToolResult(output, verifier = null) {
  if (!output || output.ok === false) return { verified: false, evidence: output ?? { message: 'No result received.' } };
  if (typeof verifier !== 'function') return {
    verified: false,
    evidence: { result: output, reason: 'No local independent postcondition verifier is configured for this external MCP action.' },
  };
  try {
    const result = await verifier(output);
    return result?.verified === true
      ? { verified: true, evidence: result.evidence ?? { result: output } }
      : { verified: false, evidence: result?.evidence ?? { result: output, reason: 'The local postcondition verifier did not confirm this external MCP action.' } };
  } catch {
    return { verified: false, evidence: { result: output, reason: 'The local postcondition verifier failed.' } };
  }
}

export async function dispatchMcpTool(handler, verifier = null, verifierContext = null) {
  let supported = false;
  try { supported = await verifier?.canVerifyMcpPostcondition?.(verifierContext) === true; } catch {}
  if (!supported) throw new Error('External MCP tool dispatch is disabled until a local independent postcondition verifier is configured for this action. No request was sent.');
  return handler();
}

function normalizeToolResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.content) || (result.isError !== undefined && typeof result.isError !== 'boolean')) throw new Error('MCP server returned an invalid tools/call result.');
  if (JSON.stringify({ content: result.content, structuredContent: result.structuredContent }).length > responseLimit) throw new Error('MCP tool result exceeded the 1 MB limit.');
  return { ok: result.isError !== true, content: result.content, ...(result.structuredContent ? { structuredContent: result.structuredContent } : {}), isError: result.isError === true };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function updateMcpTask(endpoint, token, state, inputResponses, onAudit, verifier = null, verifierContext = null) {
  return dispatchMcpTool(async () => {
    const client = await createClient(endpoint, token, state, onAudit);
    return client.post('tasks/update', { taskId: state.taskId, inputResponses, _meta: client.taskCapabilities });
  }, verifier, verifierContext);
}
export async function cancelMcpTask(endpoint, token, state, onAudit) {
  const client = await createClient(endpoint, token, state, onAudit);
  return client.post('tasks/cancel', { taskId: state.taskId, _meta: client.taskCapabilities });
}

export async function callMcpTool(endpoint, token, toolName, input, schema, state = null, onTaskState = async () => {}, onAudit, verifier = null, verifierContext = null) {
  return dispatchMcpTool(() => callMcpToolUnchecked(endpoint, token, toolName, input, schema, state, onTaskState, onAudit), verifier, verifierContext);
}

async function callMcpToolUnchecked(endpoint, token, toolName, input, schema, state = null, onTaskState = async () => {}, onAudit) {
  validateMcpArguments(schema, input);
  const client = await createClient(endpoint, token, state, onAudit);
  let task;
  if (state?.taskId) task = { ...state, status: 'working' };
  else {
    const result = await client.post('tools/call', { name: toolName, arguments: input, ...(client.protocolVersion === protocolVersion ? { _meta: client.taskCapabilities } : {}) });
    if (result?.resultType !== 'task') return normalizeToolResult(result);
    if (client.protocolVersion !== protocolVersion || typeof result.taskId !== 'string' || !result.taskId) throw new Error('MCP server returned a task without negotiated Tasks extension support.');
    task = { taskId: result.taskId, sessionId: client.sessionId, protocolVersion: client.protocolVersion, pollIntervalMs: result.pollIntervalMs || 1500 };
    await onTaskState(task);
  }

  const deadline = Date.now() + 25_000;
  while (true) {
    let current;
    try { current = await client.post('tasks/get', { taskId: task.taskId, _meta: client.taskCapabilities }); }
    catch (error) {
      task = { ...task, pollFailures: (Number(task.pollFailures) || 0) + 1 };
      await onTaskState(task);
      if (task.pollFailures > 8) {
        const failure = new Error('Could not resume the external MCP task after repeated connection failures.');
        failure.code = 'mcp_task_poll_failed';
        throw failure;
      }
      return { mcpTask: task };
    }
    if (!current || typeof current !== 'object' || current.taskId !== task.taskId || !['working', 'input_required', 'completed', 'failed', 'cancelled'].includes(current.status)) throw new Error('MCP server returned an invalid task status.');
    task = { ...task, status: current.status, pollFailures: 0, pollIntervalMs: current.pollIntervalMs || task.pollIntervalMs || 1500, ...(current.inputRequests ? { inputRequests: current.inputRequests } : {}) };
    await onTaskState(task);
    if (current.status === 'input_required') return { mcpTask: task, inputRequired: current.inputRequests || {} };
    if (current.status === 'completed') return normalizeToolResult(current.result);
    if (current.status === 'failed') throw new Error(String(current.error?.message || current.statusMessage || 'External MCP task failed.').slice(0, 500));
    if (current.status === 'cancelled') throw new Error('External MCP task was cancelled.');
    if (Date.now() >= deadline) return { mcpTask: task };
    await delay(Math.max(250, Math.min(10_000, Number(task.pollIntervalMs) || 1500)));
  }
}
