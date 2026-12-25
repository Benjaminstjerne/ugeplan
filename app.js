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
const ymOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const ymParse = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1); };
const ymAdd = (ym, n) => { const d = ymParse(ym); d.setMonth(d.getMonth() + n); return ymOf(d); };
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
const MONL = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const COLORS = ['#ffffff', '#ff6b6b', '#ffd84d', '#5ee08a', '#5cb8ff', '#ff8ad8'];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const shortDate = k => { const d = dparse(k); return `${DSHORT[wdOf(d) - 1]} ${d.getDate()}. ${MON[d.getMonth()]}`; };
const longDate = k => { const d = dparse(k); return `${DAYS[wdOf(d) - 1]} ${d.getDate()}. ${MONL[d.getMonth()]} ${d.getFullYear()}`; };
const monthName = ym => { const d = ymParse(ym); return `${MONL[d.getMonth()]} ${d.getFullYear()}`; };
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
const blank = () => ({
  items: [], series: [], tape: [], diaryDays: {},
  budget: { tmpl: { income: [], fixed: [] }, months: {} },
  week: {}, meals: [], trainTmpl: { days: {}, from: null }, shop: { items: [], known: [] }, goals: {}, marks: [],
  settings: { showHol: true, showMarks: true, fx: true, fxShown: {}, rollover: true, penColor: '#ffffff', scratchPages: ['scratch'], scratchPage: 0 }
});
let S = load();
function normalize(s) {
  const b = blank();
  const out = { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) } };
  out.budget = { ...b.budget, ...(s.budget || {}) };
  out.budget.tmpl = { ...b.budget.tmpl, ...(out.budget.tmpl || {}) };
  out.trainTmpl = { ...b.trainTmpl, ...(out.trainTmpl || {}) };
  out.shop = { ...b.shop, ...(out.shop || {}) };
  if (!Array.isArray(out.settings.scratchPages) || !out.settings.scratchPages.length) out.settings.scratchPages = ['scratch'];
  return out;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.items)) return normalize(s);
  } catch (e) {}
  return blank();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Kunne ikke gemme!'); return; }
  if (typeof bc !== 'undefined' && bc) bc.postMessage({ data: 1 });
}

// IndexedDB-lager til håndskrift, kladde, dagbog og automatiske kopier
const SNAP = 'snap:';
const notSnapRanges = () => [IDBKeyRange.upperBound(SNAP, true), IDBKeyRange.lowerBound('snap;')];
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
  keys() { return this.tx('readonly', s => s.getAllKeys()); },
  // alt undtagen de automatiske kopier
  async data() {
    const db = await this.open();
    return new Promise((res, rej) => {
      const out = {}, t = db.transaction('kv');
      for (const range of notSnapRanges()) {
        const c = t.objectStore('kv').openCursor(range);
        c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
      }
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  },
  clearData() { return this.tx('readwrite', s => { for (const r of notSnapRanges()) s.delete(r); }); },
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
const fmtKr = v => (v || 0).toLocaleString('da-DK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' kr.';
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

// ---------- arbejdstimer ----------
const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function shiftHours(x) {
  const a = toMin(x.time), b = toMin(x.end);
  if (a == null || b == null) return 0;
  let d = b - a; if (d <= 0) d += 1440;
  return Math.max(0, d - (+x.pause || 0)) / 60;
}
const fmtH = h => (Math.round(h * 100) / 100).toLocaleString('da-DK', { maximumFractionDigits: 2 }) + ' t';
const ct = t => !t ? '' : t.endsWith(':00') ? String(+t.slice(0, 2)) : `${+t.slice(0, 2)}.${t.slice(3)}`; // 16:30 -> 16.30
function monthWork(ym) {
  const d0 = ymParse(ym), out = { total: 0, days: [] };
  for (let d = d0; d.getMonth() === d0.getMonth(); d = addDays(d, 1)) {
    const k = dkey(d);
    for (const x of entriesFor(k)) if (x.type === 'work') { const h = shiftHours(x); out.total += h; out.days.push({ k, x, h }); }
  }
  return out;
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
  if (s.rule === 'last') return addDays(d, 7).getMonth() !== d.getMonth(); // sidste [ugedag] i måneden
  const every = s.every || 1;
  if (every === 1) return true;
  const weeks = Math.round((mondayOf(d) - mondayOf(dparse(s.start))) / 6048e5);
  return weeks % every === 0;
}
function entriesFor(k) {
  const out = [];
  S.items.forEach((it, idx) => {
    if (it.date === k) out.push({ kind: 'item', id: it.id, type: it.type, title: it.title, time: it.time || '', end: it.end || '', pause: it.pause || 0, link: it.link, fixed: !!it.fixed, done: !!it.done, date: k, from: it.origDate && it.origDate !== k ? it.origDate : null, order: idx });
  });
  S.series.forEach((s, idx) => {
    if (occursOn(s, k)) out.push({ kind: 'occ', id: s.id, type: s.type, title: s.title, time: s.time || '', end: s.end || '', pause: s.pause || 0, link: s.link, fixed: !!s.fixed, done: !!(s.done && s.done[k]), date: k, rep: true, every: s.rule === 'last' ? 1 : (s.every || 1), order: -1000 + idx });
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
function copyOfSeries(s, date) {
  const it = { id: uid(), type: s.type, title: s.title, date, time: s.time || '', end: s.end || '', done: !!(s.done && s.done[date]), fromSeries: s.id };
  if (s.pause) it.pause = s.pause;
  if (s.link) it.link = s.link;
  if (s.fixed) it.fixed = true;
  return it;
}
function skipOcc(s, date) { s.skip = s.skip || []; if (!s.skip.includes(date)) s.skip.push(date); }
function moveEntry(ds, newDate, newTime) {
  if (!newDate) return;
  if (ds.kind === 'item') {
    const it = findItem(ds.id); if (!it) return;
    it.date = newDate; it.origDate = null; if (newTime !== undefined) it.time = newTime;
  } else {
    const s = findSeries(ds.id); if (!s) return;
    skipOcc(s, ds.date);
    const it = copyOfSeries(s, newDate); it.done = false;
    if (newTime !== undefined) it.time = newTime;
    S.items.push(it);
  }
  save(); render(); toast('Flyttet til ' + shortDate(newDate));
}
// Gør én gang af en serie til et selvstændigt punkt, så den kan ændres for sig
function detachOcc(ds) {
  const s = findSeries(ds.id); if (!s) return null;
  skipOcc(s, ds.date);
  const it = copyOfSeries(s, ds.date);
  S.items.push(it); save(); render();
  return { kind: 'item', id: it.id, date: ds.date };
}
function deleteEntry(ds, all) {
  if (ds.kind === 'item') S.items = S.items.filter(x => x.id !== ds.id);
  else if (all) S.series = S.series.filter(x => x.id !== ds.id);
  else { const s = findSeries(ds.id); if (s) skipOcc(s, ds.date); }
  save(); render();
}
const dayNames = s => s.weekdays.map(w => DSHORT[w - 1]).join(', ');
const repText = s => s.rule === 'last' ? `sidste ${dayNames(s)} i måneden`
  : (s.every > 1 ? `hver ${s.every}. uge: ` : 'hver uge: ') + dayNames(s);

// Budget-to do: sidste søndag i hver måned (oprettes én gang; kan redigeres/slettes som alt andet)
function ensureBudgetSeries() {
  if (S.settings.budgetSetup) return;
  const d = new Date();
  S.series.push({ id: 'budget-' + uid(), type: 'todo', title: 'Budget', time: '', end: '', weekdays: [7], every: 1, rule: 'last', link: 'budget',
    start: dkey(new Date(d.getFullYear(), d.getMonth(), 1)), until: null, skip: [], done: {} });
  S.settings.budgetSetup = true; save();
}

// Faste to dos: én gang gøres de tilbagevendende to dos (undtagen Budget og andre med link) til faste.
function ensureFixedInit() {
  if (S.settings.fixedInit) return;
  const ids = new Set();
  S.series.forEach(s => { if (s.type === 'todo' && !s.link) { s.fixed = true; ids.add(s.id); } });
  S.items.forEach(it => { if (it.type === 'todo' && !it.link && it.fromSeries && ids.has(it.fromSeries)) it.fixed = true; });
  S.settings.fixedInit = true; save();
}

// ---------- visning ----------
let weekStart = mondayOf(new Date());
let lastToday = todayKey();
let penMode = false, eraserMode = false;

function itemHtml(x) {
  return `<div class="it${x.done ? ' done' : ''}${x.fixed ? ' fx' : ''}" data-kind="${x.kind}" data-id="${x.id}" data-date="${x.date}">`
    + (x.type === 'todo' ? `<span class="bx">${x.done ? '✓' : '•'}</span>` : '')
    + (x.time ? `<span class="tm">${x.time}${x.end ? '–' + x.end : ''}</span>` : '')
    + `<span class="tx">${esc(x.title)}${x.link ? ' <span class="ln">›</span>' : ''}${x.rep ? ` <span class="rp">↻${x.every > 1 ? x.every : ''}</span>` : ''}${x.from ? ` <span class="fr">fra ${shortDate(x.from)}</span>` : ''}</span></div>`;
}
const listHtml = l => l.map(itemHtml).join('');
// To do-liste: almindelige først, faste (små og grå) bagefter; klarede skjules bag „3 done“
const openDone = new Set();
function todoHtml(td, k) {
  const open = td.filter(x => !x.done), done = td.filter(x => x.done);
  let h = listHtml(open.filter(x => !x.fixed)) + listHtml(open.filter(x => x.fixed));
  if (done.length && openDone.has(k)) h += `<div class="donelist">${listHtml(done)}</div>`;
  return h;
}
const doneTag = (td, k) => { const n = td.filter(x => x.done).length; return n ? `<button class="donec${openDone.has(k) ? ' on' : ''}" data-donetog="${k}">${n} done</button>` : ''; };
const workHtml = x => `<span class="wk" data-kind="${x.kind}" data-id="${x.id}" data-date="${x.date}">${esc(x.title)} ${ct(x.time)}–${ct(x.end)} = ${fmtH(shiftHours(x))}</span>`;
function dayHead(d, k, works) {
  const hd = dayLabels(d).join(' · ');
  return `<div class="dh"><span class="dl" data-diary="${k}"><b>${DAYS[wdOf(d) - 1]} ${d.getDate()}.</b> ${MON[d.getMonth()]}${S.diaryDays[k] ? '<i class="dd"></i>' : ''}</span>${hd ? `<span class="hd" data-marks="1">${esc(hd)}</span>` : ''}${sortEvents(works).map(workHtml).join('')}</div>`;
}
function monthTotalHtml(d) {
  if (addDays(d, 1).getDate() !== 1) return '';
  const w = monthWork(ymOf(d));
  return w.total ? `<div class="mtot" data-hours="${ymOf(d)}">Timer i ${MONL[d.getMonth()]}: ${fmtH(w.total)}</div>` : '';
}
function render() {
  const t = todayKey();
  $('#wk').textContent = 'Uge ' + isoWeek(addDays(weekStart, 3));
  $('#range').textContent = rangeText(weekStart, addDays(weekStart, 6));
  $('#today').classList.toggle('on', dkey(weekStart) === dkey(mondayOf(new Date())));
  let h = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i), k = dkey(d), e = entriesFor(k);
    const ev = sortEvents(e.filter(x => x.type === 'event')), td = sortTodos(e.filter(x => x.type === 'todo')), wk = e.filter(x => x.type === 'work');
    const cls = (k === t ? ' today' : '') + (k < t ? ' past' : '');
    const head = dayHead(d, k, wk) + planLine(d) + monthTotalHtml(d);
    if (i < 5) {
      h += `<div class="row${cls}">`
        + `<div class="cell" data-date="${k}" data-type="event">${head}${listHtml(ev)}</div>`
        + `<div class="cell" data-date="${k}" data-type="todo">${doneTag(td, k)}${i === 0 ? '<div class="lbl">to do</div>' : ''}${todoHtml(td, k)}<div class="add">+</div></div>`
        + `</div>`;
    } else {
      if (i === 5) h += '<div class="row weekend">';
      const tdh = todoHtml(td, k);
      h += `<div class="cell${cls}" data-date="${k}" data-type="event">${doneTag(td, k)}${head}${listHtml(ev)}${tdh ? (ev.length ? '<div class="wsep"></div>' : '') + tdh : ''}</div>`;
      if (i === 6) h += '</div>';
    }
  }
  $('#rows').innerHTML = h;
}
function goWeek(d) { weekStart = mondayOf(d); render(); loadWeekInk(); }

// ---------- sheets ----------
let sheetOpen = false, sheetCleanup = null;
function runCleanup() { const f = sheetCleanup; sheetCleanup = null; if (f) try { f(); } catch (e) {} }
function sheet(html, opts = {}) {
  runCleanup();
  $$('.scrim').forEach(x => x.remove());
  if (!sheetOpen) { history.pushState({ sheet: 1 }, ''); sheetOpen = true; }
  const w = document.createElement('div');
  w.className = 'scrim' + (opts.full ? ' full' : '');
  w.innerHTML = `<div class="sheet">${html}</div>`;
  w.addEventListener('click', e => { if (e.target === w) closeSheet(); });
  document.body.append(w);
  sheetCleanup = opts.onClose || null;
  return w.firstChild;
}
function closeSheet(fromPop) {
  runCleanup();
  $$('.scrim').forEach(x => x.remove());
  if (sheetOpen) { sheetOpen = false; if (!fromPop) history.back(); }
}
window.addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });

// Handlingsmenu for et punkt
function actions(ds) {
  const isItem = ds.kind === 'item';
  const src = isItem ? findItem(ds.id) : findSeries(ds.id);
  if (!src) return;
  const done = isItem ? src.done : !!(src.done && src.done[ds.date]);
  const tomorrow = dkey(addDays(dparse(ds.date), 1)), nextWeek = dkey(addDays(dparse(ds.date), 7));
  const ym = ymAdd(ds.date.slice(0, 7), 1); // budgettet lægges for den kommende måned
  const work = src.type === 'work';
  const gid = typeof src.link === 'string' && src.link.startsWith('goal:') ? src.link.slice(5) : null, gok = gid && goalExists(gid);
  const when = work ? ` · ${ct(src.time)}–${ct(src.end)} = ${fmtH(shiftHours(src))}${src.pause ? ` (pause ${src.pause} min)` : ''}`
    : (src.time ? ' · ' + src.time + (src.end ? '–' + src.end : '') : '');
  const el = sheet(`
    <h3>${esc(src.title)}</h3>
    <div class="sub">${shortDate(ds.date)}${when}${!isItem ? ' · ' + repText(src) : ''}</div>
    <div class="col">
      ${src.link === 'budget' ? `<button class="btn pri" data-a="budget">Åbn budget for ${monthName(ym)}</button>` : ''}
      ${gok ? `<button class="btn pri" data-a="goal">Åbn tavlen: ${esc(goalTitle(gid))}</button>` : ''}
      ${src.type === 'todo' ? `<button class="btn${src.link ? '' : ' pri'}" data-a="done">${done ? 'Markér som ikke færdig' : '✓ Færdig'}</button>` : ''}
      <div class="f">${work ? 'Flyt' : 'Udsæt'}${!isItem ? ' (kun denne gang)' : ''}
        <div class="btns"><button class="btn" data-a="mv" data-d="${tomorrow}">I morgen</button><button class="btn" data-a="mv" data-d="${nextWeek}">Om en uge</button></div>
      </div>
      <div class="r"><input type="date" id="mvd" value="${ds.date}"><input type="time" id="mvt" value="${src.time || ''}"></div>
      <button class="btn" data-a="mvpick">Flyt til valgt dato/tid</button>
      <div class="btns" style="margin-top:6px">
        ${isItem ? '<button class="btn" data-a="edit">Rediger</button><button class="btn warn" data-a="del">Slet</button>'
                 : '<button class="btn" data-a="edit1">Ret kun denne gang</button><button class="btn" data-a="edit">Rediger serien</button>'
                 + '<button class="btn warn" data-a="del1">Slet denne gang</button><button class="btn warn" data-a="delall">Slet serien</button>'}
      </div>
    </div>`);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'done') { toggleDone(ds); closeSheet(); }
    else if (a === 'budget') openBudget(ym);
    else if (a === 'goal') openGoals(isYearId(gid) ? +gid : gid);
    else if (a === 'mv') { moveEntry(ds, b.dataset.d); closeSheet(); }
    else if (a === 'mvpick') { moveEntry(ds, $('#mvd', el).value, $('#mvt', el).value); closeSheet(); }
    else if (a === 'edit') openEditor({ edit: ds });
    else if (a === 'edit1') { const nd = detachOcc(ds); if (nd) openEditor({ edit: nd }); }
    else if (a === 'del') { deleteEntry(ds); closeSheet(); }
    else if (a === 'del1') { deleteEntry(ds, false); closeSheet(); }
    else if (a === 'delall') { if (confirm('Slet hele serien?')) { deleteEntry(ds, true); closeSheet(); } }
  });
}

// Opret / rediger
const REP_OPTS = ['Gentages ikke', 'Hver uge', 'Hver 2. uge', 'Hver 3. uge', 'Hver 4. uge', 'Sidste … i måneden (vælg dag)'];
function openEditor(o) {
  let fixed = !!o.fixed, type = o.type || 'todo', title = o.title || '', date = o.date || todayKey(), time = '', end = '', pause = '', wds = [], until = '', rep = 0;
  let src = null;
  if (o.edit) {
    src = o.edit.kind === 'item' ? findItem(o.edit.id) : findSeries(o.edit.id);
    if (!src) return;
    ({ type, title } = src); fixed = !!src.fixed; time = src.time || ''; end = src.end || ''; pause = src.pause || '';
    if (o.edit.kind === 'item') date = src.date;
    else { date = src.start; wds = [...src.weekdays]; until = src.until || ''; rep = src.rule === 'last' ? 5 : (src.every || 1); }
  }
  const el = sheet(`
    <h3>${o.edit ? 'Rediger' : 'Ny'}</h3>
    <div class="seg"><button data-t="event">Aftale</button><button data-t="todo">To do</button><button data-t="fixed">Fast to do</button><button data-t="work">Arbejde</button></div>
    <div class="f"><input id="et" enterkeyhint="done" autocomplete="off" placeholder="Skriv… (regnestykke med = regnes ud)" value="${esc(title)}"><div class="calcres" id="ecalc"></div></div>
    <div class="r">
      <label class="f"><span id="dlbl">Dato</span><input type="date" id="ed" value="${date}"></label>
      <label class="f"><span id="tlbl">Tid</span><input type="time" id="etm" value="${time}"></label>
      <label class="f" id="endf"><span id="elbl">Slut</span><input type="time" id="ee" value="${end}"></label>
    </div>
    <label class="f" id="pausef">Pause i minutter (trækkes fra)<input type="number" id="ep" min="0" step="5" inputmode="numeric" value="${pause}"></label>
    <div class="calcres" id="ehours" style="margin:-6px 0 10px"></div>
    <label class="f">Gentag
      <select id="erep">${REP_OPTS.map((t, i) => `<option value="${i}"${i === rep ? ' selected' : ''}>${t}</option>`).join('')}</select>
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
  function hoursPreview() {
    const h = type === 'work' ? shiftHours({ time: $('#etm', el).value, end: $('#ee', el).value, pause: $('#ep', el).value }) : 0;
    $('#ehours', el).textContent = type === 'work' && h ? '= ' + fmtH(h) : '';
  }
  function sync() {
    $$('.seg button', el).forEach(b => b.classList.toggle('on', b.dataset.t === (type === 'todo' && fixed ? 'fixed' : type)));
    $$('.chips button', el).forEach(b => b.classList.toggle('on', wds.includes(+b.dataset.w)));
    $('#untilf', el).style.display = rep ? '' : 'none';
    $('#wdf', el).style.display = rep ? '' : 'none';
    $('#endf', el).style.display = type !== 'todo' ? '' : 'none';
    $('#pausef', el).style.display = type === 'work' ? '' : 'none';
    $('#tlbl', el).textContent = type === 'work' ? 'Fra' : 'Tid';
    $('#elbl', el).textContent = type === 'work' ? 'Til' : 'Slut';
    $('#dlbl', el).textContent = rep ? 'Starter' : 'Dato';
    const sn = $('#snext', el); if (sn) sn.style.display = type === 'todo' && !fixed ? '' : 'none';
    hoursPreview();
  }
  function preview() {
    const v = trailingCalc(inp.value);
    $('#ecalc', el).textContent = v == null ? '' : '= ' + fmtNum(v);
  }
  sync(); preview();
  setTimeout(() => { if (!o.edit) inp.focus(); }, 60);
  inp.addEventListener('input', preview);
  ['#etm', '#ee', '#ep'].forEach(s => $(s, el).addEventListener('input', hoursPreview));
  $('#erep', el).addEventListener('change', e => {
    rep = +e.target.value;
    if (rep && !wds.length) wds = [wdOf(dparse($('#ed', el).value || todayKey()))];
    if (rep === 5 && !o.edit) wds = [wdOf(dparse($('#ed', el).value || todayKey()))];
    sync();
  });
  function commit() {
    const t = applyCalc(inp.value.trim());
    if (!t) { inp.focus(); return false; }
    const d = $('#ed', el).value || todayKey(), tm = $('#etm', el).value, en = type !== 'todo' ? $('#ee', el).value : '', un = $('#eu', el).value;
    if (type === 'work' && (!tm || !en)) { toast('Angiv fra og til'); return false; }
    const pz = type === 'work' ? Math.max(0, +$('#ep', el).value || 0) : 0;
    const editingSeries = o.edit && o.edit.kind === 'occ';
    if (rep && !wds.length) wds = [wdOf(dparse(d))];
    const repFields = { weekdays: [...wds].sort(), every: rep === 5 ? 1 : rep, rule: rep === 5 ? 'last' : undefined, start: d, until: un || null };
    const fx = type === 'todo' && fixed ? true : undefined;
    if (editingSeries && rep) {
      Object.assign(src, { type, title: t, time: tm, end: en, pause: pz || undefined, fixed: fx }, repFields);
    } else {
      const link = src ? src.link : o.link;
      if (o.edit) {
        if (o.edit.kind === 'item') S.items = S.items.filter(x => x.id !== src.id);
        else S.series = S.series.filter(x => x.id !== src.id);
      }
      if (rep) S.series.push({ id: uid(), type, title: t, time: tm, end: en, pause: pz || undefined, link, fixed: fx, ...repFields, skip: [], done: {} });
      else {
        const item = { id: uid(), type, title: t, date: editingSeries ? o.edit.date : d, time: tm, end: en, pause: pz || undefined, link, fixed: fx, done: false };
        if (o.edit && o.edit.kind === 'item') { item.id = src.id; item.done = src.done; }
        S.items.push(item);
      }
    }
    save(); render(); return true;
  }
  el.addEventListener('click', e => {
    const seg = e.target.closest('.seg button');
    if (seg) {
      fixed = seg.dataset.t === 'fixed'; type = fixed ? 'todo' : seg.dataset.t;
      if (fixed && !rep && !o.edit) { rep = 1; wds = [wdOf(dparse($('#ed', el).value || todayKey()))]; $('#erep', el).value = '1'; }
      if (type === 'work' && !inp.value.trim()) { inp.value = 'Arb.'; preview(); } sync(); return; }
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
    if (type === 'todo' && !fixed && !o.edit) { if (commit()) { inp.value = ''; preview(); toast('Gemt – skriv næste'); } }
    else if (commit()) closeSheet();
  });
}

// ---------- håndskrift ----------
// opts.square: koordinater måles i forhold til bredden, så skriften ikke strækkes, når feltet ændrer højde (kladde/dagbog).
// Ugeoversigten bruger det oprindelige format (bredde/højde), så eksisterende håndskrift bliver præcis hvor den er.
function Ink(canvas, host, opts) {
  const ctx = canvas.getContext('2d');
  let cur = null, penSeen = false, W = 1, H = 1;
  const SY = () => opts.square ? W : H;
  const widthOf = (w, pr) => w * (0.35 + (pr / 100) * 1.3);
  function size() {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    W = r.width || 1; H = r.height || 1;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
  }
  const color = s => { ctx.strokeStyle = ctx.fillStyle = s.c || '#fff'; };
  function seg(s, i) {
    const p = s.p, sy = SY(), x0 = p[i - 3] / 1e4 * W, y0 = p[i - 2] / 1e4 * sy, x1 = p[i] / 1e4 * W, y1 = p[i + 1] / 1e4 * sy;
    ctx.lineWidth = widthOf(s.w, p[i + 2]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  function dot(s) {
    ctx.beginPath(); ctx.arc(s.p[0] / 1e4 * W, s.p[1] / 1e4 * SY(), widthOf(s.w, s.p[2]) / 2, 0, 7); ctx.fill();
  }
  function drawStroke(s) { color(s); if (s.p.length <= 3) dot(s); else for (let i = 3; i < s.p.length; i += 3) seg(s, i); }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of opts.get()) drawStroke(s);
  }
  function addPoint(e) {
    const r = canvas.getBoundingClientRect(), sy = opts.square ? r.width : r.height;
    const x = Math.round((e.clientX - r.left) / r.width * 1e4), y = Math.round((e.clientY - r.top) / sy * 1e4);
    const pr = Math.round((e.pointerType === 'pen' && e.pressure ? e.pressure : 0.5) * 100);
    if (cur.er) {
      const rad = 14, list = opts.get(), keep = list.filter(s => {
        for (let i = 0; i < s.p.length; i += 3) {
          const dx = (s.p[i] - x) / 1e4 * W, dy = (s.p[i + 1] - y) / 1e4 * SY();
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
    ctx.lineCap = ctx.lineJoin = 'round'; color(s);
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
    const c = penColor();
    cur = { id: e.pointerId, er, s: er ? null : { w: opts.width || 2.4, p: [] } };
    if (cur.s && c !== '#ffffff') cur.s.c = c;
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
// Fortryd-historik til kladde og dagbog
function Undo(get, set) {
  const st = [];
  return {
    before() { st.push(get().slice()); if (st.length > 60) st.shift(); },
    unchanged() { st.pop(); },
    undo() { if (!st.length) { toast('Intet at fortryde'); return false; } set(st.pop()); return true; }
  };
}
// Gamle kladde-sider var målt i forhold til højden; omregn én gang til det nye format
function toSquare(strokes, canvas) {
  const r = canvas.getBoundingClientRect(), f = (r.height || 1) / (r.width || 1);
  return strokes.map(s => { const p = s.p.slice(); for (let i = 1; i < p.length; i += 3) p[i] = Math.round(p[i] * f); return { ...s, p }; });
}

// Pennens farve
const penColor = () => S.settings.penColor || '#ffffff';
function setPenColor(c) {
  S.settings.penColor = c; save();
  $$('.cdot').forEach(b => b.classList.toggle('on', b.dataset.c === c));
  $('#color .cd').style.background = c;
}
const dotsHtml = () => `<div class="dots">${COLORS.map(c => `<button class="cdot${c === penColor() ? ' on' : ''}" data-c="${c}" style="--c:${c}" aria-label="Farve"></button>`).join('')}</div>`;

// Håndskrift på ugeoversigten (pr. uge)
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

// Fælles skrivelag til kladde og dagbog
function inkPad(el, strokes, onChange) {
  let er = false;
  const cv = $('canvas', el);
  const state = { strokes };
  const undo = Undo(() => state.strokes, v => { state.strokes = v; });
  const ink = Ink(cv, cv, {
    get: () => state.strokes, set: v => { state.strokes = v; }, square: true,
    active: () => true, touchOk: () => true, erasing: () => er, width: 2.6,
    before: undo.before, unchanged: undo.unchanged, changed: () => onChange(state.strokes)
  });
  el.addEventListener('click', e => {
    const c = e.target.closest('.cdot');
    if (c) { setPenColor(c.dataset.c); er = false; $$('[data-k=er]', el).forEach(b => b.classList.remove('on')); return; }
    const b = e.target.closest('[data-k]'); if (!b) return;
    if (b.dataset.k === 'er') { er = !er; b.classList.toggle('on', er); }
    else if (b.dataset.k === 'undo') { if (undo.undo()) { ink.draw(); onChange(state.strokes); } }
    else if (b.dataset.k === 'clr') { if (state.strokes.length && confirm('Ryd siden? (kan fortrydes med ↶)')) { undo.before(); state.strokes = []; ink.draw(); onChange(state.strokes); } }
  });
  return { ink, state };
}
const padTools = extra => `<div class="kbar">${dotsHtml()}<span class="sp"></span>${extra || ''}<button data-k="undo" aria-label="Fortryd">↶</button><button data-k="er">⌫</button><button data-k="clr">Ryd</button></div>`;

// ---------- kladde (flere sider) + regner ----------
async function openScratch() {
  const pages = S.settings.scratchPages;
  let pi = Math.min(Math.max(0, S.settings.scratchPage || 0), pages.length - 1);
  const key = pages[pi];
  let raw = null;
  try { raw = await idb.get(key); } catch (e) {}
  const el = sheet(`
    <div class="kbar"><b>Kladde</b>
      <button data-p="prev" ${pi ? '' : 'disabled'}>‹</button><span class="pg">${pi + 1}/${pages.length}</span><button data-p="next" ${pi < pages.length - 1 ? '' : 'disabled'}>›</button>
      <button data-p="new">+ Side</button><button data-p="x">Luk</button></div>
    ${padTools(pages.length > 1 ? '<button data-p="del" class="warn">Slet side</button>' : '')}
    <div class="kwrap"><canvas class="kcanvas"></canvas></div>
    <div class="kcalc">
      <div class="tape" id="tape"></div>
      <div class="krow"><input id="kin" enterkeyhint="done" autocomplete="off" placeholder="Regn: 12,5*4+3"><div class="res" id="kres"></div><button class="tclr" data-p="tclr" aria-label="Ryd regnestrimmel">C</button></div>
    </div>`, { full: true, onClose: () => pad && pad.ink.destroy() });
  let strokes;
  if (Array.isArray(raw)) strokes = toSquare(raw, $('canvas', el)); // gammelt format
  else strokes = (raw && raw.s) || [];
  const store = s => { inkQ = inkQ.catch(() => {}).then(() => idb.set(key, { v: 2, s })).catch(() => toast('Kladden kunne ikke gemmes')); };
  if (Array.isArray(raw)) store(strokes);
  const pad = inkPad(el, strokes, store);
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
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const a = b.dataset.p;
    if (a === 'x') closeSheet();
    else if (a === 'prev' || a === 'next') { S.settings.scratchPage = pi + (a === 'next' ? 1 : -1); save(); openScratch(); }
    else if (a === 'new') { pages.push('scratch:' + uid()); S.settings.scratchPage = pages.length - 1; save(); openScratch(); }
    else if (a === 'del') {
      if (!confirm(`Slet side ${pi + 1}? Kan ikke fortrydes.`)) return;
      pages.splice(pi, 1); S.settings.scratchPage = Math.max(0, pi - 1); save();
      await inkQ.catch(() => {}); idb.del(key).catch(() => {}); openScratch();
    }
    else if (a === 'tclr') { if (S.tape.length && confirm('Ryd regnestrimlen?')) { S.tape = []; save(); tape(); } }
  });
}

// ---------- dagbog (én side pr. dato) ----------
async function openDiary(k) {
  const dk = 'diary:' + k;
  let rec = null;
  try { rec = await idb.get(dk); } catch (e) {}
  rec = rec || {};
  let text = rec.text || '', strokes = rec.s || [], tT = 0;
  const persist = () => {
    clearTimeout(tT);
    const empty = !strokes.length && !text.trim();
    inkQ = inkQ.catch(() => {}).then(() => empty ? idb.del(dk) : idb.set(dk, { v: 2, s: strokes, text })).catch(() => toast('Dagbogen kunne ikke gemmes'));
    const had = !!S.diaryDays[k];
    if (empty && had) { delete S.diaryDays[k]; save(); render(); }
    if (!empty && !had) { S.diaryDays[k] = 1; save(); render(); }
  };
  const el = sheet(`
    <div class="kbar"><button data-d="prev" aria-label="Forrige dag">‹</button><b class="dtitle">${longDate(k)}</b><button data-d="next" aria-label="Næste dag">›</button><button data-d="x">Luk</button></div>
    ${padTools()}
    <div class="kwrap"><canvas class="kcanvas"></canvas></div>
    <div class="kcalc"><textarea id="dtext" rows="3" placeholder="Skriv med tastaturet…">${esc(text)}</textarea></div>`,
    { full: true, onClose: () => { pad.ink.destroy(); persist(); } });
  const pad = inkPad(el, strokes, s => { strokes = s; persist(); });
  $('#dtext', el).addEventListener('input', e => { text = e.target.value; clearTimeout(tT); tT = setTimeout(persist, 500); });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    if (b.dataset.d === 'x') closeSheet();
    else openDiary(dkey(addDays(dparse(k), b.dataset.d === 'next' ? 1 : -1)));
  });
}

// ---------- budget ----------
const parseAmt = v => { const s = String(v).trim(); if (!s) return null; const r = calc(s.replace(/kr\.?/gi, '')); return r ? r.v : NaN; };
const sum = l => l.reduce((a, r) => a + (+r.amount || 0), 0);
const cloneRows = (l, paid) => l.map(r => ({ id: uid(), name: r.name, amount: r.amount, ...(paid ? { paid: false } : {}) }));
function monthBudget(ym) {
  const B = S.budget; let m = B.months[ym];
  if (!m || !m.touched) { // urørte måneder følger altid de faste poster
    m = { income: cloneRows(B.tmpl.income), fixed: cloneRows(B.tmpl.fixed, true), other: [], note: '', touched: false };
    B.months[ym] = m;
  }
  return m;
}
const rowHtml = (r, paid) => `<div class="brow" data-id="${r.id}">`
  + (paid ? `<label class="bp"><input type="checkbox" class="bpaid" ${r.paid ? 'checked' : ''}><span>betalt</span></label>` : '')
  + `<input class="bname" value="${esc(r.name || '')}" placeholder="Navn" autocomplete="off">`
  + `<input class="bamt" value="${r.amount != null ? fmtNum(r.amount) : ''}" placeholder="0" autocomplete="off">`
  + `<button class="bdel" aria-label="Slet række">×</button></div>`;
const secHtml = (title, key, list, paid) => `<section class="bsec" data-key="${key}"><div class="bh"><span>${title}</span><b class="bsum" data-sum="${key}"></b></div>`
  + `<div class="brows">${list.map(r => rowHtml(r, paid)).join('')}</div><button class="badd" data-paid="${paid ? 1 : ''}">+ Tilføj</button></section>`;
// Gør række-redigering levende; lists: { key: array }
function bindRows(el, lists, onChange, onSums) {
  const find = t => { const sec = t.closest('.bsec'), row = t.closest('.brow'); const list = lists()[sec.dataset.key]; return { list, row, r: row && list.find(x => x.id === row.dataset.id) }; };
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.classList.contains('bname')) { const { r } = find(t); if (r) { r.name = t.value; onChange(); } }
    else if (t.classList.contains('bamt')) { const { r } = find(t); const v = parseAmt(t.value); if (r && !Number.isNaN(v)) { r.amount = v; onSums(); } t.classList.toggle('bad', Number.isNaN(v)); }
    else if (t.classList.contains('bpaid')) { const { r } = find(t); if (r) { r.paid = t.checked; onChange(); } }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.classList.contains('bamt')) { const { r } = find(t); const v = parseAmt(t.value); if (r && !Number.isNaN(v)) { r.amount = v; t.value = v == null ? '' : fmtNum(v); t.classList.remove('bad'); onChange(); } }
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.bname,.bamt')) { e.preventDefault(); e.target.blur(); } });
  el.addEventListener('click', e => {
    const del = e.target.closest('.bdel');
    if (del) { const { list, row } = find(del); const i = list.findIndex(x => x.id === row.dataset.id); if (i >= 0) list.splice(i, 1); row.remove(); onChange(); return; }
    const add = e.target.closest('.badd');
    if (add) {
      const sec = add.closest('.bsec'), list = lists()[sec.dataset.key], paid = !!add.dataset.paid;
      const r = { id: uid(), name: '', amount: null, ...(paid ? { paid: false } : {}) };
      list.push(r); $('.brows', sec).insertAdjacentHTML('beforeend', rowHtml(r, paid));
      $('.brows .brow:last-child .bname', sec).focus(); onChange();
    }
  });
}
function openBudget(ym) {
  ym = ym || ymOf(new Date());
  const m = monthBudget(ym);
  const el = sheet(`
    <div class="kbar"><button data-b="prev" aria-label="Forrige måned">‹</button><b class="dtitle">Budget ${monthName(ym)}</b><button data-b="next" aria-label="Næste måned">›</button><button data-b="x">Luk</button></div>
    <div class="bwrap">
      <div class="bsumbox">
        <div><span>Indtægter</span><b data-t="in"></b></div>
        <div><span>Udgifter</span><b data-t="out"></b></div>
        <div class="rest"><span>Tilbage</span><b data-t="rest"></b></div>
      </div>
      ${secHtml('Indtægter', 'income', m.income)}
      ${secHtml('Faste udgifter', 'fixed', m.fixed, true)}
      ${secHtml('Andre udgifter', 'other', m.other)}
      <label class="f">Noter<textarea id="bnote" rows="3" placeholder="Noter til måneden…">${esc(m.note || '')}</textarea></label>
      <div class="btns">
        <button class="btn" data-b="tmpl">Rediger faste poster</button>
        <button class="btn" data-b="reset">Hent faste poster igen</button>
      </div>
      <p class="hint">Beløb kan regnes ud direkte, fx 120+45,5. Måneder, du ikke har ændret, følger automatisk dine faste poster.</p>
    </div>`, { full: true });
  const sums = () => {
    const inc = sum(m.income), out = sum(m.fixed) + sum(m.other);
    $('[data-t=in]', el).textContent = fmtKr(inc);
    $('[data-t=out]', el).textContent = fmtKr(out);
    $('[data-t=rest]', el).textContent = fmtKr(inc - out);
    for (const k of ['income', 'fixed', 'other']) $(`[data-sum=${k}]`, el).textContent = fmtKr(sum(m[k]));
  };
  const changed = () => { m.touched = true; save(); sums(); };
  bindRows(el, () => m, changed, sums);
  $('#bnote', el).addEventListener('input', e => { m.note = e.target.value; changed(); });
  sums();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-b]'); if (!b) return;
    const a = b.dataset.b;
    if (a === 'x') closeSheet();
    else if (a === 'prev' || a === 'next') openBudget(ymAdd(ym, a === 'next' ? 1 : -1));
    else if (a === 'tmpl') openTemplate(ym);
    else if (a === 'reset') {
      if (!confirm('Erstat månedens indtægter og faste udgifter med dine faste poster? (Betalt-markeringer bevares, hvor navnet er det samme.)')) return;
      const paid = Object.fromEntries(m.fixed.map(r => [r.name, r.paid]));
      m.income = cloneRows(S.budget.tmpl.income);
      m.fixed = cloneRows(S.budget.tmpl.fixed, true).map(r => ({ ...r, paid: !!paid[r.name] }));
      m.touched = true; save(); openBudget(ym);
    }
  });
}
function openTemplate(backTo) {
  const T = S.budget.tmpl;
  const el = sheet(`
    <div class="kbar">${backTo ? '<button data-f="back" aria-label="Tilbage">‹</button>' : ''}<b class="dtitle">Faste poster</b><button data-f="x">Luk</button></div>
    <div class="bwrap">
      <p class="hint" style="margin:0 0 12px">Det, du skriver her, kommer automatisk med i hver måneds budget.</p>
      ${secHtml('Faste indtægter', 'income', T.income)}
      ${secHtml('Faste udgifter', 'fixed', T.fixed)}
      <div class="bsumbox"><div class="rest"><span>Tilbage efter faste udgifter</span><b data-t="rest"></b></div></div>
    </div>`, { full: true });
  const sums = () => {
    $('[data-sum=income]', el).textContent = fmtKr(sum(T.income));
    $('[data-sum=fixed]', el).textContent = fmtKr(sum(T.fixed));
    $('[data-t=rest]', el).textContent = fmtKr(sum(T.income) - sum(T.fixed));
  };
  bindRows(el, () => T, () => { save(); sums(); }, sums);
  sums();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    if (b.dataset.f === 'x') closeSheet(); else openBudget(backTo);
  });
}

// ---------- madplan, træning og indkøb (ugeside) ----------
const wkKey = d => dkey(mondayOf(d));
const ensureWeek = wk => S.week[wk] || (S.week[wk] = { meals: {} });
// Træning: uger, du ikke har ændret, følger dit faste ugeskema (fra den uge, skemaet blev lavet)
function trainFor(wk, wd) {
  const w = S.week[wk];
  if (w && w.train) return w.train[wd] || { t: '' };
  const T = S.trainTmpl;
  if (!T.from || wk < T.from) return { t: '' };
  return { t: T.days[wd] || '' };
}
function touchTrain(wk) {
  const w = ensureWeek(wk);
  if (!w.train) {
    const tr = {};
    for (let i = 1; i <= 7; i++) { const t = trainFor(wk, i).t; if (t) tr[i] = { t, done: false }; }
    w.train = tr;
  }
  return w.train;
}
function planLine(d) {
  const wk = wkKey(d), wd = wdOf(d), w = S.week[wk], meal = w && w.meals && w.meals[wd], tr = trainFor(wk, wd);
  const parts = [];
  if (meal) parts.push(`<span data-plan="${wk}">Mad: <b>${esc(meal)}</b></span>`);
  if (tr.t) parts.push(`<span class="trt${tr.done ? ' on' : ''}" data-tr="${wk}|${wd}"><b>${esc(tr.t)}</b>${tr.done ? ' ✓' : ''}</span>`);
  return parts.length ? `<div class="gl" data-plan="${wk}">${parts.join(' · ')}</div>` : '';
}
const findDish = name => S.meals.find(m => m.name.toLowerCase() === name.trim().toLowerCase());
function rememberDish(name) {
  name = (name || '').trim(); if (!name || findDish(name)) return;
  S.meals.unshift({ name, ing: '' });
}
function openWeekPlan(wk, tab) {
  wk = wk || dkey(weekStart);
  tab = tab || S.settings.weekTab || 'mad';
  if (S.settings.weekTab !== tab) { S.settings.weekTab = tab; save(); }
  const mon = dparse(wk);
  const el = sheet(`
    <div class="kbar"><button data-w="prev" aria-label="Forrige uge">‹</button><b class="dtitle">Uge ${isoWeek(addDays(mon, 3))} · ${rangeText(mon, addDays(mon, 6)).replace(/ \d{4}$/, '')}</b><button data-w="next" aria-label="Næste uge">›</button><button data-w="x">Luk</button></div>
    <div class="tabs">${[['mad', 'Mad'], ['traening', 'Træning'], ['indkob', 'Indkøb']].map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="bwrap" id="wpbody"></div>`, { full: true, onClose: () => { save(); render(); } });
  const body = $('#wpbody', el);
  if (tab === 'mad') mealTab(body, wk); else if (tab === 'traening') trainTab(body, wk); else shopTab(body, wk);
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-tab]'); if (t) { openWeekPlan(wk, t.dataset.tab); return; }
    const b = e.target.closest('[data-w]'); if (!b) return;
    if (b.dataset.w === 'x') closeSheet();
    else openWeekPlan(dkey(addDays(mon, b.dataset.w === 'next' ? 7 : -7)), tab);
  });
}
function mealTab(body, wk) {
  const mon = dparse(wk), meals = () => (S.week[wk] && S.week[wk].meals) || {};
  let editList = false;
  body.innerHTML = [1, 2, 3, 4, 5, 6, 7].map(i => `<div class="drow"><div class="d"><b>${DSHORT[i - 1]}</b>${addDays(mon, i - 1).getDate()}.</div><input class="meal" data-wd="${i}" value="${esc(meals()[i] || '')}" placeholder="Hvad skal I spise?" autocomplete="off" enterkeyhint="next"></div>`).join('')
    + `<div class="sect"><span id="chiplbl"></span><button class="lnk" id="editdish">Ret listen</button></div><div class="chipsrow" id="dishes"></div>`
    + `<button class="btn" id="ing" style="width:100%">+ Ingredienser til indkøb</button>`;
  const inputs = $$('.meal', body);
  let target = (inputs.find(x => !x.value) || inputs[0]).dataset.wd;
  const setMeal = (wd, v) => { const m = ensureWeek(wk).meals; v = v.trim(); if (v) m[wd] = v; else delete m[wd]; save(); };
  const chips = () => {
    $('#chiplbl', body).textContent = editList ? 'Tryk × for at fjerne en ret' : `Dine retter – tryk for at sætte på ${DSHORT[target - 1]}`;
    $('#editdish', body).textContent = editList ? 'Færdig' : 'Ret listen';
    $('#dishes', body).innerHTML = S.meals.map((m, i) => `<button class="chip" data-dish="${i}">${esc(m.name)}${editList ? ' <span class="x">×</span>' : ''}</button>`).join('')
      || '<span class="hint" style="margin:0">Retter, du skriver, bliver gemt her.</span>';
  };
  chips();
  body.addEventListener('focusin', e => { if (e.target.classList.contains('meal')) { target = e.target.dataset.wd; chips(); } });
  body.addEventListener('input', e => { if (e.target.classList.contains('meal')) setMeal(e.target.dataset.wd, e.target.value); });
  body.addEventListener('change', e => { if (e.target.classList.contains('meal')) { rememberDish(e.target.value); save(); chips(); } });
  body.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.classList.contains('meal')) { e.preventDefault(); const n = inputs[+e.target.dataset.wd]; if (n) n.focus(); else e.target.blur(); }
  });
  body.addEventListener('click', e => {
    if (e.target.closest('#editdish')) { editList = !editList; chips(); return; }
    if (e.target.closest('#ing')) { openIngredients(wk); return; }
    const c = e.target.closest('[data-dish]'); if (!c) return;
    const i = +c.dataset.dish;
    if (editList) { S.meals.splice(i, 1); save(); chips(); return; }
    const inp = inputs[target - 1]; inp.value = S.meals[i].name; setMeal(target, inp.value);
    const m = S.meals.splice(i, 1)[0]; S.meals.unshift(m); save(); // senest brugte først
    const next = inputs.find(x => !x.value); if (next) target = next.dataset.wd;
    chips();
  });
}
function openIngredients(wk) {
  const m = (S.week[wk] && S.week[wk].meals) || {};
  const names = [...new Set(Object.keys(m).sort().map(k => m[k]))];
  names.forEach(rememberDish); save();
  const el = sheet(`
    <div class="kbar"><button data-i="back" aria-label="Tilbage">‹</button><b class="dtitle">Ingredienser</b><button data-i="x">Luk</button></div>
    <div class="bwrap">
      ${names.length ? names.map(n => `<label class="ingrow"><input type="checkbox" class="inc" checked data-n="${esc(n)}"><div><b>${esc(n)}</b><input class="ingin" data-n="${esc(n)}" value="${esc(findDish(n).ing || '')}" placeholder="fx pasta, tomater, ost" autocomplete="off"></div></label>`).join('')
        : '<p class="hint">Der er ingen retter på madplanen i denne uge endnu.</p>'}
      <p class="hint">Ingredienserne huskes for hver ret, så du kun skal skrive dem én gang. Adskil med komma.</p>
      ${names.length ? '<button class="btn pri" data-i="add" style="width:100%">Læg på indkøbslisten</button>' : ''}
    </div>`, { full: true });
  el.addEventListener('input', e => { if (e.target.classList.contains('ingin')) { findDish(e.target.dataset.n).ing = e.target.value; save(); } });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    if (b.dataset.i === 'x') closeSheet();
    else if (b.dataset.i === 'back') openWeekPlan(wk, 'mad');
    else {
      let n = 0;
      for (const c of $$('.inc', el)) if (c.checked) for (const x of (findDish(c.dataset.n).ing || '').split(/[,;\n]/)) { const p = parseEntry(x); if (p) { addShop(p.name, p.qty); n++; } }
      save(); toast(n ? `${n} varer lagt på indkøbslisten` : 'Skriv ingredienser først'); if (n) openWeekPlan(wk, 'indkob');
    }
  });
}
function trainTab(body, wk) {
  const mon = dparse(wk);
  const draw = () => {
    let planned = 0, done = 0;
    const rows = [1, 2, 3, 4, 5, 6, 7].map(i => {
      const r = trainFor(wk, i); if (r.t) { planned++; if (r.done) done++; }
      return `<div class="trow"><div class="d"><b>${DSHORT[i - 1]}</b>${addDays(mon, i - 1).getDate()}.</div><button class="ck${r.done ? ' on' : ''}" data-ck="${i}" ${r.t ? '' : 'disabled'} aria-label="Gennemført">${r.done ? '✓' : ''}</button><input class="tin" data-wd="${i}" value="${esc(r.t)}" placeholder="Hvile" autocomplete="off"></div>`;
    }).join('');
    const touched = S.week[wk] && S.week[wk].train;
    body.innerHTML = `<div class="big"><span>Træning denne uge</span><b id="tcount">${done} / ${planned}</b></div>${rows}
      <div class="btns" style="margin-top:14px"><button class="btn" id="ttmpl">Rediger fast ugeskema</button>${touched && S.trainTmpl.from ? '<button class="btn" id="treset">Brug fast skema igen</button>' : ''}</div>
      <p class="hint">Det faste ugeskema fylder automatisk hver ny uge ud. Ændrer du noget her, gælder det kun denne uge.</p>`;
  };
  draw();
  const count = () => { let p = 0, d = 0; for (let i = 1; i <= 7; i++) { const r = trainFor(wk, i); if (r.t) { p++; if (r.done) d++; } } $('#tcount', body).textContent = `${d} / ${p}`; };
  body.addEventListener('input', e => {
    if (!e.target.classList.contains('tin')) return;
    const tr = touchTrain(wk), wd = e.target.dataset.wd, v = e.target.value.trim();
    if (v) tr[wd] = { t: v, done: !!(tr[wd] && tr[wd].done) }; else delete tr[wd];
    const ck = $(`[data-ck="${wd}"]`, body); ck.disabled = !v; if (!v) { ck.classList.remove('on'); ck.textContent = ''; }
    save(); count();
  });
  body.addEventListener('click', e => {
    const ck = e.target.closest('[data-ck]');
    if (ck) { const tr = touchTrain(wk), r = tr[ck.dataset.ck]; if (!r) return; r.done = !r.done; ck.classList.toggle('on', r.done); ck.textContent = r.done ? '✓' : ''; save(); count(); return; }
    if (e.target.closest('#ttmpl')) openTrainTmpl(wk);
    if (e.target.closest('#treset')) { if (confirm('Erstat denne uges træning med dit faste ugeskema?')) { delete S.week[wk].train; save(); draw(); } }
  });
}
function openTrainTmpl(wk) {
  const T = S.trainTmpl;
  const el = sheet(`
    <div class="kbar"><button data-t="back" aria-label="Tilbage">‹</button><b class="dtitle">Fast ugeskema</b><button data-t="x">Luk</button></div>
    <div class="bwrap">
      ${[1, 2, 3, 4, 5, 6, 7].map(i => `<div class="drow"><div class="d"><b>${DSHORT[i - 1]}</b></div><input class="tt" data-wd="${i}" value="${esc(T.days[i] || '')}" placeholder="Hvile" autocomplete="off"></div>`).join('')}
      <p class="hint">Fx man styrke, ons løb 5 km, fre yoga. Skemaet bruges fra denne uge og frem – uger, du selv har ændret, bliver ikke rørt.</p>
    </div>`, { full: true });
  el.addEventListener('input', e => {
    if (!e.target.classList.contains('tt')) return;
    const v = e.target.value.trim(); if (v) T.days[e.target.dataset.wd] = v; else delete T.days[e.target.dataset.wd];
    if (!T.from) T.from = wkKey(new Date()) < wk ? wkKey(new Date()) : wk;
    save();
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    if (b.dataset.t === 'x') closeSheet(); else openWeekPlan(wk, 'traening');
  });
}
// Indkøb: én fælles liste + "mine varer", som husker alt, du nogensinde har skrevet
function parseEntry(s) {
  s = String(s || '').trim(); if (!s) return null;
  let m = /^(\d+)\s*(?:x|stk\.?)?\s+(.+)$/i.exec(s); if (m) return { name: m[2].trim(), qty: +m[1] };
  m = /^(.+?)\s+(?:x\s*)?(\d+)\s*(?:stk\.?)?$/i.exec(s); if (m) return { name: m[1].trim(), qty: +m[2] };
  return { name: s, qty: 1 };
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const knownName = n => S.shop.known.find(k => k.toLowerCase() === n.toLowerCase());
function addShop(name, qty) {
  name = name.trim(); if (!name) return;
  qty = Math.max(1, qty || 1);
  const known = knownName(name); if (!known) S.shop.known.push(cap(name));
  const nm = known || cap(name);
  const ex = S.shop.items.find(i => i.name.toLowerCase() === nm.toLowerCase());
  if (ex && !ex.done) ex.qty = (ex.qty || 1) + qty;
  else if (ex) { ex.done = false; ex.qty = qty; S.shop.items = S.shop.items.filter(i => i !== ex).concat(ex); }
  else S.shop.items.push({ id: uid(), name: nm, qty, done: false });
}
function shopTab(body, wk) {
  body.innerHTML = `<input id="sin" class="sin" placeholder="Tilføj vare… (fx 2 havremælk)" autocomplete="off" enterkeyhint="done"><div class="sugg" id="sugg" hidden></div><div id="slists"></div>`;
  const sin = $('#sin', body), sugg = $('#sugg', body), lists = $('#slists', body);
  const row = i => `<div class="irow${i.done ? ' done' : ''}" data-id="${i.id}"><button class="ck${i.done ? ' on' : ''}" data-s="ck" aria-label="Købt">${i.done ? '✓' : ''}</button><span class="nm">${esc(i.name)}</span>`
    + (i.done ? '' : `<span class="qty"><button data-s="dec" aria-label="Færre">${(i.qty || 1) > 1 ? '−' : '×'}</button><b>${i.qty || 1}</b><button data-s="inc" aria-label="Flere">+</button></span>`) + `</div>`;
  const draw = () => {
    const todo = S.shop.items.filter(i => !i.done), done = S.shop.items.filter(i => i.done);
    lists.innerHTML = `<div class="sect">Skal købes <b>${todo.length}</b></div>${todo.map(row).join('') || '<p class="hint" style="margin:4px 0">Listen er tom.</p>'}`
      + (done.length ? `<div class="sect">I kurven</div>${done.map(row).join('')}` : '')
      + `<div class="btns" style="margin-top:12px">${done.length ? '<button class="btn" data-s="clr">Ryd købte</button>' : ''}<button class="btn" data-s="known">Mine varer (${S.shop.known.length})</button></div>`;
  };
  const suggest = () => {
    const p = parseEntry(sin.value); if (!p) { sugg.hidden = true; return; }
    const q = p.name.toLowerCase(), on = new Set(S.shop.items.filter(i => !i.done).map(i => i.name.toLowerCase()));
    const starts = S.shop.known.filter(k => k.toLowerCase().startsWith(q)), inc = S.shop.known.filter(k => !k.toLowerCase().startsWith(q) && k.toLowerCase().includes(q));
    const hits = starts.concat(inc).slice(0, 6);
    const hl = k => { const i = k.toLowerCase().indexOf(q); return esc(k.slice(0, i)) + '<u>' + esc(k.slice(i, i + q.length)) + '</u>' + esc(k.slice(i + q.length)); };
    sugg.innerHTML = hits.map(k => `<div data-k="${esc(k)}">${hl(k)}${on.has(k.toLowerCase()) ? ' <span class="onl">på listen</span>' : ''}</div>`).join('')
      + (knownName(p.name) ? '' : `<div data-new="1">+ Tilføj "${esc(p.name)}" som ny vare</div>`);
    sugg.hidden = false;
  };
  const add = name => { const p = parseEntry(sin.value); addShop(name || p.name, p ? p.qty : 1); save(); sin.value = ''; sugg.hidden = true; draw(); sin.focus(); };
  draw();
  sin.addEventListener('input', suggest);
  sin.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (parseEntry(sin.value)) add(); } });
  sugg.addEventListener('mousedown', e => e.preventDefault()); // behold tastaturet
  sugg.addEventListener('click', e => { const k = e.target.closest('[data-k]'); if (k) add(k.dataset.k); else if (e.target.closest('[data-new]')) add(); });
  lists.addEventListener('click', e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    const r = b.closest('.irow'), it = r && S.shop.items.find(i => i.id === r.dataset.id), a = b.dataset.s;
    if (a === 'ck') { it.done = !it.done; }
    else if (a === 'inc') it.qty = (it.qty || 1) + 1;
    else if (a === 'dec') { if ((it.qty || 1) > 1) it.qty--; else S.shop.items = S.shop.items.filter(i => i !== it); }
    else if (a === 'clr') S.shop.items = S.shop.items.filter(i => !i.done);
    else if (a === 'known') { openKnown(wk); return; }
    save(); draw();
  });
}
function openKnown(wk) {
  const el = sheet(`
    <div class="kbar"><button data-k="back" aria-label="Tilbage">‹</button><b class="dtitle">Mine varer</b><button data-k="x">Luk</button></div>
    <div class="bwrap"><input id="kn" class="sin" placeholder="Ny vare til listen…" autocomplete="off" enterkeyhint="done"><div id="klist"></div>
    <p class="hint">Tryk + for at lægge en vare på indkøbslisten. × fjerner den fra dine varer (ikke fra indkøbslisten).</p></div>`, { full: true });
  const draw = () => {
    const on = new Set(S.shop.items.filter(i => !i.done).map(i => i.name.toLowerCase()));
    $('#klist', el).innerHTML = [...S.shop.known].sort((a, b) => a.localeCompare(b, 'da')).map(k => `<div class="irow" data-k="${esc(k)}"><span class="nm">${esc(k)}${on.has(k.toLowerCase()) ? ' <span class="onl">på listen</span>' : ''}</span><span class="qty"><button data-a="del" aria-label="Fjern">×</button><button data-a="add" aria-label="Læg på listen">+</button></span></div>`).join('');
  };
  draw();
  $('#kn', el).addEventListener('keydown', e => {
    if (e.key !== 'Enter') return; e.preventDefault();
    const v = e.target.value.trim(); if (v && !knownName(v)) { S.shop.known.push(cap(v)); save(); } e.target.value = ''; draw();
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-k=back],[data-k=x]');
    if (b) { if (b.dataset.k === 'x') closeSheet(); else openWeekPlan(wk, 'indkob'); return; }
    const a = e.target.closest('[data-a]'); if (!a) return;
    const k = a.closest('.irow').dataset.k;
    if (a.dataset.a === 'add') { addShop(k, 1); toast(k + ' lagt på listen'); }
    else S.shop.known = S.shop.known.filter(x => x !== k);
    save(); draw();
  });
}

// ---------- mål (9×9) ----------
// Hovedmål i midten, 8 delmål rundt om, og 8 skridt til hvert delmål i de ydre felter.
const goalYearDefault = () => { const d = new Date(); return d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear(); };
function goalCell(y, b, c) {
  const g = S.goals[y]; if (!g) return {};
  if (b === 4 && c !== 4) return g.cells[`${c}-4`] || {}; // midterfeltets ring = delmålene
  return g.cells[`${b}-${c}`] || {};
}
// Års-tavler har årstallet som nøgle; ekstra tavler har nøglen 'b-…' og en titel.
const isYearId = id => /^\d{4}$/.test(String(id));
const goalTitle = id => isYearId(id) ? 'Mål ' + id : ((S.goals[id] || {}).title || 'Mål');
const goalExists = id => isYearId(id) || !!S.goals[id];
function goalStats(id) {
  const g = S.goals[id]; let filled = 0, done = 0;
  if (g && g.cells) for (const [k, x] of Object.entries(g.cells)) {
    const [b, c] = k.split('-').map(Number);
    if (b !== 4 && c !== 4 && x && x.t) { filled++; if (x.done) done++; }
  }
  return { filled, done };
}
function openGoals(y) {
  if (y == null) { const l = S.settings.goalLast; y = l && !isYearId(l) && S.goals[l] ? l : (S.settings.goalYear || goalYearDefault()); }
  const yr = isYearId(y);
  if (yr) y = +y; else if (!S.goals[y]) return openBoards();
  let cells = '';
  for (let b = 0; b < 9; b++) {
    cells += '<div class="gblock">';
    for (let c = 0; c < 9; c++) {
      const x = goalCell(y, b, c), main = b === 4 && c === 4, sub = !main && (b === 4 || c === 4), step = !main && !sub;
      const ph = main ? 'Dit mål' : sub ? 'delmål' : '';
      const cls = ['gc', main ? 'main' : sub ? 'sub' : 'step', x.t ? '' : 'empty', step && x.done ? 'done' : ''].join(' ');
      cells += `<button class="${cls}" data-b="${b}" data-c="${c}">${x.t ? esc(x.t) : ph}</button>`;
    }
    cells += '</div>';
  }
  const { filled, done } = goalStats(y);
  const bar = yr
    ? `<button data-g="prev" aria-label="Forrige år">‹</button><b class="dtitle">Mål ${y}</b><button data-g="next" aria-label="Næste år">›</button>`
    : `<button data-g="list" aria-label="Alle tavler">‹</button><b class="dtitle">${esc(goalTitle(y))}</b>`;
  const el = sheet(`
    <div class="kbar">${bar}<button data-g="x">Luk</button></div>
    <div class="bwrap">
      <div class="ggrid" lang="da">${cells}</div>
      <div class="bsumbox" style="margin-top:12px"><div class="rest"><span>Skridt gjort</span><b>${done} / ${filled || 64}</b></div></div>
      <div class="btns" style="margin-top:10px">
        <button class="btn" data-g="list">Alle tavler</button>
        <button class="btn" data-g="cal">Læg i kalenderen</button>
      </div>
      ${yr ? '' : '<div class="btns" style="margin-top:8px"><button class="btn" data-g="ren">Omdøb</button><button class="btn warn" data-g="del">Slet tavle</button></div>'}
      <p class="hint" style="margin-top:8px">Skriv dit mål i midten og 8 delmål rundt om det (fx søvn, penge, bevægelse). Hvert delmål bliver gentaget i midten af sin egen blok, hvor du skriver 8 små, konkrete skridt. Tryk på et felt for at skrive, markere det som gjort eller gøre det til en to do. „Læg i kalenderen“ laver en to do, der åbner tavlen.</p>
    </div>`, { full: true });
  const last = String(y);
  if ((yr && S.settings.goalYear !== y) || S.settings.goalLast !== last) { if (yr) S.settings.goalYear = y; S.settings.goalLast = last; save(); }
  el.addEventListener('click', e => {
    const g = e.target.closest('[data-g]');
    if (g) {
      const a = g.dataset.g;
      if (a === 'x') closeSheet();
      else if (a === 'prev' || a === 'next') openGoals(y + (a === 'next' ? 1 : -1));
      else if (a === 'list') openBoards();
      else if (a === 'cal') {
        const m = (goalCell(y, 4, 4).t || '').trim();
        openEditor({ type: 'todo', title: yr ? (m || 'Mål ' + y) : goalTitle(y), link: 'goal:' + y });
      }
      else if (a === 'ren') openBoardName(y);
      else if (a === 'del') {
        if (confirm(`Slet tavlen „${goalTitle(y)}“? Det kan ikke fortrydes.`)) {
          delete S.goals[y]; if (S.settings.goalLast === last) S.settings.goalLast = null; save(); openBoards();
        }
      }
      return;
    }
    const c = e.target.closest('.gc'); if (c) openGoalCell(y, +c.dataset.b, +c.dataset.c);
  });
}
function openBoards() {
  const years = Object.keys(S.goals).filter(isYearId).map(Number), cur = goalYearDefault();
  if (!years.includes(cur)) years.push(cur);
  years.sort((a, b) => b - a);
  const others = Object.keys(S.goals).filter(k => !isYearId(k)).sort((a, b) => (S.goals[b].created || 0) - (S.goals[a].created || 0));
  const row = id => { const { filled, done } = goalStats(id); return `<button class="btn brow" data-o="${esc(String(id))}"><span>${esc(goalTitle(id))}</span><b>${filled ? done + ' / ' + filled : ''}</b></button>`; };
  const el = sheet(`
    <div class="kbar"><b class="dtitle">Mål (9×9)</b><button data-o="x">Luk</button></div>
    <div class="bwrap">
      <div class="sect">År</div>
      <div class="col">${years.map(row).join('')}</div>
      <div class="sect" style="margin-top:16px">Andre tavler</div>
      <div class="col">${others.map(row).join('') || '<p class="hint">Fx et projekt, en flytning, en rejse eller et fokus for en måned.</p>'}</div>
      <button class="btn pri" data-o="new" style="margin-top:12px;width:100%">+ Ny tavle</button>
    </div>`, { full: true });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-o]'); if (!b) return;
    const o = b.dataset.o;
    if (o === 'x') closeSheet(); else if (o === 'new') openBoardName(null); else openGoals(isYearId(o) ? +o : o);
  });
}
function openBoardName(id) {
  const g = id ? S.goals[id] : null;
  const el = sheet(`
    <h3>${g ? 'Omdøb tavle' : 'Ny tavle'}</h3>
    <div class="f"><input id="bn" value="${esc(g ? g.title || '' : '')}" placeholder="Fx flytning, rejse, foråret" autocomplete="off" enterkeyhint="done"></div>
    <div class="btns"><button class="btn" data-a="back">Tilbage</button><button class="btn pri" data-a="ok">${g ? 'Gem' : 'Opret'}</button></div>`);
  const inp = $('#bn', el); setTimeout(() => inp.focus(), 60);
  const ok = () => {
    const t = inp.value.trim(); if (!t) { inp.focus(); return; }
    if (g) { g.title = t; save(); openGoals(id); }
    else { const nid = 'b-' + uid(); S.goals[nid] = { title: t, cells: {}, created: Date.now() }; save(); openGoals(nid); }
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'ok') ok(); else if (g) openGoals(id); else openBoards();
  });
}
function openGoalCell(y, b, c) {
  if (b === 4 && c !== 4) [b, c] = [c, 4]; // delmål redigeres ét sted
  const main = b === 4 && c === 4, sub = !main && c === 4;
  const g = S.goals[y] || { cells: {} }; if (!g.cells) g.cells = {}; const key = `${b}-${c}`, x = g.cells[key] || {};
  const parent = !main && !sub ? (g.cells[`${b}-4`] || {}).t : '';
  const el = sheet(`
    <h3>${main ? (isYearId(y) ? 'Dit mål for ' + y : 'Dit mål: ' + esc(goalTitle(y))) : sub ? 'Delmål' : 'Skridt'}</h3>
    ${parent ? `<div class="sub">Delmål: ${esc(parent)}</div>` : (!main && !sub ? '<div class="sub">Skriv først et delmål i midten af blokken.</div>' : '')}
    <div class="f"><input id="gt" value="${esc(x.t || '')}" placeholder="${main ? 'Fx mit bedste år' : sub ? 'Fx søvn, penge, bevægelse' : 'Fx 10.000 skridt, læs i sengen'}" autocomplete="off" enterkeyhint="done"></div>
    <div class="col">
      ${!main && !sub ? `<button class="btn${x.done ? '' : ' pri'}" data-a="done">${x.done ? 'Markér som ikke gjort' : '✓ Gjort / blevet en vane'}</button>` : ''}
      ${!main ? '<button class="btn" data-a="todo">Gør til to do eller gentagelse</button>' : ''}
      <div class="btns"><button class="btn" data-a="back">Tilbage</button><button class="btn pri" data-a="save">Gem</button></div>
    </div>`);
  const inp = $('#gt', el);
  setTimeout(() => { if (!x.t) inp.focus(); }, 60);
  const store = () => {
    const v = inp.value.trim(); S.goals[y] = g;
    if (v) g.cells[key] = { ...x, t: v }; else delete g.cells[key];
    save();
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); store(); openGoals(y); } });
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    if (a.dataset.a === 'save') { store(); openGoals(y); }
    else if (a.dataset.a === 'back') openGoals(y);
    else if (a.dataset.a === 'done') { store(); if (g.cells[key]) { g.cells[key].done = !x.done; save(); } openGoals(y); }
    else if (a.dataset.a === 'todo') { store(); if (inp.value.trim()) openEditor({ type: 'todo', title: inp.value.trim(), link: 'goal:' + y }); }
  });
}

// ---------- arbejdstimer: oversigt ----------
function openHours(ym) {
  ym = ym || ymOf(new Date());
  const w = monthWork(ym), weeks = [];
  for (const d of w.days) {
    const wn = isoWeek(dparse(d.k));
    let g = weeks.find(x => x.wn === wn); if (!g) weeks.push(g = { wn, h: 0, days: [] });
    g.h += d.h; g.days.push(d);
  }
  const el = sheet(`
    <div class="kbar"><button data-h="prev" aria-label="Forrige måned">‹</button><b class="dtitle">Timer ${monthName(ym)}</b><button data-h="next" aria-label="Næste måned">›</button><button data-h="x">Luk</button></div>
    <div class="bwrap">
      <div class="bsumbox"><div class="rest"><span>I alt</span><b>${fmtH(w.total)}</b></div><div><span>Vagter</span><b>${w.days.length}</b></div></div>
      ${weeks.map(g => `<section class="bsec"><div class="bh"><span>Uge ${g.wn}</span><b>${fmtH(g.h)}</b></div>
        ${g.days.map(d => `<div class="hrow" data-kind="${d.x.kind}" data-id="${d.x.id}" data-date="${d.k}"><span>${shortDate(d.k)}</span><span>${esc(d.x.title)} ${ct(d.x.time)}–${ct(d.x.end)}</span><b>${fmtH(d.h)}</b></div>`).join('')}</section>`).join('')
        || '<p class="hint">Ingen arbejdstider i denne måned endnu.</p>'}
      <button class="btn pri" data-h="add" style="width:100%;margin-top:8px">+ Tilføj arbejdstid</button>
      <p class="hint">Arbejdstider oprettes som "Arbejde" – tryk i en dag, eller brug knappen her. Vælg fx "Hver 2. uge", hvis dine uger skifter. Én enkelt dag ændres med "Ret kun denne gang".</p>
    </div>`, { full: true });
  el.addEventListener('click', e => {
    const r = e.target.closest('.hrow'); if (r) { actions(r.dataset); return; }
    const b = e.target.closest('[data-h]'); if (!b) return;
    const a = b.dataset.h;
    if (a === 'x') closeSheet();
    else if (a === 'add') openEditor({ type: 'work', date: ym === ymOf(new Date()) ? todayKey() : ym + '-01' });
    else openHours(ymAdd(ym, a === 'next' ? 1 : -1));
  });
}

// ---------- sikkerhedskopier ----------
const hasData = () => S.items.length > 0 || S.marks.length > 0 || S.shop.items.length > 0 || Object.keys(S.week).length > 0 || Object.keys(S.goals).length > 0 || S.series.some(s => s.link !== 'budget') || Object.keys(S.diaryDays).length > 0;
async function exportFile() {
  await inkQ.catch(() => {});
  const kv = await idb.data().catch(() => ({}));
  const blob = new Blob([JSON.stringify({ app: 'ugeplan', version: 2, saved: new Date().toISOString(), data: S, kv })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ugeplan-${todayKey()}.json`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  S.settings.lastFileBackup = Date.now(); save(); hideBackupBar();
  toast('Sikkerhedskopi gemt i Overførsler');
}
async function makeSnapshot(reason) {
  try {
    await inkQ.catch(() => {});
    const kv = await idb.data();
    await idb.set(SNAP + new Date().toISOString(), { saved: new Date().toISOString(), reason, data: S, kv });
    const keys = (await idb.keys()).filter(k => String(k).startsWith(SNAP)).sort();
    for (const k of keys.slice(0, -8)) await idb.del(k); // behold de 8 nyeste
  } catch (e) {}
}
async function dailySnapshot() {
  const t = todayKey();
  if (S.settings.lastSnap === t || !hasData()) return;
  S.settings.lastSnap = t; save();
  await makeSnapshot('daglig');
}
async function restoreData(j) {
  await makeSnapshot('før gendannelse');
  const keep = { lastFileBackup: S.settings.lastFileBackup, lastSnap: S.settings.lastSnap };
  S = normalize(j.data); Object.assign(S.settings, keep); save();
  await inkQ.catch(() => {});
  await idb.clearData();
  for (const [k, v] of Object.entries(j.kv || {})) if (!String(k).startsWith(SNAP)) await idb.set(k, v);
  ensureBudgetSeries(); ensureFixedInit();
  weekInkKey = ''; weekInk = [];
  render(); await loadWeekInk(); bc && bc.postMessage({ all: 1 });
}
async function openSnapshots() {
  let keys = [];
  try { keys = (await idb.keys()).filter(k => String(k).startsWith(SNAP)).sort().reverse(); } catch (e) {}
  const fmt = k => { const d = new Date(k.slice(SNAP.length)); return `${shortDate(dkey(d))} kl. ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const el = sheet(`
    <h3>Automatiske kopier</h3>
    <div class="sub">Appen gemmer selv en kopi af alt én gang om dagen (de 8 nyeste gemmes) og lige før en gendannelse.</div>
    <div class="col">${keys.map(k => `<button class="btn" data-s="${esc(k)}">${fmt(k)}</button>`).join('') || '<p class="hint">Ingen kopier endnu.</p>'}
    <button class="btn pri" data-s="">Luk</button></div>`);
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    if (!b.dataset.s) { closeSheet(); return; }
    if (!confirm(`Gendan alt fra ${b.textContent}? Det nuværende gemmes først som en kopi.`)) return;
    try { const j = await idb.get(b.dataset.s); await restoreData(j); closeSheet(); toast('Gendannet'); }
    catch (_) { alert('Kopien kunne ikke gendannes.'); }
  });
}
// Påmindelse om filkopi én gang om ugen
function hideBackupBar() { const b = $('#bkbar'); if (b) b.remove(); }
function checkBackupReminder() {
  const st = S.settings, now = Date.now();
  if (!hasData() || $('#bkbar') || st.backupRemindedOn === todayKey()) return;
  if (st.lastFileBackup && now - st.lastFileBackup < 7 * 864e5) return;
  const days = st.lastFileBackup ? Math.floor((now - st.lastFileBackup) / 864e5) : null;
  const bar = document.createElement('div'); bar.id = 'bkbar';
  bar.innerHTML = `<span>${days == null ? 'Du har ikke gemt en sikkerhedskopi endnu.' : `Sidste sikkerhedskopi er ${days} dage gammel.`}</span><button data-x="save">Gem nu</button><button data-x="later">Senere</button>`;
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'save') exportFile();
    else { st.backupRemindedOn = todayKey(); save(); hideBackupBar(); }
  });
  document.body.append(bar);
}

// ---------- menu ----------
function openMenu() {
  const last = S.settings.lastFileBackup ? shortDate(dkey(new Date(S.settings.lastFileBackup))) : 'aldrig';
  const el = sheet(`
    <h3>Ugeplan</h3>
    <div class="col">
      <button class="btn" data-m="budget">Budget</button>
      <button class="btn" data-m="tmpl">Faste udgifter og indtægter</button>
      <button class="btn" data-m="hours">Arbejdstimer</button>
      <button class="btn" data-m="plan">Madplan, træning og indkøb</button>
      <button class="btn" data-m="goals">Mål (9×9)</button>
      <button class="btn" data-m="marks">Helligdage og mærkedage</button>
      <button class="btn" data-m="diary">Dagbog for i dag</button>
    </div>
    <label class="tog">Flyt ufærdige to dos til i dag automatisk<input type="checkbox" id="roll" ${S.settings.rollover ? 'checked' : ''}></label>
    <div class="col">
      <button class="btn" data-m="exp">Gem sikkerhedskopi (fil) · sidst: ${last}</button>
      <button class="btn" data-m="imp">Hent sikkerhedskopi (fil)</button>
      <button class="btn" data-m="snaps">Automatiske kopier</button>
      <button class="btn" data-m="ink">Ryd håndskrift i denne uge</button>
      <button class="btn warn" data-m="wipe">Slet alle data</button>
      <button class="btn pri" data-m="x">Luk</button>
    </div>
    <p class="hint">Alt gemmes kun på denne telefon – intet sendes nogen steder hen. Sikkerhedskopien (fil) indeholder alt og gemmes i Overførsler; du bliver mindet om den én gang om ugen.<br>
    Tryk på en dags navn for at åbne dagbogen for den dag.<br>
    ✎ = pen-tilstand: pennen skriver på ugen, fingeren trykker. ● vælger farve.</p>
    <input type="file" id="impf" accept="application/json,.json" hidden>`);
  $('#roll', el).addEventListener('change', e => { S.settings.rollover = e.target.checked; save(); rollover(); render(); });
  $('#impf', el).addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!j.data || !Array.isArray(j.data.items)) throw 0;
      if (!confirm('Erstat alle nuværende data med sikkerhedskopien? (Det nuværende gemmes først som en automatisk kopi.)')) return;
      await restoreData(j); closeSheet(); toast('Sikkerhedskopi indlæst');
    } catch (_) { alert('Filen kunne ikke læses som en Ugeplan-sikkerhedskopi.'); }
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const m = b.dataset.m;
    if (m === 'exp') { await exportFile(); closeSheet(); }
    else if (m === 'imp') $('#impf', el).click();
    else if (m === 'snaps') openSnapshots();
    else if (m === 'budget') openBudget();
    else if (m === 'tmpl') openTemplate();
    else if (m === 'hours') openHours();
    else if (m === 'diary') openDiary(todayKey());
    else if (m === 'plan') openWeekPlan();
    else if (m === 'goals') openGoals();
    else if (m === 'marks') openMarks();
    else if (m === 'ink') { if (confirm('Ryd håndskriften i denne uge? (kan fortrydes med ↶)')) { undoStack.push(weekInk.slice()); weekInk = []; gridInk.draw(); saveWeekInk(); closeSheet(); } }
    else if (m === 'wipe') {
      if (!confirm('Slet ALLE aftaler, to dos, budget, dagbog, håndskrift og automatiske kopier? Kan ikke fortrydes.')) return;
      S = blank(); save(); await inkQ.catch(() => {}); await idb.clear().catch(() => {});
      weekInk = []; undoStack = []; gridInk.draw(); ensureBudgetSeries(); ensureFixedInit(); render(); closeSheet();
    }
    else if (m === 'x') closeSheet();
  });
}

// ---------- hændelser ----------
$('#rows').addEventListener('click', e => {
  if (suppressClick && e.pointerType !== 'touch') return; // klik fra pennen lige efter en streg
  const mt = e.target.closest('[data-hours]'); if (mt) { openHours(mt.dataset.hours); return; }
  const it = e.target.closest('.it,.wk');
  if (it) { if (e.target.closest('.bx')) toggleDone(it.dataset); else actions(it.dataset); return; }
  const dt = e.target.closest('[data-donetog]');
  if (dt) { const k = dt.dataset.donetog; if (openDone.has(k)) openDone.delete(k); else openDone.add(k); render(); return; }
  const trt = e.target.closest('[data-tr]');
  if (trt) { const [wk, wd] = trt.dataset.tr.split('|'), r = touchTrain(wk)[wd]; if (r) { r.done = !r.done; save(); render(); } return; }
  const mk = e.target.closest('[data-marks]'); if (mk) { openMarks(); return; }
  const pl = e.target.closest('[data-plan]'); if (pl) { openWeekPlan(pl.dataset.plan); return; }
  const dl = e.target.closest('[data-diary]'); if (dl) { openDiary(dl.dataset.diary); return; }
  const c = e.target.closest('.cell');
  if (c) openEditor({ date: c.dataset.date, type: c.dataset.type });
});
$('#prev').onclick = () => goWeek(addDays(weekStart, -7));
$('#next').onclick = () => goWeek(addDays(weekStart, 7));
$('#today').onclick = () => goWeek(new Date());
$('#wk').onclick = e => { e.stopPropagation(); openWeekPlan(); };
$('#range').onclick = () => { const j = $('#jump'); j.value = dkey(weekStart); try { j.showPicker(); } catch (_) { j.focus(); j.click(); } };
$('#jump').onchange = e => { if (e.target.value) goWeek(dparse(e.target.value)); };
function setPen(on, quiet) {
  penMode = on; eraserMode = false;
  try { localStorage.setItem('ugeplan.pen', on ? '1' : ''); } catch (_) {}
  document.body.classList.toggle('pen', penMode);
  $('#pen').classList.toggle('on', penMode); $('#eraser').classList.remove('on');
  $('#eraser').hidden = $('#undo').hidden = $('#color').hidden = !penMode; $('#grid').classList.toggle('penmode', penMode);
  if (!penMode) $('#palette').hidden = true;
  if (!quiet) toast(penMode ? 'Pen-tilstand: skriv med pennen' : 'Pen-tilstand slået fra');
}
$('#pen').onclick = () => setPen(!penMode);
$('#eraser').onclick = () => { eraserMode = !eraserMode; $('#eraser').classList.toggle('on', eraserMode); toast(eraserMode ? 'Viskelæder til' : 'Viskelæder fra – pennen skriver'); };
$('#undo').onclick = undoInk;
$('#color').onclick = () => { const p = $('#palette'); p.innerHTML = dotsHtml(); p.hidden = !p.hidden; };
$('#palette').addEventListener('click', e => {
  const c = e.target.closest('.cdot'); if (!c) return;
  setPenColor(c.dataset.c); eraserMode = false; $('#eraser').classList.remove('on'); $('#palette').hidden = true;
});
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
  if ((m.all || m.data) && !sheetOpen) { S = load(); render(); }
  if (m.all || (m.ink && m.ink === weekInkKey)) loadWeekInk();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tick();
  if (!sheetOpen) { S = load(); rollover(); render(); loadWeekInk(); }
  dailySnapshot(); checkBackupReminder(); dayFx();
});

// ---------- helligdage og mærkedage ----------
// Regnes ud for hvert år; intet af det gemmes, undtagen dine egne mærkedage (S.marks).
const md = d => String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function easterOf(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    n = h + l - 7 * m + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
const holCache = {};
function holidaysOf(y) {
  if (holCache[y]) return holCache[y];
  const e = easterOf(y), H = {}, M = {};
  const at = (o, d, t) => { const k = dkey(d); (o[k] = o[k] || []).push(t); };
  const ea = (n, t, o = H) => at(o, addDays(e, n), t);
  at(H, new Date(y, 0, 1), 'Nytårsdag');
  ea(-3, 'Skærtorsdag'); ea(-2, 'Langfredag'); ea(0, 'Påskedag'); ea(1, '2. påskedag');
  ea(39, 'Kr. himmelfartsdag'); ea(49, 'Pinsedag'); ea(50, '2. pinsedag');
  at(H, new Date(y, 11, 25), 'Juledag'); at(H, new Date(y, 11, 26), '2. juledag');
  ea(-49, 'Fastelavn', M);
  at(M, new Date(y, 1, 14), 'Valentinsdag');
  at(M, new Date(y, 4, 1), '1. maj');
  const may1 = new Date(y, 4, 1); at(M, addDays(may1, ((7 - may1.getDay()) % 7) + 7), 'Mors dag'); // 2. søndag i maj
  at(M, new Date(y, 5, 5), 'Grundlovsdag · Fars dag');
  at(M, new Date(y, 5, 23), 'Sankthansaften');
  at(M, new Date(y, 10, 10), 'Mortensaften');
  const dec24 = new Date(y, 11, 24); at(M, addDays(dec24, -dec24.getDay() - 21), '1. søndag i advent'); // 4. advent = sidste søndag før/på juleaften
  at(M, dec24, 'Juleaften');
  at(M, new Date(y, 11, 31), 'Nytårsaften');
  return holCache[y] = { H, M };
}
function marksOn(d) {
  const y = d.getFullYear(), key = md(d), leap = new Date(y, 1, 29).getMonth() === 1;
  return S.marks.filter(m => m.md === key || (!leap && m.md === '02-29' && key === '02-28'));
}
const markText = (m, y) => m.name + (m.year && y > m.year ? ' ' + (y - m.year) + ' år' : '');
function dayLabels(d) {
  const { H, M } = holidaysOf(d.getFullYear()), k = dkey(d), out = [];
  if (S.settings.showHol !== false && H[k]) out.push(...H[k]);
  if (S.settings.showMarks !== false && M[k]) out.push(...M[k]);
  for (const m of marksOn(d)) out.push(markText(m, d.getFullYear()));
  return out;
}
function openMarks() {
  const sw = (k, label, sub) => `<button class="tg" data-sw="${k}"><span>${label}${sub ? `<br><small>${sub}</small>` : ''}</span><span class="sw${S.settings[k] !== false ? ' on' : ''}"></span></button>`;
  const y = new Date().getFullYear();
  const list = [...S.marks].sort((a, b) => a.md < b.md ? -1 : 1);
  const el = sheet(`
    <div class="kbar"><b class="dtitle">Helligdage og mærkedage</b><button data-mk="x">Luk</button></div>
    <div class="bwrap">
      ${sw('showHol', 'Vis helligdage', 'nytårsdag, påske, Kr. himmelfart, pinse, jul')}
      ${sw('showMarks', 'Vis mærkedage', 'fastelavn, valentinsdag, 1. maj, mors dag, grundlovsdag, sankthans, mortensaften, advent, juleaften, nytårsaften')}
      ${sw('fx', 'Sne og små animationer', 'sne 24.–26. dec, fyrværkeri nytårsaften, konfetti eller stjernestøv på dine valgte dage')}
      <div class="sect" style="margin-top:18px">Dine mærkedage</div>
      ${list.map(m => { const [mm, dd] = m.md.split('-').map(Number); return `<div class="mrow"><span class="nm">${esc(m.name)} <button class="mfx${markFx(m) ? '' : ' no'}" data-mfx="${m.id}">${FXNAME[markFx(m)]}</button></span><span class="dt">${dd}. ${MON[mm - 1]}${m.year ? ' · ' + m.year : ''}</span><button class="x" data-del="${m.id}" aria-label="Slet">×</button></div>`; }).join('') || '<p class="hint" style="margin:0 0 6px">Ingen endnu – fx fødselsdage, bryllupsdag eller mindedage.</p>'}
      <div class="sect" style="margin-top:18px">Tilføj</div>
      <div class="f"><input id="mkn" placeholder="Navn, fx Ida" autocomplete="off" enterkeyhint="done"></div>
      <div class="r">
        <label class="f">Dag<select id="mkd">${Array.from({ length: 31 }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></label>
        <label class="f">Måned<select id="mkm">${MONL.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select></label>
        <label class="f">År (valgfrit)<input id="mky" type="number" inputmode="numeric" placeholder="fx 1992" min="1900" max="${y}"></label>
      </div>
      <label class="f">Animation på dagen<select id="mkc"><option value="">Ingen</option><option value="confetti">Konfetti</option><option value="stardust">Stjernestøv</option></select></label>
      <button class="btn pri" data-mk="add" style="width:100%">Tilføj</button>
      <p class="hint">Vises hvert år med lille grå skrift ved datoen. Skriver du et år, står alderen der også, fx „Ida 35 år“.</p>
    </div>`, { full: true });
  const t = new Date(); $('#mkd', el).value = String(t.getDate()); $('#mkm', el).value = String(t.getMonth() + 1);
  const add = () => {
    const name = $('#mkn', el).value.trim(); if (!name) { $('#mkn', el).focus(); return; }
    const mm = +$('#mkm', el).value, dd = +$('#mkd', el).value, yr = +$('#mky', el).value || null;
    const dim = new Date(2024, mm, 0).getDate(); if (dd > dim) { toast(MONL[mm - 1] + ' har kun ' + dim + ' dage'); return; }
    S.marks.push({ id: uid(), name, md: String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0'), year: yr && yr > 1800 && yr <= y ? yr : null, confetti: $('#mkc', el).value === 'confetti', fx: $('#mkc', el).value });
    save(); render(); openMarks(); toast('Tilføjet');
  };
  $('#mkn', el).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  el.addEventListener('click', e => {
    const s2 = e.target.closest('[data-sw]');
    if (s2) { const k = s2.dataset.sw; S.settings[k] = S.settings[k] === false; save(); render(); $('.sw', s2).classList.toggle('on', S.settings[k]); if (k === 'fx' && S.settings.fx) dayFx(true); return; }
    const mf = e.target.closest('[data-mfx]');
    if (mf) { const m = S.marks.find(x => x.id === mf.dataset.mfx); if (m) { const o = ['', 'confetti', 'stardust'], n = o[(o.indexOf(markFx(m)) + 1) % 3]; m.fx = n; m.confetti = n === 'confetti'; save(); mf.textContent = FXNAME[n]; mf.classList.toggle('no', !n); } return; }
    const del = e.target.closest('[data-del]');
    if (del) { const m = S.marks.find(x => x.id === del.dataset.del); if (m && confirm(`Slet „${m.name}“?`)) { S.marks = S.marks.filter(x => x !== m); save(); render(); openMarks(); } return; }
    const b = e.target.closest('[data-mk]'); if (!b) return;
    if (b.dataset.mk === 'x') closeSheet(); else if (b.dataset.mk === 'add') add();
  });
}

// Animation for egen mærkedag. Gamle mærkedage har kun confetti:true/false – det gælder stadig.
const FXNAME = { '': '+ animation', confetti: '· konfetti', stardust: '· stjernestøv' };
function markFx(m) { return m.fx !== undefined ? m.fx : (m.confetti ? 'confetti' : ''); }
// ---------- små animationer ----------
// Ligger øverst og tager ikke imod tryk eller pen. Kan slås fra under ⋯ → Helligdage og mærkedage.
const FX = (() => {
  let busy = false;
  function run(dur, step) {
    if (busy) return; busy = true;
    const c = document.createElement('canvas');
    c.className = 'fxl'; document.body.append(c);
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = innerWidth, H = innerHeight;
    c.width = W * dpr; c.height = H * dpr;
    const x = c.getContext('2d'); x.scale(dpr, dpr);
    const t0 = performance.now();
    (function tick(t) {
      const e = t - t0; x.clearRect(0, 0, W, H); x.globalAlpha = 1; step(x, e, W, H);
      if (e < dur && S.settings.fx !== false) requestAnimationFrame(tick); else { c.remove(); busy = false; }
    })(t0);
  }
  // Snefnug: seks arme med små grene, tegnet én gang og genbrugt
  function flake(r, branches) {
    const s = Math.ceil(r * 2 + 4), c = document.createElement('canvas'), dpr = 2;
    c.width = c.height = s * dpr; const x = c.getContext('2d'); x.scale(dpr, dpr);
    x.translate(s / 2, s / 2); x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineWidth = Math.max(.8, r / 7);
    for (let i = 0; i < 6; i++) {
      x.save(); x.rotate(i * Math.PI / 3);
      x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -r);
      for (const [p, l] of branches) { const y = -r * p, b = r * l; x.moveTo(0, y); x.lineTo(-b * .8, y - b * .7); x.moveTo(0, y); x.lineTo(b * .8, y - b * .7); }
      x.stroke(); x.restore();
    }
    return { c, s };
  }
  function snow(dur = 45000) {
    const kinds = [[[.55, .28]], [[.45, .3], [.75, .2]], [[.35, .22], [.62, .3]], [[.6, .4]]];
    const sprites = [];
    for (const k of kinds) for (const r of [4, 6, 8.5]) sprites.push(flake(r, k));
    let f = null;
    run(dur, (x, e, W, H) => {
      if (!f) f = Array.from({ length: Math.round(W * H / 9000) }, () => {
        const sp = sprites[Math.floor(Math.random() * sprites.length)];
        return { sp, x: Math.random() * W, y: -12 - Math.random() * H * .35, v: .12 + Math.random() * .2 + sp.s / 90, rot: Math.random() * 6, vr: (Math.random() - .5) * .006, ph: Math.random() * 6, a: .55 + Math.random() * .4 };
      });
      const fade = e > dur - 3000 ? Math.max(0, (dur - e) / 3000) : 1; // starter oppe over skærmen og daler ned
      for (const p of f) {
        p.y += p.v; p.x += Math.sin(e / 2600 + p.ph) * .2; p.rot += p.vr;
        if (p.y > H + 12) { p.y = -12; p.x = Math.random() * W; }
        x.save(); x.globalAlpha = p.a * fade; x.translate(p.x, p.y); x.rotate(p.rot);
        x.drawImage(p.sp.c, -p.sp.s / 2, -p.sp.s / 2, p.sp.s, p.sp.s); x.restore();
      }
    });
  }
  function fireworks(dur = 4300) {
    const bursts = [[.28, .16, 0], [.72, .11, 700], [.5, .22, 1500], [.18, .09, 2300], [.8, .2, 2800]], parts = [];
    run(dur, (x, e, W, H) => {
      for (const b of bursts) if (!b.done && e >= b[2]) {
        b.done = 1; const cx = b[0] * W, cy = b[1] * H, n = 34;
        for (let i = 0; i < n; i++) { const a = i / n * 6.283, v = 1.4 + Math.random() * 1.3; parts.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1, c: Math.random() < .25 ? '#fff' : '#f2c46b' }); }
      }
      for (const p of parts) {
        if (p.l <= 0) continue;
        p.x += p.vx; p.y += p.vy; p.vx *= .975; p.vy = p.vy * .975 + .025; p.l -= .011;
        x.globalAlpha = Math.max(0, p.l); x.fillStyle = p.c; x.beginPath(); x.arc(p.x, p.y, 1.4, 0, 7); x.fill();
      }
    });
  }
  function confetti(dur = 4000) {
    const cols = ['#ff8ad8', '#f2c46b', '#ffffff', '#8ac7ff']; let f = null;
    run(dur, (x, e, W, H) => {
      if (!f) f = Array.from({ length: 90 }, () => ({ x: Math.random() * W, y: -20 - Math.random() * H * .6, w: 4 + Math.random() * 4, h: 7 + Math.random() * 5, v: 2 + Math.random() * 2.2, r: Math.random() * 6, vr: (Math.random() - .5) * .2, s: Math.random() * 6, c: cols[Math.floor(Math.random() * 4)] }));
      const fade = e > dur - 900 ? Math.max(0, (dur - e) / 900) : 1;
      for (const p of f) {
        p.y += p.v; p.x += Math.sin(e / 300 + p.s) * .8; p.r += p.vr;
        x.save(); x.globalAlpha = fade; x.translate(p.x, p.y); x.rotate(p.r); x.scale(1, Math.cos(e / 180 + p.s));
        x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); x.restore();
      }
    });
  }
  // Stjernestøv: ottetakkede sølvstjerner og støv, der vælter ud fra midten i tre bølger
  function stardust(dur = 8200) {
    const cols = ['#ffffff', '#e4e8ee', '#c9cfd8', '#aeb5c0', '#f4f6f9'], parts = []; let b = 0, cx, cy;
    const star = (x, px, py, r, rot) => {
      x.save(); x.translate(px, py); x.rotate(rot); x.strokeStyle = x.fillStyle; x.lineWidth = Math.max(.7, r * .09); x.lineCap = 'round'; x.beginPath();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; x.moveTo(-Math.cos(a) * r, -Math.sin(a) * r); x.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      x.stroke(); x.restore();
    };
    const spawn = (e, burst) => {
      const a = Math.random() * 6.283, v = (burst ? 2.6 : 1.2) + Math.random() * (burst ? 7 : 4), big = Math.random() < .16;
      parts.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, sw: (Math.random() - .5) * .03, r: big ? 4 + Math.random() * 4 : .8 + Math.random() * 1.5, star: big,
        born: e, life: 3400 + Math.random() * 2600, ph: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)], rot: Math.random() });
    };
    run(dur, (x, e, W, H) => {
      if (cx === undefined) { cx = W / 2; cy = H * .45; }
      for (const [at, n] of [[350, 110], [1150, 70], [2100, 50]]) if (b < at && e > at) { b = at; for (let i = 0; i < n; i++) spawn(e, true); }
      if (e > 350 && e < 3200) for (let i = 0; i < 3; i++) spawn(e, false);
      if (e > 1600 && e < dur - 1500 && Math.random() < .12) { // enkelte glimt bagefter
        const a = Math.random() * 6.283, d = 60 + Math.random() * Math.min(W, H) * .5;
        parts.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, vx: 0, vy: 0, sw: 0, r: 4 + Math.random() * 4, star: true, born: e, life: 1500, ph: 0, c: '#ffffff', rot: Math.random() });
      }
      for (const p of parts) {
        const a = (e - p.born) / p.life; if (a >= 1) continue;
        const vx = p.vx, vy = p.vy; p.vx = vx * .977 - vy * p.sw; p.vy = vy * .977 + vx * p.sw + .012;
        p.x += p.vx; p.y += p.vy;
        const tw = .55 + .45 * Math.sin((e - p.born) / 130 + p.ph);
        x.globalAlpha = Math.max(0, (1 - a) * tw * Math.min(1, a * 12)); x.fillStyle = p.c;
        if (p.star) star(x, p.x, p.y, p.r * (1 + .35 * tw), p.rot + a); else { x.beginPath(); x.arc(p.x, p.y, p.r * .6, 0, 7); x.fill(); }
      }
    });
  }
  return { snow, fireworks, confetti, stardust };
})();
// Sne hver gang appen åbnes 24.–26. dec (højst hvert 10. min); fyrværkeri og konfetti én gang på dagen.
let lastSnow = 0;
function dayFx(force) {
  if (S.settings.fx === false || document.hidden) return;
  const d = new Date(), k = todayKey(), m = d.getMonth(), dt = d.getDate();
  const shown = S.settings.fxShown || (S.settings.fxShown = {});
  const once = id => { if (!force && shown[id] === k) return false; shown[id] = k; save(); return true; };
  if (m === 11 && dt >= 24 && dt <= 26) { if (force || Date.now() - lastSnow > 6e5) { lastSnow = Date.now(); FX.snow(); } return; }
  if (m === 11 && dt === 31) { if (once('ny')) FX.fireworks(); return; }
  const fxs = marksOn(d).map(markFx);
  if (fxs.includes('stardust')) { if (once('conf')) FX.stardust(); }
  else if (fxs.includes('confetti') && once('conf')) FX.confetti();
}

// ---------- start ----------
ensureBudgetSeries(); ensureFixedInit(); rollover(); render(); loadWeekInk();
$('#color .cd').style.background = penColor();
try { if (localStorage.getItem('ugeplan.pen')) setPen(true, true); } catch (_) {}
setTimeout(() => { dailySnapshot(); checkBackupReminder(); }, 1500);
setTimeout(dayFx, 600);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
