import { pretty } from '../lib/format.js';

export function Badge({ value }) { const status = String(value || 'draft').toLowerCase(); return <span className={'status ' + status}>{pretty(status)}</span>; }
export function Button({ children, kind = '', onClick, disabled = false, type = 'button', ...props }) { return <button type={type} className={'btn ' + kind} disabled={disabled} onClick={onClick} {...props}>{children}</button>; }
export function Heading({ title, subtitle, children }) { return <header className="page-heading"><div className="heading-copy"><div className="eyebrow"><span className="eyebrow-mark"/> CrewOS / Workspace</div><h1>{title}</h1><p>{subtitle}</p></div><div className="heading-actions">{children}</div></header>; }
export function Panel({ title, subtitle, action, children }) { return <section className="panel"><div className="panel-head"><div><h2 className="panel-title">{title}</h2>{subtitle && <div className="panel-subtitle">{subtitle}</div>}</div>{action}</div><div className="panel-body">{children}</div></section>; }
export function Empty({ icon = '◌', title, children, action }) { const isIconName = ['overview', 'employees', 'tasks', 'probation', 'coworkers', 'meetings', 'office', 'memory', 'reports', 'settings'].includes(icon); return <div className="empty-state"><div><div className="empty-icon" aria-hidden="true">{isIconName ? <NavIcon name={icon}/> : icon}</div><b>{title}</b><span>{children}</span>{action && <div style={{ marginTop: 13 }}>{action}</div>}</div></div>; }
export function Field({ label, name, value, onChange, type = 'text', options, rows, hint, required = true, ...props }) {
  return <div className={'field ' + (props.full ? 'full' : '')}><label htmlFor={'field-' + name}>{label}</label>{options ? <select id={'field-' + name} name={name} defaultValue={value ?? ''} required={required} onChange={onChange}>{options.map((option) => typeof option === 'string' ? <option key={option} value={option}>{pretty(option)}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}</select> : rows ? <textarea id={'field-' + name} name={name} rows={rows} defaultValue={value ?? ''} required={required} onChange={onChange} {...props} /> : <input id={'field-' + name} name={name} type={type} defaultValue={value ?? ''} required={required} onChange={onChange} {...props} />}{hint && <small className="field-hint">{hint}</small>}</div>;
}
export function Brand() { return <a className="brand" href="#overview"><span className="brand-mark" aria-hidden="true"><span className="brand-mark-core"/><span className="brand-mark-orbit"/></span><span className="brand-name">CrewOS</span></a>; }

export function NavIcon({ name }) {
  const shared = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: 1.8 };
  const paths = {
    overview: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></>,
    employees: <><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.1 2.5-4.7 5.5-4.7s4.9 1.6 5.5 4.7"/><path d="M15.5 5.2a3.2 3.2 0 0 1 0 6.1M17 14.5c2 .5 3.2 2 3.6 4.5"/></>,
    tasks: <><path d="M8 6h12M8 12h12M8 18h12"/><path d="m3.5 6 .8.8L5.8 5M3.5 12l.8.8 1.5-1.8M3.5 18l.8.8 1.5-1.8"/></>,
    probation: <><path d="M12 3.2 19 6v5.1c0 4.4-2.5 7.7-7 9.7-4.5-2-7-5.3-7-9.7V6l7-2.8Z"/><path d="m9 11.8 2 2 4-4"/></>,
    coworkers: <><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.3"/><path d="M3 19c.5-3 2.5-4.5 6-4.5s5.5 1.5 6 4.5M15 14.8c2.8-.1 4.5 1.3 5 4.2"/></>,
    meetings: <><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h3M13 13h3M8 16.5h3"/></>,
    office: <><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 7.5h2M14 7.5h2M8 11.5h2M14 11.5h2M8 15.5h2M14 15.5h2M10 20.5v-2.8h4v2.8"/></>,
    memory: <><path d="M12 4.2c-1.7-1.3-4.2-.5-4.7 1.7-2.5-.2-4 2.6-2.6 4.6-1.7 1.9-.6 4.7 1.8 5.1.4 2.5 3.2 3.6 5.2 1.8 2 1.8 4.8.7 5.2-1.8 2.4-.4 3.5-3.2 1.8-5.1 1.4-2-.1-4.8-2.6-4.6-.5-2.2-3-3-4.7-1.7Z"/><path d="M12 5v14M8.5 9.5H12M12 14.5h3.5"/></>,
    reports: <><path d="M4 19.5V11M10 19.5V5M16 19.5v-7M22 19.5H2"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.2 1-.1.2-1.4 2.4-.2.1-1.5-.6a7.5 7.5 0 0 1-1.4.8l-.3 1.6-.2.1h-2.8l-.2-.1-.3-1.6a7.5 7.5 0 0 1-1.4-.8l-1.5.6-.2-.1-1.4-2.4.1-.2 1.2-1a7 7 0 0 1 0-1.6l-1.2-1-.1-.2 1.4-2.4.2-.1 1.5.6a7.5 7.5 0 0 1 1.4-.8l.3-1.6.2-.1h2.8l.2.1.3 1.6a7.5 7.5 0 0 1 1.4.8l1.5-.6.2.1 1.4 2.4-.1.2-1.2 1a7 7 0 0 1 0 1.6Z"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 0 1.3 4"/></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" {...shared}>{paths[name] || paths.overview}</svg>;
}

export function Table({ headers, children }) { return <div className="table-wrap"><table className="data-table"><thead><tr>{headers.map((item) => <th key={item}>{item}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
export function Kpi({ label, value, note, icon, mark, warn }) { return <article className={'kpi ' + (warn ? 'warn' : '')}><div className="kpi-top"><span className="kpi-label">{label}</span><span className="kpi-mark">{icon ? <NavIcon name={icon}/> : mark}</span></div><strong className="kpi-number">{value}</strong>{note && <div className="kpi-note">{note}</div>}</article>; }
export function Toast({ toast }) { return <div id="toast" className={'toast ' + (toast ? 'show ' + (toast.error ? 'error' : '') : '')} role="status" aria-live="polite">{toast?.message || ''}</div>; }
