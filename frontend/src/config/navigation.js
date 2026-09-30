export const NAV_GROUPS = [
  ['Operate', [['overview', 'Overview', 'overview'], ['employees', 'Employees', 'employees'], ['tasks', 'Tasks', 'tasks'], ['probation', 'Probation', 'probation']]],
  ['Connect', [['coworkers', 'Coworkers', 'coworkers'], ['meetings', 'Meetings', 'meetings'], ['office', 'Office map', 'office']]],
  ['Understand', [['memory', 'Memory', 'memory'], ['reports', 'Reports', 'reports'], ['settings', 'Settings', 'settings']]],
];
export const NAV = NAV_GROUPS.flatMap(([, items]) => items);
export const TOOL_OPTIONS = [
  ['solari.browser.open', 'Open web pages'], ['solari.browser.interact', 'Interact with web pages · approval required'],
  ['solari.sandbox.echo', 'Run sandbox checks'], ['solari.desktop.exec', 'Run approved desktop commands'],
  ['jira.create_issue', 'Create work items'], ['jira.delete_issue', 'Delete work items · approval required'],
  ['payments.refund', 'Issue refunds · policy review'], ['payments.transfer', 'Transfer funds · policy review'], ['account.delete', 'Delete accounts · always blocked'],
];

export const routeNow = () => {
  const route = location.hash.replace(/^#\/?/, '') || 'overview';
  return route.startsWith('employee/') || route.startsWith('meeting/') || NAV.some(([key]) => key === route) ? route : 'overview';
};
