import { all } from '../../lib/db.mjs';

interface RefundRow {
  id: string;
  workflow_id: string;
  employee_id: string;
  case_id: string;
  amount: number | string;
  currency: string;
  status: string;
  created_at: string;
  employee_name: string;
}

export async function listRecentRefunds(orgId: string): Promise<RefundRow[]> {
  return all<RefundRow>('SELECT r.id,r.workflow_id,r.employee_id,r.case_id,r.amount,r.currency,r.status,r.created_at,e.name AS employee_name FROM simulated_refunds r JOIN employees e ON e.id=r.employee_id WHERE r.org_id=? ORDER BY r.created_at DESC LIMIT 100', orgId);
}
