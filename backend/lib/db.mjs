import { pilotSchema, pilotColumns } from './pilot-schema.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { validateNeonBranchPair } from './neon-auth.mjs';
import { postgresSql, sqliteSql } from './sql-dialect.mjs';

const databaseUrl = process.env.DATABASE_URL?.trim();
export const neonAuthBaseUrl = process.env.NEON_AUTH_BASE_URL?.trim() || '';
const filename = resolve(process.env.DATABASE_FILE || './data/crewos.sqlite');
export const databaseFile = filename;
if (process.env.NODE_ENV === 'production' && !databaseUrl) {
  throw new Error('DATABASE_URL is required in production; SQLite is for local development.');
}
if (neonAuthBaseUrl && !databaseUrl) throw new Error('NEON_AUTH_BASE_URL requires DATABASE_URL so auth and app data use the same Neon project.');
if (databaseUrl && !neonAuthBaseUrl) {
  const message = process.env.NODE_ENV === 'production'
    ? 'NEON_AUTH_BASE_URL is required in production; configure Managed Better Auth on the Neon branch.'
    : 'NEON_AUTH_BASE_URL is required when DATABASE_URL is set; configure Neon Auth for the same branch.';
  throw new Error(message);
}
if (databaseUrl && neonAuthBaseUrl) validateNeonBranchPair(databaseUrl, neonAuthBaseUrl);
if (!databaseUrl) mkdirSync(dirname(filename), { recursive: true });
export const db = databaseUrl ? null : new DatabaseSync(filename);
if (db) db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
export const postgresPool = databaseUrl ? new pg.Pool({
  connectionString: databaseUrl,
  max: Math.max(1, Math.min(32, Math.trunc(Number(process.env.DATABASE_POOL_MAX) || 10))),
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
}) : null;
export const databaseDialect = databaseUrl ? 'postgres' : 'sqlite';
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
const postgresTransactions = new AsyncLocalStorage();
const transactionCallbacks = new AsyncLocalStorage();
const sqliteTransactions = new AsyncLocalStorage();
let sqliteQueue = Promise.resolve();

const schema = `
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','admin','manager','member')),
  created_at TEXT NOT NULL, PRIMARY KEY(org_id, user_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL, role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL, accepted_at TEXT, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS solari_profiles (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL, key_hash TEXT NOT NULL, name TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
  UNIQUE(org_id, provider_id)
);
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, title TEXT NOT NULL, department TEXT NOT NULL DEFAULT 'Operations',
  profile_id TEXT REFERENCES solari_profiles(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'draft', avatar TEXT NOT NULL DEFAULT '◉', x REAL NOT NULL DEFAULT 0.3, y REAL NOT NULL DEFAULT 0.5,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS employee_specs (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, data TEXT NOT NULL, provenance TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, UNIQUE(employee_id, version)
);
CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, tool TEXT NOT NULL, effect TEXT NOT NULL CHECK(effect IN ('ALLOW','REQUIRE_APPROVAL','DENY')),
  condition TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id), created_by TEXT NOT NULL REFERENCES users(id),
  goal TEXT NOT NULL, status TEXT NOT NULL, runtime_version TEXT NOT NULL DEFAULT 'legacy', plan TEXT NOT NULL DEFAULT '[]', step_index INTEGER NOT NULL DEFAULT 0,
  result TEXT, error TEXT, input_requests TEXT NOT NULL DEFAULT '{}', input_responses TEXT NOT NULL DEFAULT '{}',
  started_at TEXT, finished_at TEXT, worker_id TEXT, lease_expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL, employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS simulations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT NOT NULL, scenario TEXT NOT NULL, rubric TEXT NOT NULL,
  threshold REAL NOT NULL DEFAULT 0.8, version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS simulation_versions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  simulation_id TEXT NOT NULL REFERENCES simulations(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  name TEXT NOT NULL, description TEXT NOT NULL, scenario TEXT NOT NULL, rubric TEXT NOT NULL,
  threshold REAL NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
  UNIQUE(simulation_id,version)
);
CREATE TABLE IF NOT EXISTS simulation_runs (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  simulation_id TEXT NOT NULL REFERENCES simulations(id) ON DELETE CASCADE,
  suite_version INTEGER NOT NULL DEFAULT 1, suite_snapshot TEXT NOT NULL DEFAULT '{}',
  employee_id TEXT NOT NULL REFERENCES employees(id), spec_version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL, score REAL NOT NULL DEFAULT 0,
  passed INTEGER NOT NULL DEFAULT 0, evidence TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, finished_at TEXT
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL, confidence REAL NOT NULL DEFAULT 1,
  embedding TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  filename TEXT NOT NULL, mime_type TEXT NOT NULL, extracted_text TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coworkers (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE CASCADE, name TEXT NOT NULL, role TEXT NOT NULL,
  expertise TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL, agenda TEXT NOT NULL DEFAULT '[]', participant_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'scheduled', decisions TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL REFERENCES users(id),
  starts_at TEXT, meeting_worker_id TEXT, meeting_lease_expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meeting_briefs (
  id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE, brief TEXT NOT NULL,
  source_memory_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
  UNIQUE(meeting_id, employee_id)
);
CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings(id) ON DELETE SET NULL,
  from_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL, to_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  body TEXT NOT NULL, evidence_ids TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'manual',
  type TEXT NOT NULL DEFAULT 'message', delegation_goal TEXT, delegation_status TEXT NOT NULL DEFAULT '',
  workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS action_items (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings(id) ON DELETE SET NULL, employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
  title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, display_name TEXT NOT NULL, secret_ciphertext TEXT, config TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'disconnected', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(org_id, provider)
);
CREATE TABLE IF NOT EXISTS mcp_connections (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, endpoint TEXT NOT NULL, token_ciphertext TEXT, tools TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'connected', created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(org_id, name), UNIQUE(org_id, endpoint)
);
CREATE TABLE IF NOT EXISTS jira_oauth_states (
  state_hash TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  created_by_employee TEXT REFERENCES employees(id) ON DELETE SET NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS simulated_refunds (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL, amount NUMERIC NOT NULL CHECK(amount > 0), currency TEXT NOT NULL CHECK(length(currency)=3),
  status TEXT NOT NULL DEFAULT 'simulated', created_at TEXT NOT NULL, UNIQUE(workflow_id,step_index)
);
CREATE TABLE IF NOT EXISTS environments (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, provider_id TEXT, profile_id TEXT, status TEXT NOT NULL, label TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS office_layouts (
  org_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  layout TEXT NOT NULL DEFAULT '{"rooms":[],"desks":[]}', updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_runs (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL, step_index INTEGER, tool TEXT NOT NULL,
  input TEXT NOT NULL, output TEXT, duration_ms INTEGER, status TEXT NOT NULL DEFAULT 'started',
  attempt_count INTEGER NOT NULL DEFAULT 1, retry_at TEXT, created_at TEXT NOT NULL,
  UNIQUE(workflow_id,step_index)
);
CREATE TABLE IF NOT EXISTS provider_usage (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, operation TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_employees_org ON employees(org_id);
CREATE INDEX IF NOT EXISTS idx_workflows_org_status ON workflows(org_id, status);
CREATE INDEX IF NOT EXISTS idx_events_org_time ON events(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memories_org_employee ON memories(org_id, employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_simruns_org ON simulation_runs(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_org ON solari_profiles(org_id, name);
CREATE INDEX IF NOT EXISTS idx_provider_usage_org_time ON provider_usage(org_id, created_at DESC);
`;

function withSqliteQueue(operation) {
  if (sqliteTransactions.getStore()) return Promise.resolve().then(operation);
  const predecessor = sqliteQueue;
  let release;
  sqliteQueue = new Promise((resolveQueue) => { release = resolveQueue; });
  return predecessor.then(operation).finally(release);
}

const migratedColumns = [
  ['employees', 'profile_id', 'TEXT'],
  ['solari_profiles', 'key_hash', "TEXT NOT NULL DEFAULT ''"],
  ['meeting_briefs', 'source_memory_ids', "TEXT NOT NULL DEFAULT '[]'"],
  ['agent_messages', 'kind', "TEXT NOT NULL DEFAULT 'manual'"],
  ['action_items', 'workflow_id', 'TEXT REFERENCES workflows(id) ON DELETE SET NULL'],
  ['workflows', 'worker_id', 'TEXT'],
  ['workflows', 'lease_expires_at', 'TEXT'],
  ['simulations', 'version', 'INTEGER NOT NULL DEFAULT 1'],
  ['simulation_runs', 'suite_version', 'INTEGER NOT NULL DEFAULT 1'],
  ['simulation_runs', 'suite_snapshot', "TEXT NOT NULL DEFAULT '{}'"],
  ['tool_runs', 'attempt_count', 'INTEGER NOT NULL DEFAULT 1'],
  ['tool_runs', 'retry_at', 'TEXT'],
];

const coworkerRelationshipsSchema = `
CREATE TABLE IF NOT EXISTS coworker_relationships (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_coworker_id TEXT NOT NULL, to_coworker_id TEXT NOT NULL,
  last_interaction_summary TEXT NOT NULL, last_interaction_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK(from_coworker_id <> to_coworker_id),
  UNIQUE(org_id, from_coworker_id, to_coworker_id),
  FOREIGN KEY(org_id, from_coworker_id) REFERENCES coworkers(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY(org_id, to_coworker_id) REFERENCES coworkers(org_id, id) ON DELETE CASCADE
);
`;

function simulationSnapshot(row) {
  return JSON.stringify({
    version: row.suite_version,
    name: row.name,
    description: row.description,
    scenario: JSON.parse(row.scenario),
    rubric: JSON.parse(row.rubric),
    threshold: row.threshold,
  });
}

async function migrateRefundAmounts(client) {
  const refundAmountType = (await client.query(
    "SELECT data_type FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='simulated_refunds' AND column_name='amount'",
  )).rows[0]?.data_type;
  if (!refundAmountType || ['numeric', 'decimal'].includes(refundAmountType)) return;

  await client.query('ALTER TABLE simulated_refunds ALTER COLUMN amount TYPE NUMERIC USING amount::numeric');
  const legacyRefunds = (await client.query(
    "SELECT r.id,t.output FROM simulated_refunds r JOIN tool_runs t ON t.workflow_id=r.workflow_id AND t.step_index=r.step_index AND t.tool='payments.refund' WHERE t.output IS NOT NULL",
  )).rows;
  for (const row of legacyRefunds) {
    let output;
    try { output = JSON.parse(row.output); } catch { continue; }
    const amount = Number(output?.amount);
    if (output?.refundId === row.id && Number.isFinite(amount) && amount > 0) {
      await client.query('UPDATE simulated_refunds SET amount=$1::numeric WHERE id=$2', [String(output.amount), row.id]);
    }
  }
}

async function backfillSimulationSnapshots(client) {
  await client.query("INSERT INTO simulation_versions(id,org_id,simulation_id,version,name,description,scenario,rubric,threshold,created_by,created_at) SELECT 'simver_' || s.id || '_' || s.version,s.org_id,s.id,s.version,s.name,s.description,s.scenario,s.rubric,s.threshold,s.created_by,s.updated_at FROM simulations s ON CONFLICT(simulation_id,version) DO NOTHING");
  const legacyRuns = (await client.query(
    "SELECT r.id,r.suite_version,v.name,v.description,v.scenario,v.rubric,v.threshold FROM simulation_runs r JOIN simulation_versions v ON v.simulation_id=r.simulation_id AND v.version=r.suite_version WHERE r.suite_snapshot='{}'",
  )).rows;
  for (const row of legacyRuns) {
    await client.query('UPDATE simulation_runs SET suite_snapshot=$1 WHERE id=$2', [simulationSnapshot(row), row.id]);
  }
}

const migrations = [
  {
    version: 1,
    name: 'core-schema',
    sqlite: () => db.exec(schema),
    postgres: (client) => client.query(schema),
  },
  {
    version: 2,
    name: 'workflow-and-suite-columns',
    sqlite: () => {
      for (const [table, column, declaration] of migratedColumns) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
        }
      }
    },
    postgres: async (client) => {
      for (const [table, column, declaration] of migratedColumns) {
        await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${declaration}`);
      }
    },
  },
  {
    version: 3,
    name: 'numeric-simulated-refunds',
    sqlite: () => {},
    postgres: migrateRefundAmounts,
  },
  {
    version: 4,
    name: 'ownership-and-coworker-invariants',
    sqlite: () => {
      const duplicateOwner = db.prepare("SELECT org_id,COUNT(*) AS owners FROM memberships WHERE role='owner' GROUP BY org_id HAVING COUNT(*)>1 LIMIT 1").get();
      if (duplicateOwner) throw new Error(`Cannot enforce one owner per organization: ${duplicateOwner.org_id} currently has ${duplicateOwner.owners}. Resolve duplicate owner memberships before starting.`);
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_memberships_single_owner ON memberships(org_id) WHERE role='owner'");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_pre_meeting_once ON agent_messages(meeting_id,from_employee_id) WHERE kind='pre_meeting'");
      db.exec('CREATE INDEX IF NOT EXISTS idx_tool_runs_retry_due ON tool_runs(workflow_id,step_index,status,retry_at)');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_coworkers_org_id ON coworkers(org_id,id)');
      db.exec(coworkerRelationshipsSchema);
    },
    postgres: async (client) => {
      const duplicateOwner = (await client.query("SELECT org_id,COUNT(*) AS owners FROM memberships WHERE role='owner' GROUP BY org_id HAVING COUNT(*)>1 LIMIT 1")).rows[0];
      if (duplicateOwner) throw new Error(`Cannot enforce one owner per organization: ${duplicateOwner.org_id} currently has ${duplicateOwner.owners}. Resolve duplicate owner memberships before starting.`);
      await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_memberships_single_owner ON memberships(org_id) WHERE role='owner'");
      await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_pre_meeting_once ON agent_messages(meeting_id,from_employee_id) WHERE kind='pre_meeting'");
      await client.query('CREATE INDEX IF NOT EXISTS idx_tool_runs_retry_due ON tool_runs(workflow_id,step_index,status,retry_at)');
      await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_coworkers_org_id ON coworkers(org_id,id)');
      await client.query(coworkerRelationshipsSchema);
    },
  },
  {
    version: 5,
    name: 'simulation-version-backfill',
    sqlite: () => {
      db.exec("INSERT OR IGNORE INTO simulation_versions(id,org_id,simulation_id,version,name,description,scenario,rubric,threshold,created_by,created_at) SELECT 'simver_' || s.id || '_' || s.version,s.org_id,s.id,s.version,s.name,s.description,s.scenario,s.rubric,s.threshold,s.created_by,s.updated_at FROM simulations s");
      const legacyRuns = db.prepare("SELECT r.id,r.suite_version,v.name,v.description,v.scenario,v.rubric,v.threshold FROM simulation_runs r JOIN simulation_versions v ON v.simulation_id=r.simulation_id AND v.version=r.suite_version WHERE r.suite_snapshot='{}'").all();
      for (const row of legacyRuns) db.prepare('UPDATE simulation_runs SET suite_snapshot=? WHERE id=?').run(simulationSnapshot(row), row.id);
    },
    postgres: backfillSimulationSnapshots,
  },
  {
    version: 6,
    name: 'neon-auth-user-link',
    sqlite: () => {
      if (!db.prepare('PRAGMA table_info(users)').all().some((row) => row.name === 'auth_user_id')) {
        db.exec('ALTER TABLE users ADD COLUMN auth_user_id TEXT');
      }
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_auth_user_id ON users(auth_user_id) WHERE auth_user_id IS NOT NULL');
    },
    postgres: async (client) => {
      await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_user_id TEXT');
      await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_auth_user_id ON users(auth_user_id) WHERE auth_user_id IS NOT NULL');
    },
  },
  {
    version: 7,
    name: 'neon-signup-intents',
    sqlite: () => db.exec(`CREATE TABLE IF NOT EXISTS signup_intents (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
    )`),
    postgres: (client) => client.query(`CREATE TABLE IF NOT EXISTS signup_intents (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
    )`),
  },
  {
    version: 8,
    name: 'meeting-worker-leases',
    sqlite: () => {
      for (const column of ['meeting_worker_id', 'meeting_lease_expires_at']) {
        if (!db.prepare('PRAGMA table_info(meetings)').all().some((row) => row.name === column)) {
          db.exec(`ALTER TABLE meetings ADD COLUMN ${column} TEXT`);
        }
      }
    },
    postgres: async (client) => {
      await client.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS meeting_worker_id TEXT');
      await client.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS meeting_lease_expires_at TEXT');
    },
  },
  {
    version: 9,
    name: 'structured-agent-delegation',
    sqlite: () => {
      const columns = new Set(db.prepare('PRAGMA table_info(agent_messages)').all().map((row) => row.name));
      for (const [column, declaration] of [
        ['type', "TEXT NOT NULL DEFAULT 'message'"],
        ['delegation_goal', 'TEXT'],
        ['delegation_status', "TEXT NOT NULL DEFAULT ''"],
        ['workflow_id', 'TEXT REFERENCES workflows(id) ON DELETE SET NULL'],
      ]) {
        if (!columns.has(column)) db.exec(`ALTER TABLE agent_messages ADD COLUMN ${column} ${declaration}`);
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_agent_delegation_status ON agent_messages(org_id,type,delegation_status,created_at)');
    },
    postgres: async (client) => {
      await client.query("ALTER TABLE agent_messages ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'message'");
      await client.query('ALTER TABLE agent_messages ADD COLUMN IF NOT EXISTS delegation_goal TEXT');
      await client.query("ALTER TABLE agent_messages ADD COLUMN IF NOT EXISTS delegation_status TEXT NOT NULL DEFAULT ''");
      await client.query('ALTER TABLE agent_messages ADD COLUMN IF NOT EXISTS workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL');
      await client.query('CREATE INDEX IF NOT EXISTS idx_agent_delegation_status ON agent_messages(org_id,type,delegation_status,created_at)');
    },
  },
  {
    version: 10,
    name: 'openrouter-provider-migration',
    sqlite: () => db.exec(`UPDATE integrations SET provider='openrouter',display_name='OpenRouter',status='reconnect'
      WHERE provider='openai' AND NOT EXISTS (
        SELECT 1 FROM integrations current WHERE current.org_id=integrations.org_id AND current.provider='openrouter'
      )`),
    postgres: (client) => client.query(`UPDATE integrations SET provider='openrouter',display_name='OpenRouter',status='reconnect'
      WHERE provider='openai' AND NOT EXISTS (
        SELECT 1 FROM integrations current WHERE current.org_id=integrations.org_id AND current.provider='openrouter'
      )`),
  },
  {
    version: 11,
    name: 'remove-default-per-call-approvals',
    sqlite: () => db.exec(`UPDATE policies SET active=0 WHERE effect='REQUIRE_APPROVAL' AND condition='{}' AND (
      (name='Review desktop commands' AND tool='solari.desktop.exec') OR
      (name='Review browser UI interactions' AND tool='solari.browser.interact') OR
      (name='Review work item deletion' AND tool='jira.delete_issue')
    )`),
    postgres: (client) => client.query(`UPDATE policies SET active=0 WHERE effect='REQUIRE_APPROVAL' AND condition='{}' AND (
      (name='Review desktop commands' AND tool='solari.desktop.exec') OR
      (name='Review browser UI interactions' AND tool='solari.browser.interact') OR
      (name='Review work item deletion' AND tool='jira.delete_issue')
    )`),
  },
  {
    version: 12,
    name: 'workflow-runtime-version',
    sqlite: () => {
      if (!db.prepare('PRAGMA table_info(workflows)').all().some((row) => row.name === 'runtime_version')) {
        db.exec("ALTER TABLE workflows ADD COLUMN runtime_version TEXT NOT NULL DEFAULT 'legacy'");
      }
    },
    postgres: (client) => client.query("ALTER TABLE workflows ADD COLUMN IF NOT EXISTS runtime_version TEXT NOT NULL DEFAULT 'legacy'"),
  },
  {
    version: 13,
    name: 'workflow-final-snapshots',
    sqlite: () => db.exec(`CREATE TABLE IF NOT EXISTS workflow_snapshots (
      workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      schema_version INTEGER NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_workflow_snapshots_org_updated ON workflow_snapshots(org_id,updated_at DESC);`),
    postgres: async (client) => {
      await client.query(`CREATE TABLE IF NOT EXISTS workflow_snapshots (
        workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
        org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        schema_version INTEGER NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`);
      await client.query('CREATE INDEX IF NOT EXISTS idx_workflow_snapshots_org_updated ON workflow_snapshots(org_id,updated_at DESC)');
    },
  },
  {
    version: 14,
    name: 'employee-runtime-setups',
    sqlite: () => db.exec(`CREATE TABLE IF NOT EXISTS employee_runtime_setups (
      employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      browser_profile_id TEXT REFERENCES solari_profiles(id) ON DELETE SET NULL,
      desktop_environment_id TEXT REFERENCES environments(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'provisioning', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_employee_runtime_setup_org ON employee_runtime_setups(org_id,status,updated_at DESC);`),
    postgres: async (client) => {
      await client.query(`CREATE TABLE IF NOT EXISTS employee_runtime_setups (
        employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
        org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        browser_profile_id TEXT REFERENCES solari_profiles(id) ON DELETE SET NULL,
        desktop_environment_id TEXT REFERENCES environments(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'provisioning', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`);
      await client.query('CREATE INDEX IF NOT EXISTS idx_employee_runtime_setup_org ON employee_runtime_setups(org_id,status,updated_at DESC)');
    },
  },
  {
    version: 15,
    name: 'private-pilot-durability',
    sqlite: () => {
      for (const [table,column,declaration] of pilotColumns) {
        if (!db.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
      }
      db.exec(pilotSchema);
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_idempotency ON workflows(org_id,idempotency_key) WHERE idempotency_key IS NOT NULL');
    },
    postgres: async (client) => {
      for (const [table,column,declaration] of pilotColumns) await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${declaration}`);
      await client.query(pilotSchema);
      await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_idempotency ON workflows(org_id,idempotency_key) WHERE idempotency_key IS NOT NULL');
    },
  },
];

function validateMigrationHistory(rows) {
  if (rows.length > migrations.length) throw new Error(`Database has unknown migration version ${rows.at(-1).version}.`);
  for (let index = 0; index < rows.length; index += 1) {
    const applied = rows[index];
    const expected = migrations[index];
    if (Number(applied.version) !== expected.version || applied.name !== expected.name) {
      throw new Error(`Database migration history is inconsistent at version ${expected.version}.`);
    }
  }
}

function migrateSqlite() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  while (true) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const applied = db.prepare('SELECT version,name FROM schema_migrations ORDER BY version').all();
      validateMigrationHistory(applied);
      const migration = migrations[applied.length];
      if (!migration) {
        db.exec('COMMIT');
        return;
      }
      migration.sqlite();
      db.prepare('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)').run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

async function migratePostgres() {
  const client = await postgresPool.connect();
  const lockId = 742311231;
  try {
    while (true) {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock($1)', [lockId]);
        await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
        const applied = (await client.query('SELECT version,name FROM schema_migrations ORDER BY version')).rows;
        validateMigrationHistory(applied);
        const migration = migrations[applied.length];
        if (!migration) {
          await client.query('COMMIT');
          return;
        }
        await migration.postgres(client);
        await client.query('INSERT INTO schema_migrations(version,name,applied_at) VALUES($1,$2,$3)', [migration.version, migration.name, new Date().toISOString()]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    }
  } finally {
    client.release();
  }
}

if (db) migrateSqlite();
else await migratePostgres();

export const now = () => new Date().toISOString();
export const id = (prefix = 'id') => `${prefix}_${randomUUID().replaceAll('-', '')}`;

async function postgresQuery(sql, params) {
  const executor = postgresTransactions.getStore() || postgresPool;
  return executor.query(postgresSql(sql), params);
}

export async function get(sql, ...params) {
  if (postgresPool) return (await postgresQuery(sql, params)).rows[0];
  return withSqliteQueue(() => db.prepare(sqliteSql(sql)).get(...params));
}
export async function all(sql, ...params) {
  if (postgresPool) return (await postgresQuery(sql, params)).rows;
  return withSqliteQueue(() => db.prepare(sqliteSql(sql)).all(...params));
}
export async function run(sql, ...params) {
  if (postgresPool) {
    const result = await postgresQuery(sql, params);
    return { changes: result.rowCount ?? 0 };
  }
  return withSqliteQueue(() => db.prepare(sqliteSql(sql)).run(...params));
}
export function afterCommit(callback) {
  const callbacks = transactionCallbacks.getStore();
  if (callbacks) callbacks.push(callback); else callback();
}

export async function transaction(fn) {
  if (postgresTransactions.getStore() || sqliteTransactions.getStore()) return fn();
  const callbacks=[];
  const value = await transactionCallbacks.run(callbacks, () => transactionBody(fn));
  for (const callback of callbacks) callback();
  return value;
}

async function transactionBody(fn) {
  if (postgresPool) {
    const client = await postgresPool.connect();
    try {
      await client.query('BEGIN');
      const result = await postgresTransactions.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
  return withSqliteQueue(() => sqliteTransactions.run(true, async () => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }));
}
export async function lockOrganization(orgId) {
  if (postgresPool) return (await postgresQuery('SELECT id FROM organizations WHERE id=? FOR UPDATE', [orgId])).rows[0];
  return get('SELECT id FROM organizations WHERE id=?', orgId);
}
export async function lockEmployee(orgId, employeeId) {
  if (postgresPool) return (await postgresQuery('SELECT id FROM employees WHERE org_id=? AND id=? FOR UPDATE', [orgId, employeeId])).rows[0];
  return get('SELECT id FROM employees WHERE org_id=? AND id=?', orgId, employeeId);
}
export async function closeDatabase() {
  if (postgresPool) await postgresPool.end();
  else db.close();
}
