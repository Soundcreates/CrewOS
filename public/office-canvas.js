const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function officeMetrics(width, height) {
  const scale = Math.min(width, height);
  const avatarRadius = clamp(scale * 0.045, 13, 20);
  return { avatarRadius, deskWidth: clamp(scale * 0.14, 42, 58), deskHeight: clamp(scale * 0.09, 29, 37) };
}

function employeePosition(office, employee) {
  return office.employeePositions?.get(employee.id) || { x: Number(employee.x) || 0, y: Number(employee.y) || 0 };
}

function visibleEmployeePosition(position, width, height, metrics = officeMetrics(width, height)) {
  return { x: clamp(position.x, 0, Math.max(0, 1 - metrics.avatarRadius * 2 / width)), y: clamp(position.y, 0, Math.max(0, 1 - (metrics.avatarRadius * 2 + 20) / height)) };
}

function visibleDeskPosition(desk, width, height, metrics = officeMetrics(width, height)) {
  return { x: clamp(desk.x, 0, Math.max(0, 1 - metrics.deskWidth / width)), y: clamp(desk.y, 0, Math.max(0, 1 - (metrics.deskHeight + 12) / height)) };
}

function inside(point, left, top, width, height) {
  return point.x >= left && point.y >= top && point.x <= left + width && point.y <= top + height;
}

export function hitTestOffice(office, point, width, height, manager = true) {
  if (width <= 0 || height <= 0) return null;
  const { avatarRadius, deskWidth, deskHeight } = officeMetrics(width, height);
  for (const employee of [...(office.employees || [])].reverse()) {
    const position = visibleEmployeePosition(employeePosition(office, employee), width, height, { avatarRadius, deskWidth, deskHeight });
    if (inside(point, position.x * width, position.y * height, avatarRadius * 2, avatarRadius * 2 + 18)) {
      return { type: 'employee', id: employee.id, item: employee, draggable: manager && employee.activity !== 'meeting' };
    }
  }
  if (!manager) return null;
  for (const desk of [...(office.desks || [])].reverse()) {
    const position = visibleDeskPosition(desk, width, height, { avatarRadius, deskWidth, deskHeight });
    const left = position.x * width, top = position.y * height;
    if (inside(point, left, top, deskWidth, deskHeight)) return { type: 'desk', id: desk.id, item: desk };
  }
  for (const room of [...(office.rooms || [])].reverse()) {
    const left = room.x * width, top = room.y * height;
    if (!inside(point, left, top, room.w * width, room.h * height)) continue;
    const resizeSize = Math.min(14, room.w * width * .4, room.h * height * .4);
    const resize = point.x >= left + room.w * width - resizeSize && point.y >= top + room.h * height - resizeSize;
    return { type: 'room', id: room.id, item: room, mode: resize ? 'resize' : 'move' };
  }
  return null;
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function activityOf(employee) {
  const activity = employee.activity || employee.state || 'idle';
  return activity === 'active' ? 'idle' : activity;
}

function drawRoom(ctx, room, index, width, height, selected) {
  const x = room.x * width, y = room.y * height, w = room.w * width, h = room.h * height;
  roundRect(ctx, x, y, w, h, 12);
  ctx.fillStyle = index % 2 ? 'rgba(232,240,235,.94)' : 'rgba(255,255,255,.88)';
  ctx.fill();
  ctx.lineWidth = selected ? 2 : 1;
  ctx.strokeStyle = selected ? '#236b53' : '#cbdad0';
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
  ctx.clip();
  ctx.fillStyle = '#527068';
  ctx.font = '700 12px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(room.name || 'Room', x + 13, y + 11, Math.max(0, w - 26));
  ctx.fillStyle = '#91a69c';
  ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(room.id || '', x + 13, y + 28, Math.max(0, w - 26));
  ctx.restore();
  if (selected) {
    ctx.fillStyle = '#236b53';
    ctx.beginPath();
    ctx.moveTo(x + w - 15, y + h);
    ctx.lineTo(x + w, y + h - 15);
    ctx.lineTo(x + w, y + h);
    ctx.fill();
  }
}

function drawDesk(ctx, desk, office, width, height, metrics, selected) {
  const position = visibleDeskPosition(desk, width, height, metrics);
  const x = position.x * width, y = position.y * height, w = metrics.deskWidth, h = metrics.deskHeight;
  const assignment = office.deskAssignments?.get(desk.id);
  const employee = office.employees?.find((person) => person.id === assignment);
  const color = employee ? stateColor(activityOf(employee)) : '#7f968b';
  ctx.save();
  ctx.shadowColor = 'rgba(23,58,52,.12)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  roundRect(ctx, x + 3, y + 8, w - 6, h - 8, 6);
  ctx.fillStyle = '#dfe9e1';
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x + w * .32, y, w * .36, h * .4, 4);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.strokeStyle = selected ? '#236b53' : '#c4d4c9';
  ctx.lineWidth = selected ? 2 : 1;
  ctx.stroke();
  ctx.fillStyle = color;
  roundRect(ctx, x + w * .36, y + 3, w * .28, 3, 1.5);
  ctx.fill();
  ctx.fillStyle = '#6a8077';
  ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(desk.label || 'Desk', x + w / 2, y + h + 2, w + 18);
  ctx.textAlign = 'start';
}

function stateColor(activity) {
  return ({ working: '#236b53', waiting: '#f0a080', meeting: '#7eacbd', walking: '#528f79', paused: '#c3cbc5', probation: '#9cbfc7', draft: '#d7ef87' })[activity] || '#d7ef87';
}

function drawEmployee(ctx, employee, position, activity, now, width, height, radius, reducedMotion, selected) {
  const x = position.x * width + radius;
  const y = position.y * height + radius;
  const phase = reducedMotion ? 0 : now / (activity === 'walking' ? 95 : activity === 'waiting' ? 230 : 620) + employee.id.length;
  const bob = reducedMotion ? 0 : Math.sin(phase) * (activity === 'walking' ? 2.5 : 1.15);
  const cy = y + bob;
  const color = stateColor(activity);
  const ring = activity === 'working' ? 'rgba(35,107,83,.3)' : activity === 'waiting' ? 'rgba(240,128,91,.28)' : 'rgba(126,172,189,.25)';
  if (['working', 'waiting', 'meeting'].includes(activity)) {
    const pulse = reducedMotion ? 1 : 1 + (Math.sin(now / 540) + 1) * .06;
    ctx.beginPath();
    ctx.arc(x, cy, radius * pulse + 4, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
  }
  ctx.save();
  ctx.shadowColor = 'rgba(23,58,52,.2)';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.arc(x, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = selected ? 3 : 2;
  ctx.strokeStyle = selected ? '#236b53' : '#fff';
  ctx.stroke();
  ctx.fillStyle = ['working', 'meeting', 'walking'].includes(activity) ? '#fff' : '#153b35';
  ctx.font = `750 ${Math.max(10, radius * .68)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(employee.avatar || String(employee.name || 'C').split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase(), x, cy, radius * 1.5);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
  const label = String(employee.name || 'Employee').split(/\s+/)[0];
  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,.95)';
  ctx.strokeText(label, x - Math.max(20, label.length * 3), cy + radius + 14);
  ctx.fillStyle = '#49685f';
  ctx.fillText(label, x - Math.max(20, label.length * 3), cy + radius + 14);
  if (activity === 'waiting') {
    ctx.beginPath(); ctx.arc(x + radius * .7, cy - radius * .7, 8, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.fillStyle = '#bd6848'; ctx.font = '700 12px ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('…', x + radius * .7, cy - radius * .7 + 4); ctx.textAlign = 'start';
  } else if (activity === 'working') {
    ctx.fillStyle = '#fff';
    roundRect(ctx, x + radius * .55, cy + radius * .35, 11, 8, 2); ctx.fill();
    ctx.fillStyle = '#236b53'; ctx.fillRect(x + radius * .55 + 3, cy + radius * .35 + 3, 5, 1.5);
  } else if (activity === 'meeting') {
    ctx.fillStyle = '#fff';
    roundRect(ctx, x + radius * .55, cy - radius * .95, 18, 11, 4); ctx.fill();
    ctx.beginPath(); ctx.arc(x + radius * .55 + 6, cy - radius * .95 + 5, 1.2, 0, Math.PI * 2); ctx.arc(x + radius * .55 + 11, cy - radius * .95 + 5, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#467a8a'; ctx.fill();
  } else if (activity === 'walking') {
    ctx.strokeStyle = '#528f79'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 4, cy + radius + 2); ctx.lineTo(x - 4 + Math.sin(phase) * 3, cy + radius + 5); ctx.moveTo(x + 4, cy + radius + 2); ctx.lineTo(x + 4 - Math.sin(phase) * 3, cy + radius + 5); ctx.stroke();
  }
  ctx.textAlign = 'start';
}

function drawOffice(ctx, office, width, height, now, reducedMotion, drag, transits, selectedId) {
  const metrics = officeMetrics(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#f1f5f0';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(195,211,198,.62)';
  for (let x = 9; x < width; x += 20) for (let y = 9; y < height; y += 20) {
    ctx.beginPath(); ctx.arc(x, y, 1, 0, Math.PI * 2); ctx.fill();
  }
  for (const [index, room] of (office.rooms || []).entries()) drawRoom(ctx, room, index, width, height, drag?.hit.type === 'room' && drag.hit.id === room.id);
  for (const desk of office.desks || []) drawDesk(ctx, desk, office, width, height, metrics, drag?.hit.type === 'desk' && drag.hit.id === desk.id);
  for (const employee of office.employees || []) {
    const position = office.employeePositions?.get(employee.id) || employeePosition(office, employee);
    const transit = transits.get(employee.id);
    let visiblePosition = position;
    let activity = activityOf(employee);
    if (transit) {
      const progress = clamp((now - transit.started) / transit.duration, 0, 1);
      const eased = progress * progress * (3 - 2 * progress);
      visiblePosition = { x: transit.from.x + (position.x - transit.from.x) * eased, y: transit.from.y + (position.y - transit.from.y) * eased };
      if (progress < 1) activity = 'walking';
      else transits.delete(employee.id);
    }
    if (drag?.hit.type === 'employee' && drag.hit.id === employee.id && drag.moved) {
      visiblePosition = office.employeePositions.get(employee.id);
      activity = 'walking';
    }
    visiblePosition = visibleEmployeePosition(visiblePosition, width, height, metrics);
    drawEmployee(ctx, employee, visiblePosition, activity, now, width, height, metrics.avatarRadius, reducedMotion, selectedId === employee.id);
  }
  if (drag?.hit.type === 'room' && drag.hit.mode === 'resize') {
    ctx.fillStyle = '#236b53';
    const room = drag.hit.item, x = (room.x + room.w) * width, y = (room.y + room.h) * height;
    const size = Math.min(14, room.w * width * .4, room.h * height * .4);
    ctx.beginPath(); ctx.moveTo(x - size, y); ctx.lineTo(x, y - size); ctx.lineTo(x, y); ctx.fill();
  }
}

export function mountOfficeCanvas(canvas, office, { manager = false, previousPositions = new Map(), onActivate = () => {}, onMoveEmployee = async () => {}, onError = () => {} } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { refresh() {}, destroy() {} };
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let reducedMotion = Boolean(reducedMotionQuery?.matches);
  let width = 0, height = 0, pixelRatio = 1, frame = 0, visible = true, disposed = false, drag = null, selectedId = null;
  const transits = new Map();
  const positions = office.employeePositions || new Map();
  const now = () => performance.now();
  for (const employee of office.employees || []) {
    const previous = previousPositions.get(employee.id), current = positions.get(employee.id);
    if (previous && current && Math.hypot(previous.x - current.x, previous.y - current.y) > .025) transits.set(employee.id, { from: previous, started: now(), duration: 700 });
  }

  function draw(timestamp = now()) {
    if (disposed || !width || !height) return;
    drawOffice(ctx, office, width, height, timestamp, reducedMotion, drag, transits, selectedId);
  }
  function stopFrame() { if (frame) cancelAnimationFrame(frame); frame = 0; }
  function animate(timestamp) {
    frame = 0;
    if (disposed || !visible || document.hidden) return;
    draw(timestamp);
    const animating = width > 0 && height > 0 && !reducedMotion && ((office.employees || []).length > 0 || transits.size > 0 || drag?.moved);
    if (animating) frame = requestAnimationFrame(animate);
  }
  function scheduleDraw() {
    draw();
    if (visible && !document.hidden && width > 0 && height > 0 && !reducedMotion && !frame && ((office.employees || []).length > 0 || transits.size > 0 || drag?.moved)) frame = requestAnimationFrame(animate);
  }
  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width; height = bounds.height;
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const nextWidth = Math.max(1, Math.round(width * pixelRatio)), nextHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== nextWidth || canvas.height !== nextHeight) { canvas.width = nextWidth; canvas.height = nextHeight; }
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    scheduleDraw();
  }
  function localPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, width: bounds.width, height: bounds.height };
  }
  function pointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const point = localPoint(event);
    const hit = hitTestOffice(office, point, point.width, point.height, manager);
    if (!hit || (hit.type === 'employee' && !hit.draggable)) {
      drag = hit ? { hit, startX: point.x, startY: point.y, moved: false, start: null } : null;
      if (drag) canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    let start;
    if (hit.type === 'employee') start = visibleEmployeePosition(positions.get(hit.id) || employeePosition(office, hit.item), point.width, point.height);
    else if (hit.type === 'desk') start = visibleDeskPosition(hit.item, point.width, point.height);
    else start = { x: hit.item.x, y: hit.item.y, w: hit.item.w, h: hit.item.h };
    drag = { hit, startX: point.x, startY: point.y, start, moved: false };
    canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }
  function pointerMove(event) {
    const point = localPoint(event);
    if (!drag) {
      const hit = hitTestOffice(office, point, point.width, point.height, manager);
      canvas.style.cursor = hit?.type === 'employee' ? (hit.draggable ? 'grab' : 'pointer') : hit?.mode === 'resize' ? 'nwse-resize' : hit ? 'grab' : 'default';
      return;
    }
    if (!drag.start) return;
    if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > 4) drag.moved = true;
    if (!drag.moved) return;
    const dx = (point.x - drag.startX) / point.width, dy = (point.y - drag.startY) / point.height;
    if (drag.hit.type === 'room' && drag.hit.mode === 'resize') {
      drag.hit.item.w = clamp(drag.start.w + dx, .05, 1 - drag.start.x);
      drag.hit.item.h = clamp(drag.start.h + dy, .05, 1 - drag.start.y);
    } else {
      const metrics = officeMetrics(point.width, point.height);
      const size = drag.hit.type === 'room' ? { w: drag.start.w, h: drag.start.h } : drag.hit.type === 'desk' ? { w: metrics.deskWidth / point.width, h: (metrics.deskHeight + 12) / point.height } : { w: .1, h: .2 };
      const x = clamp(drag.start.x + dx, 0, 1 - size.w);
      const y = clamp(drag.start.y + dy, 0, 1 - size.h);
      if (drag.hit.type === 'employee') positions.set(drag.hit.id, { x, y });
      else Object.assign(drag.hit.item, { x, y });
    }
    event.preventDefault();
    scheduleDraw();
  }
  async function pointerUp() {
    if (!drag) return;
    const current = drag; drag = null;
    if (current.hit.type === 'employee' && current.moved) {
      const next = positions.get(current.hit.id);
      selectedId = current.hit.id;
      scheduleDraw();
      try { await onMoveEmployee(current.hit.id, next.x, next.y); }
      catch (error) { positions.set(current.hit.id, current.start); onError(error); scheduleDraw(); }
      return;
    }
    if (current.moved) { scheduleDraw(); return; }
    selectedId = current.hit.type === 'employee' ? current.hit.id : null;
    onActivate(current.hit);
    scheduleDraw();
  }
  function pointerCancel() {
    if (!drag) return;
    const current = drag; drag = null;
    if (current.start && current.moved) {
      if (current.hit.type === 'employee') positions.set(current.hit.id, current.start);
      else Object.assign(current.hit.item, current.start);
    }
    scheduleDraw();
  }
  function visibilityChange() {
    if (document.hidden) stopFrame();
    else scheduleDraw();
  }
  function motionChange(event) { reducedMotion = event.matches; scheduleDraw(); }
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerCancel);
  document.addEventListener('visibilitychange', visibilityChange);
  if (reducedMotionQuery?.addEventListener) reducedMotionQuery.addEventListener('change', motionChange);
  else reducedMotionQuery?.addListener?.(motionChange);
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (resizeObserver) resizeObserver.observe(canvas);
  else window.addEventListener('resize', resize);
  let intersectionObserver;
  if (typeof IntersectionObserver === 'function') {
    intersectionObserver = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) scheduleDraw(); else stopFrame(); });
    intersectionObserver.observe(canvas);
  }
  resize();

  return {
    refresh: scheduleDraw,
    destroy() {
      if (disposed) return;
      disposed = true;
      stopFrame();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', pointerUp);
      canvas.removeEventListener('pointercancel', pointerCancel);
      document.removeEventListener('visibilitychange', visibilityChange);
      if (reducedMotionQuery?.removeEventListener) reducedMotionQuery.removeEventListener('change', motionChange);
      else reducedMotionQuery?.removeListener?.(motionChange);
      if (!resizeObserver) window.removeEventListener('resize', resize);
      drag = null;
    },
  };
}
