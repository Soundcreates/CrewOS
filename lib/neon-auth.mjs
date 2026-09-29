export const APP_SESSION_COOKIE = 'crewos_session';

export function validateNeonAuthBaseUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('NEON_AUTH_BASE_URL must be a valid Neon Auth endpoint URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.replace(/\/+$/, '').endsWith('/auth')) {
    throw new Error('NEON_AUTH_BASE_URL must be an HTTPS Neon Auth endpoint ending in /auth.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}

export function validateNeonBranchPair(databaseUrl, authBaseUrl) {
  const database = new URL(databaseUrl);
  const auth = validateNeonAuthBaseUrl(authBaseUrl);
  const neonDatabase = database.hostname.endsWith('.neon.tech') && !database.hostname.includes('.neonauth.');
  const neonAuth = auth.hostname.includes('.neonauth.');
  if (!neonDatabase && !neonAuth) return auth;

  const databaseHost = database.hostname.replace(/-pooler(?=\.)/, '');
  const authHost = auth.hostname.replace('.neonauth.', '.');
  const databaseName = database.pathname.replace(/^\/+|\/+$/g, '');
  const authDatabaseName = auth.pathname.slice(0, -'/auth'.length).replace(/^\/+|\/+$/g, '');
  if (!neonDatabase || !neonAuth || databaseHost !== authHost || databaseName !== authDatabaseName) {
    throw new Error('DATABASE_URL and NEON_AUTH_BASE_URL must point to the same Neon branch and database.');
  }
  return auth;
}

export function neonAuthEndpoint(baseUrl, route, search = '') {
  const url = validateNeonAuthBaseUrl(baseUrl);
  const parts = String(route || '').split('/').filter(Boolean);
  if (parts.some((part) => !/^[A-Za-z0-9._~-]+$/.test(part) || part === '.' || part === '..')) {
    throw new Error('Invalid Neon Auth route.');
  }
  url.pathname += parts.length ? `/${parts.join('/')}` : '';
  url.search = search;
  return url;
}

export function parseNeonAuthSession(value) {
  const data = value?.data ?? value;
  const user = data?.user;
  if (!user || typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email) return null;
  return {
    user: {
      id: user.id,
      email: user.email,
      name: typeof user.name === 'string' ? user.name : '',
      emailVerified: user.emailVerified === true,
    },
    session: data.session ?? null,
  };
}

export function rewriteNeonAuthCookie(cookie) {
  return `${cookie.replace(/;\s*(?:domain|path)=[^;]*/ig, '')}; Path=/`;
}

export function stripApplicationSessionCookie(cookieHeader = '') {
  return cookieHeader.split(';').map((pair) => pair.trim()).filter((pair) => {
    const separator = pair.indexOf('=');
    return separator > 0 && pair.slice(0, separator).trim() !== APP_SESSION_COOKIE;
  }).join('; ');
}
