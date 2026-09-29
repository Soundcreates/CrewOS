import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateBrowserActions, validatePublicBrowserTarget, validateSolariBrowserSession } from '../lib/solari.mjs';

const sessionId = 'pool-fast-1:11111111-2222-3333-4444-555555555555:org_test:1752652800000.YWJjZGVmZ2hpamts';
const session = {
  id: sessionId,
  status: 'active',
  org: 'org_test',
  wsEndpoint: `wss://api.getsolari.com/ws/${encodeURIComponent(sessionId)}`,
};

test('validates an active Solari browser session against the configured gateway', () => {
  assert.equal(validateSolariBrowserSession(sessionId, session), session.wsEndpoint);
  const localSession = { ...session, wsEndpoint: `ws://localhost:4321/ws/${encodeURIComponent(sessionId)}` };
  assert.equal(validateSolariBrowserSession(sessionId, localSession, 'http://localhost:4321'), localSession.wsEndpoint);
});

test('rejects inactive, mismatched, or unsafe Solari session endpoints', () => {
  for (const invalid of [
    { ...session, id: 'another-session' },
    { ...session, org: 'org_else' },
    { ...session, status: 'released' },
    { ...session, wsEndpoint: session.wsEndpoint.replace('wss:', 'ws:') },
    { ...session, wsEndpoint: session.wsEndpoint.replace('api.getsolari.com', 'attacker.example') },
    { ...session, wsEndpoint: session.wsEndpoint.replace('/ws/', '/cdp/') },
    { ...session, wsEndpoint: `${session.wsEndpoint}?token=leak` },
    { ...session, wsEndpoint: `${session.wsEndpoint}#fragment` },
    { ...session, wsEndpoint: session.wsEndpoint.replace('wss://', 'wss://user@') },
  ]) {
    assert.throws(() => validateSolariBrowserSession(sessionId, invalid));
  }
  assert.throws(
    () => validateSolariBrowserSession(sessionId, { ...session, status: 'unknown' }),
    /could not be confirmed active/,
  );
  assert.throws(
    () => validateSolariBrowserSession(sessionId, { ...session, status: 'released' }),
    (error) => error.code === 'solari_session_ended',
  );
});

test('requires browser text verification after the final mutation', () => {
  assert.throws(() => validateBrowserActions([
    { action: 'assertText', text: 'Saved' },
    { action: 'click', selector: 'button[type="submit"]' },
  ]), /after the final browser change/);
  assert.equal(validateBrowserActions([
    { action: 'click', selector: 'button[type="submit"]' },
    { action: 'assertText', text: 'Saved' },
  ]).length, 2);
});

test('accepts only credential-free HTTP browser targets', () => {
  assert.equal(validatePublicBrowserTarget('https://example.com/path').hostname, 'example.com');
  assert.throws(() => validatePublicBrowserTarget('file:///etc/passwd'), /HTTP or HTTPS/);
  assert.throws(() => validatePublicBrowserTarget('https://user:password@example.com'), /without embedded credentials/);
});
