import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('production requires PostgreSQL configuration', () => {
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    "await import('./lib/db.mjs')",
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: '',
      DATABASE_FILE: '/tmp/crewos-production-db-config-test.sqlite',
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL is required in production/);
});
