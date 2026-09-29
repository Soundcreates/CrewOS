import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { get, id, now, run } from './db.mjs';

let cachedKey;
function vaultKey() {
  if (!process.env.APP_MASTER_KEY || process.env.APP_MASTER_KEY.length < 24) throw new Error('Set APP_MASTER_KEY (at least 24 characters) before storing integration secrets.');
  return cachedKey ??= scryptSync(process.env.APP_MASTER_KEY, 'crewos-integration-vault-v1', 32);
}

export function encryptSecret(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', vaultKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function decryptSecret(value) {
  const payload = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', vaultKey(), payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
}

export async function getSecret(orgId, provider) {
  const row = (await get('SELECT secret_ciphertext FROM integrations WHERE org_id=? AND provider=?', orgId, provider));
  if (row?.secret_ciphertext) return decryptSecret(row.secret_ciphertext);
  return provider === 'solari' ? process.env.SOLARI_API_KEY : provider === 'openai' ? process.env.OPENAI_API_KEY : null;
}

export async function storeSecret(orgId, userId, provider, secret, config = {}) {
  if (!['solari', 'openai', 'jira'].includes(provider)) throw new Error('Unsupported integration.');
  if (typeof secret !== 'string' || secret.length < 12 || secret.length > 4096) throw new Error('Integration key must be between 12 and 4096 characters.');
  const ciphertext = encryptSecret(secret);
  const label = provider === 'solari' ? 'Solari' : provider === 'jira' ? 'Jira Cloud' : 'OpenAI';
  const timestamp = now();
  return get('INSERT INTO integrations(id,org_id,provider,display_name,secret_ciphertext,config,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(org_id,provider) DO UPDATE SET secret_ciphertext=excluded.secret_ciphertext,config=excluded.config,status=excluded.status,updated_at=excluded.updated_at RETURNING id,provider,display_name,status,config,updated_at', id('int'), orgId, provider, label, ciphertext, JSON.stringify(config), 'connected', timestamp, timestamp);
}

export async function replaceSecret(orgId, provider, secret) {
  const ciphertext = encryptSecret(secret);
  const result = (await run('UPDATE integrations SET secret_ciphertext=?,updated_at=? WHERE org_id=? AND provider=?', ciphertext, now(), orgId, provider));
  if (!result.changes) throw new Error('Integration is not connected.');
}

export async function removeSecret(orgId, provider) {
  (await run('DELETE FROM integrations WHERE org_id=? AND provider=?', orgId, provider));
}
