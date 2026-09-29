export class CrewOSError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'CrewOSError';
    this.status = status;
    this.code = code;
  }
}

export class CrewOSClient {
  constructor({ baseUrl = process.env.CREWOS_URL || 'http://127.0.0.1:4173', fetchImpl = fetch } = {}) {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('CrewOS URL must use HTTP or HTTPS.');
    this.baseUrl = url.toString().replace(/\/$/, '');
    this.origin = url.origin;
    this.fetch = fetchImpl;
    this.cookies = new Map();
    this.authProvider = null;
  }

  get cookie() {
    return [...this.cookies].filter(([, cookie]) => !cookie.secure || this.origin.startsWith('https:')).map(([name, cookie]) => `${name}=${cookie.value}`).join('; ');
  }

  rememberCookies(headers) {
    const cookies = headers.getSetCookie?.() || [headers.get('set-cookie')].filter(Boolean);
    for (const cookie of cookies) {
      const [pair, ...attributes] = cookie.split(';');
      const separator = pair.indexOf('=');
      if (separator < 1) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const maxAge = attributes.map((attribute) => /^\s*max-age=(-?\d+)/i.exec(attribute)?.[1]).find(Boolean);
      const expires = attributes.map((attribute) => /^\s*expires=(.+)/i.exec(attribute)?.[1]).find(Boolean);
      if (maxAge !== undefined && Number(maxAge) <= 0 || expires && Date.parse(expires) <= Date.now()) this.cookies.delete(name);
      else this.cookies.set(name, { value, secure: attributes.some((attribute) => /^\s*secure\s*$/i.test(attribute)) });
    }
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await this.fetch(new URL(path, `${this.baseUrl}/`), {
      method,
      headers: { origin: this.origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    this.rememberCookies(response.headers);
    const data = response.status === 204 ? null : response.headers.get('content-type')?.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);
    if (!response.ok) throw new CrewOSError(data?.message || `Request failed (${response.status}).`, response.status, data?.code);
    return data;
  }

  async login({ email, password }) {
    const config = await this.request('/api/config');
    this.authProvider = config?.authProvider || 'local';
    if (this.authProvider === 'neon') await this.request('/api/auth/neon/sign-in/email', { method: 'POST', body: { email, password } });
    const result = await this.request('/api/auth/login', { method: 'POST', body: this.authProvider === 'neon' ? { email } : { email, password } });
    if (!this.cookies.has('crewos_session')) throw new CrewOSError('Login succeeded but the session cookie was not returned.', 500, 'missing_session');
    return result;
  }

  me() { return this.request('/api/auth/me'); }
  async logout() {
    let error;
    if (this.authProvider === 'neon') {
      try { await this.request('/api/auth/neon/sign-out', { method: 'POST', body: {} }); }
      catch (failure) { error = failure; }
    }
    try { await this.request('/api/auth/logout', { method: 'POST', body: {} }); }
    catch (failure) { error ||= failure; }
    this.cookies.clear();
    this.authProvider = null;
    if (error) throw error;
  }
  employees() { return this.request('/api/employees'); }
  createEmployee(employee) { return this.request('/api/employees', { method: 'POST', body: employee }); }
  workflows() { return this.request('/api/workflows'); }
  createWorkflow({ employeeId, goal }) { return this.request('/api/workflows', { method: 'POST', body: { employeeId, goal } }); }
  workflow(id) { return this.request(`/api/workflows/${encodeURIComponent(id)}`); }
  simulations() { return this.request('/api/simulations'); }
  runSimulation(id, { employeeId }) { return this.request(`/api/simulations/${encodeURIComponent(id)}/run`, { method: 'POST', body: { employeeId } }); }
  refunds() { return this.request('/api/refunds'); }
}
