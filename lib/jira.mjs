import { get } from './db.mjs';
import { getSecret, replaceSecret } from './secrets.mjs';

const OAUTH = 'https://auth.atlassian.com';
const API = 'https://api.atlassian.com';
const refreshes = new Map();

function oauthConfig() {
  const clientId = process.env.ATLASSIAN_OAUTH_CLIENT_ID;
  const clientSecret = process.env.ATLASSIAN_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.ATLASSIAN_OAUTH_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) throw new Error('Set ATLASSIAN_OAUTH_CLIENT_ID, ATLASSIAN_OAUTH_CLIENT_SECRET, and ATLASSIAN_OAUTH_REDIRECT_URI on the server.');
  const redirect = new URL(redirectUri);
  if (redirect.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(redirect.hostname)) throw new Error('The Atlassian OAuth callback must use HTTPS outside localhost.');
  if (redirect.pathname !== '/oauth/jira/callback' || redirect.username || redirect.password || redirect.search || redirect.hash) throw new Error('Set the Atlassian OAuth callback URL to /oauth/jira/callback.');
  return { clientId, clientSecret, redirectUri: redirect.toString() };
}

export function jiraAuthorizationUrl(state) {
  const { clientId, redirectUri } = oauthConfig();
  const url = new URL('/authorize', OAUTH);
  url.searchParams.set('audience', 'api.atlassian.com');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('scope', 'read:jira-work write:jira-work offline_access');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

async function tokenRequest(payload) {
  const { clientId, clientSecret } = oauthConfig();
  const response = await fetch(`${OAUTH}/oauth/token`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ ...payload, client_id: clientId, client_secret: clientSecret }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.access_token !== 'string' || typeof result?.refresh_token !== 'string') throw new Error(`Atlassian OAuth token request failed (${response.status}).`);
  return { accessToken: result.access_token, refreshToken: result.refresh_token, expiresAt: Date.now() + Math.max(1, Number(result.expires_in) || 3600) * 1000 };
}

export async function exchangeJiraAuthorizationCode(code) {
  const { redirectUri } = oauthConfig();
  const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  const response = await fetch(`${API}/oauth/token/accessible-resources`, {
    redirect: 'error', signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json' },
  });
  const resources = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(resources)) throw new Error(`Could not list Jira sites granted to this connection (${response.status}).`);
  const sites = resources.filter((site) => typeof site.id === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(site.id)
    && site.scopes?.includes('read:jira-work') && site.scopes?.includes('write:jira-work')
    && typeof site.url === 'string' && /^https:\/\/[a-z0-9][a-z0-9-]*\.atlassian\.net\/?$/i.test(site.url))
    .map((site) => ({ id: site.id, name: String(site.name || 'Jira site').slice(0, 100), url: site.url }));
  if (!sites.length) throw new Error('No Jira Cloud site has both read:jira-work and write:jira-work access.');
  return { tokens, sites };
}

async function connectionConfig(orgId) {
  const row = (await get('SELECT config FROM integrations WHERE org_id=? AND provider=?', orgId, 'jira'));
  if (!row) throw new Error('Connect Jira Cloud in workspace Settings before using Jira tools.');
  try { return JSON.parse(row.config || '{}'); } catch { throw new Error('Jira connection settings are invalid. Reconnect Jira Cloud.'); }
}

async function storedTokens(orgId) {
  const value = (await getSecret(orgId, 'jira'));
  if (!value) throw new Error('Connect Jira Cloud in workspace Settings before using Jira tools.');
  try {
    const tokens = JSON.parse(value);
    if (typeof tokens.accessToken === 'string' && typeof tokens.refreshToken === 'string' && Number.isFinite(tokens.expiresAt)) return tokens;
  } catch { /* An old API-token connection must be replaced with OAuth. */ }
  throw new Error('This Jira connection must be replaced with Atlassian OAuth. Reconnect Jira Cloud in Settings.');
}

async function validTokens(orgId) {
  const tokens = (await storedTokens(orgId));
  if (tokens.expiresAt > Date.now() + 60000) return tokens;
  if (refreshes.has(orgId)) return refreshes.get(orgId);
  const refreshing = (async () => {
    const next = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
    (await replaceSecret(orgId, 'jira', JSON.stringify(next)));
    return next;
  })();
  refreshes.set(orgId, refreshing);
  try { return await refreshing; }
  finally { refreshes.delete(orgId); }
}

export async function jiraSites(orgId) {
  return (await connectionConfig(orgId)).sites || [];
}

async function requireSite(orgId, cloudId) {
  const site = (await jiraSites(orgId)).find((item) => item.id === cloudId);
  if (!site) throw new Error('Choose a Jira site authorized for this workspace.');
  return site;
}

async function jiraRequest(orgId, cloudId, method, path, body) {
  (await requireSite(orgId, cloudId));
  const tokens = await validTokens(orgId);
  const response = await fetch(`${API}/ex/jira/${encodeURIComponent(cloudId)}${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

function requireSuccess(result) {
  if (result.status >= 200 && result.status < 300) return result.data;
  const details = [...(result.data?.errorMessages || []), ...Object.values(result.data?.errors || {})].filter((item) => typeof item === 'string').join(' ').slice(0, 300);
  throw new Error(`Jira request failed (${result.status})${details ? `: ${details}` : '.'}`);
}

export async function listJiraProjects(orgId, cloudId) {
  const result = requireSuccess(await jiraRequest(orgId, cloudId, 'GET', '/rest/api/3/project/search?maxResults=100'));
  return (Array.isArray(result?.values) ? result.values : []).map((project) => ({ key: project.key, name: project.name })).filter((project) => typeof project.key === 'string' && typeof project.name === 'string');
}

export async function validateJiraProject(orgId, cloudId, projectKey) {
  const result = await jiraRequest(orgId, cloudId, 'GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}`);
  if (result.status === 404) return null;
  const project = requireSuccess(result);
  return project?.key === projectKey ? { key: project.key, name: project.name } : null;
}

export async function createJiraIssue(orgId, { title, description }) {
  const config = (await connectionConfig(orgId));
  if (!config.cloudId || !config.projectKey) throw new Error('Choose a Jira project in workspace Settings before using Jira tools.');
  const issue = requireSuccess(await jiraRequest(orgId, config.cloudId, 'POST', '/rest/api/3/issue', {
    fields: {
      project: { key: config.projectKey }, summary: title, issuetype: { name: config.issueType || 'Task' },
      description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: description }] }] },
    },
  }));
  if (typeof issue?.key !== 'string' || !/^[A-Z][A-Z0-9_]*-\d+$/.test(issue.key)) throw new Error('Jira created an issue but returned an invalid issue key.');
  return { ok: true, issueId: issue.key, issueKey: issue.key, projectKey: config.projectKey };
}

async function issuePath(orgId, issueKey) {
  const config = (await connectionConfig(orgId));
  const prefix = `${config.projectKey}-`;
  if (!config.cloudId || !config.projectKey) throw new Error('Choose a Jira project in workspace Settings before using Jira tools.');
  if (!issueKey.startsWith(prefix) || !/^\d+$/.test(issueKey.slice(prefix.length))) throw new Error('Jira tools can only access issues in the configured project.');
  return { cloudId: config.cloudId, path: `/rest/api/3/issue/${encodeURIComponent(issueKey)}` };
}

export async function deleteJiraIssue(orgId, issueKey) {
  const target = (await issuePath(orgId, issueKey));
  requireSuccess(await jiraRequest(orgId, target.cloudId, 'DELETE', target.path));
  return { ok: true, deletedId: issueKey };
}

export async function jiraIssueExists(orgId, issueKey) {
  const target = (await issuePath(orgId, issueKey));
  const result = await jiraRequest(orgId, target.cloudId, 'GET', `${target.path}?fields=summary,project`);
  if (result.status === 404) return false;
  requireSuccess(result);
  return result.data?.key === issueKey;
}

export async function jiraIssueCreatedAfter(orgId, issueKey, startedAt) {
  const startedAtMs = Date.parse(startedAt || '');
  if (!Number.isFinite(startedAtMs)) return null;
  const target = (await issuePath(orgId, issueKey));
  const result = await jiraRequest(orgId, target.cloudId, 'GET', `${target.path}?fields=created,project`);
  if (result.status === 404) return null;
  const issue = requireSuccess(result);
  const createdAt = issue?.fields?.created;
  const createdAtMs = Date.parse(createdAt || '');
  const projectKey = issue?.fields?.project?.key;
  if (issue?.key !== issueKey || projectKey !== (await connectionConfig(orgId)).projectKey || !Number.isFinite(createdAtMs)) return null;
  return { createdAt, createdDuringWorkflow: createdAtMs >= startedAtMs };
}
