export const NAV_GROUPS = [
  ['Work', [['overview','Overview','overview'],['tasks','Tasks','tasks'],['employees','Employees','employees'],['probation','Probation','probation']]],
  ['Team', [['meetings','Meetings','meetings'],['coworkers','People','coworkers'],['office','Office','office']]],
  ['Workspace', [['memory','Knowledge','memory'],['integrations','Integrations','integrations'],['reports','Reports','reports']]],
];
export const NAV = [...NAV_GROUPS.flatMap(([,items])=>items),['settings','Settings','settings']];
export const TOOL_OPTIONS = [
  ['solari.browser.open', 'Open web pages'], ['solari.browser.interact', 'Interact with web pages · workspace policy'],
  ['solari.sandbox.echo', 'Run sandbox checks'], ['solari.desktop.exec', 'Run desktop commands · workspace policy'],
  ['jira.create_issue', 'Create work items'], ['jira.delete_issue', 'Delete work items · workspace policy'],
  ['payments.refund', 'Issue refunds · policy review'], ['payments.transfer', 'Transfer funds · policy review'], ['account.delete', 'Delete accounts · always blocked'],
];

export const routeNow = () => {
  const route = location.hash.replace(/^#\/?/, '').split('?')[0] || 'overview';
  return route === 'setup' || route === 'hire' || route.startsWith('employee/') || route.startsWith('meeting/') || NAV.some(([key]) => key === route) ? route : 'overview';
};
let unsavedChanges=false;
export const setUnsavedChanges=value=>{unsavedChanges=Boolean(value);};
export function confirmNavigation(){if(!unsavedChanges)return true;if(!window.confirm('Discard your unsaved role changes?'))return false;unsavedChanges=false;return true;}
