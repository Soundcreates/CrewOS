import React, { useCallback } from 'react';
import { isManager, pretty, stamp } from '../lib/format.js';
import { Badge, Button, Empty, Heading, Panel } from '../components/ui.jsx';
import { LiveOffice } from '../components/office/OfficeMap.jsx';

export function EnvironmentsPanel({ environments, manager, actions }) {
  return <Panel title="Live environments" action={manager && <Button kind="btn-soft" onClick={() => actions('new-environment')}>New session</Button>}>
    {environments?.length ? environments.map((env) => {
      const supportsSnapshots = ['sandbox', 'desktop'].includes(env.kind);
      const running = env.status === 'running', paused = env.status === 'paused', active = running || paused;
      const snapshots = env.snapshots || [];
      return <div className="approval-item environment-item" key={env.id}>
        <span className="approval-icon">▤</span>
        <div className="approval-copy environment-details"><b>{env.label || pretty(env.kind)}</b><p>{pretty(env.kind)} · {pretty(env.status)}</p></div>
        <Badge value={env.status} />
        {manager && <div className="environment-actions">
          {supportsSnapshots && running && <Button kind="btn-small" onClick={() => actions('pause-environment', env.id)}>Pause</Button>}
          {supportsSnapshots && paused && <Button kind="btn-small" onClick={() => actions('resume-environment', env.id)}>Resume</Button>}
          {supportsSnapshots && running && <Button kind="btn-small" onClick={() => actions('snapshot-environment', env.id)}>Save snapshot</Button>}
          {active && <Button kind="btn-small btn-danger" onClick={() => actions('stop-environment', env.id)}>Stop</Button>}
          {env.kind === 'desktop' && running && <a className="btn btn-small" href={'/live?environmentId=' + encodeURIComponent(env.id)} target="_blank" rel="noopener">Watch</a>}
        </div>}
        {manager && supportsSnapshots && running && snapshots.length > 0 && <div className="snapshot-list" aria-label="Saved snapshots">
          {snapshots.map((snapshot) => <div className="snapshot-row" key={snapshot.snapshotId}>
            <span><b>{snapshot.name || 'Snapshot'}</b><small>{stamp(snapshot.createdAt)}</small></span>
            <Button kind="btn-small" onClick={() => actions('revert-environment', env.id, snapshot)}>Revert</Button>
          </div>)}
        </div>}
      </div>;
    }) : <Empty icon="▤" title="No Solari sessions">Start a browser, desktop, or sandbox after connecting Solari.</Empty>}
  </Panel>;
}

export function OfficePage({ data, session, actions, notify, onEdit, onError, onOfficeModel }) {
  const office = data.office || {}, rooms = office.rooms || [], desks = office.desks || [], people = office.employees || [], manager = isManager(session);
  const onEmployee = useCallback((id) => actions('navigate', 'employee/' + id), [actions]);
  return <>
    <Heading title="Office map" subtitle="A live view of the team, shared rooms, and the workspaces each task uses.">{manager && <><Button onClick={() => actions('add-room')}>Add room</Button><Button onClick={() => actions('add-desk')}>Add desk</Button><Button kind="btn-primary" onClick={() => actions('save-layout')}>Save layout</Button></>}</Heading>
    <div className="office-dashboard-grid">
      <div className="office-main-column">
        <Panel title="Team floor" subtitle={people.length + ' teammate(s) · ' + rooms.length + ' rooms · ' + desks.length + ' desks'}>
          <LiveOffice office={office} manager={manager} onEmployee={onEmployee} onEdit={onEdit} notify={notify} onError={onError} onModel={onOfficeModel}/>
          <div id="office-directory-hint" className="office-map-hint">Select a worker to open their profile. Managers can move rooms, desks, and workers on the map.</div>
        </Panel>
        <Panel title="People on the floor" subtitle="Current role and activity">
          {people.length ? <div className="office-people-grid">{people.map((item) => <div className="office-people-card" key={item.id}><button className="office-employee-link" onClick={() => onEmployee(item.id)}><span className={'office-status-dot ' + (item.activity || item.state)}/><span><b>{item.name}</b><small>{pretty(item.activity || item.state)} · {item.title || 'Crew member'}</small></span></button></div>)}</div> : <Empty title="No teammates on the floor">Employees appear here when they are added to this workspace.</Empty>}
        </Panel>
        <Panel title="Rooms and desks" subtitle="Map assets in this workspace">
          {[...rooms.map((item) => ({ ...item, kind: 'Room' })), ...desks.map((item) => ({ ...item, kind: 'Desk' }))].length ? <div className="office-assets-list">{[...rooms.map((item) => ({ ...item, kind: 'Room' })), ...desks.map((item) => ({ ...item, kind: 'Desk' }))].map((item) => <div className="office-access-row" key={item.id}><div><b>{item.name || item.label}</b><small>{item.kind} · {item.id}</small></div>{manager && <Button kind="btn-small" onClick={() => onEdit(item.kind.toLowerCase(), item)}>Edit</Button>}</div>)}</div> : <Empty title="No map assets yet">Add a room or desk to personalize the floor.</Empty>}
        </Panel>
      </div>
      <div className="office-side-column">
        <Panel title="Meeting room">{office.meetings?.some((item) => ['briefing', 'in_meeting'].includes(item.status)) ? office.meetings.filter((item) => ['briefing', 'in_meeting'].includes(item.status)).map((item) => <div className="approval-item" key={item.id}><span className="approval-icon">◷</span><div className="approval-copy"><b>{item.title}</b><p>{item.participantIds?.length || 0} participants · {pretty(item.status)}</p></div></div>) : <Empty title="No active discussions">Scheduled meetings move employees to the team table.</Empty>}</Panel>
        <EnvironmentsPanel environments={data.environments} manager={manager} actions={actions}/>
        <Panel title="Browser profiles" action={manager && <Button kind="btn-soft" onClick={() => actions('new-profile')}>Create profile</Button>}>{data.profiles?.length ? data.profiles.map((profile) => <div className="approval-item" key={profile.id}><span className="approval-icon">◉</span><div className="approval-copy"><b>{profile.name}</b><p>Saved cookies and site data</p></div>{manager && <Button kind="btn-small btn-danger" onClick={() => actions('delete-profile', profile.id)}>Delete</Button>}</div>) : <Empty title="No saved browser logins">Create a profile, then sign in through the Solari Console profile editor.</Empty>}</Panel>
      </div>
    </div>
  </>;
}
