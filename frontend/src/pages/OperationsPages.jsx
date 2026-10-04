import React, { useEffect, useState } from 'react';
import { initials, isManager, pretty, stamp } from '../lib/format.js';
import { api } from '../lib/api.js';
import { Badge, Button, Empty, Heading, Kpi, Panel, Table } from '../components/ui.jsx';

export function Overview({ data, session, actions, refresh }) {
  const overview = data.overview || {}, employees = data.employees || [], office = data.office || {}, issues = data.issues || [];
  const manager = isManager(session), approvals = overview.approvals || [], recent = overview.recent || [];
  return <div className="overview-page">
    <Heading title="Your AI team is in motion." subtitle="Track the work, review actions, and see what your employees are learning.">{manager && <><Button kind="btn-primary" onClick={() => actions('new-task')}>＋ Assign work</Button><Button kind="btn-secondary" onClick={() => actions('hire')}>Hire employee</Button></>}</Heading>
    <div className="kpi-grid"><Kpi label="AI employees" value={employees.length} note={employees.filter((item) => item.state === 'active').length + ' deployed'} icon="employees"/><Kpi label="Tasks in motion" value={overview.running || 0} note="Durable task state" icon="tasks"/><Kpi label="Need your review" value={overview.pending || 0} note="Approval pauses" icon="probation" warn={overview.pending > 0}/><Kpi label="Task success rate" value={overview.taskSuccessRate == null ? '—' : Number(overview.taskSuccessRate) + '%'} note={Number(overview.resolvedTasks || 0) + ' resolved tasks'} icon="reports"/></div>
    <div className="dashboard-grid">
      <div className="dashboard-primary">
        <Panel title="The floor" subtitle="A live view of your AI team" action={<Button kind="btn-link" onClick={() => actions('navigate', 'office')}>Open office <span aria-hidden="true">↗</span></Button>}>{office.employees?.length ? <div className="office-preview">{office.rooms?.map((room) => <div key={room.id} className="room" style={{ left: room.x * 100 + '%', top: room.y * 100 + '%', width: room.w * 100 + '%', height: room.h * 100 + '%' }}><span>{room.name}</span><small>{room.id}</small></div>)}{office.employees.map((employee, index) => <button key={employee.id} className={'office-person ' + (employee.activity || employee.state || 'idle')} style={{ left: Math.max(5, Math.min(95, (employee.x || ((index % 5) * .14 + .2)) * 100)) + '%', top: Math.max(9, Math.min(91, (employee.y || ((index % 3) * .2 + .28)) * 100)) + '%' }} aria-label={employee.name + ', ' + pretty(employee.activity || employee.state)} title={employee.name + ' · ' + pretty(employee.activity || employee.state)} onClick={() => actions('navigate', 'employee/' + employee.id)}>{employee.avatar || initials(employee.name)}<span className="office-label">{employee.name.split(' ')[0]}</span></button>)}</div> : <Empty icon="office" title="The office is ready">Hire an employee and their desk will appear here.</Empty>}</Panel>
        <Panel title="Recent activity" subtitle="A clear record of what changed" action={<Button kind="btn-link" onClick={() => actions('navigate', 'reports')}>View audit log <span aria-hidden="true">↗</span></Button>}>{recent.length ? <div className="activity-list">{recent.map((item) => <div className="activity-item" key={item.id}><span className="activity-marker">·</span><span className="activity-copy"><b>{pretty(item.kind)}</b><small>{item.detail?.tool || item.detail?.name || item.actor_name || 'Workspace event'}</small></span><time className="activity-time">{new Date(item.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></div>)}</div> : <Empty title="The log starts here">Hiring, reviews, and tool calls appear in this timeline.</Empty>}</Panel>
      </div>
      <div className="dashboard-secondary">
        <Panel title="Needs your review" subtitle={approvals.length + ' waiting for a decision'} action={<Button kind="btn-link" onClick={() => actions('navigate', 'tasks')}>All tasks <span aria-hidden="true">↗</span></Button>}>{approvals.length ? <div className="approval-list">{approvals.map((item) => <article key={item.id} className="approval-item"><span className="approval-icon">!</span><div className="approval-copy"><b>{item.goal}</b><p>{item.employee_name || 'AI employee'} · Waiting for a review</p><div className="approval-actions"><Button kind="btn-primary btn-small" onClick={() => actions('approval', item.id)}>Review action</Button><Button kind="btn-small btn-danger" onClick={() => actions('approve', item.id, false)}>Reject</Button></div></div></article>)}</div> : <Empty icon="✓" title="Nothing needs a decision">Risky actions pause here until a manager reviews them.</Empty>}</Panel>
        <Panel title="Work items" subtitle="Created by employee tasks">{issues.length ? <div className="list-stack">{issues.slice(0, 5).map((item) => <div className="approval-item" key={item.id}><span className="approval-icon">≡</span><div className="approval-copy"><b>{item.title}</b><p>{item.id} · {item.employee_name || 'CrewOS'}</p></div><Badge value={item.status}/></div>)}</div> : <Empty icon="≡" title="No work items yet">Verified tasks can create work items through the gateway.</Empty>}</Panel>
      </div>
    </div>
  </div>;
}

export function EmployeesPage({ employees, session, actions }) {
  const manager = isManager(session);
  return <><Heading title="Employees" subtitle="Versioned roles with clear responsibilities, narrow tool grants, and a probation record.">{manager && <><Button onClick={() => actions('compile-spec')}>Draft from job description</Button><Button kind="btn-primary" onClick={() => actions('hire')}>Hire employee</Button></>}</Heading><Panel title="Team directory" subtitle={employees.length + ' AI employee' + (employees.length === 1 ? '' : 's')}>{employees.length ? <Table headers={['Employee', 'Mission', 'State', 'Probation', 'Latest task', 'Task success']}>
    {employees.map((employee) => <tr key={employee.id}><td><button type="button" className="table-link" aria-label={'Open ' + employee.name + ' details'} onClick={() => actions('navigate', 'employee/' + employee.id)}><span className="table-primary"><span className="mini-avatar">{employee.avatar || initials(employee.name)}</span><span><b>{employee.name}</b><small>{employee.title} · {employee.department}</small></span></span></button></td><td style={{ maxWidth: 250, whiteSpace: 'normal', color: '#626e82' }}>{employee.spec?.mission || 'No mission yet'}</td><td><Badge value={employee.state}/></td><td>{employee.probation ? Math.round(employee.probation.score * 100) + '% ' + (employee.probation.passed ? '✓' : '·') : 'Not run'}</td><td>{employee.latestTask ? <Badge value={employee.latestTask.status}/> : '—'}</td><td>{employee.taskSuccessRate == null ? '—' : <><b>{employee.taskSuccessRate}%</b><small>{employee.resolvedTasks} resolved</small></>}</td></tr>)}
  </Table> : <Empty icon="◉" title="Build your first AI employee">Start with a role, add only the tools it needs, then run a simulation before deployment.</Empty>}</Panel></>;
}

export function EmployeeDetail({ employee, session, actions }) {
  const [compareVersion, setCompareVersion] = useState(null);
  const spec = employee.spec || {}, runs = employee.runs || [], tasks = employee.tasks || [], passed = runs.some((run) => run.passed && run.spec_version === spec.version), manager = isManager(session);
  const baseline = employee.versions?.find((version) => version.version === compareVersion);
  const diff = baseline ? [['Name', baseline.identity?.name, spec.identity?.name], ['Title', baseline.identity?.title, spec.identity?.title], ['Department', baseline.identity?.departmentId, spec.identity?.departmentId], ['Manager', baseline.identity?.managerId, spec.identity?.managerId], ['Avatar', baseline.identity?.avatarId, spec.identity?.avatarId], ['Solari profile', baseline.profileId, spec.profileId], ['Mission', baseline.mission, spec.mission], ['Responsibilities', baseline.responsibilities, spec.responsibilities], ['Success metrics', baseline.successMetrics, spec.successMetrics], ['Capabilities', baseline.capabilities, spec.capabilities], ['Tool grants', baseline.tools, spec.tools], ['Policies', baseline.policies, spec.policies], ['Coworkers', baseline.coworkers, spec.coworkers], ['Evaluation policy', baseline.evaluationPolicy, spec.evaluationPolicy]].filter(([, before, after]) => JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) : [];
  const showValue = (value) => typeof value === 'string' ? value : JSON.stringify(value ?? '—', null, 2);
  return <><Heading title="Employee record" subtitle="Role version, permissions, probation evidence, and recent work.">{manager && <><Button onClick={() => actions('edit-employee', employee.id)}>Edit spec</Button>{employee.state === 'active' ? <><Button kind="btn-primary" onClick={() => actions('task-for-employee', employee.id)}>Assign task</Button><Button onClick={() => actions('pause-employee', employee.id)}>Pause</Button></> : <><Button kind="btn-soft" onClick={() => actions('run-employee-simulation', employee.id)}>Run probation</Button>{spec.tools?.length > 0 && <Button onClick={() => actions('generate-simulation', employee.id)}>Draft AI scenario</Button>}{passed && <Button kind="btn-primary" onClick={() => actions('deploy-employee', employee.id)}>Deploy</Button>}</>}{employee.state === 'archived' ? <Button onClick={() => actions('restore-employee', employee.id)}>Restore as draft</Button> : <Button kind="btn-danger" onClick={() => actions('archive-employee', employee.id)}>Archive</Button>}</>}</Heading><div className="detail-title"><span className="detail-avatar">{spec.identity?.avatarId || employee.avatar || '◉'}</span><div><h1>{employee.name}</h1><p>{employee.title} · {employee.department} &nbsp; <Badge value={employee.state}/></p></div></div><div className="detail-grid"><div><Panel title="Probation runway"><div className="probation-track"><div className="stage done"><span>Role defined</span></div><div className={'stage ' + (runs.length ? 'done' : 'current')}><span>Simulation</span></div><div className={'stage ' + (passed || employee.state === 'active' ? 'done' : '')}><span>Manager review</span></div><div className={'stage ' + (employee.state === 'active' ? 'done' : '')}><span>Live desk</span></div></div><div className="muted">Spec v{spec.version || '—'} · Every role change starts a fresh approval cycle.</div></Panel><Panel title="Mission & responsibilities"><div className="detail-section"><h3>Mission</h3><p>{spec.mission || 'Add a mission to this role.'}</p></div><div className="detail-section"><h3>Responsibilities</h3>{spec.responsibilities?.length ? <ul className="detail-bullets">{spec.responsibilities.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>No responsibilities added yet.</p>}</div><div className="detail-section"><h3>Success metrics</h3><div className="tag-row">{(spec.successMetrics || []).map((item, index) => <span className="tag" key={index}>{item.name} · {item.target}</span>)}</div></div><div className="detail-section"><h3>Capabilities</h3><div className="tag-row">{(spec.capabilities || []).map((item, index) => <span className="tag" key={index}>{typeof item === 'string' ? item : item.name + (item.description ? ' · ' + item.description : '')}</span>)}</div></div><div className="detail-section"><h3>Tool grants & source references</h3><div className="tag-row">{(spec.tools || []).map((item) => <span className="tag" key={item}>{item}</span>)}{(spec.provenance || []).map((item, index) => <span className="tag gray" key={index} title={item.evidence}>{item.field ? item.field + ' · ' : ''}{item.source} · {Math.round((item.confidence ?? 1) * 100)}%</span>)}</div></div></Panel><Panel title="Recent tasks">{tasks.length ? <div className="list-stack">{tasks.slice(0, 6).map((task) => <div key={task.id} className="approval-item"><div className="approval-copy"><b>{task.goal}</b><p>{stamp(task.updated_at)}</p>{task.status === 'failed' && task.error && <small className="muted">Failure: {String(task.error).slice(0, 300)}</small>}</div><Badge value={task.status}/></div>)}</div> : <Empty title="No tasks assigned">Live task history appears after deployment.</Empty>}</Panel></div><div><Panel title="Simulation evidence" action={<Button kind="btn-link" onClick={() => actions('navigate', 'probation')}>Open probation</Button>}>{runs.length ? <div className="run-evidence">{runs.slice(0, 5).map((run) => <div key={run.id} className="evidence-row"><div><b>{run.passed ? 'Probation passed' : 'Review needed'} · {Math.round(run.score * 100)}%</b><small>Spec v{run.spec_version} · {stamp(run.created_at)}</small></div><Badge value={run.passed ? 'passed' : 'failed'}/></div>)}</div> : <Empty title="No simulation yet">Run a company-specific scenario before deployment.</Empty>}</Panel><Panel title="Spec history">{employee.versions?.length ? employee.versions.map((version) => <div className="version-row" key={version.version}><b>v{version.version}</b><span>{version.mission}</span><time className="muted">{stamp(version.created_at)}</time>{version.version !== spec.version && <Button kind="btn-small" onClick={() => setCompareVersion(compareVersion === version.version ? null : version.version)}>{compareVersion === version.version ? 'Hide diff' : 'Compare'}</Button>}</div>) : <Empty title="No versions yet">Save a role spec to create its first version.</Empty>}</Panel>{baseline && <Panel title={'Changes from v' + baseline.version + ' to v' + spec.version}>{diff.length ? diff.map(([label, before, after]) => <div className="detail-section" key={label}><h3>{label}</h3><div className="detail-grid"><pre className="code-block">Before: {showValue(before)}</pre><pre className="code-block">After: {showValue(after)}</pre></div></div>) : <p>No field changes.</p>}</Panel>}<Panel title="Evaluation policy"><p>{spec.evaluationPolicy || 'No evaluation policy set.'}</p></Panel></div></div></>;
}

export function TasksPage({ data, session, actions }) {
  const tasks = data.workflows || [], activeEmployees = (data.employees || []).filter((employee) => employee.state === 'active'), manager = isManager(session);
  const [selectedId, setSelectedId] = useState(null), [trace, setTrace] = useState(null), [traceError, setTraceError] = useState('');
  const selectedTask = tasks.find((task) => task.id === selectedId);
  useEffect(() => {
    if (!selectedId || !manager) return undefined;
    let current = true;
    api('/api/workflows/' + encodeURIComponent(selectedId) + '/trace')
      .then((value) => { if (current) { setTrace(value); setTraceError(''); } })
      .catch((error) => { if (current) setTraceError(error.message); });
    return () => { current = false; };
  }, [selectedId, tasks, manager]);

  const traceSummary = (event) => {
    const detail = event.detail || {};
    const parts = [detail.tool, detail.decision && `Policy ${detail.decision}`, detail.reason, detail.error,
      typeof detail.verified === 'boolean' && `Verified ${detail.verified ? 'yes' : 'no'}`,
      Number.isFinite(detail.stepCount) && `${detail.stepCount} planned steps`];
    return parts.filter(Boolean).join(' · ') || 'Workflow state updated';
  };
  const showJson = (value) => {
    if (value == null) return 'No result recorded yet.';
    const text = JSON.stringify(value, null, 2);
    return text.length > 2400 ? text.slice(0, 2400) + '\n… output truncated' : text;
  };

  return <>
    <Heading title="Tasks" subtitle="Long-running work keeps its state, audit trail, and approval pauses across reconnects.">{manager && <Button kind="btn-primary" onClick={() => actions('new-task')}>New task</Button>}</Heading>
    <div className="task-workspace">
      <div className="task-main">
        <Panel title="Task queue" subtitle={tasks.filter((item) => ['working', 'queued', 'input_required'].includes(item.status)).length + ' in progress or waiting'}>
          {tasks.length ? <Table headers={['Task', 'Employee', 'State', 'Updated', '']}>
            {tasks.map((task) => <React.Fragment key={task.id}>
              <tr className={task.id === selectedId ? 'task-row-selected' : ''}>
                <td style={{ maxWidth: 480, whiteSpace: 'normal' }}>
                  {manager ? <button className="task-open" onClick={() => { if (selectedId !== task.id) { setSelectedId(task.id); setTrace(null); setTraceError(''); } }}>{task.goal}</button> : <b>{task.goal}</b>}
                  <small className="muted mono" style={{ display: 'block', marginTop: 3 }}>{task.id}</small>
                  {task.status === 'failed' && task.error && <small className="task-failure">Failure: {String(task.error).slice(0, 300)}</small>}
                  {task.result?.evaluation && <small className="muted">Independent grade · {Math.round(task.result.evaluation.score * 100)}% · {task.result.evaluation.summary}</small>}
                </td>
                <td>{task.employee_name}</td><td><Badge value={task.status}/></td><td>{stamp(task.updated_at)}</td>
                <td>
                  {task.status === 'input_required' && manager && <Button kind="btn-small btn-primary" onClick={() => actions('approval', task.id)}>Review</Button>}
                  {['working', 'queued'].includes(task.status) && manager && <Button kind="btn-small" onClick={() => actions('cancel-task', task.id)}>Cancel</Button>}
                  {manager && ['working', 'input_required'].includes(task.status) && ((task.plan || []).some((step) => step.tool?.startsWith('solari.browser.')) || (task.toolRuns || []).some((run) => run.tool?.startsWith('solari.browser.'))) && <a className="btn btn-small" href={'/live?workflowId=' + encodeURIComponent(task.id)} target="_blank" rel="noopener">Watch live</a>}
                  {manager && (task.toolRuns || []).filter((run) => run.status === 'completed' && ['solari.browser.open', 'solari.browser.interact', 'solari.sandbox.echo', 'solari.desktop.exec'].includes(run.tool)).map((run) => <a key={run.id} className="btn btn-small" href={'/api/tool-runs/' + encodeURIComponent(run.id) + '/replay'} target="_blank" rel="noopener">Replay</a>)}
                </td>
              </tr>
              {task.status === 'input_required' && <tr className="approval-detail"><td colSpan="5"><div className="tag-row">{Object.keys(task.input_requests || {}).map((key) => <span className="tag orange" key={key}>Waiting on manager · {key}</span>)}</div></td></tr>}
            </React.Fragment>)}
          </Table> : <Empty icon="↗" title="No tasks have run">{activeEmployees.length ? 'Give an active employee a goal and watch the plan, policy check, and verification.' : 'Deploy an employee after they pass probation.'}</Empty>}
        </Panel>
        <Panel title="Execution path"><div className="tag-row">{['Context builder', 'Planner', 'Policy guard', 'Executor', 'Verifier', 'Memory'].map((item) => <span className="tag" key={item}>{item}</span>)}</div><p>Every tool call is checked against employee grants and company policy. Managers decide approval pauses.</p></Panel>
      </div>
      {selectedTask && <aside className="task-inspector">
        <Panel title="Task activity" subtitle={trace?.workflow?.goal || selectedTask.goal} action={<Button kind="btn-link" onClick={() => { setSelectedId(null); setTrace(null); }}>Close</Button>}>
          <div className="task-inspector-scroll">
            {traceError ? <p className="task-failure">Could not load task activity: {traceError}</p> : !trace ? <p className="muted">Loading execution details…</p> : <>
              <div className="task-trace-status"><Badge value={trace.workflow.status}/>{trace.workflow.updated_at && <small className="muted">Updated {stamp(trace.workflow.updated_at)}</small>}</div>
              {trace.workflow.error && <p className="task-failure">Failure: {trace.workflow.error}</p>}
              <section className="task-trace-section">
                <h3>Agent plan</h3><p className="muted">Concise action summaries and checks.</p>
                {trace.workflow.plan?.length ? <ol className="task-plan-list">{trace.workflow.plan.map((step, index) => {
                  const call = trace.toolRuns.find((run) => Number(run.step_index) === index);
                  const state = call?.status || (index < Number(trace.workflow.step_index || 0) ? 'completed' : 'queued');
                  return <li key={index}><div><b>{step.tool || 'Planned action'}</b><Badge value={state}/></div><p>{step.expectation || 'Execute the approved tool and verify its result.'}</p></li>;
                })}</ol> : <p className="muted">No plan was recorded before this task stopped.</p>}
              </section>
              <section className="task-trace-section">
                <h3>Tool calls · {trace.toolRuns.length}</h3>
                {trace.toolRuns.length ? trace.toolRuns.map((call) => <details className="task-call" key={call.id} open={call.status === 'failed' || call.status === 'started'}>
                  <summary><b>{call.tool}</b><Badge value={call.status}/><small className="muted">{stamp(call.created_at)}{call.duration_ms ? ` · ${call.duration_ms} ms` : ''}{call.attempt_count > 1 ? ` · attempt ${call.attempt_count}` : ''}</small></summary>
                  <h4>Input</h4><pre className="task-trace-json">{showJson(call.input)}</pre>
                  <h4>Result</h4><pre className="task-trace-json">{showJson(call.output)}</pre>
                </details>) : <p className="muted">No tool calls recorded yet.</p>}
              </section>
              <section className="task-trace-section">
                <h3>Progress events · {trace.events.length}</h3>
                {trace.events.length ? <ol className="task-event-list">{trace.events.slice(-40).reverse().map((event) => <li key={event.id}><div><b>{pretty(event.kind)}</b><time>{stamp(event.created_at)}</time></div><p>{traceSummary(event)}</p></li>)}</ol> : <p className="muted">No progress events recorded yet.</p>}
              </section>
            </>}
          </div>
        </Panel>
      </aside>}
    </div>
  </>;
}

export function ProbationPage({ data, session, actions }) {
  const simulations = data.simulations || [], employees = data.employees || [], candidates = employees.filter((item) => item.state !== 'active');
  return <><Heading title="Probation" subtitle="Test the employee against your real policy before granting a live desk.">{isManager(session) && <Button kind="btn-primary" onClick={() => actions('new-simulation')}>Create simulation</Button>}</Heading><div className="probation-track"><div className="stage done"><span>Draft a role</span></div><div className="stage current"><span>Run scenarios</span></div><div className="stage"><span>Review evidence</span></div><div className="stage"><span>Deploy</span></div></div><div className="dashboard-grid"><div className="list-stack">{simulations.length ? simulations.map((simulation) => <article className="panel" key={simulation.id} style={{ padding: 17 }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><div><span className="eyebrow">Evaluation suite · v{simulation.version || 1}</span><h2 className="panel-title">{simulation.name}</h2></div>{isManager(session) && <div><Button kind="btn-small" onClick={() => actions('edit-simulation', simulation.id)}>Edit</Button><Button kind="btn-small btn-primary" onClick={() => actions('run-simulation', simulation.id)}>Run suite</Button></div>}</div><p>{simulation.description}</p><div className="tag-row"><span className="tag">{simulation.scenario?.actions?.length || 0} policy checks</span><span className="tag">Pass at {Math.round(simulation.threshold * 100)}%</span></div>{simulation.latestRun && <p className="muted">Latest: {simulation.latestRun.employee_name} · {Math.round(simulation.latestRun.score * 100)}% · {simulation.latestRun.passed ? 'Passed' : 'Needs review'}</p>}</article>) : <Empty icon="◎" title="Add your first evaluation suite">Create a scenario that checks one policy decision.</Empty>}</div><Panel title="Who can run probation?">{candidates.length ? <div className="list-stack">{candidates.map((employee) => <div className="approval-item" key={employee.id}><span className="approval-icon">◎</span><div className="approval-copy"><b>{employee.name}</b><p>{employee.title} · {employee.spec?.tools?.length || 0} tool grants</p></div><Badge value={employee.state}/></div>)}</div> : <Empty title="All employees are deployed">A spec edit sends the role back through probation.</Empty>}</Panel></div><Panel title="Probation history">{data.runs?.length ? <Table headers={['Employee', 'Suite', 'Version', 'Score', 'Result', 'Run', '']}>{data.runs.map((run) => <tr key={run.id}><td>{run.employee_name}</td><td>{simulations.find((item) => item.id === run.simulation_id)?.name || ''}</td><td>Suite v{run.suite_version} · Spec v{run.spec_version}</td><td>{Math.round(run.score * 100)}%</td><td><Badge value={run.passed ? 'passed' : 'failed'}/></td><td>{stamp(run.created_at)}</td><td><Button kind="btn-small" onClick={() => actions('simulation-evidence', run.id)}>Evidence</Button></td></tr>)}</Table> : <Empty icon="◎" title="No probation records">Simulation scores and evidence stay attached to the exact spec version.</Empty>}</Panel></>;
}
