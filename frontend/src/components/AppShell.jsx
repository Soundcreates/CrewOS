import { NAV, NAV_GROUPS } from '../config/navigation.js';
import { initials, isManager, pretty } from '../lib/format.js';
import { Brand, Button, NavIcon } from './ui.jsx';

export function AppShell({ session, route, go, actions, children, clock, refresh, onOrgChange, onLogout, liveState }) {
  const pageName = route.startsWith('employee/') ? 'Employee record' : route.startsWith('meeting/') ? 'Meeting record' : NAV.find(([key]) => key === route)?.[1] || 'Overview';
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="sidebar-top"><Brand/><div className="side-org"><label htmlFor="org-switch">Workspace</label><select id="org-switch" value={session.organization.id} onChange={(event) => onOrgChange(event.target.value)}>{(session.organizations || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></div>
      <nav className="side-nav" aria-label="Main navigation">{NAV_GROUPS.map(([group, items]) => <div className="nav-group" key={group}><div className="nav-label">{group}</div>{items.map(([key, label, icon]) => <button key={key} className={'nav-item ' + (route === key || route.startsWith(key + '/') ? 'active' : '')} onClick={() => go(key)} aria-current={route === key ? 'page' : undefined}><span className="nav-icon"><NavIcon name={icon}/></span><span>{label}</span>{key === 'tasks' && session.pending > 0 && <span className="nav-count">{session.pending}</span>}</button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className={'live-status ' + (/live/i.test(liveState) ? 'is-live' : 'is-paused')}><span className="live-dot"/><span className="live-copy">{liveState}</span></div><div className="profile-row"><span className="profile-avatar">{initials(session.user.name)}</span><span className="profile-info"><b>{session.user.name}</b><small>{pretty(session.organization.role)}</small></span><button className="icon-button" onClick={onLogout} title="Sign out" aria-label="Sign out">↗</button></div></div>
    </aside>
    <main className="main-shell"><header className="topbar"><div className="breadcrumb"><span className="breadcrumb-workspace">{session.organization.name}</span><span className="breadcrumb-divider" aria-hidden="true">/</span><b>{pageName}</b></div><div className="top-actions"><span className={'workspace-health ' + (/live/i.test(liveState) ? 'is-live' : 'is-paused')}><span className="live-dot"/>{liveState}</span><span className="top-time">{clock}</span><button className="icon-button refresh-button" onClick={refresh} title="Refresh workspace" aria-label="Refresh workspace"><NavIcon name="refresh"/></button>{isManager(session) && <Button kind="btn-primary" onClick={() => actions('hire')}><span aria-hidden="true">＋</span> Hire employee</Button>}</div></header><section className="page-wrap" id="page-content">{children}</section></main>
  </div>;
}
