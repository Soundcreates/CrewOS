import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';

const directory = mkdtempSync(join(tmpdir(), 'crewos-auth-api-'));
const envKeys = ['NODE_ENV', 'DATABASE_URL', 'DATABASE_FILE', 'NEON_AUTH_BASE_URL', 'APP_ORIGIN'];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.DATABASE_FILE = join(directory, 'auth-flow.sqlite');
process.env.NEON_AUTH_BASE_URL = '';
process.env.APP_ORIGIN = 'http://127.0.0.1:4173';

const { handleHttpRequest } = await import('../server.mjs');
const { closeDatabase } = await import('../lib/db.mjs');

after(async () => {
  await closeDatabase();
  rmSync(directory, { recursive: true, force: true });
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function mockResponse() {
  const headers = new Map();
  return {
    headersSent: false,
    statusCode: 0,
    body: '',
    setHeader(name, value) { headers.set(String(name).toLowerCase(), value); },
    getHeader(name) { return headers.get(String(name).toLowerCase()); },
    writeHead(status, values = {}) {
      this.statusCode = status;
      for (const [name, value] of Object.entries(values)) this.setHeader(name, value);
      this.headersSent = true;
      return this;
    },
    end(body = '') { this.body = String(body); this.headersSent = true; },
    destroy() { this.destroyed = true; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}

async function request(method, path, { body, cookie } = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const req = Readable.from(payload ? [payload] : []);
  req.method = method;
  req.url = path;
  req.headers = {
    host: '127.0.0.1:4173',
    ...(method !== 'GET' ? { origin: process.env.APP_ORIGIN } : {}),
    ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
    ...(cookie ? { cookie } : {}),
  };
  req.socket = { encrypted: false, remoteAddress: '127.0.0.1' };
  const res = mockResponse();
  await handleHttpRequest(req, res);
  return res;
}

function sessionCookie(response) {
  const cookies = response.getHeader('set-cookie');
  const cookie = (Array.isArray(cookies) ? cookies : [cookies]).find((value) => value?.startsWith('crewos_session='));
  assert.ok(cookie, 'expected an app session cookie');
  return cookie.split(';', 1)[0];
}

test('signup, invitation roles, EmployeeSpec creation, and protected API access work end to end', async () => {
  const ownerSignup = await request('POST', '/api/auth/signup', {
    body: { name: 'Workspace Owner', email: 'owner@example.test', password: 'owner-password-123', organization: 'Auth Flow Test' },
  });
  assert.equal(ownerSignup.statusCode, 201);
  const ownerCookie = sessionCookie(ownerSignup);
  assert.equal((await request('GET', '/api/auth/me', { cookie: ownerCookie })).json().organization.role, 'owner');

  const inviteManager = await request('POST', '/api/members/invite', {
    cookie: ownerCookie,
    body: { email: 'manager@example.test', role: 'manager' },
  });
  assert.equal(inviteManager.statusCode, 201);
  const managerToken = new URL(inviteManager.json().inviteUrl).searchParams.get('invite');
  const managerJoin = await request('POST', '/api/invitations/accept', {
    body: { token: managerToken, name: 'Workspace Manager', password: 'manager-password-123' },
  });
  assert.equal(managerJoin.statusCode, 200);
  const managerCookie = sessionCookie(managerJoin);
  assert.equal((await request('GET', '/api/auth/me', { cookie: managerCookie })).json().organization.role, 'manager');

  const employee = await request('POST', '/api/employees', {
    cookie: managerCookie,
    body: {
      name: 'Support Agent', title: 'Customer Support', department: 'Support',
      mission: 'Resolve customer requests with clear evidence.',
      responsibilities: ['Review requests and document outcomes.'],
      capabilities: [{ name: 'Triage', description: 'Categorize incoming requests.' }],
      successMetrics: [{ name: 'Resolution rate', target: 95 }],
      tools: [], policies: [], coworkers: [],
      evaluationPolicy: 'Pass probation simulations at the configured threshold.',
    },
  });
  assert.equal(employee.statusCode, 201);
  assert.equal(employee.json().state, 'draft');
  assert.equal(employee.json().spec.version, 1);
  assert.deepEqual(employee.json().spec.tools, []);
  assert.equal((await request('GET', '/api/office', { cookie: managerCookie })).statusCode, 200);

  const inviteMember = await request('POST', '/api/members/invite', {
    cookie: ownerCookie,
    body: { email: 'member@example.test', role: 'member' },
  });
  const memberToken = new URL(inviteMember.json().inviteUrl).searchParams.get('invite');
  const memberJoin = await request('POST', '/api/invitations/accept', {
    body: { token: memberToken, name: 'Workspace Member', password: 'member-password-123' },
  });
  const memberCookie = sessionCookie(memberJoin);
  assert.equal((await request('GET', '/api/auth/me', { cookie: memberCookie })).json().organization.role, 'member');

  const forbidden = await request('POST', '/api/employees', {
    cookie: memberCookie,
    body: { name: 'Blocked Agent', title: 'Support' },
  });
  assert.equal(forbidden.statusCode, 403);
  assert.match(forbidden.json().message, /manager access/);

  await request('POST', '/api/auth/logout', { cookie: managerCookie, body: {} });
  assert.equal((await request('GET', '/api/members', { cookie: managerCookie })).statusCode, 401);
});
