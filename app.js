'use strict';
/* Ugeplan – alt gemmes kun lokalt på enheden (localStorage + IndexedDB). Ingen netværkskald. */

// ---------- hjælpere ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dparse = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const wdOf = d => ((d.getDay() + 6) % 7) + 1; // 1 = mandag … 7 = søndag
const todayKey = () => dkey(new Date());
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 864e5 + 1) / 7);
}
const DAYS = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
const DSHORT = ['man', 'tir', 'ons', 'tor', 'fre', 'lør', 'søn'];
const DCHIP = ['M', 'T', 'O', 'T', 'F', 'L', 'S'];
const MON = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const shortDate = k => { const d = dparse(k); return `${DSHORT[wdOf(d) - 1]} ${d.getDate()}. ${MON[d.getMonth()]}`; };
function rangeText(a, b) {
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}.–${b.getDate()}. ${MON[b.getMonth()]} ${b.getFullYear()}`
    : `${a.getDate()}. ${MON[a.getMonth()]} – ${b.getDate()}. ${MON[b.getMonth()]} ${b.getFullYear()}`;
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 1800);
}

// ---------- data ----------
const KEY = 'ugeplan.v1';
const blank = () => ({ items: [], series: [], tape: [], settings: { rollover: true } });
let S = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.items)) { const b = blank(); return { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) } }; }
  } catch (e) {}
  return blank();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Kunne ikke gemme!'); return; }
  if (typeof bc !== 'undefined' && bc) bc.postMessage({ data: 1 });
}

// Lille IndexedDB-lager til håndskrift (kan blive stort)
const idb = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('ugeplan', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(this.db = r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode), st = t.objectStore('kv'), r = fn(st);
      t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error);
    });
  },
  get(k) { return this.tx('readonly', s => s.get(k)); },
  set(k, v) { return this.tx('readwrite', s => s.put(v, k)); },
  del(k) { return this.tx('readwrite', s => s.delete(k)); },
  async all() {
    const db = await this.open();
    return new Promise((res, rej) => {
      const out = {}, t = db.transaction('kv'), c = t.objectStore('kv').openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  },
  clear() { return this.tx('readwrite', s => s.clear()); }
};

// ---------- regner ----------
function calc(str) {
  const src = String(str).replace(/[×xX·]/g, '*').replace(/[÷:]/g, '/').replace(/−/g, '-');
  const toks = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const m = /^[\d.,]+/.exec(src.slice(i));
    if (m) {
      let n = m[0];
      n = n.includes(',') ? n.replace(/\./g, '').replace(',', '.') : n;
      if (!/^\d*\.?\d+$|^\d+\.$/.test(n)) return null;
      toks.push(+n); i += m[0].length; continue;
    }
    if ('+-*/^()%'.includes(c)) { toks.push(c); i++; continue; }
    return null;
  }
  let p = 0, ops = 0;
  const peek = () => toks[p], take = () => toks[p++];
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { ops++; const o = take(), r = term(); v = o === '+' ? v + r : v - r; } return v; }
  function term() { let v = pow(); while (peek() === '*' || peek() === '/') { ops++; const o = take(), r = pow(); v = o === '*' ? v * r : v / r; } return v; }
  function pow() { const b = unary(); if (peek() === '^') { ops++; take(); return Math.pow(b, pow()); } return b; }
  function unary() { if (peek() === '-') { take(); return -unary(); } if (peek() === '+') { take(); return unary(); } return post(); }
  function post() { let v = prim(); while (peek() === '%') { take(); ops++; v = v / 100; } return v; }
  function prim() {
    const t = take();
    if (typeof t === 'number') return t;
    if (t === '(') { const v = expr(); if (take() !== ')') throw 0; return v; }
    throw 0;
  }
  try {
    if (!toks.length) return null;
    const v = expr();
    if (p !== toks.length || !isFinite(v)) return null;
    return { v, ops };
  } catch (e) { return null; }
}
const fmtNum = v => (Math.round(v * 1e8) / 1e8).toLocaleString('da-DK', { maximumFractionDigits: 8 });
// "Indkøb 120+45,5=" -> "Indkøb 120+45,5=165,5"
function trailingCalc(text) {
  const m = /([\d\s.,+\-*/×xX÷:^()%−]+)=\s*$/.exec(text);
  if (!m) return null;
  for (let s = 0; s < m[1].length; s++) {
    const part = m[1].slice(s);
    if (!/\d/.test(part)) break;
    const r = calc(part);
    if (r && r.ops > 0) return r.v;
  }
  return null;
}
function applyCalc(text) {
  const v = trailingCalc(text);
  return v == null ? text : text.replace(/\s*$/, '') + fmtNum(v);
}

// ---------- domæne ----------
function rollover() {
  if (!S.settings.rollover) return;
  const t = todayKey(); let ch = false;
  for (const it of S.items) {
    if (it.type === 'todo' && !it.done && it.date < t) { it.origDate = it.origDate || it.date; it.date = t; ch = true; }
  }
  if (ch) save();
}
function occursOn(s, k) {
  const d = dparse(k);
  if (!s.weekdays.includes(wdOf(d)) || k < s.start || (s.until && k > s.until) || (s.skip || []).includes(k)) return false;
  const every = s.every || 1;
  if (every === 1) return true;
  const weeks = Math.round((mondayOf(d) - mondayOf(dparse(s.start))) / 6048e5);
  return weeks % every === 0;
}
function entriesFor(k) {
  const out = [];
  S.items.forEach((it, idx) => {
    if (it.date === k) out.push({ kind: 'item', id: it.id, type: it.type, title: it.title, time: it.time || '', end: it.end || '', done: !!it.done, date: k, from: it.origDate && it.origDate !== k ? it.origDate : null, order: idx });
  });
  S.series.forEach((s, idx) => {
    if (occursOn(s, k)) out.push({ kind: 'occ', id: s.id, type: s.type, title: s.title, time: s.time || '', end: s.end || '', done: !!(s.done && s.done[k]), date: k, rep: true, every: s.every || 1, order: -1000 + idx });
  });
  return out;
}
const byTime = (a, b) => (a.time || '') < (b.time || '') ? -1 : (a.time || '') > (b.time || '') ? 1 : a.order - b.order;
const sortEvents = l => l.sort(byTime);
const sortTodos = l => l.sort((a, b) => (a.done - b.done) || byTime(a, b));
const findItem = id => S.items.find(x => x.id === id);
const findSeries = id => S.series.find(x => x.id === id);

function toggleDone(ds) {
  if (ds.kind === 'item') { const it = findItem(ds.id); if (it) it.done = !it.done; }
  else { const s = findSeries(ds.id); if (s) { s.done = s.done || {}; if (s.done[ds.date]) delete s.done[ds.date]; else s.done[ds.date] = 1; } }
  save(); render();
}
function moveEntry(ds, newDate, newTime) {
  if (!newDate) return;
  if (ds.kind === 'item') {
    const it = findItem(ds.id); if (!it) return;
    it.date = newDate; it.origDate = null; if (newTime !== undefined) it.time = newTime;
  } else {
    const s = findSeries(ds.id); if (!s) return;
    s.skip = s.skip || []; if (!s.skip.includes(ds.date)) s.skip.push(ds.date);
    S.items.push({ id: uid(), type: s.type, title: s.title, date: newDate, time: newTime !== undefined ? newTime : (s.time || ''), end: s.end || '', done: false, fromSeries: s.id });
  }
  save(); render(); toast('Flyttet til ' + shortDate(newDate));
}
function deleteEntry(ds, all) {
  if (ds.kind === 'item') S.items = S.items.filter(x => x.id !== ds.id);
  else if (all) S.series = S.series.filter(x => x.id !== ds.id);
  else { const s = findSeries(ds.id); s.skip = s.skip || []; s.skip.push(ds.date); }
  save(); render();
}

const repText = s => (s.every > 1 ? `hver ${s.every}. uge: ` : 'hver uge: ') + s.weekdays.map(w => DSHORT[w - 1]).join(', ');

// ---------- visning ----------
let weekStart = mondayOf(new Date());
let lastToday = todayKey();
let penMode = false, eraserMode = false;

function itemHtml(x) {
  return `<div class="it${x.done ? ' done' : ''}" data-kind="${x.kind}" data-id="${x.id}" data-date="${x.date}">`
    + (x.type === 'todo' ? `<span class="bx">${x.done ? '✓' : '•'}</span>` : '')
    + (x.time ? `<span class="tm">${x.time}${x.end ? '–' + x.end : ''}</span>` : '')
    + `<span class="tx">${esc(x.title)}${x.rep ? ` <span class="rp">↻${x.every > 1 ? x.every : ''}</span>` : ''}${x.from ? ` <span class="fr">fra ${shortDate(x.from)}</span>` : ''}</span></div>`;
}
const listHtml = l => l.map(itemHtml).join('');
function dayHead(d) {
  return `<div class="dh"><b>${DAYS[wdOf(d) - 1]} ${d.getDate()}.</b>${MON[d.getMonth()]}</div>`;
}
function render() {
  const t = todayKey();
  $('#wk').textContent = 'Uge ' + isoWeek(addDays(weekStart, 3));
  $('#range').textContent = rangeText(weekStart, addDays(weekStart, 6));
  $('#today').classList.toggle('on', dkey(weekStart) === dkey(mondayOf(new Date())));
  let h = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i), k = dkey(d), e = entriesFor(k);
    const ev = sortEvents(e.filter(x => x.type === 'event')), td = sortTodos(e.filter(x => x.type === 'todo'));
    const cls = (k === t ? ' today' : '') + (k < t ? ' past' : '');
    if (i < 5) {
      h += `<div class="row${cls}">`
        + `<div class="cell" data-date="${k}" data-type="event">${dayHead(d)}${listHtml(ev)}</div>`
        + `<div class="cell" data-date="${k}" data-type="todo">${i === 0 ? '<div class="lbl">to do</div>' : ''}${listHtml(td)}<div class="add">+</div></div>`
        + `</div>`;
    } else {
      if (i === 5) h += '<div class="row weekend">';
      h += `<div class="cell${cls}" data-date="${k}" data-type="event">${dayHead(d)}${listHtml(ev)}${td.length ? (ev.length ? '<div class="wsep"></div>' : '') + listHtml(td) : ''}</div>`;
      if (i === 6) h += '</div>';
    }
  }
  $('#rows').innerHTML = h;
}
function goWeek(d) { weekStart = mondayOf(d); render(); loadWeekInk(); }

// ---------- sheets ----------
let sheetOpen = false;
function sheet(html, opts = {}) {
  $$('.scrim').forEach(x => x.remove());
  if (!sheetOpen) { history.pushState({ sheet: 1 }, ''); sheetOpen = true; }
  const w = document.createElement('div');
  w.className = 'scrim' + (opts.full ? ' full' : '');
  w.innerHTML = `<div class="sheet">${html}</div>`;
  w.addEventListener('click', e => { if (e.target === w) closeSheet(); });
  document.body.append(w);
  return w.firstChild;
}
function closeSheet(fromPop) {
  $$('.scrim').forEach(x => x.remove());
  if (sheetOpen) { sheetOpen = false; if (!fromPop) history.back(); }
  if (kInk) { kInk.destroy(); kInk = null; }
}
window.addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });

// Handlingsmenu for et punkt
function actions(ds) {
  const isItem = ds.kind === 'item';
  const src = isItem ? findItem(ds.id) : findSeries(ds.id);
  if (!src) return;
  const done = isItem ? src.done : !!(src.done && src.done[ds.date]);
  const tomorrow = dkey(addDays(dparse(ds.date), 1)), nextWeek = dkey(addDays(dparse(ds.date), 7));
  const el = sheet(`
    <h3>${esc(src.title)}</h3>
    <div class="sub">${shortDate(ds.date)}${src.time ? ' · ' + src.time + (src.end ? '–' + src.end : '') : ''}${!isItem ? ' · ' + repText(src) : ''}</div>
    <div class="col">
      ${src.type === 'todo' ? `<button class="btn pri" data-a="done">${done ? 'Markér som ikke færdig' : '✓ Færdig'}</button>` : ''}
      <div class="f">Udsæt${!isItem ? ' (kun denne gang)' : ''}
        <div class="btns"><button class="btn" data-a="mv" data-d="${tomorrow}">I morgen</button><button class="btn" data-a="mv" data-d="${nextWeek}">Om en uge</button></div>
      </div>
      <div class="r"><input type="date" id="mvd" value="${ds.date}"><input type="time" id="mvt" value="${src.time || ''}"></div>
      <button class="btn" data-a="mvpick">Flyt til valgt dato/tid</button>
      <div class="btns" style="margin-top:6px">
        <button class="btn" data-a="edit">${isItem ? 'Rediger' : 'Rediger serien'}</button>
        ${isItem ? '<button class="btn warn" data-a="del">Slet</button>'
                 : '<button class="btn warn" data-a="del1">Slet denne gang</button><button class="btn warn" data-a="delall">Slet serien</button>'}
      </div>
    </div>`);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'done') { toggleDone(ds); closeSheet(); }
    else if (a === 'mv') { moveEntry(ds, b.dataset.d); closeSheet(); }
    else if (a === 'mvpick') { moveEntry(ds, $('#mvd', el).value, $('#mvt', el).value); closeSheet(); }
    else if (a === 'edit') openEditor({ edit: ds });
    else if (a === 'del') { deleteEntry(ds); closeSheet(); }
    else if (a === 'del1') { deleteEntry(ds, false); closeSheet(); }
    else if (a === 'delall') { if (confirm('Slet hele serien?')) { deleteEntry(ds, true); closeSheet(); } }
  });
}

// Opret / rediger
function openEditor(o) {
  let type = o.type || 'todo', title = '', date = o.date || todayKey(), time = '', end = '', wds = [], until = '', rep = 0;
  let src = null;
  if (o.edit) {
    src = o.edit.kind === 'item' ? findItem(o.edit.id) : findSeries(o.edit.id);
    if (!src) return;
    ({ type, title } = src); time = src.time || ''; end = src.end || '';
    if (o.edit.kind === 'item') date = src.date; else { date = src.start; wds = [...src.weekdays]; until = src.until || ''; rep = src.every || 1; }
  }
  const el = sheet(`
    <h3>${o.edit ? 'Rediger' : 'Ny'}</h3>
    <div class="seg"><button data-t="event">Aftale</button><button data-t="todo">To do</button></div>
    <div class="f"><input id="et" enterkeyhint="done" autocomplete="off" placeholder="Skriv… (regnestykke med = regnes ud)" value="${esc(title)}"><div class="calcres" id="ecalc"></div></div>
    <div class="r">
      <label class="f"><span id="dlbl">Dato</span><input type="date" id="ed" value="${date}"></label>
      <label class="f">Tid<input type="time" id="etm" value="${time}"></label>
      <label class="f" id="endf">Slut<input type="time" id="ee" value="${end}"></label>
    </div>
    <label class="f">Gentag
      <select id="erep">${['Gentages ikke', 'Hver uge', 'Hver 2. uge', 'Hver 3. uge', 'Hver 4. uge'].map((t, i) => `<option value="${i}"${i === rep ? ' selected' : ''}>${t}</option>`).join('')}</select>
    </label>
    <div class="f" id="wdf">På disse ugedage
      <div class="chips">${DCHIP.map((c, i) => `<button data-w="${i + 1}">${c}</button>`).join('')}</div>
    </div>
    <label class="f" id="untilf">Gentag indtil (valgfrit)<input type="date" id="eu" value="${until}"></label>
    <div class="btns">
      <button class="btn" data-a="cancel">Annuller</button>
      ${!o.edit ? '<button class="btn" data-a="savenext" id="snext">Gem + næste</button>' : ''}
      <button class="btn pri" data-a="save">Gem</button>
    </div>`);
  const inp = $('#et', el);
  function sync() {
    $$('.seg button', el).forEach(b => b.classList.toggle('on', b.dataset.t === type));
    $$('.chips button', el).forEach(b => b.classList.toggle('on', wds.includes(+b.dataset.w)));
    $('#untilf', el).style.display = rep ? '' : 'none';
    $('#wdf', el).style.display = rep ? '' : 'none';
    $('#endf', el).style.display = type === 'event' ? '' : 'none';
    $('#dlbl', el).textContent = rep ? 'Starter' : 'Dato';
    const sn = $('#snext', el); if (sn) sn.style.display = type === 'todo' ? '' : 'none';
  }
  function preview() {
    const v = trailingCalc(inp.value);
    $('#ecalc', el).textContent = v == null ? '' : '= ' + fmtNum(v);
  }
  sync(); preview();
  setTimeout(() => { if (!o.edit) inp.focus(); }, 60);
  inp.addEventListener('input', preview);
  $('#erep', el).addEventListener('change', e => {
    rep = +e.target.value;
    if (rep && !wds.length) wds = [wdOf(dparse($('#ed', el).value || todayKey()))];
    sync();
  });
  function commit() {
    const t = applyCalc(inp.value.trim());
    if (!t) { inp.focus(); return false; }
    const d = $('#ed', el).value || todayKey(), tm = $('#etm', el).value, en = type === 'event' ? $('#ee', el).value : '', un = $('#eu', el).value;
    const editingSeries = o.edit && o.edit.kind === 'occ';
    if (rep && !wds.length) wds = [wdOf(dparse(d))];
    if (editingSeries && rep) {
      Object.assign(src, { type, title: t, time: tm, end: en, weekdays: [...wds].sort(), every: rep, start: d, until: un || null });
    } else {
      if (o.edit) {
        if (o.edit.kind === 'item') S.items = S.items.filter(x => x.id !== src.id);
        else S.series = S.series.filter(x => x.id !== src.id);
      }
      if (rep) S.series.push({ id: uid(), type, title: t, time: tm, end: en, weekdays: [...wds].sort(), every: rep, start: d, until: un || null, skip: [], done: {} });
      else {
        const item = { id: uid(), type, title: t, date: editingSeries ? o.edit.date : d, time: tm, end: en, done: false };
        if (o.edit && o.edit.kind === 'item') { item.id = src.id; item.done = src.done; }
        S.items.push(item);
      }
    }
    save(); render(); return true;
  }
  el.addEventListener('click', e => {
    const seg = e.target.closest('.seg button'); if (seg) { type = seg.dataset.t; sync(); return; }
    const ch = e.target.closest('.chips button');
    if (ch) { const w = +ch.dataset.w; wds = wds.includes(w) ? wds.filter(x => x !== w) : [...wds, w]; sync(); return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'cancel') closeSheet();
    else if (b.dataset.a === 'save') { if (commit()) closeSheet(); }
    else if (b.dataset.a === 'savenext') { if (commit()) { inp.value = ''; preview(); inp.focus(); toast('Gemt'); } }
  });
  inp.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (type === 'todo' && !o.edit) { if (commit()) { inp.value = ''; preview(); toast('Gemt – skriv næste'); } }
    else if (commit()) closeSheet();
  });
}

// ---------- håndskrift ----------
function Ink(canvas, host, opts) {
  const ctx = canvas.getContext('2d');
  let cur = null, penSeen = false, W = 1, H = 1;
  const widthOf = (w, pr) => w * (0.35 + (pr / 100) * 1.3);
  function size() {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    W = r.width || 1; H = r.height || 1;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
  }
  function seg(s, i) {
    const p = s.p, x0 = p[i - 3] / 1e4 * W, y0 = p[i - 2] / 1e4 * H, x1 = p[i] / 1e4 * W, y1 = p[i + 1] / 1e4 * H;
    ctx.lineWidth = widthOf(s.w, p[i + 2]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  function dot(s) {
    ctx.beginPath(); ctx.arc(s.p[0] / 1e4 * W, s.p[1] / 1e4 * H, widthOf(s.w, s.p[2]) / 2, 0, 7); ctx.fill();
  }
  function drawStroke(s) { if (s.p.length <= 3) dot(s); else for (let i = 3; i < s.p.length; i += 3) seg(s, i); }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = '#fff';
    for (const s of opts.get()) drawStroke(s);
  }
  function addPoint(e) {
    const r = canvas.getBoundingClientRect();
    const x = Math.round((e.clientX - r.left) / r.width * 1e4), y = Math.round((e.clientY - r.top) / r.height * 1e4);
    const pr = Math.round((e.pointerType === 'pen' && e.pressure ? e.pressure : 0.5) * 100);
    if (cur.er) {
      const rad = 14, list = opts.get(), keep = list.filter(s => {
        for (let i = 0; i < s.p.length; i += 3) {
          const dx = (s.p[i] - x) / 1e4 * W, dy = (s.p[i + 1] - y) / 1e4 * H;
          if (dx * dx + dy * dy < rad * rad) return false;
        }
        return true;
      });
      if (keep.length !== list.length) { opts.set(keep); draw(); cur.changed = true; }
      return;
    }
    const s = cur.s, p = s.p, n = p.length;
    if (n && Math.abs(p[n - 3] - x) < 3 && Math.abs(p[n - 2] - y) < 3) return;
    p.push(x, y, pr);
    ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = '#fff';
    if (p.length === 3) dot(s); else seg(s, p.length - 3);
  }
  const down = e => {
    if (!opts.active()) return;
    if (e.pointerType === 'pen') penSeen = true;
    if (e.pointerType === 'touch' && (!opts.touchOk() || penSeen)) return; // håndfladeafvisning
    e.preventDefault(); e.stopPropagation();
    try { host.setPointerCapture(e.pointerId); } catch (_) {}
    const er = opts.erasing() || e.button === 5 || (e.buttons & 32) === 32;
    opts.before && opts.before();
    cur = { id: e.pointerId, er, s: er ? null : { w: opts.width || 2.4, p: [] } };
    addPoint(e);
  };
  const move = e => {
    if (!cur || e.pointerId !== cur.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ce of (evs.length ? evs : [e])) addPoint(ce);
  };
  const up = e => {
    if (!cur || e.pointerId !== cur.id) return;
    if (cur.s && cur.s.p.length) opts.get().push(cur.s);
    if ((cur.s && cur.s.p.length) || cur.changed) opts.changed(); else opts.unchanged && opts.unchanged();
    cur = null; opts.after && opts.after();
  };
  host.addEventListener('pointerdown', down, { capture: true });
  host.addEventListener('pointermove', move, { capture: true });
  host.addEventListener('pointerup', up, { capture: true });
  host.addEventListener('pointercancel', up, { capture: true });
  const ro = new ResizeObserver(size); ro.observe(canvas);
  size();
  return {
    draw, size,
    destroy() {
      ro.disconnect();
      host.removeEventListener('pointerdown', down, { capture: true });
      host.removeEventListener('pointermove', move, { capture: true });
      host.removeEventListener('pointerup', up, { capture: true });
      host.removeEventListener('pointercancel', up, { capture: true });
    }
  };
}

// Håndskrift på ugeoversigten (pr. uge)
// Før kunne streger, der blev skrevet mens ugen blev indlæst, få den gemte håndskrift
// til at blive overskrevet. Nu flettes de sammen, og der gemmes først når indlæsningen er færdig.
let weekInk = [], weekInkKey = '', inkLoaded = false, suppressClick = false, inkQ = Promise.resolve(), undoStack = [];
const wInkKey = () => 'ink:' + dkey(weekStart);
async function loadWeekInk() {
  const k = wInkKey();
  if (weekInkKey !== k) { weekInkKey = k; weekInk = []; undoStack = []; gridInk.draw(); }
  inkLoaded = false;
  const drawnBefore = weekInk.length, undoAt = undoStack.length;
  await inkQ.catch(() => {});
  let v;
  try { v = (await idb.get(k)) || []; }
  catch (e) { if (weekInkKey === k) toast('Håndskrift kunne ikke indlæses'); return; }
  if (weekInkKey !== k) return;
  const unsaved = weekInk.slice(drawnBefore); // tegnet under indlæsningen
  if (JSON.stringify(v) !== JSON.stringify(weekInk.slice(0, drawnBefore))) {
    // gemt håndskrift afviger fra den i hukommelsen: tilpas fortryd-historikken
    undoStack = undoStack.slice(undoAt).map(u => v.concat(u.slice(drawnBefore)));
    weekInk = v.concat(unsaved);
  }
  inkLoaded = true; gridInk.draw();
  if (unsaved.length) saveWeekInk();
}
function saveWeekInk() {
  if (!inkLoaded) return; // gemmes, når indlæsningen er færdig
  const k = weekInkKey, data = weekInk.slice();
  inkQ = inkQ.catch(() => {}).then(() => data.length ? idb.set(k, data) : idb.del(k))
    .then(() => bc && bc.postMessage({ ink: k }))
    .catch(() => toast('Håndskrift kunne ikke gemmes'));
}
function undoInk() {
  if (!undoStack.length) { toast('Intet at fortryde'); return; }
  weekInk = undoStack.pop(); gridInk.draw(); saveWeekInk();
}
const gridInk = Ink($('#ink'), $('#grid'), {
  get: () => weekInk, set: v => { weekInk = v; },
  active: () => penMode, touchOk: () => false, erasing: () => eraserMode,
  before: () => { undoStack.push(weekInk.slice()); if (undoStack.length > 60) undoStack.shift(); },
  unchanged: () => undoStack.pop(),
  changed: saveWeekInk, after: () => { suppressClick = true; setTimeout(() => suppressClick = false, 400); }
});

// ---------- kladde + regner ----------
let kInk = null;
async function openScratch() {
  let strokes = [];
  try { strokes = (await idb.get('scratch')) || []; } catch (e) {}
  let er = false;
  const el = sheet(`
    <div class="kbar"><b>Kladde</b>
      <button data-k="er">Viskelæder</button><button data-k="clr">Ryd</button><button data-k="x">Luk</button></div>
    <canvas id="kcanvas"></canvas>
    <div class="kcalc">
      <div class="tape" id="tape"></div>
      <div class="krow"><input id="kin" enterkeyhint="done" autocomplete="off" placeholder="Regn: 12,5*4+3"><div class="res" id="kres"></div></div>
    </div>`, { full: true });
  const cv = $('#kcanvas', el);
  kInk = Ink(cv, cv, {
    get: () => strokes, set: v => { strokes = v; },
    active: () => true, touchOk: () => true, erasing: () => er, width: 2.6,
    changed: () => idb.set('scratch', strokes).catch(() => {})
  });
  const kin = $('#kin', el), kres = $('#kres', el);
  const tape = () => { $('#tape', el).innerHTML = S.tape.map(t => `<div><span>${esc(t.e)}</span><b>${esc(t.r)}</b></div>`).join(''); $('#tape', el).scrollTop = 1e6; };
  tape();
  kin.addEventListener('input', () => { const r = calc(kin.value.replace(/=\s*$/, '')); kres.textContent = r ? fmtNum(r.v) : ''; });
  kin.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const ex = kin.value.replace(/=\s*$/, ''), r = calc(ex);
    if (!r) return;
    S.tape.push({ e: ex, r: fmtNum(r.v) }); S.tape = S.tape.slice(-50); save();
    kin.value = fmtNum(r.v); kres.textContent = ''; tape();
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    if (b.dataset.k === 'er') { er = !er; b.classList.toggle('on', er); }
    else if (b.dataset.k === 'clr') {
      if (confirm('Ryd kladden og regnestrimlen?')) { strokes = []; S.tape = []; save(); tape(); kInk.draw(); idb.del('scratch').catch(() => {}); }
    }
    else if (b.dataset.k === 'x') closeSheet();
  });
}

// ---------- indstillinger / backup ----------
function openMenu() {
  const el = sheet(`
    <h3>Ugeplan</h3>
    <label class="tog">Flyt ufærdige to dos til i dag automatisk<input type="checkbox" id="roll" ${S.settings.rollover ? 'checked' : ''}></label>
    <div class="col">
      <button class="btn" data-m="exp">Gem sikkerhedskopi (fil)</button>
      <button class="btn" data-m="imp">Hent sikkerhedskopi (fil)</button>
      <button class="btn" data-m="ink">Ryd håndskrift i denne uge</button>
      <button class="btn warn" data-m="wipe">Slet alle data</button>
      <button class="btn pri" data-m="x">Luk</button>
    </div>
    <p class="hint">Alt gemmes kun på denne telefon – intet sendes nogen steder hen. Lav en sikkerhedskopi en gang imellem; den gemmes som fil i Overførsler.<br>
    ✎ = pen-tilstand: pennen skriver på ugen, fingeren trykker. Sidetasten/viskelæder-enden på pennen visker ud.<br>
    Skriv fx "Indkøb 120+45,5=" i en opgave, så regnes det ud.</p>
    <input type="file" id="impf" accept="application/json,.json" hidden>`);
  $('#roll', el).addEventListener('change', e => { S.settings.rollover = e.target.checked; save(); rollover(); render(); });
  $('#impf', el).addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j.data || !Array.isArray(j.data.items)) throw 0;
      if (!confirm('Erstat alle nuværende data med sikkerhedskopien?')) return;
      S = { ...blank(), ...j.data }; save();
      await inkQ.catch(() => {});
      await idb.clear(); for (const [k, v] of Object.entries(j.kv || {})) await idb.set(k, v);
      weekInkKey = ''; weekInk = [];
      render(); await loadWeekInk(); bc && bc.postMessage({ all: 1 }); closeSheet(); toast('Sikkerhedskopi indlæst');
    } catch (_) { alert('Filen kunne ikke læses som en Ugeplan-sikkerhedskopi.'); }
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const m = b.dataset.m;
    if (m === 'exp') {
      const kv = await idb.all().catch(() => ({}));
      const blob = new Blob([JSON.stringify({ app: 'ugeplan', version: 1, saved: new Date().toISOString(), data: S, kv })], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ugeplan-${todayKey()}.json`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    else if (m === 'imp') $('#impf', el).click();
    else if (m === 'ink') { if (confirm('Ryd håndskriften i denne uge?')) { undoStack.push(weekInk.slice()); weekInk = []; gridInk.draw(); saveWeekInk(); closeSheet(); } }
    else if (m === 'wipe') { if (confirm('Slet ALLE aftaler, to dos og håndskrift? Kan ikke fortrydes.')) { S = blank(); save(); await inkQ.catch(() => {}); await idb.clear().catch(() => {}); weekInk = []; undoStack = []; gridInk.draw(); render(); closeSheet(); } }
    else if (m === 'x') closeSheet();
  });
}

// ---------- hændelser ----------
$('#rows').addEventListener('click', e => {
  if (suppressClick && e.pointerType !== 'touch') return; // klik fra pennen lige efter en streg
  const it = e.target.closest('.it');
  if (it) { if (e.target.closest('.bx')) toggleDone(it.dataset); else actions(it.dataset); return; }
  const c = e.target.closest('.cell');
  if (c) openEditor({ date: c.dataset.date, type: c.dataset.type });
});
$('#prev').onclick = () => goWeek(addDays(weekStart, -7));
$('#next').onclick = () => goWeek(addDays(weekStart, 7));
$('#today').onclick = () => goWeek(new Date());
$('#title').onclick = () => { const j = $('#jump'); j.value = dkey(weekStart); try { j.showPicker(); } catch (_) { j.focus(); j.click(); } };
$('#jump').onchange = e => { if (e.target.value) goWeek(dparse(e.target.value)); };
function setPen(on, quiet) {
  penMode = on; eraserMode = false;
  try { localStorage.setItem('ugeplan.pen', on ? '1' : ''); } catch (_) {}
  document.body.classList.toggle('pen', penMode);
  $('#pen').classList.toggle('on', penMode); $('#eraser').classList.remove('on');
  $('#eraser').hidden = $('#undo').hidden = !penMode; $('#grid').classList.toggle('penmode', penMode);
  if (!quiet) toast(penMode ? 'Pen-tilstand: skriv med pennen' : 'Pen-tilstand slået fra');
}
$('#pen').onclick = () => setPen(!penMode);
$('#eraser').onclick = () => { eraserMode = !eraserMode; $('#eraser').classList.toggle('on', eraserMode); toast(eraserMode ? 'Viskelæder til' : 'Viskelæder fra – pennen skriver'); };
$('#undo').onclick = undoInk;
$('#calc').onclick = openScratch;
$('#menu').onclick = openMenu;

// Swipe mellem uger (kun finger, ikke i pen-tilstand)
let sx = null, sy = 0;
$('#grid').addEventListener('touchstart', e => { if (penMode || e.touches.length !== 1) { sx = null; return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
$('#grid').addEventListener('touchend', e => {
  if (sx == null) return;
  const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy; sx = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) goWeek(addDays(weekStart, dx < 0 ? 7 : -7));
});

// Ny dag: opdatér automatisk
function tick() {
  const t = todayKey();
  if (t !== lastToday) {
    const wasThisWeek = dkey(weekStart) === dkey(mondayOf(dparse(lastToday)));
    lastToday = t; rollover();
    if (wasThisWeek) goWeek(new Date()); else render();
  }
}
setInterval(tick, 30000);
// Er appen åben flere steder (fx i Chrome og som installeret app), hentes nyeste data,
// når den kommer frem igen, så de to ikke overskriver hinanden.
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('ugeplan') : null;
if (bc) bc.onmessage = e => {
  const m = e.data || {};
  if (m.all || m.data) { S = load(); render(); }
  if (m.all || (m.ink && m.ink === weekInkKey)) loadWeekInk();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tick(); S = load(); rollover(); render(); loadWeekInk();
});

// ---------- start ----------
rollover(); render(); loadWeekInk();
try { if (localStorage.getItem('ugeplan.pen')) setPen(true, true); } catch (_) {}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
