import { all, get, id, now, run } from '../lib/db.mjs';

export type PolicyEffect = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY';
export type PolicyDecision = PolicyEffect;

export interface ToolCatalogEntry {
  key: string;
  label: string;
  group: string;
  input: Record<string, unknown>;
}

export interface PolicyCondition {
  [key: string]: unknown;
}

export interface PolicyInput {
  name?: unknown;
  tool?: unknown;
  effect?: unknown;
  condition?: unknown;
}

export interface PolicyRow {
  id: string;
  org_id: string;
  name: string;
  tool: string;
  effect: string;
  condition: string;
  created_at: string;
  active?: number;
}

export interface PolicyResult {
  decision: PolicyDecision;
  reason: string;
  policyId?: string;
}

export const TOOL_CATALOG: ToolCatalogEntry[] = [
  { key: 'solari.browser.open', label: 'Open a web page', group: 'Solari browser', input: { url: 'https://example.com' } },
  { key: 'solari.browser.interact', label: 'Interact with an already-open web page', group: 'Solari browser', input: { actions: [{ action: 'click', selector: 'button[type="submit"]' }, { action: 'assertText', text: 'Saved' }] } },
  { key: 'solari.sandbox.echo', label: 'Run a sandbox check', group: 'Solari sandbox', input: { message: 'hello' } },
  { key: 'solari.desktop.exec', label: 'Run a command in a desktop VM', group: 'Solari desktop', input: { environmentId: 'env_…', command: 'echo', args: ['hello'] } },
  { key: 'jira.create_issue', label: 'Create a work item', group: 'Work tools', input: { title: 'Investigate incident', description: '...' } },
  { key: 'jira.delete_issue', label: 'Delete a work item', group: 'Work tools', input: { issueId: '...' } },
  { key: 'payments.transfer', label: 'Transfer funds', group: 'Finance', input: { amount: 100, currency: 'USD', recipient: '...' } },
  { key: 'payments.refund', label: 'Issue a simulated customer refund', group: 'Finance', input: { amount: 1000, currency: 'USD', caseId: '...' } },
  { key: 'account.delete', label: 'Delete an account', group: 'Admin', input: { accountId: '...' } },
];

export async function seedPolicies(orgId: string): Promise<void> {
  const existing = (await get<{ count: number }>('SELECT COUNT(*) AS count FROM policies WHERE org_id=?', orgId))?.count ?? 0;
  if (existing) return;
  const defaults: Array<[string, string, PolicyEffect, PolicyCondition]> = [
    ['Never delete an account', 'account.delete', 'DENY', {}],
    ['Review desktop commands', 'solari.desktop.exec', 'REQUIRE_APPROVAL', {}],
    ['Review browser UI interactions', 'solari.browser.interact', 'REQUIRE_APPROVAL', {}],
    ['Review work item deletion', 'jira.delete_issue', 'REQUIRE_APPROVAL', {}],
    ['Approve transfers over $500', 'payments.transfer', 'REQUIRE_APPROVAL', { amount: { gt: 500 } }],
    ['Escalate refunds over $500', 'payments.refund', 'REQUIRE_APPROVAL', { amount: { gt: 500 } }],
  ];
  for (const [name, tool, effect, condition] of defaults) {
    await run('INSERT INTO policies(id,org_id,name,tool,effect,condition,created_at) VALUES(?,?,?,?,?,?,?)', id('pol'), orgId, name, tool, effect, JSON.stringify(condition), now());
  }
}

interface ConditionRule {
  gt?: unknown;
  gte?: unknown;
  lt?: unknown;
  lte?: unknown;
  equals?: unknown;
  in?: unknown;
}

function conditionMatches(condition: unknown, args: Record<string, unknown>): boolean {
  for (const [key, rawRule] of Object.entries((condition ?? {}) as object)) {
    const value = args?.[key];
    const rule = rawRule as ConditionRule | null | undefined;
    if (rule?.gt !== undefined && !(Number(value) > Number(rule.gt))) return false;
    if (rule?.gte !== undefined && !(Number(value) >= Number(rule.gte))) return false;
    if (rule?.lt !== undefined && !(Number(value) < Number(rule.lt))) return false;
    if (rule?.lte !== undefined && !(Number(value) <= Number(rule.lte))) return false;
    if (rule?.equals !== undefined && value !== rule.equals) return false;
    if (rule?.in && !(rule.in as { includes(value: unknown): boolean }).includes(value)) return false;
  }
  return true;
}

export async function checkPolicy(
  orgId: string,
  spec: { tools?: unknown } | null | undefined,
  tool: string,
  args: Record<string, unknown> = {},
): Promise<PolicyResult> {
  if (tool === 'account.delete') return { decision: 'DENY', reason: 'Account deletion is disabled at the gateway.' };
  const grants: unknown[] = Array.isArray(spec?.tools) ? spec.tools : [];
  if (!grants.includes(tool)) return { decision: 'DENY', reason: `This employee has no grant for ${tool}.` };
  const rules = await all<PolicyRow>('SELECT * FROM policies WHERE org_id=? AND active=1 AND tool=?', orgId, tool);
  const matched = rules.filter((row) => conditionMatches(JSON.parse(row.condition) as unknown, args));
  const deny = matched.find((row) => row.effect === 'DENY');
  if (deny) return { decision: 'DENY', reason: deny.name, policyId: deny.id };
  const approval = matched.find((row) => row.effect === 'REQUIRE_APPROVAL');
  if (approval) return { decision: 'REQUIRE_APPROVAL', reason: approval.name, policyId: approval.id };
  return { decision: 'ALLOW', reason: 'Granted by the employee spec and no active policy blocks this action.' };
}

export async function savePolicy(
  orgId: string,
  input: PolicyInput,
  catalog: readonly Pick<ToolCatalogEntry, 'key'>[] = TOOL_CATALOG,
): Promise<PolicyRow | undefined> {
  const tool = String(input.tool ?? '');
  const effect = String(input.effect ?? '');
  const name = String(input.name ?? '').trim();
  const validRule = catalog.some((entry) => entry.key === tool);
  if (!validRule || !name || !['ALLOW', 'REQUIRE_APPROVAL', 'DENY'].includes(effect)) throw new Error('Choose a catalog tool, a rule name, and ALLOW, REQUIRE_APPROVAL, or DENY.');
  const condition = input.condition ?? {};
  if (!condition || Array.isArray(condition) || typeof condition !== 'object') throw new Error('Condition must be an object.');
  if (JSON.stringify(condition).length > 2000) throw new Error('Condition is too large.');
  const policyId = id('pol');
  await run('INSERT INTO policies(id,org_id,name,tool,effect,condition,created_at) VALUES(?,?,?,?,?,?,?)', policyId, orgId, name, tool, effect, JSON.stringify(condition), now());
  return get<PolicyRow>('SELECT * FROM policies WHERE id=?', policyId);
}
