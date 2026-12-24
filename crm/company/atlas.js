// Единая карта 020. Данные улиц, координаты и фильтры остаются в браузере.
(() => {
'use strict';

const ORIGIN = [37.62, 55.751]; // [lng, lat]
const pane = document.getElementById('pane-map');
const colors = ['#2f5bea', '#0f9d76', '#9333ea', '#d97706', '#e11d48', '#0284c7'];
const statusLabel = s => s === 'no_trip' ? 'Нет рейса' : AlmalyViews.SHIP_STATES[s]?.label || s;
const dayLabel = d => d === 'none' ? 'Без даты' : d.split('-').reverse().join('.');
const by = id => pane.querySelector('#' + id);
const isDark = () => document.documentElement.dataset.theme === 'dark';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const groundOffline = '<canvas class="gstatic"></canvas><canvas class="gline"></canvas><div class="gmarks"></div>' +
  '<div class="maplegal" id="atLegal">OpenFreeMap · OpenMapTiles · © OpenStreetMap contributors (ODbL)</div>';

let cachedPaths;
function buildOfflineMap(host, onBreakpoint) {
  host.classList.add('is-offline');
  host.innerHTML = groundOffline;
  const bg = host.querySelector('.gstatic'), line = host.querySelector('.gline'), markers = host.querySelector('.gmarks');
  const limit = (v, min, max) => Math.max(min, Math.min(v, max));
  let pins = [], w, h, scale, ox, oy, current, cache, pad, paint, anim, settle, autoFit, goal, layoutScale;
  const project = ([x, y]) => [(1024 * (x + 180) / 360 - 619) * 4096, (512 * (1 - Math.asinh(Math.tan(y * Math.PI / 180)) / Math.PI) - 320) * 4096];
  const xy = p => { const [x, y] = project(p); return [ox + x * scale, oy + y * scale]; };
  function ctx(c, width, height) {
    const ratio = Math.min(2, devicePixelRatio || 1, Math.sqrt(7200000 / Math.max(1, width * height)));
    const cw = Math.round(width * ratio), ch = Math.round(height * ratio);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext('2d');
    g.setTransform(cw / width, 0, 0, ch / height, 0, 0);
    g.clearRect(0, 0, width, height);
    return g;
  }
  function streets() {
    const dark = isDark();
    const width = w + 2 * pad, height = h + 2 * pad;
    Object.assign(bg.style, { left: -pad + 'px', top: -pad + 'px', width: width + 'px', height: height + 'px', transform: 'none' });
    const g = ctx(bg, width, height);
    g.fillStyle = dark ? '#141f32' : '#eaf0f6';
    g.fillRect(0, 0, width, height);
    if (typeof geo !== 'undefined') {
      cachedPaths ??= Object.fromEntries(Object.entries(geo).map(([k, v]) => [k, new Path2D(v)]));
      g.save(); g.translate(ox + pad, oy + pad); g.scale(scale, scale); g.lineJoin = g.lineCap = 'round';
      for (const [k, a, b, t] of [
        ['blocks', '#1e2b43', '#dfe7ef'], ['grass', '#173739', '#d3eddc'], ['park', '#143a38', '#c1e7d2'],
        ['wood', '#16423e', '#b9e3ca'], ['river', '#21537c', '#92ccf5'], ['rail', '#34415a', '#b8c5d2', 1],
        ['minor', '#303e58', '#ffffff', 2.4], ['primary', '#101d33', '#cedae7', 5], ['major', '#0d1729', '#bfcede', 7],
        ['primary', '#3b4b69', '#fff', 3.3], ['major', '#556781', '#fffdf4', 5],
      ]) {
        const path = cachedPaths[k];
        if (!path) continue;
        g.strokeStyle = g.fillStyle = dark ? a : b;
        if (!t) g.fill(path); else { g.lineWidth = t / scale; g.stroke(path); }
      }
      g.restore();
    }
    cache = { scale, ox, oy };
  }
  function layer() {
    clearTimeout(settle);
    if (!cache) return streets();
    const k = scale / cache.scale, dx = ox + pad - (cache.ox + pad) * k, dy = oy + pad - (cache.oy + pad) * k;
    if (dx > pad || dy > pad || dx + (w + 2 * pad) * k < w + pad || dy + (h + 2 * pad) * k < h + pad || k > 2) return streets();
    bg.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + k + ')';
    if (Math.abs(k - 1) > 0.0001) settle = setTimeout(streets, 135);
  }
  function layoutPins() {
    layoutScale = scale;
    const used = new Map(), cell = (x, y) => Math.floor(x / 42) + ',' + Math.floor(y / 42);
    for (const pin of pins) {
      let x = pin.world[0] * scale, y = pin.world[1] * scale;
      for (let round = 0; round < 6; round++) {
        let changed = false;
        const nb = [];
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const b = used.get(cell(x + i * 42, y + j * 42)); if (b) nb.push(...b); }
        for (const [u, v] of nb.sort((a, b) => a[2] - b[2])) {
          const dx = x - u, dy = y - v, d = Math.hypot(dx, dy);
          if (d >= 41.95) continue;
          const ang = d > 0.01 ? Math.atan2(dy, dx) : pin.index * 2.4;
          x = u + 42 * Math.cos(ang); y = v + 42 * Math.sin(ang); changed = true;
        }
        if (!changed) break;
      }
      const k = cell(x, y);
      if (!used.has(k)) used.set(k, []);
      used.get(k).push([x, y, pin.index]);
      pin.x = x; pin.y = y;
    }
  }
  function draw() {
    paint = 0;
    if (!w || !h || !scale) return;
    layer();
    const g = ctx(line, w, h);
    if (layoutScale !== scale) layoutPins();
    for (const pin of pins) {
      const a = ox + pin.world[0] * scale, b = oy + pin.world[1] * scale;
      const x = ox + pin.x, y = oy + pin.y;
      if (Math.hypot(x - a, y - b) > 1) {
        g.beginPath(); g.moveTo(a, b); g.lineTo(x, y);
        g.strokeStyle = isDark() ? '#dadffba0' : '#303e5a80'; g.lineWidth = 1.5; g.stroke();
      }
      pin.node.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%)';
    }
  }
  const schedule = () => { if (!paint) paint = requestAnimationFrame(draw); };
  const stop = () => { cancelAnimationFrame(anim); clearTimeout(autoFit); goal = null; };
  function go(s, x, y, ms = 220) {
    stop();
    if (!scale || !ms || reduceMotion()) { scale = s; ox = x; oy = y; schedule(); return; }
    const start = performance.now(), from = scale, left = ox, top = oy; goal = s;
    function tick(now) {
      const t = limit((now - start) / ms, 0, 1), u = 1 - (1 - t) ** 3;
      scale = from * (s / from) ** u;
      const f = Math.abs(s - from) < 1e-8 ? u : (scale - from) / (s - from);
      ox = left + (x - left) * f; oy = top + (y - top) * f;
      cancelAnimationFrame(paint); draw();
      if (t < 1) anim = requestAnimationFrame(tick); else goal = null;
    }
    anim = requestAnimationFrame(tick);
  }
  function bounds(card = false) {
    const sidebar = w > 850 && by('atControls')?.classList.contains('expanded');
    const left = sidebar ? 408 : 36, right = w - 74;
    const top = Math.min(h * 0.35, sidebar ? 74 : 110);
    const bottom = h - Math.min(h * 0.38, card ? 200 : 120);
    return { left, right, top, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
  }
  function fit(ms = 240) {
    if (!w || !h) return;
    const pts = (pins.length ? pins.map(p => p.pt) : [ORIGIN]).map(project);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
    const box = bounds();
    const s = Math.max(0.00005, Math.min((box.right - box.left) / (r - l || 1), (box.bottom - box.top) / (b - t || 1), pins.length ? 0.24 : 0.1));
    go(s, box.x - (r + l) * s / 2, box.y - (t + b) * s / 2, ms);
  }
  function focus(id, fromList) {
    current = id;
    pins.forEach(({ node, id: pid }) => { node.classList.toggle('focused', current === pid); node.setAttribute('aria-pressed', String(current === pid)); });
    const pin = pins.find(o => o.id === id);
    if (!pin) return;
    const [x, y] = project(pin.pt), box = bounds(true);
    if (fromList) { const s = Math.max(scale, 0.18); go(s, box.x - x * s, box.y - y * s, 260); }
    else {
      const [u, v] = xy(pin.pt);
      const dx = limit(u, box.left, box.right) - u, dy = limit(v, box.top, box.bottom) - v;
      if (dx || dy) go(scale, ox + dx, oy + dy, 170);
    }
  }
  function zoom(d, x, y, ms = 180) {
    const box = bounds(); x ??= box.x; y ??= box.y;
    const s = limit((ms && goal || scale) * 2 ** d, Math.min(0.003, scale || 0.05), 0.85), k = s / (scale || 0.05);
    go(s, x + (ox - x) * k, y + (oy - y) * k, ms);
  }
  function update(list) {
    const first = !scale;
    markers.replaceChildren(); layoutScale = null;
    pins = list.map((o, i) => {
      const node = document.createElement('button');
      node.className = 'zpin'; node.style.setProperty('--pin', o.color);
      node.ariaLabel = (i + 1) + '. ' + o.addr; node.innerHTML = '<i class="mp-ring"></i><b>' + (i + 1) + '</b>';
      node.dataset.pin = o.id;
      markers.appendChild(node);
      return { node, index: i, pt: o.pt, id: o.id, world: project(o.pt) };
    });
    stop();
    if (first) fit(0); else { schedule(); if (pins.length) autoFit = setTimeout(() => fit(200), 85); }
  }
  function resize() {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height || (w === width && h === height)) return;
    const changed = w && (w > 850) !== (width > 850);
    if (scale) { stop(); ox += (width - w) / 2; oy += (height - h) / 2; }
    w = width; h = height; cache = null; pad = Math.round(limit(Math.max(w, h) * 0.18, 135, 320));
    if (changed) onBreakpoint?.(w > 850);
    if (changed || (!scale && pins.length)) fit(0); else if (scale) schedule();
  }
  resize();
  const obs = new ResizeObserver(resize); obs.observe(host);
  const fingers = new Map(); let moved = false, start;
  const local = e => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const center = () => { const [[x, y], [u, v] = [x, y]] = fingers.values(); return [(x + u) / 2, (y + v) / 2, Math.hypot(u - x, v - y)]; };
  host.onpointerdown = e => { if (e.button !== 0 || e.target.closest('a')) return; stop(); if (!fingers.size) moved = false; fingers.set(e.pointerId, local(e)); start = center(); if (fingers.size > 1) moved = true; e.target.setPointerCapture(e.pointerId); };
  host.onpointermove = e => { if (!fingers.has(e.pointerId)) return; fingers.set(e.pointerId, local(e)); const [x, y, d] = center(), [u, v, prev] = start; if (!moved && Math.hypot(x - u, y - v) < 3) return; moved = true; const s = prev && d ? limit(scale * d / prev, Math.min(0.003, scale), 0.85) : scale; ox = x + (ox - u) * s / scale; oy = y + (oy - v) * s / scale; scale = s; start = [x, y, d]; schedule(); };
  host.onpointercancel = host.onlostpointercapture = host.onpointerup = e => { if (fingers.delete(e.pointerId) && fingers.size) start = center(); };
  host.addEventListener('click', e => { if (moved && e.detail) { e.preventDefault(); e.stopPropagation(); return; } if (!e.target.closest('a,button') && !window.companyOfflineMap) choose(null); }, true);
  host.addEventListener('wheel', e => { e.preventDefault(); if (!scale) return;
    if (e.ctrlKey) zoom(limit(-e.deltaY * .014, -.55, .55), ...local(e), 0);
    else if (e.deltaMode || (!e.deltaX && [100,120].includes(Math.abs(e.deltaY)))) zoom(-Math.sign(e.deltaY) * .36, ...local(e), 140);
    else { stop(); ox -= e.deltaX; oy -= e.deltaY; schedule(); } }, { passive: false });
  // Safari sends the cumulative pinch scale, unlike Ctrl+wheel in Chromium.
  let pinch = 1;
  host.addEventListener('gesturestart', e => { e.preventDefault(); pinch = 1; }, { passive: false });
  host.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (fingers.size > 1 || !(e.scale > 0) || !scale) return;
    const point = Number.isFinite(e.clientX) && Number.isFinite(e.clientY) ? local(e) : [w / 2, h / 2];
    zoom(Math.log2(e.scale / pinch), ...point, 0);
    pinch = e.scale;
  }, { passive: false });
  host.addEventListener('gestureend', e => { e.preventDefault(); pinch = 1; }, { passive: false });
  return {
    isOffline: true,
    update,
    focus,
    fit,
    zoom,
    setTheme() { cache = null; schedule(); },
    dispose() { stop(); clearTimeout(settle); cancelAnimationFrame(paint); obs.disconnect(); },
  };
}

// The private order viewer never sends stop coordinates to a third party.
if (document.documentElement.hasAttribute('data-orders-readonly')) {
  window.companyOfflineMap = buildOfflineMap;
  return;
}

let atlas = null;
let all = [], shown = [], selection = null;
window.companyRouteSelection = ids => {
  selection = new Set(ids);
  if (atlas) {
    by('atControls').querySelectorAll('input,select').forEach(el => (el.value = ''));
    refresh();
  }
};

const searchText = value => String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
function sourceName(channel) {
  if (!channel) return '';
  if (/яндекс|yandex|^ym(?:_|$)/i.test(channel)) return 'Яндекс Маркет';
  return typeof channelLabel === 'function' ? channelLabel(channel) : channel;
}

function rows() {
  const external = window.external020?.() || {};
  const orders = new Map([...state.orders, ...(external.orders || [])].map(o => [o.id, o]));
  const runs = [...state.rawShipments, ...(external.shipments || [])];
  const staff = new Map(state.staff.map(s => [s.id, s.display_name]));
  // The delivery sheet has names only. Merge a filter with a CRM courier
  // solely when the name matches a single member of staff.
  const named = new Map();
  for (const [id, name] of staff) if (name) named.set(name, named.has(name) ? null : id);
  function courierId(s) {
    if (s.method === 'pickup' || s.method === 'carrier') return s.method;
    if (staff.has(s.courier_id)) return s.courier_id;
    const name = String(s.courierName || '').trim();
    return named.get(name) || s.courier_id || name || 'none';
  }
  const drivers = [...new Set(runs.map(courierId).filter(id => id !== 'none'))].sort();
  return runs.map(s => {
    const o = orders.get(s.order_id);
    const addr = s.address || (o?.partial ? '' : o?.address) || 'Без адреса';
    const courier = courierId(s);
    const driver = s.method === 'pickup' ? 'Самовывоз' : s.method === 'carrier' ? 'ТК' :
      staff.get(courier) || s.courierName || (s.courier_id ? 'Курьер' : 'Без курьера');
    const cb = s.number_1c || o?.cb || (o ? '№ ' + o.number : 'Рейс ' + s.id.slice(0, 6));
    const pt = [Number(s.lng), Number(s.lat)];
    const valid = String(s.lng ?? '').trim() && String(s.lat ?? '').trim() && Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]) && Math.abs(pt[0]) <= 180 && Math.abs(pt[1]) <= 85 && (pt[0] !== 0 || pt[1] !== 0);
    const client = o?.client || s.recipient || '';
    const channel = sourceName(o?.channel);
    const sourceStatus = o?.external && o.sourceStatus;
    const status = o?.state === 'cancelled' ? 'cancelled' : s.state;
    const driverIdx = drivers.indexOf(courier);
    return {
      id: s.id,
      order: s.order_id,
      number: o?.number && cb !== '№ ' + o.number ? o.number : '',
      cb,
      addr,
      courier,
      driver,
      client,
      pt: valid ? pt : null,
      channel,
      date: s.scheduled_on || 'none',
      time: s.delivery_window || '',
      status: s.marketOnly ? 'no_trip' : sourceStatus && sourceStatus !== statusLabel(status) ? sourceStatus : status,
      marketStatus: s.marketOnly ? sourceStatus : '',
      color: driverIdx >= 0 ? colors[driverIdx % colors.length] : '#64748b',
      search: searchText([addr, client, s.recipient, cb, o?.number, s.phone || o?.phone, driver, channel, o?.itemsSummary].join(' ')),
    };
  });
}

function select(row) {
  if (!row) return;
  if (row.order?.startsWith('ext-')) return window.openFeedOrder020(row.order);
  if (getCaps().isPureCourier) {
    switchTab('courier');
    AlmalyViews.selectShipment(row.id);
  } else {
    window.companyOpenOrder(row.order);
  }
}

function choose(row, move = true) {
  const card = by('atCard');
  if (!card) return;
  card.hidden = !row;
  pane.classList.toggle('at-has-card', Boolean(row));
  pane.querySelectorAll('[data-focus]').forEach(b => (b.ariaPressed = String(b.dataset.focus === row?.id)));
  atlas?.focus(row?.id, move);
  if (!row) { card.replaceChildren(); return; }

  const stopIdx = shown.findIndex(r => r.id === row.id);
  const stopLabel = stopIdx >= 0 ? String(stopIdx + 1) : '–';
  const chBadge = row.channel ? '<span class="at-badge ch">' + esc(row.channel) + '</span>' : '';
  const noGpsBadge = !row.pt ? '<span class="at-nogps-tag">Без координат</span>' : '';
  const metaParts = [row.cb, row.number, row.client, row.marketStatus || row.driver,
    dayLabel(row.date), row.time || 'Без окна'].filter(Boolean);

  card.innerHTML =
    '<div class="at-card-head">' +
      '<div class="at-card-badges">' +
        '<span class="at-card-num" style="--pin:' + row.color + '">' + stopLabel + '</span>' +
        chBadge +
        '<span class="at-badge">' + esc(statusLabel(row.status)) + '</span>' +
        noGpsBadge +
      '</div>' +
      '<div class="at-card-addr">' + esc(row.addr) + '</div>' +
      '<div class="at-card-meta">' + esc(metaParts.join(' · ')) + '</div>' +
    '</div>' +
    '<div class="at-card-acts">' +
      '<button type="button" class="btn pri sm">' + (getCaps().isPureCourier && !row.order?.startsWith('ext-') ? 'К рейсу' : 'Подробнее') + ' →</button>' +
    '</div>' +
    '<button type="button" class="at-close" aria-label="Закрыть карточку">×</button>';

  card.querySelector('.btn').onclick = () => select(row);
  card.querySelector('.at-close').onclick = () => choose(null);
}

function refresh() {
  const terms = searchText(by('atFind')?.value).split(' ');
  const accept = (field, v) => !by(field)?.value || by(field).value === v;
  const scope = selection ? all.filter(r => selection.has(r.id)) : all;
  const matches = scope.filter(
    r => accept('atDriver', r.courier) && accept('atState', r.status) && accept('atDay', r.date) && accept('atChannel', r.channel) && terms.every(t => r.search.includes(t))
  );
  shown = matches.filter(r => r.pt);
  const missing = matches.filter(r => !r.pt);
  atlas?.update(shown);
  choose(null);
  by('atCount').textContent =
    'На карте ' + shown.length + ' из ' + scope.length + (selection ? ' · из доставки' : '') + (missing.length ? ' · без GPS ' + missing.length : '');
  by('atList').innerHTML = matches.length
    ? [...shown, ...missing]
        .map((r, i) => {
          const hasGps = Boolean(r.pt);
          const num = hasGps ? String(i + 1) : '–';
          const tag = hasGps ? '' : '<span class="at-nogps-tag">Без координат</span>';
          const sub = [r.cb, r.status === 'no_trip' ? 'Нет рейса' : r.driver, r.channel,
            dayLabel(r.date), r.time || r.marketStatus || statusLabel(r.status)].filter(Boolean).join(' · ');
          return (
            '<button type="button" data-focus="' + esc(r.id) + '" style="--pin:' + r.color + '">' +
              '<i class="' + (hasGps ? '' : 'no-gps') + '">' + num + '</i>' +
              '<span><b>' + esc(r.addr) + tag + '</b><small>' + esc(sub) + '</small></span>' +
            '</button>'
          );
        })
        .join('')
    : '<p>Рейсов по фильтру нет</p>';
}

function reset() {
  selection = null;
  by('atControls')?.querySelectorAll('input,select').forEach(el => (el.value = ''));
  refresh();
  atlas?.fit(260);
}

function options(field, label = x => x) {
  const labels = new Map(all.map(r => [r[field], label(r[field], r)]));
  return Array.from(labels)
    .sort()
    .filter(([key]) => key)
    .map(([key, name]) => '<option value="' + esc(key) + '">' + esc(name) + '</option>')
    .join('');
}

// Replace the web shell's map pre-loader as well as its renderer.
ensureOpenFreeMap = async () => {};

window.companyDisposeMap = () => {
  selection = null;
  if (!atlas) return;
  atlas.dispose();
  atlas = null;
  shown = [];
  all = [];
  pane.classList.remove('at-has-card');
  pane.replaceChildren();
  pane.onclick = null;
};

renderMap = () => {
  if (state.tab !== 'map' || !getCaps().canSeeMap) return;
  const fresh = rows(), theme = document.documentElement.dataset.theme;
  if (atlas && (!state.mapCourier || state.mapCourier === 'all') && JSON.stringify(fresh) === JSON.stringify(all)) {
    if (pane.dataset.palette !== theme) {
      pane.dataset.palette = theme;
      atlas.setTheme();
    }
    return;
  }
  pane.dataset.palette = theme;
  const restore = atlas ? [...by('atControls').querySelectorAll('select,input')].map(el => [el.id, el.value]) : [];
  const keep = selection;
  window.companyDisposeMap();
  selection = keep;
  all = fresh;

  const isCourier = getCaps().isPureCourier;
  pane.innerHTML =
    '<div class="gmap" id="atMapHost"></div>' +
    '<section class="at-ctrl" id="atControls">' +
      '<div class="at-glass at-bar">' +
        '<button type="button" aria-label="Назад" id="atBack">←</button>' +
        '<input type="search" id="atFind" placeholder="Адрес, заказ, клиент, ЦБ" aria-label="Поиск рейса">' +
        '<button type="button" id="atToggle" aria-expanded="false">Фильтры</button>' +
      '</div>' +
      '<div class="at-glass at-box">' +
        '<button type="button" class="at-handle" id="atSheetHandle" aria-label="Раскрыть или свернуть список остановок"><i></i></button>' +
        '<div class="at-info">' +
          '<div class="at-info-meta"><strong id="atCount"></strong></div>' +
          '<button type="button" id="atReset">Сбросить</button>' +
        '</div>' +
        '<div id="atFilters">' +
          '<select id="atDriver" aria-label="Курьер" ' + (isCourier ? 'hidden' : '') + '><option value="">Все курьеры</option>' + options('courier', (_, r) => r.driver) + '</select>' +
          '<select id="atDay" aria-label="Дата"><option value="">Все даты</option>' + options('date', dayLabel) + '</select>' +
          '<select id="atState" aria-label="Статус"><option value="">Все статусы</option>' + options('status', statusLabel) + '</select>' +
          '<select id="atChannel" aria-label="Канал"><option value="">Все каналы</option>' + options('channel') + '</select>' +
        '</div>' +
        '<div id="atList"></div>' +
      '</div>' +
    '</section>' +
    '<div class="at-glass at-zoom">' +
      '<button type="button" aria-label="Увеличить" id="atPlus">+</button>' +
      '<button type="button" id="atMinus" aria-label="Уменьшить">−</button>' +
      '<button type="button" aria-label="Все точки" title="Показать все точки по фильтру" id="atFit">◎</button>' +
      '<button type="button" id="atHelp" aria-label="Как управлять картой" title="Управление картой">?</button>' +
    '</div>' +
    '<section class="at-glass" id="atCard" hidden></section>';

  restore.forEach(([key, v]) => { const el = by(key); if (el) el.value = v; });
  if (state.mapCourier && state.mapCourier !== 'all') {
    const driver = by('atDriver');
    if (driver && ![...driver.options].some(o => o.value === state.mapCourier)) {
      driver.add(new Option(state.staff.find(s => s.id === state.mapCourier)?.display_name || 'Выбранный курьер', state.mapCourier));
    }
    if (driver) driver.value = state.mapCourier;
    state.mapCourier = 'all';
  }

  by('atHelp').onclick = () => window.companyHelp?.();
  by('atBack').onclick = () => window.companyBack();

  const expand = on => {
    by('atControls').classList.toggle('expanded', on);
    by('atControls').classList.remove('sheet-collapsed');
    by('atToggle').ariaExpanded = String(on);
    by('atToggle').textContent = on ? 'Свернуть' : 'Фильтры';
  };
  expand(window.innerWidth > 850);
  atlas = buildOfflineMap(by('atMapHost'), expand);

  by('atToggle').onclick = () => {
    expand(!by('atControls').classList.contains('expanded'));
    if (!by('atCard').hidden) choose(null);
  };
  by('atSheetHandle').onclick = () => {
    const ctrl = by('atControls');
    if (ctrl.classList.contains('expanded')) {
      expand(false);
    } else if (ctrl.classList.contains('sheet-collapsed')) {
      ctrl.classList.remove('sheet-collapsed');
    } else {
      expand(true);
    }
  };

  by('atPlus').onclick = () => atlas?.zoom(0.85);
  by('atMinus').onclick = () => atlas?.zoom(-0.85);
  by('atFit').onclick = () => { atlas?.fit(300); choose(null); };
  by('atReset').onclick = reset;
  by('atFind').oninput = () => { refresh(); expand(true); };
  pane.querySelectorAll('select').forEach(el => (el.onchange = refresh));

  pane.onclick = e => {
    const target = e.target.closest('[data-pin],[data-focus]');
    if (!target) return;
    const key = target.dataset;
    if (window.innerWidth <= 850) expand(false);
    choose(all.find(r => r.id === (key.focus || key.pin)), Boolean(key.focus));
  };

  refresh();
};

flyToOrder = (id, openDrawer = false) => {
  const row = all.find(r => r.id === id || r.order === id);
  if (!row) return showToast('У заказа ещё нет рейса');
  if (!shown.includes(row)) reset();
  choose(row, true);
  if (openDrawer) select(row);
};
})();
