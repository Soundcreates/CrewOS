import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { all, get, id, now, run } from './db.mjs';

const gateway = process.env.SOLARI_BASE_URL || 'https://api.getsolari.com';
const browserGateway = process.env.SOLARI_BROWSER_BASE_URL || 'https://api.getsolari.com';
const workflowBrowsers = new Map();
function requireKey(key = process.env.SOLARI_API_KEY) {
  if (!key) throw new Error('Connect a Solari key in Integrations or set SOLARI_API_KEY on the server.');
  return key;
}
async function solariBrowser(key) {
  const { Solari } = await import('@solarisdk/browser');
  return new Solari({ apiKey: requireKey(key), baseUrl: browserGateway });
}
function keyHash(key) { return createHash('sha256').update(requireKey(key)).digest('hex'); }
async function profileForOrg(orgId, profileId, apiKey) {
  if (!profileId) return null;
  const profile = (await get('SELECT id,provider_id,key_hash FROM solari_profiles WHERE id=? AND org_id=?', profileId, orgId));
  if (!profile) throw new Error('Solari profile not found in this workspace.');
  if (profile.key_hash !== keyHash(apiKey)) throw new Error('This profile belongs to a different Solari key. Reconnect the workspace key and choose one of its profiles.');
  return profile;
}

export async function listSolariProfiles(orgId, apiKey) {
  const client = await solariBrowser(apiKey);
  let remote;
  try { remote = await client.profiles.list(); }
  finally { await client.close(); }
  const visible = [];
  const ownerId = (await get('SELECT user_id FROM memberships WHERE org_id=? ORDER BY created_at LIMIT 1', orgId))?.user_id;
  const hash = keyHash(apiKey);
  for (const profile of remote) {
    const name = String(profile.name || 'Browser profile').slice(0, 100);
    const saved = await get('INSERT INTO solari_profiles(id,org_id,provider_id,key_hash,name,created_by,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(org_id,provider_id) DO UPDATE SET key_hash=excluded.key_hash,name=excluded.name RETURNING id', id('profile'), orgId, profile.id, hash, name, ownerId, now());
    visible.push({ id: saved.id, name });
  }
  return visible.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createSolariProfile(orgId, userId, name, apiKey) {
  const profileName = String(name || '').trim().slice(0, 100);
  if (profileName.length < 1) throw new Error('Enter a profile name.');
  const client = await solariBrowser(apiKey);
  let remote;
  try { remote = await client.profiles.create({ name: profileName }); }
  finally { await client.close(); }
  const profileId = id('profile');
  (await run('INSERT INTO solari_profiles(id,org_id,provider_id,key_hash,name,created_by,created_at) VALUES(?,?,?,?,?,?,?)', profileId, orgId, remote.id, keyHash(apiKey), profileName, userId, now()));
  return { id: profileId, name: profileName };
}

export async function deleteSolariProfile(orgId, profileId, apiKey) {
  const profile = (await profileForOrg(orgId, profileId, apiKey));
  const assigned = (await get('SELECT id FROM employees WHERE org_id=? AND profile_id=? LIMIT 1', orgId, profileId));
  if (assigned) throw new Error('Remove this profile from employee specs before deleting it.');
  const client = await solariBrowser(apiKey);
  try { await client.profiles.delete(profile.provider_id); }
  finally { await client.close(); }
  (await run('DELETE FROM solari_profiles WHERE id=? AND org_id=?', profileId, orgId));
}

export async function readSolariUsageResponse(response) {
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => {});
    throw new Error(`Solari usage request failed (HTTP ${Number(response?.status) || 0}).`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Solari usage endpoint returned an empty response.');
  const chunks = [];
  let responseBytes = 0;
  const readDeadline = Date.now() + 20_000;
  try {
    while (true) {
      const remainingMs = readDeadline - Date.now();
      if (remainingMs <= 0) throw new Error('usage_timeout');
      let timer;
      const next = await Promise.race([
        reader.read(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('usage_timeout')), remainingMs); }),
      ]).finally(() => clearTimeout(timer));
      if (next.done) break;
      responseBytes += next.value.byteLength;
      if (responseBytes > 512 * 1024) throw new Error('usage_response_too_large');
      chunks.push(Buffer.from(next.value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error?.message === 'usage_timeout') throw new Error('Solari usage response timed out.');
    if (error?.message === 'usage_response_too_large') throw new Error('Solari usage response exceeded 512 KiB.');
    throw new Error('Solari usage response could not be read.');
  } finally {
    reader.releaseLock();
  }
  try { return JSON.parse(Buffer.concat(chunks, responseBytes).toString('utf8')); }
  catch { throw new Error('Solari usage endpoint returned invalid JSON.'); }
}

async function fetchSolariUsage(client, sessionId) {
  let response;
  try {
    response = await client.request('GET', `/api/v1/usage/sessions/${encodeURIComponent(sessionId)}`);
  } catch (error) {
    const cause = error?.cause;
    const status = error?.status ?? cause?.status;
    if (status) throw new Error(`Solari usage request failed (HTTP ${status}).`);
    if ([error, cause].some((item) => item?.name === 'AbortError' || /timeout|timed out/i.test(String(item?.message || '')))) {
      throw new Error('Solari usage request timed out.');
    }
    throw new Error('Solari usage request failed before receiving a response.');
  }
  return readSolariUsageResponse(response);
}

export async function getSolariUsageSessions(apiKey, sessionIds = []) {
  const uniqueIds = [...new Set((Array.isArray(sessionIds) ? sessionIds : [])
    .filter((sessionId) => typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 2048))];
  const limit = 25;
  const requestedIds = uniqueIds.slice(0, limit);
  if (!requestedIds.length) return { sessions: [], truncated: false };
  const client = await solariBrowser(apiKey);
  try {
    const sessions = [];
    for (let index = 0; index < requestedIds.length; index += 4) {
      const batch = await Promise.all(requestedIds.slice(index, index + 4).map(async (sessionId) => ({
        sessionId,
        usage: await fetchSolariUsage(client, sessionId),
      })));
      sessions.push(...batch);
    }
    return { sessions, truncated: uniqueIds.length > limit };
  } finally {
    await client.close();
  }
}

export async function createSolariEnvironment(orgId, userId, kind, label, apiKey, profileId = null) {
  const launchStartedAt = Date.now();
  const key = requireKey(apiKey);
  let handle;
  let providerId;
  let launchMs;
  if (kind === 'browser') {
    const profile = (await profileForOrg(orgId, profileId, key));
    const client = await solariBrowser(key);
    try {
      handle = await client.sessions.create({ stealth: true, recording: true, ...(profile ? { profileId: profile.provider_id } : {}) });
      launchMs = Date.now() - launchStartedAt;
      providerId = handle.id;
    } finally { await client.close(); }
  } else if (kind === 'sandbox') {
    const { SandboxClient } = await import('@solarisdk/sandbox');
    const client = new SandboxClient({ apiKey: key, baseUrl: gateway });
    handle = await client.create({ template: 'base' });
    launchMs = Date.now() - launchStartedAt;
    providerId = handle.id ?? handle.sandboxId ?? null;
  } else if (kind === 'desktop') {
    const { DesktopClient } = await import('@solarisdk/desktop');
    const client = new DesktopClient({ apiKey: key, baseUrl: gateway });
    handle = await client.create({ template: 'workstation', resolution: '1280x720', record: true });
    launchMs = Date.now() - launchStartedAt;
    providerId = handle.sessionId ?? handle.id ?? null;
  } else {
    throw new Error('Environment type must be browser, sandbox, or desktop.');
  }
  const environmentId = id('env');
  const displayLabel = String(label || `${kind} session`).slice(0, 100);
  (await run('INSERT INTO environments(id,org_id,kind,provider_id,profile_id,status,label,metadata,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', environmentId, orgId, kind, providerId, profileId, 'running', displayLabel, JSON.stringify({ expiresAt: handle.expiresAt || null, launchMs, ...(kind === 'desktop' && typeof handle.recordingUrl === 'string' ? { recordingUrl: handle.recordingUrl } : {}) }), userId, now()));
  return { id: environmentId, kind, providerId, profileId, status: 'running', label: displayLabel };
}

export function validateSolariBrowserSession(sessionId, session, baseUrl = browserGateway) {
  if (typeof sessionId !== 'string' || !sessionId || session?.id !== sessionId) {
    throw new Error('The prior Solari browser session returned an invalid identity.');
  }
  const sessionOrg = sessionId.split(':')[2];
  if (!sessionOrg || session?.org !== sessionOrg) {
    throw new Error('The prior Solari browser session returned an invalid identity.');
  }
  if (session?.status === 'released' || session?.status === 'expired') {
    const error = new Error('The prior Solari browser session has ended.');
    error.code = 'solari_session_ended';
    throw error;
  }
  if (session?.status !== 'active') {
    throw new Error('The prior Solari browser session could not be confirmed active.');
  }
  let base;
  let endpoint;
  try {
    base = new URL(baseUrl);
    endpoint = new URL(session.wsEndpoint);
  } catch {
    throw new Error('The prior Solari browser session returned an invalid endpoint.');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
    throw new Error('The configured Solari browser gateway URL is invalid.');
  }
  const expectedProtocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const expectedPath = `/ws/${encodeURIComponent(sessionId)}`;
  if (endpoint.protocol !== expectedProtocol || endpoint.hostname !== base.hostname || endpoint.port !== base.port || endpoint.pathname !== expectedPath || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('The prior Solari browser session returned an invalid endpoint.');
  }
  return endpoint.toString();
}

async function routePublicRequests(context) {
  await context.route('**/*', async (route) => {
    try {
      const requestUrl = new URL(route.request().url());
      if (!['http:', 'https:'].includes(requestUrl.protocol) || requestUrl.username || requestUrl.password) return await route.abort('blockedbyclient');
      // ponytail: DNS is checked before remote Chromium resolves again; pin provider egress when Solari exposes that control.
      await assertPublicHost(requestUrl.hostname);
      await route.continue();
    } catch { await route.abort('blockedbyclient'); }
  });
}

export function validatePublicBrowserTarget(value) {
  if (typeof value !== 'string') throw new Error('Only public HTTP or HTTPS URLs can be opened.');
  let target;
  try { target = new URL(value); } catch { throw new Error('Only public HTTP or HTTPS URLs can be opened.'); }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error('Only public HTTP or HTTPS URLs without embedded credentials can be opened.');
  return target;
}

async function navigatePublicPage(page, target) {
  const response = await page.goto(target.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (!response || !response.ok()) throw new Error(`Browser navigation failed${response ? ` (HTTP ${response.status()})` : ' without an HTTP response'}.`);
  return response.status();
}

async function previousBrowserSessionId(orgId, workflowId, stepIndex) {
  if (!Number.isInteger(stepIndex) || stepIndex < 0) return null;
  const previous = await get(`SELECT output FROM tool_runs
    WHERE org_id=? AND workflow_id=? AND tool='solari.browser.open' AND status='completed' AND step_index<?
    ORDER BY step_index DESC LIMIT 1`, orgId, workflowId, stepIndex);
  try {
    const sessionId = JSON.parse(previous?.output || '{}')?.sessionId;
    return typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 2048 ? sessionId : null;
  } catch { return null; }
}

async function reattachWorkflowBrowser(orgId, workflowId, sessionId, apiKey) {
  const runtimeKey = `${orgId}:${workflowId}`;
  const client = await solariBrowser(apiKey);
  let browser;
  let activeSessionConfirmed = false;
  try {
    const response = await client.request('GET', `/sessions/${encodeURIComponent(sessionId)}`);
    if (!response.ok) throw new Error(`Solari session lookup failed (HTTP ${response.status}).`);
    const session = await response.json();
    activeSessionConfirmed = session?.id === sessionId && session?.status === 'active' && session?.org === sessionId.split(':')[2];
    const wsEndpoint = validateSolariBrowserSession(sessionId, session);
    const { chromium } = await import('patchright-core');
    browser = await chromium.connect(wsEndpoint);
    const context = browser.contexts()[0] ?? await browser.newContext();
    await routePublicRequests(context);
    const page = context.pages()[0] ?? await context.newPage();
    const runtime = { client, browser, page, sessionId, launchMsPending: null, releaseSession: true };
    workflowBrowsers.set(runtimeKey, runtime);
    return runtime;
  } catch (error) {
    await browser?.close().catch(() => {});
    if (activeSessionConfirmed) await client.sessions.releaseAndWait(sessionId).catch(() => {});
    await client.close().catch(() => {});
    if (/^Solari session lookup failed|^The prior Solari browser session/.test(String(error?.message || ''))) throw error;
    throw new Error('The prior Solari browser session could not be reattached.');
  }
}

async function workflowBrowserRuntime(orgId, workflowId, stepIndex, apiKey) {
  const runtimeKey = `${orgId}:${workflowId}`;
  let runtime = workflowBrowsers.get(runtimeKey);
  if (runtime?.browser.isConnected()) return runtime;
  if (runtime) {
    workflowBrowsers.delete(runtimeKey);
    await runtime.client.close().catch(() => {});
  }
  const sessionId = await previousBrowserSessionId(orgId, workflowId, stepIndex);
  return sessionId ? reattachWorkflowBrowser(orgId, workflowId, sessionId, apiKey) : null;
}

export async function runSolariTool(orgId, tool, input, apiKey, profileId = null, workflowId = null, stepIndex = null) {
  const key = requireKey(apiKey);
  if (tool === 'solari.browser.open') {
    const target = validatePublicBrowserTarget(input.url);
    await assertPublicHost(target.hostname);
    const profile = (await profileForOrg(orgId, profileId, key));
    if (workflowId) {
      const runtimeKey = `${orgId}:${workflowId}`;
      let runtime;
      try { runtime = await workflowBrowserRuntime(orgId, workflowId, stepIndex, key); }
      catch (error) {
        if (error?.code !== 'solari_session_ended') throw error;
      }
      if (!runtime?.browser.isConnected()) {
        const client = await solariBrowser(key);
        let browser;
        const launchStartedAt = Date.now();
        try {
          browser = await client.launch({ stealth: true, recording: true, ...(profile ? { profileId: profile.provider_id } : {}) });
          const launchMs = Date.now() - launchStartedAt;
          const context = browser.contexts()[0];
          await routePublicRequests(context);
          const page = await context.newPage();
          runtime = { client, browser, page, sessionId: browser.id, launchMsPending: launchMs };
          workflowBrowsers.set(runtimeKey, runtime);
        } catch (error) {
          try { await browser?.close(); } finally { await client.close(); }
          throw error;
        }
      }
      const httpStatus = await navigatePublicPage(runtime.page, target);
      const launchMs = runtime.launchMsPending;
      runtime.launchMsPending = null;
      return { ok: true, httpStatus, url: runtime.page.url(), title: await runtime.page.title(), text: (await runtime.page.locator('body').innerText({ timeout: 5000 }).catch(() => '')).slice(0, 1600), sessionId: runtime.sessionId, ...(Number.isFinite(launchMs) ? { launchMs } : {}) };
    }
    const client = await solariBrowser(key);
    const launchStartedAt = Date.now();
    let browser;
    let launchMs;
    let output;
    try {
      browser = await client.launch({ stealth: true, recording: true, ...(profile ? { profileId: profile.provider_id } : {}) });
      launchMs = Date.now() - launchStartedAt;
      const context = browser.contexts()[0];
      await routePublicRequests(context);
      const page = await context.newPage();
      const httpStatus = await navigatePublicPage(page, target);
      output = { ok: true, httpStatus, url: page.url(), title: await page.title(), text: (await page.locator('body').innerText({ timeout: 5000 }).catch(() => '')).slice(0, 1600), sessionId: browser.id, launchMs };
    } finally {
      try { await browser?.close(); }
      finally { await client.close(); }
    }
    return output;
  }
  if (tool === 'solari.browser.interact') {
    const actions = validateBrowserActions(input?.actions);
    if (!workflowId) throw new Error('Browser interactions require an existing browser opened earlier in the same workflow.');
    const runtime = await workflowBrowserRuntime(orgId, workflowId, stepIndex, key);
    if (!runtime?.browser.isConnected()) throw new Error('This workflow has no connected browser session. Open a page earlier in the same task, then retry.');
    const assertions = [];
    for (const [index, action] of actions.entries()) {
      const timeout = action.timeoutMs ?? 3500;
      if (action.action === 'assertText') {
        await runtime.page.getByText(action.text, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'visible', timeout });
        assertions.push({ index: index + 1, text: action.text, visible: true });
        continue;
      }
      const locator = runtime.page.locator(action.selector);
      if (action.action === 'click') await locator.click({ timeout });
      else if (action.action === 'fill') await locator.fill(action.value, { timeout });
      else if (action.action === 'select') await locator.selectOption(action.value, { timeout });
      else if (action.action === 'press') await locator.press(action.key, { timeout });
      else await locator.waitFor({ state: action.state ?? 'visible', timeout });
    }
    const lastMutationIndex = actions.reduce((last, action, index) => ['click', 'fill', 'select', 'press'].includes(action.action) ? index + 1 : last, 0);
    return {
      ok: true,
      url: runtime.page.url(),
      title: await runtime.page.title(),
      text: (await runtime.page.locator('body').innerText({ timeout: 5000 }).catch(() => '')).slice(0, 2000),
      assertions,
      lastMutationIndex,
      sessionId: runtime.sessionId,
    };
  }
  if (tool === 'solari.sandbox.echo') {
    const { SandboxClient } = await import('@solarisdk/sandbox');
    const client = new SandboxClient({ apiKey: key, baseUrl: gateway });
    const launchStartedAt = Date.now();
    const sandbox = await client.create({ template: 'base' });
    const launchMs = Date.now() - launchStartedAt;
    try {
      const result = await sandbox.commands.run('echo', { args: [String(input.message || 'hello').slice(0, 500)] });
      return { ok: result.exitCode === 0, exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, sandboxId: sandbox.id ?? null, launchMs };
    } finally { await sandbox.kill(); }
  }
  if (tool === 'solari.desktop.exec') {
    const environmentId = String(input.environmentId || '');
    const command = String(input.command || '');
    const args = input.args;
    if (!/^[A-Za-z0-9._+-]{1,120}$/.test(command) || !Array.isArray(args) || args.length > 40 || args.some((arg) => typeof arg !== 'string' || arg.length > 1000 || arg.includes('\0'))) throw new Error('Desktop commands need a valid executable and up to 40 text arguments.');
    const env = (await get("SELECT provider_id FROM environments WHERE id=? AND org_id=? AND kind='desktop' AND status='running'", environmentId, orgId));
    if (!env?.provider_id) throw new Error('Choose a running desktop environment in this workspace.');
    const { DesktopClient } = await import('@solarisdk/desktop');
    const desktop = await new DesktopClient({ apiKey: key, baseUrl: gateway }).connect(env.provider_id);
    try {
      await desktop.connect();
      const result = await desktop.exec(command, { args, timeoutMs: 30000 });
      return { ok: result.exitCode === 0, exitCode: result.exitCode, stdout: String(result.stdout || '').slice(0, 4000), stderr: String(result.stderr || '').slice(0, 1000), environmentId };
    } finally { await desktop.close(); }
  }
  throw new Error(`Unsupported Solari tool: ${tool}`);
}

export function validateBrowserActions(actions) {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 12) throw new Error('Browser interactions need 1 to 12 actions.');
  const fields = {
    click: ['action', 'selector', 'timeoutMs'],
    fill: ['action', 'selector', 'value', 'timeoutMs'],
    select: ['action', 'selector', 'value', 'timeoutMs'],
    press: ['action', 'selector', 'key', 'timeoutMs'],
    wait: ['action', 'selector', 'state', 'timeoutMs'],
    assertText: ['action', 'text', 'timeoutMs'],
  };
  let budget = 0;
  const validated = actions.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !fields[item.action]) throw new Error('Each browser action must be click, fill, select, press, wait, or assertText.');
    if (Object.keys(item).some((key) => !fields[item.action].includes(key))) throw new Error('Browser action contains an unsupported field.');
    const action = { ...item };
    if (action.action !== 'assertText') {
      if (typeof action.selector !== 'string' || !action.selector.trim() || action.selector.length > 500 || action.selector.includes('\0')) throw new Error('Browser selectors must be non-empty text up to 500 characters.');
    }
    if (action.action === 'fill' || action.action === 'select') {
      if (typeof action.value !== 'string' || action.value.length > 1000 || action.value.includes('\0')) throw new Error('Browser input values must be text up to 1,000 characters.');
    }
    if (action.action === 'press' && (typeof action.key !== 'string' || !action.key.trim() || action.key.length > 60 || action.key.includes('\0'))) throw new Error('Browser keys must be non-empty text up to 60 characters.');
    if (action.action === 'wait' && action.state !== undefined && !['attached', 'detached', 'visible', 'hidden'].includes(action.state)) throw new Error('Browser wait state must be attached, detached, visible, or hidden.');
    if (action.action === 'assertText' && (typeof action.text !== 'string' || !action.text.trim() || action.text.length > 300 || action.text.includes('\0'))) throw new Error('Visible-text assertions need non-empty text up to 300 characters.');
    action.timeoutMs = action.timeoutMs ?? 3500;
    if (!Number.isInteger(action.timeoutMs) || action.timeoutMs < 100 || action.timeoutMs > 10000) throw new Error('Each browser action timeout must be from 100 to 10,000 milliseconds.');
    budget += action.timeoutMs;
    if (budget > 45000) throw new Error('Browser interaction timeout budget cannot exceed 45 seconds.');
    return action;
  });
  const lastMutationIndex = validated.reduce((last, action, index) => ['click', 'fill', 'select', 'press'].includes(action.action) ? index : last, -1);
  if (!validated.some((action, index) => action.action === 'assertText' && index > lastMutationIndex)) throw new Error('Include a visible-text assertion after the final browser change.');
  return validated;
}

export function verifySandboxEcho(input, output) {
  const expected = String(input?.message || 'hello').slice(0, 500);
  const stdout = String(output?.stdout ?? '');
  const observed = stdout.replace(/\r?\n$/, '');
  return { verified: output?.exitCode === 0 && observed === expected, evidence: { exitCode: output?.exitCode, stdout } };
}

export async function getWorkflowBrowserFrame(orgId, workflowId) {
  const runtime = workflowBrowsers.get(`${orgId}:${workflowId}`);
  if (!runtime?.browser.isConnected()) return null;
  return runtime.page.screenshot({ type: 'jpeg', quality: 65 });
}

export async function closeWorkflowBrowserSession(orgId, workflowId) {
  const runtimeKey = `${orgId}:${workflowId}`;
  const runtime = workflowBrowsers.get(runtimeKey);
  if (!runtime) return;
  workflowBrowsers.delete(runtimeKey);
  try { await runtime.browser.close(); }
  finally {
    try {
      if (runtime.releaseSession) await runtime.client.sessions.releaseAndWait(runtime.sessionId);
    } finally { await runtime.client.close(); }
  }
}

export async function getSolariReplayUrl(apiKey, providerId) {
  const client = await solariBrowser(apiKey);
  try { return await client.sessions.getReplayUrl(providerId); }
  finally { await client.close(); }
}

export async function getSolariDesktopStream(apiKey, providerId) {
  const { DesktopClient } = await import('@solarisdk/desktop');
  const desktop = await new DesktopClient({ apiKey: requireKey(apiKey), baseUrl: gateway }).connect(providerId);
  try {
    const { streamUrl } = await desktop.stream.start();
    return { streamUrl };
  }
  finally { await desktop.close(); }
}

export function isPrivateAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0);
  }
  if (version === 6) {
    const value = address.toLowerCase();
    if (value.startsWith('::ffff:')) {
      const mapped = value.slice(7);
      if (isIP(mapped) === 4) return isPrivateAddress(mapped);
    }
    return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') || /^fe[89ab]/.test(value) || value.startsWith('ff') || !/^2[0-9a-f]{3}:/.test(value) || value.startsWith('2001:db8:');
  }
  return true;
}

export async function assertPublicHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Private network targets are blocked.');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) throw new Error('Private network targets are blocked.');
}

export async function closeEnvironment(orgId, environmentId, apiKey) {
  const env = (await get('SELECT * FROM environments WHERE id=? AND org_id=?', environmentId, orgId));
  if (!env) throw new Error('Environment not found.');
  if (env.status === 'stopped') return env;
  if (!env.provider_id || !(apiKey || process.env.SOLARI_API_KEY)) {
    (await run("UPDATE environments SET status='stopped' WHERE id=? AND org_id=?", env.id, orgId));
    return { ...env, status: 'stopped' };
  }
  const key = requireKey(apiKey);
  if (env.kind === 'browser') {
    const client = await solariBrowser(key);
    await client.sessions.releaseAndWait(env.provider_id);
    await client.close();
  } else if (env.kind === 'desktop') {
    const { DesktopClient } = await import('@solarisdk/desktop');
    await new DesktopClient({ apiKey: key, baseUrl: gateway }).destroy(env.provider_id);
  } else {
    const { SandboxClient } = await import('@solarisdk/sandbox');
    const client = new SandboxClient({ apiKey: key, baseUrl: gateway });
    const handle = await client.connect(env.provider_id);
    await handle.kill();
  }
  (await run("UPDATE environments SET status='stopped' WHERE id=? AND org_id=?", env.id, orgId));
  return { ...env, status: 'stopped' };
}
