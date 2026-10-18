import { all, get } from '../../lib/db.mjs';

interface CountRow {
  count: number | string;
}

interface OutcomeRow {
  completed: number | string | null;
  failed: number | string | null;
}

interface RecentEventRow {
  id: string;
  kind: string;
  detail: string;
  created_at: string;
  employee_id: string | null;
  workflow_id: string | null;
}

interface ApprovalRow {
  id: string;
  goal: string;
  employee_id: string;
  input_requests: string;
  created_at: string;
}

function parseJson(value: string, fallback: unknown) {
  try { return JSON.parse(value) as unknown; }
  catch { return fallback; }
}

export async function getOrganizationOverview(orgId: string) {
  const employees = (await get<CountRow>('SELECT COUNT(*) AS count FROM employees WHERE org_id=?', orgId))?.count ?? 0;
  const active = (await get<CountRow>("SELECT COUNT(*) AS count FROM employees WHERE org_id=? AND state='active'", orgId))?.count ?? 0;
  const pending = (await get<CountRow>('SELECT COUNT(*) AS count FROM workflows WHERE org_id=? AND status="input_required"', orgId))?.count ?? 0;
  const running = (await get<CountRow>('SELECT COUNT(*) AS count FROM workflows WHERE org_id=? AND status IN ("working","queued")', orgId))?.count ?? 0;
  const outcomes = await get<OutcomeRow>("SELECT SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed FROM workflows WHERE org_id=?", orgId);
  const completedTasks = Number(outcomes?.completed || 0);
  const failedTasks = Number(outcomes?.failed || 0);
  const resolvedTasks = completedTasks + failedTasks;
  const recent = (await all<RecentEventRow>('SELECT id,kind,detail,created_at,employee_id,workflow_id FROM events WHERE org_id=? ORDER BY created_at DESC LIMIT 12', orgId))
    .map((row) => ({ ...row, detail: parseJson(row.detail, {}) }));
  const approvals = (await all<ApprovalRow>('SELECT id,goal,employee_id,input_requests,created_at FROM workflows WHERE org_id=? AND status="input_required" ORDER BY created_at DESC LIMIT 5', orgId))
    .map((row) => ({ ...row, input_requests: parseJson(row.input_requests, {}) }));
  return {
    employees,
    active,
    pending,
    running,
    completedTasks,
    failedTasks,
    resolvedTasks,
    taskSuccessRate: resolvedTasks ? Math.round(completedTasks * 100 / resolvedTasks) : null,
    recent,
    approvals,
  };
}
