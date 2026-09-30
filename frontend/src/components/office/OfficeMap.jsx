import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { mountOfficeCanvas } from './canvas.js';

export function LiveOffice({ office, manager, onEmployee, onError, notify, onEdit, onModel }) {
  const canvas = useRef(null), controller = useRef(null), previous = useRef(new Map());
  const [coffeeBreak, setCoffeeBreak] = useState(null);
  const updateCoffeeBreak = useCallback((state) => setCoffeeBreak(state.active ? state : null), []);
  const officeModel = useMemo(() => {
    const rooms = office.rooms || [], desks = office.desks || [], employees = office.employees || [];
    const meetings = (office.meetings || []).filter((meeting) => ['briefing', 'in_meeting'].includes(meeting.status));
    const meetingRoom = rooms.find((room) => /meeting|review/i.test((room.id || '') + ' ' + (room.name || ''))) || rooms[0];
    const meetingPositions = new Map();
    for (const meeting of meetings) {
      const ids = meeting.participantIds || [];
      const seats = [[.31, .57], [.69, .57], [.31, .78], [.69, .78], [.16, .66], [.84, .66]];
      ids.forEach((id, index) => {
        if (meetingRoom && !meetingPositions.has(id)) {
          const [seatX, seatY] = seats[index % seats.length];
          meetingPositions.set(id, { x: meetingRoom.x + meetingRoom.w * seatX - .025, y: meetingRoom.y + meetingRoom.h * seatY - .04 });
        }
      });
    }
    const assigned = new Map();
    for (const desk of desks) { const person = employees.find((item) => ![...assigned.values()].includes(item.id) && Math.abs(Number(item.x) - desk.x) < .003 && Math.abs(Number(item.y) - desk.y) < .003); if (person) assigned.set(desk.id, person.id); }
    const employeePositions = new Map(employees.map((employee, index) => {
      const activity = employee.activity || (employee.state === 'active' ? 'idle' : employee.state);
      const desk = !['working', 'waiting', 'meeting'].includes(activity) ? desks.find((item) => assigned.get(item.id) === employee.id) : null;
      const position = activity === 'meeting' ? meetingPositions.get(employee.id) : null;
      return [employee.id, { x: Math.max(.02, Math.min(.9, position?.x ?? desk?.x ?? employee.x ?? ((index % 5) * .13 + .2))), y: Math.max(.02, Math.min(.8, position?.y ?? desk?.y ?? employee.y ?? ((index % 4) * .17 + .2))) }];
    }));
    return { ...office, rooms, desks, employees, employeePositions, deskAssignments: assigned };
  }, [office]);
  useEffect(() => {
    const node = canvas.current; if (!node) return;
    const current = new Map(officeModel.employeePositions);
    onModel(officeModel);
    controller.current = mountOfficeCanvas(node, officeModel, { manager, previousPositions: previous.current,
      onCoffeeBreakChange: updateCoffeeBreak,
      onActivate: (hit) => hit.type === 'employee' ? onEmployee(hit.id) : manager && onEdit(hit.type, hit.item),
      onMoveEmployee: async (id, x, y) => {
        await api('/api/office/employees/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ x, y }) });
        const old = officeModel.employees.find((person) => person.id === id); if (old) Object.assign(old, { x, y });
        notify('Desk position saved.');
      }, onError });
    previous.current = current;
    return () => { controller.current?.destroy(); controller.current = null; };
  }, [officeModel, manager, onEmployee, onEdit, onError, notify, onModel, updateCoffeeBreak]);
  const employees = office.employees || [];
  const available = employees.some((person) => !['meeting', 'paused', 'draft', 'probation', 'walking'].includes(person.activity || person.state));
  const working = employees.filter((person) => ['working', 'active'].includes(person.activity || person.state)).length;
  const phases = { walking: 'Walking to the coffee machine', brewing: 'Making a fresh cup', drinking: 'Taking a coffee break', returning: 'Heading back to work' };
  const label = (office.rooms || []).length + ' rooms, ' + (office.desks || []).length + ' desks, ' + employees.length + ' employees.';
  function beginCoffeeBreak() {
    if (!controller.current?.startCoffeeBreak()) notify('No teammate is available for a coffee break right now.');
  }
  return <>
    <div className="office-map-toolbar">
      <div className="office-map-presence"><span className="office-live-pip"/><div><b>Office is live</b><small>{working} working · {employees.length} teammates</small></div></div>
      <button className="btn btn-primary coffee-break-button" type="button" onClick={beginCoffeeBreak} disabled={!available || coffeeBreak?.active} aria-label="Send an available teammate for a coffee break">
        <span aria-hidden="true">☕</span>{coffeeBreak?.active ? 'Break in progress' : 'Coffee break'}
      </button>
    </div>
    {coffeeBreak?.active && <div className="coffee-break-status" role="status" aria-live="polite"><span className="coffee-status-dot"/>{coffeeBreak.employeeName} · {phases[coffeeBreak.phase] || 'On a coffee break'}</div>}
    <div id="office-map" className={'office-preview office-map ' + (manager ? 'editable' : '')}>
      <canvas ref={canvas} id="office-canvas" className="office-canvas" role="img" aria-label={'Illustrated office floor map with a coffee machine and team meeting table. ' + label} aria-describedby="office-directory-hint" tabIndex="0"/>
    </div>
    <div className="map-legend" aria-label="Worker status legend"><span className="legend-item"><i className="legend-dot green"/>Working</span><span className="legend-item"><i className="legend-dot walking"/>Walking</span><span className="legend-item"><i className="legend-dot orange"/>Waiting</span><span className="legend-item"><i className="legend-dot blue"/>Meeting</span><span className="legend-item"><i className="legend-dot"/>Idle / draft</span></div>
  </>;
}
