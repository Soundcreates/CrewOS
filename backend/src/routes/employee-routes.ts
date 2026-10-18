import { all, get } from '../../lib/db.mjs';

type EmployeeRow = Record<string, unknown> & { id: string };

interface EmployeeSpecRow {
  id: string;
  version: number;
  data: string;
  provenance: string;
  created_by: string;
  created_at: string;
}

interface ProbationRow {
  spec_version: number;
  score: number;
  passed: number | boolean;
  created_at: string;
}

interface LatestTaskRow {
  id: string;
  goal: string;
  status: string;
  updated_at: string;
}

interface TaskOutcomeRow {
  employee_id: string;
  completed: number | string | null;
  failed: number | string | null;
}

export async function listEmployees(
  orgId: string,
  toPublicSpec: (row: EmployeeSpecRow | undefined) => unknown,
) {
  const rows = await all<EmployeeRow>('SELECT * FROM employees WHERE org_id=? ORDER BY updated_at DESC', orgId);
  const taskOutcomes = new Map((await all<TaskOutcomeRow>(`
    SELECT employee_id,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed
    FROM workflows WHERE org_id=? AND status IN ('completed','failed') GROUP BY employee_id
  `, orgId)).map((item) => [item.employee_id, { completedTasks: Number(item.completed || 0), failedTasks: Number(item.failed || 0) }]));

  return Promise.all(rows.map(async (row) => {
    const specRow = await get<EmployeeSpecRow>('SELECT * FROM employee_specs WHERE employee_id=? ORDER BY version DESC LIMIT 1', row.id);
    const probation = await get<ProbationRow>('SELECT spec_version,score,passed,created_at FROM simulation_runs WHERE employee_id=? AND spec_version=? ORDER BY created_at DESC LIMIT 1', row.id, specRow?.version || 0);
    const latestTask = await get<LatestTaskRow>('SELECT id,goal,status,updated_at FROM workflows WHERE employee_id=? ORDER BY created_at DESC LIMIT 1', row.id);
    const { completedTasks = 0, failedTasks = 0 } = taskOutcomes.get(row.id) || {};
    const resolvedTasks = completedTasks + failedTasks;
    return {
      ...row,
      spec: toPublicSpec(specRow),
      probation: probation ?? null,
      latestTask: latestTask ?? null,
      completedTasks,
      failedTasks,
      resolvedTasks,
      taskSuccessRate: resolvedTasks ? Math.round(completedTasks * 100 / resolvedTasks) : null,
    };
  }));
}
