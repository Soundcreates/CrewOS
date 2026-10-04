import { isAdmin, isManager } from './format.js';

export async function api(path, options = {}) {
  const config = { credentials: 'same-origin', ...options, headers: { ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) } };
  const response = await fetch(path, config);
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || 'Request failed (' + response.status + ').');
  return data;
}

export async function neonAuth(path, { method = 'POST', body } = {}) {
  const response = await fetch('/api/auth/neon/' + path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  const error = data?.error;
  if (!response.ok || error) {
    const code = data?.code || data?.errorCode || error?.code || error?.errorCode;
    const message = data?.message || data?.error_description || error?.message || (typeof error === 'string' ? error : '');
    const knownMessages = {
      INVALID_EMAIL_OR_PASSWORD: 'Email or password is incorrect.',
      EMAIL_NOT_VERIFIED: 'Verify this email address before signing in.',
      INVALID_ORIGIN: 'Neon Auth rejected this app origin. Enable localhost access for the Neon Auth branch, or add this local origin to its trusted origins.',
      ORIGIN_NOT_ALLOWED: 'Neon Auth rejected this app origin. Enable localhost access for the Neon Auth branch, or add this local origin to its trusted origins.',
      EMAIL_ALREADY_EXISTS: 'An account with this email already exists. Switch to Sign in.',
    };
    const detail = (code && knownMessages[String(code).toUpperCase()]) || message || (code ? `Neon Auth rejected the request (${code}).` : `Neon Auth rejected the request (${response.status}).`);
    const requestId = response.headers.get('x-request-id');
    throw new Error(requestId ? `${detail} Reference: ${requestId}` : detail);
  }
  return data?.data ?? data;
}

export async function loadRouteData(route, session) {
  const base = route.split('/')[0];
  if (route.startsWith('employee/')) return api('/api/employees/' + encodeURIComponent(route.split('/')[1]));
  if (route.startsWith('meeting/')) { const [meeting, employees] = await Promise.all([api('/api/meetings/' + encodeURIComponent(route.split('/')[1])), api('/api/employees')]); return { ...meeting, employees }; }
  switch (base) {
    case 'overview': { const [overview, employees, office, issues] = await Promise.all([api('/api/overview'), api('/api/employees'), api('/api/office'), api('/api/issues')]); return { overview, employees, office, issues }; }
    case 'employees': return api('/api/employees');
    case 'tasks': { const [workflows, employees] = await Promise.all([api('/api/workflows'), api('/api/employees')]); return { workflows, employees }; }
    case 'probation': { const [simulations, employees] = await Promise.all([api('/api/simulations'), api('/api/employees')]); const histories = await Promise.all(simulations.map((item) => api('/api/simulations/' + encodeURIComponent(item.id) + '/runs').catch(() => []))); return { simulations, employees, runs: histories.flat().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) }; }
    case 'memory': { const [documents, memories] = await Promise.all([api('/api/documents'), api('/api/memories')]); return { documents, memories }; }
    case 'coworkers': { const [people, messages, relationships] = await Promise.all([api('/api/coworkers'), api('/api/messages'), api('/api/coworker-relationships')]); return { people, messages, relationships }; }
    case 'meetings': return api('/api/meetings');
    case 'office': { const [office, environments, profiles] = await Promise.all([api('/api/office'), api('/api/environments'), isManager(session) ? api('/api/solari/profiles').catch(() => []) : Promise.resolve([])]); return { office, environments, profiles }; }
    case 'reports': { const [analytics, events, billing] = await Promise.all([api('/api/analytics'), api('/api/events?limit=80'), isManager(session) ? api('/api/analytics/solari-provider-usage').catch((error) => ({ available: false, message: error.message })) : Promise.resolve(null)]); return { analytics, events, billing }; }
    case 'settings': { const [organization, members, policies, integrations, mcp] = await Promise.all([api('/api/org'), api('/api/members'), api('/api/policies'), api('/api/integrations'), isAdmin(session) ? api('/api/mcp-connections') : Promise.resolve([])]); return { organization, members, policies, integrations, mcp }; }
    default: return null;
  }
}
