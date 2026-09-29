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
    this.fetch = fetchImpl;
    this.cookie = '';
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await this.fetch(new URL(path, `${this.baseUrl}/`), {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const cookies = response.headers.getSetCookie?.() || [response.headers.get('set-cookie')].filter(Boolean);
    const sessionCookie = cookies.map((value) => value.split(';', 1)[0]).find((value) => value.startsWith('crewos_session='));
    if (sessionCookie) this.cookie = sessionCookie;
    const data = response.status === 204 ? null : response.headers.get('content-type')?.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);
    if (!response.ok) throw new CrewOSError(data?.message || `Request failed (${response.status}).`, response.status, data?.code);
    return data;
  }

  async login({ email, password }) {
    const result = await this.request('/api/auth/login', { method: 'POST', body: { email, password } });
    if (!this.cookie) throw new CrewOSError('Login succeeded but the session cookie was not returned.', 500, 'missing_session');
    return result;
  }

  me() { return this.request('/api/auth/me'); }
  logout() { return this.request('/api/auth/logout', { method: 'POST', body: {} }); }
  employees() { return this.request('/api/employees'); }
  createEmployee(employee) { return this.request('/api/employees', { method: 'POST', body: employee }); }
  workflows() { return this.request('/api/workflows'); }
  createWorkflow({ employeeId, goal }) { return this.request('/api/workflows', { method: 'POST', body: { employeeId, goal } }); }
  workflow(id) { return this.request(`/api/workflows/${encodeURIComponent(id)}`); }
  simulations() { return this.request('/api/simulations'); }
  runSimulation(id, { employeeId }) { return this.request(`/api/simulations/${encodeURIComponent(id)}/run`, { method: 'POST', body: { employeeId } }); }
  refunds() { return this.request('/api/refunds'); }
}
