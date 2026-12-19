/* Trading Journal (multi-year, 2026 onward) — application. Data layer, views, entry system, reports. */
{
'use strict';
const C = window.Calc;
const N = C.num;
// The selected year. Nothing else in the app assumes a particular year.
let YEAR = 2027, Y0 = '2027-01-01', Y1 = '2027-12-31';
function setYearVars(y) { YEAR = y; Y0 = `${y}-01-01`; Y1 = `${y}-12-31`; }
const RTYPES = [['live', 'Live trade'], ['backtest', 'Backtest'], ['forward', 'Forward test'], ['paper', 'Paper trade']];
const RTL = Object.fromEntries(RTYPES);
const rtype = t => t.recordType || 'live';
const isLive = t => rtype(t) === 'live';
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOWS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MON1 = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fin = v => v !== null && v !== undefined && Number.isFinite(v);
const fR = (v, d = 2) => fin(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + 'R' : '—';
const fP = (v, d = 1) => v === Infinity ? '∞' : fin(v) ? (v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%' : '—';
const fUsd = v => fin(v) ? (v > 0 ? '+$' : v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
const fBal = v => fin(v) ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
const fPF = v => v === Infinity ? '∞' : fin(v) ? v.toFixed(2) : '—';
const tone = v => fin(v) ? (v > 0 ? 'pos' : v < 0 ? 'neg' : '') : '';
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clampY = d => d < Y0 ? Y0 : d > Y1 ? Y1 : d;
const dayName = d => DOWS[C.dow(d)];
const longDate = d => { const p = C.parse(d); return `${dayName(d)}, ${MONTHS[p.m - 1]} ${p.d}, ${p.y}`; };
const shortDate = d => { const p = C.parse(d); return `${MONTHS[p.m - 1].slice(0, 3)} ${p.d}`; };
const monthRange = m => [C.ymd(YEAR, m, 1), C.ymd(YEAR, m, C.daysInMonth(YEAR, m))];

/* ================= Settings ================= */
const DEF = {
  timezone: 'America/New_York',
  instruments: ['NAS100', 'EURUSD', 'XAUUSD'],
  candles: ['1:00 AM', '5:00 AM', '9:00 AM'],
  sessions: ['Asia', 'London', 'New York'],
  exitReasons: ['Take profit hit', 'Stop loss hit', 'Breakeven stop', 'Manual exit — per plan', 'Manual exit — early', 'Trailing stop', 'Time-based exit', 'Other'],
  maxPerDay: null, verdictThreshold: 70, firstYear: 2026
};
const cfg = () => ({ ...DEF, ...(S.settings || {}) });
function today() {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: cfg().timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { const n = new Date(); return C.ymd(n.getFullYear(), n.getMonth() + 1, n.getDate()); }
}

/* ================= Store ================= */
const S = { mode: 'loading', ready: false, trades: new Map(), accounts: new Map(), days: new Map(), payouts: new Map(), certs: new Map(), settings: null, err: null, slow: false };
const LS_KEY = 'tj2027.data.v1';
let db = null, base = null, ASSETS = null;
const KINDS = ['trades', 'accounts', 'days', 'payouts', 'certs'];
const coll = k => db.doc(base + '/' + k).collection('items');
const queues = new Map();
function enqueue(key, fn) { const p = (queues.get(key) || Promise.resolve()).then(fn, fn); queues.set(key, p.catch(() => {})); return p; }

let BE = null; // your own backend (standalone version), when present
async function initStore() {
  let slow = setTimeout(() => { S.slow = true; status(); }, 10000);
  try {
    let id;
    if (window.TJ_BACKEND) {
      clearTimeout(slow); // waiting for you to sign in is not a slow connection
      BE = await window.TJ_BACKEND.ready();
      slow = setTimeout(() => { S.slow = true; status(); }, 10000);
      db = BE.db; id = BE.uid; ASSETS = BE.assets; S.mode = 'own';
    } else {
      if (!window.claude || typeof window.claude.use !== 'function') throw new Error('no runtime');
      const [d, u] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      id = u ? await u.id() : null;
      if (!d || !id) throw new Error('no db');
      db = d; S.mode = 'cloud';
      window.claude.use('assets').then(a => { ASSETS = a || null; schedule(); }).catch(() => {});
    }
    base = 'data/users/' + id;
    const got = { trades: 0, accounts: 0, days: 0, payouts: 0, certs: 0, settings: 0 };
    const check = () => { if (Object.values(got).every(Boolean) && !S.ready) { S.ready = true; clearTimeout(slow); S.slow = false; } status(); schedule(); };
    const onErr = e => { S.err = e && e.code || 'error'; clearTimeout(slow); status(); };
    for (const k of KINDS) {
      coll(k).onSnapshot(snap => {
        const m = new Map(); snap.docs.forEach(x => m.set(x.id, { ...x.data(), id: x.id }));
        S[k] = m; got[k] = 1; check();
      }, onErr);
    }
    db.doc(base + '/settings').onSnapshot(snap => { S.settings = snap.exists ? { ...snap.data() } : null; got.settings = 1; if (S.settings && S.settings.theme && S.settings.theme !== THEME) applyTheme(S.settings.theme); if (!got.settingsSeen) { got.settingsSeen = 1; const vy = S.settings && +S.settings.viewYear; if (vy && vy !== YEAR && vy >= 1990 && vy <= 2200) { const p = C.parse(UI.date); setYearVars(vy); UI.date = C.ymd(vy, p.m, Math.min(p.d, C.daysInMonth(vy, p.m))); UI.week = C.mondayOf(UI.date); } } check(); }, onErr);
  } catch (e) {
    clearTimeout(slow); if (window.TJ_BACKEND) { S.err = 'connect'; status(); return; } startLocal();
  }
}
function startLocal() {
  S.mode = 'local';
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) { const o = JSON.parse(raw); loadObj(o); }
    localStorage.setItem(LS_KEY + '.probe', '1'); localStorage.removeItem(LS_KEY + '.probe');
  } catch { S.mode = 'memory'; }
  S.ready = true; status(); schedule();
}
function loadObj(o) {
  S.trades = new Map((o.trades || []).map(t => [t.id, t]));
  S.accounts = new Map((o.accounts || []).map(a => [a.id, a]));
  S.days = new Map((o.days || []).map(d => [d.id, d]));
  S.payouts = new Map((o.payouts || []).map(d => [d.id, d]));
  S.certs = new Map((o.certs || []).map(d => [d.id, d]));
  S.settings = o.settings || null;
  if (S.settings && S.settings.theme && THEMES[S.settings.theme]) applyTheme(S.settings.theme);
  { const vy = S.settings && +S.settings.viewYear; let ly = null; try { ly = +localStorage.getItem('tj.year'); } catch {} if (vy && !ly && vy >= 1990 && vy <= 2200) { const p = C.parse(UI.date); setYearVars(vy); UI.date = C.ymd(vy, p.m, Math.min(p.d, C.daysInMonth(vy, p.m))); UI.week = C.mondayOf(UI.date); } }
}
function dumpObj() {
  return { app: 'trading-journal-2027', version: 1, exportedAt: new Date().toISOString(), settings: S.settings,
    accounts: [...S.accounts.values()], trades: [...S.trades.values()], days: [...S.days.values()], payouts: [...S.payouts.values()], certs: [...S.certs.values()] };
}
function saveLocal() { if (S.mode !== 'local') return; try { localStorage.setItem(LS_KEY, JSON.stringify(dumpObj())); } catch { toast('Could not save to this browser — download a backup now.', true); } }

async function put(kind, obj) {
  if (!S.ready) { toast('Still loading your data — try again in a moment.', true); throw new Error('not ready'); }
  const clean = JSON.parse(JSON.stringify(obj));
  S[kind] = new Map(S[kind]); S[kind].set(clean.id, clean); schedule();
  if (S.mode === 'cloud' || S.mode === 'own') {
    return enqueue(kind + clean.id, () => coll(kind).doc(clean.id).set(clean)).catch(e => { toast('Save failed: ' + (e && e.code || e), true); throw e; });
  }
  saveLocal();
}
async function del(kind, id) {
  S[kind] = new Map(S[kind]); S[kind].delete(id); schedule();
  if (S.mode === 'cloud' || S.mode === 'own') return enqueue(kind + id, () => coll(kind).doc(id).delete()).catch(e => { toast('Delete failed: ' + (e && e.code || e), true); throw e; });
  saveLocal();
}
async function putSettings(o) {
  S.settings = JSON.parse(JSON.stringify(o)); schedule();
  if (S.mode === 'cloud' || S.mode === 'own') return enqueue('settings', () => db.doc(base + '/settings').set(S.settings)).catch(e => toast('Save failed: ' + (e && e.code || e), true));
  saveLocal();
}

function status() {
  const p = $('#stpill'), b = $('#banner');
  $('#tzpill').textContent = 'Timezone: ' + cfg().timezone;
  const hy = $('#hYear'); if (hy) hy.textContent = YEAR;
  const ysel = $('#yearSel'); if (ysel) { const yr = yearsRange(); const html = yr.map(y => `<option value="${y}"${y === YEAR ? ' selected' : ''}>${y}</option>`).join(''); if (ysel.dataset.h !== html) { ysel.innerHTML = html; ysel.dataset.h = html; } ysel.value = String(YEAR); }
  const dsel = $('#dsSel'); if (dsel) { const html = RTYPES.map(([k, l]) => `<option value="${k}"${k === UI.ds ? ' selected' : ''}>${l}s</option>`).join('').replace('Backtests', 'Backtests').replace('Forward tests', 'Forward tests'); if (dsel.dataset.h !== html) { dsel.innerHTML = html; dsel.dataset.h = html; } dsel.value = UI.ds; }
  let txt = 'Connecting to storage…', c = 'pill', ban = '';
  if (S.mode === 'own') {
    txt = S.ready ? 'Your cloud · saved' : 'Loading your data…'; c = S.ready ? 'pill ok' : 'pill';
    if (S.slow && !S.ready) ban = `<div class="b">Your data hasn't arrived yet. Editing is paused until it loads so nothing is overwritten.</div>`;
    if (S.err) { txt = 'Connection problem'; c = 'pill bad'; ban = `<div class="b bad">The connection to your database failed (${esc(S.err)}). Check your internet connection and reload. Your saved data is safe in your database and nightly backups.</div>`; }
    if (BE && !$('#bOut')) { const bo = document.createElement('button'); bo.className = 'sbtn'; bo.id = 'bOut'; bo.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/></svg><span>Sign out</span>'; bo.title = BE.email; bo.onclick = () => BE.signOut(); $('#bSettings').after(bo); }
  } else if (S.mode === 'cloud') {
    txt = S.ready ? 'Private cloud storage · saved' : 'Loading private storage…'; c = S.ready ? 'pill ok' : 'pill';
    if (S.slow && !S.ready) ban = `<div class="b">Your stored data hasn't arrived yet. Editing is paused until it loads so nothing is overwritten.</div>`;
    if (S.err) { txt = 'Storage error'; c = 'pill bad'; ban = `<div class="b bad">Private storage stopped responding (${esc(S.err)}). Changes from now on may not be saved. Download a backup from Data &amp; backup, then reload the page.</div>`; }
  } else if (S.mode === 'local') {
    txt = 'Browser-only storage'; c = 'pill lo';
    ban = `<div class="b">Private cloud storage isn't available in this view, so your journal is saved only in this browser on this device. Clearing browser data would erase it. Download a full backup regularly. <button class="btn sm" data-act="backup">Download backup</button></div>`;
  } else if (S.mode === 'memory') {
    txt = 'Not saving'; c = 'pill bad';
    ban = `<div class="b bad">No storage is available here. Anything you enter will be lost when this page closes. Use Data &amp; backup to download your work before leaving. <button class="btn sm" data-act="backup">Download backup</button></div>`;
  }
  p.textContent = txt; p.className = c; b.innerHTML = ban;
}

/* ================= UI state ================= */
const firstYear = () => { const v = N(cfg().firstYear); return v && v >= 1990 && v <= 2200 ? Math.floor(v) : 2026; };
function yearsRange() {
  const cy = C.parse(today()).y;
  const maxData = [...S.trades.values()].reduce((m, t) => Math.max(m, +String(t.date).slice(0, 4) || 0), 0);
  const hi = Math.max(2030, cy + 1, maxData, YEAR), out = [];
  for (let y = Math.min(firstYear(), YEAR); y <= hi; y++) out.push(y);
  return out;
}
(() => { let y = null; try { y = +localStorage.getItem('tj.year'); } catch {} setYearVars(y && y >= 1990 && y <= 2200 ? y : C.parse(today()).y); })();
const tdy = clampY(today());
const UI = {
  view: 'overview', date: tdy, month: C.parse(tdy).m, week: C.mondayOf(tdy), cal: 'year',
  drafts: new Map(), open: new Set(), maPeriod: 0, maInst: new Set(), maCand: new Set(), acct: null, psPeriod: C.parse(tdy).m,
  ds: (() => { try { const v = localStorage.getItem('tj.ds'); return RTL[v] ? v : 'live'; } catch { return 'live'; } })(),
  myYears: null, myMonth: C.parse(tdy).m, myMeasure: 'actual', myTypes: false,
  ovp: (() => { try { return localStorage.getItem('tj.ovp') === 'year' ? 'year' : 'month'; } catch { return 'month'; } })()
};
function setYear(y) {
  y = Math.floor(+y); if (!(y >= 1990 && y <= 2200) || y === YEAR) return;
  const p = C.parse(UI.date); setYearVars(y);
  UI.date = C.ymd(y, p.m, Math.min(p.d, C.daysInMonth(y, p.m))); UI.week = C.mondayOf(UI.date);
  try { localStorage.setItem('tj.year', String(y)); } catch {}
  if (S.ready && cfg().viewYear !== y) putSettings({ ...(S.settings || {}), viewYear: y });
  schedule();
}
function setDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < `${firstYear()}-01-01`) return false;
  const y = +d.slice(0, 4); if (y !== YEAR) setYear(y);
  UI.date = d; UI.month = C.parse(d).m; schedule(); return true;
}
function setDs(v) { if (!RTL[v]) return; UI.ds = v; try { localStorage.setItem('tj.ds', v); } catch {} schedule(); }
const VIEWS = ['overview', 'calendar', 'journal', 'weekly', 'monthly', 'model', 'psychology', 'accounts', 'payouts', 'achievements', 'yearly', 'multiyear'];

/* ================= Derived cache per render ================= */
let G = null;
function buildCache() {
  const all = [...S.trades.values()];
  const yearAll = all.filter(t => t.date >= Y0 && t.date <= Y1);
  const trades = yearAll.filter(t => rtype(t) === UI.ds);
  const live = all.filter(isLive);
  const byDate = C.groupBy(trades, t => t.date);
  const accounts = [...S.accounts.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(b.name));
  G = { trades, byDate, accounts, c: cfg(), all, yearAll, live };
}
const inRange = (a, b) => G.trades.filter(t => t.date >= a && t.date <= b);
function dayInfo(d) {
  const ts = G.byDate.get(d) || [];
  const doc = S.days.get(d);
  const s = C.stats(ts);
  let state = ts.length ? 'traded' : doc && doc.noSetups ? 'none' : 'empty';
  let tn = state === 'none' ? 'none' : state === 'empty' ? 'nolog' : (s.actualCount ? (s.actualR > 0 ? 'pos' : s.actualR < 0 ? 'neg' : 'flat') : 'flat');
  const flag = s.missed > 0 || s.mistakeIncidents > 0;
  return { ts, s, state, tn, flag, doc };
}
const sortByCandle = ts => C.sortTrades(ts, G.c.candles);

/* ================= Charts ================= */
const charts = {};
function destroyCharts() { for (const k in charts) { try { charts[k].destroy(); } catch {} delete charts[k]; } }
const COL = { pos: '#2fbf7f', neg: '#e5555f', acc: '#6b8fd6', mut: '#8b94a5', grid: '#222834', model: '#9db6ea', actual: '#2fbf7f', warn: '#d8a13f', emo: '#9db6ea' };
const ACOL = ['#6b8fd6', '#d8a13f', '#2fbf7f', '#c47fd6', '#4fc1c9', '#e07a5f'];
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const MF = () => hexA(COL.model, .5); // model-R bars

/* ================= Themes =================
   Each palette sets surfaces, text and accents. Profit green, loss red, neutral grey and warning amber never change. */
const THEMES = {
  classic: { name: 'Classic Slate', feel: 'The original look: slate surfaces, muted blue', bg: '#0c0e12', p1: '#13161c', p2: '#191d25', p3: '#212632', line: '#262c38', ink: '#e4e7ec', mut: '#8b94a5', dim: '#5d6677', acc: '#6b8fd6', acc2: '#3d5a99', acc3: '#9db6ea', fund: '#d2ad5c', deep: '#0a0c10', series: ['#6b8fd6', '#d2ad5c', '#9db6ea', '#c47fd6', '#4fc1c9', '#e07a5f'] },
  teal: { name: 'Midnight Teal', feel: 'Calm, refined, modern', bg: '#0b1014', p1: '#11181d', p2: '#172027', p3: '#1f2a32', line: '#24323b', ink: '#e2eaee', mut: '#87989f', dim: '#5a6b72', acc: '#4ea79f', acc2: '#2c7069', acc3: '#9fd6d0', fund: '#d4b06a', deep: '#080c0f', series: ['#4ea79f', '#d4b06a', '#9fd6d0', '#8f9fc9', '#c98f8f', '#7fa6b8'] },
  violet: { name: 'Obsidian Violet', feel: 'Distinctive, understated, elegant', bg: '#0d0d11', p1: '#141419', p2: '#1a1a21', p3: '#23232c', line: '#2b2b36', ink: '#e7e5ed', mut: '#928fa1', dim: '#625f71', acc: '#8f7cc4', acc2: '#5c4c92', acc3: '#c8bce8', fund: '#d4b06a', deep: '#09090c', series: ['#8f7cc4', '#d4b06a', '#c8bce8', '#6fa8c0', '#c98fa8', '#8fb39a'] },
  emerald: { name: 'Deep Emerald', feel: 'Composed, premium, focused', bg: '#0b0f0d', p1: '#111714', p2: '#17201b', p3: '#1f2a24', line: '#27342d', ink: '#e3ebe6', mut: '#8b9b91', dim: '#5d6c63', acc: '#4c9a80', acc2: '#2c6653', acc3: '#b1c0a2', fund: '#d4b06a', deep: '#080b09', series: ['#4c9a80', '#d4b06a', '#b1c0a2', '#8fa3c9', '#c9a08f', '#7fb3b8'] },
  arctic: { name: 'Arctic Blue', feel: 'Clean, analytical, precise', bg: '#0a0e15', p1: '#10161f', p2: '#161d29', p3: '#1e2734', line: '#253141', ink: '#e4eaf2', mut: '#8896a9', dim: '#5a677a', acc: '#8cc3e6', acc2: '#3b6a8f', acc3: '#7f97ae', fund: '#d4b06a', deep: '#070a10', series: ['#8cc3e6', '#d4b06a', '#7f97ae', '#b39bd6', '#7fc4b4', '#d69b8c'] },
  burgundy: { name: 'Burgundy & Rose', feel: 'Sophisticated, unconventional, personal', bg: '#110d0e', p1: '#181314', p2: '#1f191a', p3: '#2a2123', line: '#34292b', ink: '#eee5e6', mut: '#a18f93', dim: '#706064', acc: '#b06a77', acc2: '#7a3d4a', acc3: '#d8aeb5', fund: '#d4b06a', deep: '#0c0909', series: ['#b06a77', '#d4b06a', '#d8aeb5', '#8fa6c4', '#9fb89a', '#c4a88f'] },
  amber: { name: 'Graphite & Amber', feel: 'Understated, luxurious, distinctive', bg: '#0f0f0e', p1: '#161615', p2: '#1c1c1a', p3: '#252522', line: '#2f2f2b', ink: '#ece9e3', mut: '#9b968b', dim: '#68645c', acc: '#c09a63', acc2: '#7e6338', acc3: '#e2d4b4', fund: '#a99bd6', deep: '#0b0b0a', series: ['#c09a63', '#a99bd6', '#e2d4b4', '#7fa9c4', '#9fb89a', '#c48f8f'] },
  light: { name: 'Daylight', feel: 'Clean, bright, easy on paper-white screens', light: true, bg: '#f4f5f9', p1: '#ffffff', p2: '#f5f6fa', p3: '#e9ebf2', line: '#e2e5ed', ink: '#191d27', mut: '#5d6576', dim: '#8a91a0', acc: '#6656d6', acc2: '#5546c4', acc3: '#7d70dc', fund: '#b08a2e', deep: '#eceef4', series: ['#6656d6', '#c9962e', '#3f9fc4', '#c0569a', '#3aa58a', '#e07a5f'] }
};
let THEME = 'classic';
function applyTheme(key, persist, quiet) {
  const t = THEMES[key] || THEMES.classic; THEME = THEMES[key] ? key : 'classic';
  const r = document.documentElement.style;
  ['bg', 'p1', 'p2', 'p3', 'line', 'ink', 'mut', 'dim', 'acc', 'acc2', 'acc3', 'fund', 'deep'].forEach(k => r.setProperty('--' + k, t[k]));
  const mc = document.querySelector('meta[name="theme-color"]'); if (mc) mc.content = t.bg;
  document.documentElement.classList.toggle('light', !!t.light); r.colorScheme = t.light ? 'light' : 'dark';
  Object.assign(COL, { acc: t.acc, mut: t.mut, grid: t.line, model: t.acc3, emo: t.acc3 });
  ACOL.splice(0, ACOL.length, ...t.series);
  if (window.Chart) { Chart.defaults.color = t.mut; Chart.defaults.borderColor = t.line; }
  try { localStorage.setItem('tj.theme', THEME); } catch {}
  if (persist && S.ready && cfg().theme !== THEME) putSettings({ ...(S.settings || {}), theme: THEME });
  if (!quiet) schedule();
}
(() => { let k = null; try { k = localStorage.getItem('tj.theme'); } catch {} if (k && THEMES[k]) applyTheme(k, false, true); })();
if (window.Chart) {
  Chart.defaults.color = COL.mut; Chart.defaults.borderColor = COL.grid;
  Chart.defaults.font.family = 'Inter, system-ui, sans-serif'; Chart.defaults.font.size = 11;
  Chart.defaults.plugins.legend.labels.boxWidth = 10; Chart.defaults.animation = false;
  Chart.defaults.maintainAspectRatio = false;
}
function chart(id, config) {
  const c = document.getElementById(id); if (!c) return;
  if (!window.Chart) { c.parentNode.innerHTML = '<div class="empty">Charts need the chart library, which did not load. All figures are still shown in the tables.</div>'; return; }
  charts[id] = new Chart(c, config);
}
const yR = { ticks: { callback: v => (v > 0 ? '+' : '') + v + 'R' } };
function lineCfg(labels, sets, yopt) {
  return { type: 'line', data: { labels, datasets: sets.map(s => ({ pointRadius: 0, borderWidth: 2, tension: 0, spanGaps: true, ...s })) },
    options: { interaction: { mode: 'index', intersect: false }, scales: { x: { grid: { display: false } }, y: yopt || yR } } };
}
function barCfg(labels, sets, opts = {}) {
  return { type: 'bar', data: { labels, datasets: sets.map(s => ({ borderRadius: 3, maxBarThickness: 28, ...s })) },
    options: { indexAxis: opts.h ? 'y' : 'x', interaction: { mode: 'index', intersect: false },
      scales: { x: { grid: { display: !!opts.h }, ...(opts.h ? (opts.yfmt || yR) : {}) }, y: { grid: { display: !opts.h }, ...(opts.h ? {} : (opts.yfmt || yR)) } },
      plugins: { legend: { display: sets.length > 1 } } } };
}
const signColors = arr => arr.map(v => (v || 0) >= 0 ? COL.pos : COL.neg);

/* ================= Dialogs & toasts ================= */
const dlg = $('#dlg');
function openDlg(title, body, foot) { $('#dlgT').textContent = title; $('#dlgB').innerHTML = body; $('#dlgF').innerHTML = foot || ''; $('#dlgF').style.display = foot ? '' : 'none'; if (!dlg.open) dlg.showModal(); }
function closeDlg() { if (dlg.open) dlg.close(); }
function ask(title, msg, okLabel = 'Confirm', danger) {
  return new Promise(res => {
    openDlg(title, `<p>${msg}</p>`, `<button class="btn" data-ans="0">Cancel</button><button class="btn ${danger ? 'dan' : 'pri'}" data-ans="1">${esc(okLabel)}</button>`);
    const h = e => { const b = e.target.closest('[data-ans],[data-close]'); if (!b) return; dlg.removeEventListener('click', h); dlg.removeEventListener('close', c); closeDlg(); res(b.dataset.ans === '1'); };
    // A close event queued by an earlier dialog can arrive after this one opened: ignore it while still open.
    const c = () => { if (dlg.open) return; dlg.removeEventListener('click', h); dlg.removeEventListener('close', c); res(false); };
    dlg.addEventListener('click', h); dlg.addEventListener('close', c);
  });
}
function toast(msg, bad) { const d = document.createElement('div'); d.textContent = msg; if (bad) d.className = 'bad'; $('#toast').appendChild(d); setTimeout(() => d.remove(), bad ? 6000 : 2600); }
dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDlg(); });

/* ================= Shared widgets ================= */
function kpi(label, value, sub, extra, cls) {
  return `<div class="kpi ${cls || ''}"><span class="l">${label}</span><span class="v">${value}</span>${sub ? `<span class="s">${sub}</span>` : ''}${extra || ''}</div>`;
}
// Bar for a percentage. Drawing clamps to 0–100%; the value shown is never clamped.
function meter(pct, color, mark) {
  const w = fin(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  return `<div class="meter"><i style="width:${w}%;background:${color || 'var(--acc)'}"></i>${mark ? `<b style="left:${mark}%"></b>` : ''}</div>`;
}
function duo(rows) { // rows: [label, value, fmt]
  const max = Math.max(1e-9, ...rows.map(r => Math.abs(r[1] || 0)));
  return `<div class="duo">${rows.map(([l, v, f]) => {
    const w = Math.abs(v || 0) / max * 100;
    return `<div><span>${l}</span><span class="t"><i style="left:0;width:${w}%;background:${(v || 0) >= 0 ? 'var(--pos)' : 'var(--neg)'}"></i></span><em class="${tone(v)}">${f(v)}</em></div>`;
  }).join('')}</div>`;
}
function missingNote(s) {
  const bits = [];
  if (s.modelMissing) bits.push(`${s.modelMissing} valid setup${s.modelMissing > 1 ? 's' : ''} without a model R`);
  if (s.actualMissing) bits.push(`${s.actualMissing} executed trade${s.actualMissing > 1 ? 's' : ''} without an actual R`);
  return bits.length ? `<p class="note warn">Excluded from R totals: ${bits.join(', ')}. Fill them in on the Daily Journal.</p>` : '';
}
// Overview: year first, then month. The arrows step month by month and roll over into the next or previous year.
const yearSelect = act => `<select data-act="${act}" aria-label="Year">${yearsRange().map(y => `<option value="${y}"${y === YEAR ? ' selected' : ''}>${y}</option>`).join('')}</select>`;
const ymNav = (m, act = 'om') => { const atStart = YEAR <= firstYear() && m <= 1;
  return `<div class="seln"><button class="btn sm" data-act="ym" data-d="-1" ${atStart ? 'disabled' : ''} aria-label="Previous month">‹</button>
  ${yearSelect('pick-year')}
  <select data-act="${act}-set" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i + 1}"${i + 1 === m ? ' selected' : ''}>${n}</option>`).join('')}</select>
  <button class="btn sm" data-act="ym" data-d="1" aria-label="Next month">›</button></div>`; };
const monthNav = (act, m) => `<div class="seln"><button class="btn sm" data-act="${act}" data-d="-1" ${m <= 1 ? 'disabled' : ''} aria-label="Previous month">‹</button>
  <select data-act="${act}-set" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i + 1}"${i + 1 === m ? ' selected' : ''}>${n} ${YEAR}</option>`).join('')}</select>
  <button class="btn sm" data-act="${act}" data-d="1" ${m >= 12 ? 'disabled' : ''} aria-label="Next month">›</button></div>`;
function tagChips(t) { return C.patterns(t).map(k => { const p = C.PAT[k]; return `<span class="chip ${p.good ? 'g' : p.neutral ? '' : p.kind === 'emotion' ? 'e' : 'w'}" title="${esc(p.kind === 'emotion' ? 'Emotion' : 'Execution')}">${esc(k === 'e:other' && t.emotionOther ? t.emotionOther : p.l)}</span>`; }).join(''); }
const stBadge = st => ({ taken: '<span class="chip b">Taken</span>', missed: '<span class="chip w">Missed</span>', offmodel: '<span class="chip r">Off-model</span>', invalid: '<span class="chip">No valid setup</span>' }[st]);

/* ================= Render loop ================= */
let pend = false, deferred = false;
function schedule() { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; render(); }); }
function editingFocus() { const a = document.activeElement; return a && a.matches && a.matches('input:not([type=radio]):not([type=checkbox]),textarea,select') && a.closest('.editor'); }
document.addEventListener('focusout', () => { if (deferred) setTimeout(() => { if (!editingFocus()) { deferred = false; schedule(); } }, 0); });

function render() {
  if (UI.view === 'journal' && editingFocus()) { deferred = true; return; }
  status(); buildCache(); destroyCharts();
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + UI.view));
  const pt = $('#pgTitle'); if (pt) pt.textContent = TITLES[UI.view] || ''; document.body.classList.remove('navopen');
  const main = $('#main');
  if (!S.ready) { main.innerHTML = '<div class="empty">Loading your journal…</div>'; return; }
  const fn = { overview: vOverview, calendar: vCalendar, journal: vJournal, weekly: vWeekly, monthly: vMonthly, model: vModel, psychology: vPsych, accounts: vAccounts, payouts: vPayouts, achievements: () => window.TJX ? window.TJX.view() : '<div class="empty">Loading…</div>', yearly: vYearly, multiyear: vMulti }[UI.view];
  const sy = window.scrollY;
  main.innerHTML = dsHint() + fn();
  (postRender.shift && postRender.splice(0).forEach(f => f()));
  window.scrollTo(0, sy);
  snapshotHot();
}
const postRender = [];
const TITLES = { overview: 'Dashboard', calendar: 'Calendar', journal: 'Daily Journal', weekly: 'Weekly Analysis', monthly: 'Monthly Analysis', model: 'Model Analytics', psychology: 'Psychology', accounts: 'Account Tracker', payouts: 'Payouts', achievements: 'Achievements', yearly: 'Yearly Report', multiyear: 'Multi-Year' };
function dsHint() {
  if (!S.ready || ['accounts', 'payouts', 'achievements', 'multiyear'].includes(UI.view) || G.trades.length) return '';
  const counts = RTYPES.filter(([k]) => k !== UI.ds).map(([k, l]) => [k, l, G.yearAll.filter(t => rtype(t) === k).length]).filter(x => x[2]);
  if (!counts.length) return '';
  return `<div class="panel dshint">No ${esc(RTL[UI.ds].toLowerCase())} records in ${YEAR}. This year has ${counts.map(([k, l, n]) => `${n} ${esc(l.toLowerCase())} entr${n === 1 ? 'y' : 'ies'} <button class="btn sm" data-act="ds" data-v="${k}">Show ${esc(l.toLowerCase())}s</button>`).join(' ')}</div>`;
}
const after = f => postRender.push(f);

/* ================= OVERVIEW (dashboard) ================= */
// Ring gauge. The drawing is clamped to 0–100%; the number shown beside it never is.
function ring(pct, color) {
  const w = fin(pct) ? Math.max(0, Math.min(100, pct)) : 0, L = 2 * Math.PI * 26;
  return `<svg class="ring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="var(--p3)" stroke-width="7"/>${w > 0 ? `<circle cx="32" cy="32" r="26" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(w / 100 * L).toFixed(2)} ${L.toFixed(2)}" transform="rotate(-90 32 32)"/>` : ''}</svg>`;
}
// Half-donut split into wins / breakeven / losses.
function semi(w, be, l) {
  const tot = w + be + l, L = Math.PI * 40, d = 'M8 48 A40 40 0 0 1 88 48';
  const seg = (from, len, col) => len > 0 ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="9" stroke-dasharray="0 ${(from * L).toFixed(2)} ${(len * L).toFixed(2)} ${(L + 2).toFixed(2)}"/>` : '';
  const fw = tot ? w / tot : 0, fb = tot ? be / tot : 0, fl = tot ? l / tot : 0;
  return `<svg class="semi" viewBox="0 0 96 56" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--p3)" stroke-width="9"/>${seg(0, fw, 'var(--pos)')}${seg(fw, fb, 'var(--flat)')}${seg(fw + fb, fl, 'var(--neg)')}</svg>`;
}
function stat(label, value, gauge, sub, n) {
  return `<div class="stat"><div class="l">${label}${n ? `<span class="n">${n}</span>` : ''}</div><div class="strow"><div class="v">${value}</div>${gauge || ''}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
}
const mini = (l, v, s) => `<div class="mini"><div class="l">${l}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;

/* Performance score: each available axis is scored 0–100 from your own records, and the score is their average.
   An axis without data is left out (never counted as zero). Needs at least 5 executed trades with an actual R. */
const SCORE_MIN = 5;
function perfScore(s) {
  const cap = (v, m) => Math.max(0, Math.min(100, v / m * 100));
  const ratio = s.avgWin !== null && s.avgLoss !== null ? s.avgWin / Math.abs(s.avgLoss) : s.avgWin !== null && s.wins ? Infinity : null;
  const axes = [
    { l: 'Win %', v: s.winRate, show: fP(s.winRate) },
    { l: 'Profit factor', v: s.profitFactor === Infinity ? 100 : fin(s.profitFactor) ? cap(s.profitFactor, 3) : null, show: fPF(s.profitFactor) },
    { l: 'Win/loss ratio', v: ratio === Infinity ? 100 : fin(ratio) ? cap(ratio, 3) : null, show: ratio === Infinity ? '∞' : fin(ratio) ? ratio.toFixed(2) : '—' },
    { l: 'Rule adherence', v: s.ruleAdherence, show: fP(s.ruleAdherence) },
    { l: 'Efficiency', v: fin(s.efficiency) ? Math.max(0, Math.min(100, s.efficiency)) : null, show: fP(s.efficiency) },
    { l: 'Risk consistency', v: s.riskConsistency, show: fP(s.riskConsistency) }
  ];
  const have = axes.filter(a => fin(a.v));
  const ok = s.actualCount >= SCORE_MIN && have.length >= 3;
  return { axes, have, ok, score: ok ? have.reduce((m, a) => m + a.v, 0) / have.length : null };
}
function scoreCard(s) {
  const P = perfScore(s);
  let h = `<div class="panel"><div class="ttl"><h2>Performance score</h2><button class="linkb note" data-act="method">How it's scored</button></div>`;
  if (!P.ok) return h + `<div class="empty">Needs at least ${SCORE_MIN} executed trades with an actual R in this period (now ${s.actualCount}).</div></div>`;
  after(() => chart('ovRad', { type: 'radar', data: { labels: P.have.map(a => a.l), datasets: [{ data: P.have.map(a => +a.v.toFixed(1)), backgroundColor: hexA(COL.acc, .22), borderColor: COL.acc, borderWidth: 2, pointRadius: 3, pointBackgroundColor: COL.acc }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${P.have[c.dataIndex].show} → ${c.raw}/100` } } }, scales: { r: { min: 0, max: 100, ticks: { display: false, stepSize: 25 }, grid: { color: COL.grid }, angleLines: { color: COL.grid }, pointLabels: { color: COL.mut, font: { size: 11 } } } } } }));
  return h + `<div class="ch rad"><canvas id="ovRad"></canvas></div>
    <div class="score"><div class="big">${P.score.toFixed(0)}<small> / 100</small></div><div class="sbar"><b style="left:${P.score}%"></b></div></div>
    <div class="axes">${P.axes.map(a => `<div><span>${a.l}</span><b>${a.show}</b></div>`).join('')}</div>
    ${P.have.length < P.axes.length ? `<p class="note">Not scored (no data yet): ${P.axes.filter(a => !fin(a.v)).map(a => a.l).join(', ')}.</p>` : ''}</div>`;
}
function equityCard(a, b, ts, seq) {
  const last = ts.reduce((m, t) => t.date > m ? t.date : m, a);
  const dates = C.range(a, last > a ? last : b), byD = C.groupBy(ts, t => t.date);
  let cm = 0, ca = 0, peak = 0; const M = [], A2 = [], D = [];
  for (const d of dates) { const s = C.stats(byD.get(d) || []); cm += s.modelR; ca += s.actualR; peak = Math.max(peak, ca); M.push(+cm.toFixed(4)); A2.push(+ca.toFixed(4)); D.push(+(ca - peak).toFixed(4)); }
  after(() => {
    chart('ovEq', lineCfg(dates.map(shortDate), [
      { label: 'Actual', data: A2, borderColor: COL.acc, fill: { target: 'origin', above: hexA(COL.pos, .16), below: hexA(COL.neg, .16) } },
      { label: 'Model', data: M, borderColor: COL.model, borderDash: [5, 4], borderWidth: 1.5 }]));
    const dd = lineCfg(dates.map(shortDate), [{ label: 'Drawdown', data: D, borderColor: COL.neg, borderWidth: 1.5, fill: { target: 'origin', below: hexA(COL.neg, .22) } }],
      { ticks: { callback: v => (v > 0 ? '+' : '') + v + 'R', maxTicksLimit: 3 } });
    dd.options.plugins = { legend: { display: false } }; dd.options.scales.x.ticks = { display: false };
    chart('ovDD', dd);
  });
  return `<div class="panel"><div class="ttl"><h2>Equity curve — cumulative R</h2><span class="note">Actual ${fR(ca)} · model ${fR(cm)} · max drawdown <span class="neg">${seq.maxDrawdownR ? fR(-seq.maxDrawdownR) : '0.00R'}</span></span></div>
    <div class="ch lg"><canvas id="ovEq"></canvas></div><div class="note" style="margin-top:8px">Drawdown from peak (R)</div><div class="ch dd"><canvas id="ovDD"></canvas></div></div>`;
}
function dashCal(m) {
  const [a] = monthRange(m), lead = (C.dow(a) + 6) % 7, cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= C.daysInMonth(YEAR, m); d++) cells.push(C.ymd(YEAR, m, d));
  while (cells.length % 7) cells.push(null);
  let h = `<div class="dcal">${MON1.map(x => `<div class="dch">${x}</div>`).join('')}<div class="dch wk">Week</div>`;
  for (let i = 0, wn = 1; i < cells.length; i += 7, wn++) {
    const wk = cells.slice(i, i + 7);
    for (const ds of wk) {
      if (!ds) { h += '<div class="dc pad"></div>'; continue; }
      const di = dayInfo(ds), x = di.s, day = +ds.slice(8);
      let body = '';
      if (di.state === 'traded') body = `<b class="${tone(x.actualR)}">${x.actualCount ? fR(x.actualR, 1) : '—'}</b><small>${x.executed ? `${x.executed} trade${x.executed > 1 ? 's' : ''}` : (x.valid ? `${x.valid} setup${x.valid === 1 ? '' : 's'}` : 'No valid setup')}</small>`;
      else if (di.state === 'none') body = '<small>No setups</small>';
      const tip = di.state === 'traded' ? `${longDate(ds)} · actual ${fR(x.actualR)} · model ${fR(x.modelR)} · ${x.executed} executed · ${x.missed} missed` : `${longDate(ds)} · ${di.state === 'none' ? 'no valid setups' : 'not logged'}`;
      h += `<button class="dc ${di.tn}${ds === today() ? ' td' : ''}" data-act="goday" data-d="${ds}" title="${esc(tip)}" aria-label="${esc(tip)}"><span class="dd">${day}</span>${di.flag ? '<i></i>' : ''}${body}</button>`;
    }
    const days = wk.filter(Boolean), ws = C.stats(days.flatMap(d => G.byDate.get(d) || []));
    h += `<div class="dcw"><span>Week ${wn}</span><b class="${tone(ws.actualR)}">${ws.actualCount ? fR(ws.actualR, 1) : '—'}</b><small>${ws.dayCount} day${ws.dayCount === 1 ? '' : 's'} · ${ws.executed} exec</small></div>`;
  }
  return h + '</div>';
}
function yearTiles() {
  return `<div class="mtiles">${MONTHS.map((n, i) => { const [a, b] = monthRange(i + 1), s = C.stats(inRange(a, b));
    return `<button class="mtile ${s.actualCount ? tone(s.actualR) : ''}" data-act="ovm" data-m="${i + 1}"><span>${n}</span><b class="${tone(s.actualR)}">${s.actualCount ? fR(s.actualR, 1) : '—'}</b><small>${s.executed} exec · ${s.winRate === null ? 'no W/L' : fP(s.winRate, 0) + ' win'}</small></button>`; }).join('')}</div>`;
}
function recentTrades(ts) {
  const ord = G.c.candles, rows = ts.slice().sort((x, y) => (y.date.localeCompare(x.date)) || (ord.indexOf(y.candle) - ord.indexOf(x.candle))).slice(0, 8);
  if (!rows.length) return '<p class="muted">No entries in this period.</p>';
  return `<div class="rt">${rows.map(t => `<button class="rtr" data-act="goday" data-d="${t.date}"><span class="d">${esc(shortDate(t.date))}</span><span>${esc(t.instrument)} <span class="mut">${esc(t.candle)}</span></span>${stBadge(C.status(t))}<span class="r ${tone(C.actualR(t))}">${t.executed ? fR(C.actualR(t)) : ''}</span></button>`).join('')}</div>`;
}
function vOverview() {
  const yr = UI.ovp === 'year', m = UI.month, [a, b] = yr ? [Y0, Y1] : monthRange(m), ts = inRange(a, b), s = C.stats(ts), seq = C.sequence(ts, G.c.candles);
  const effColor = !fin(s.efficiency) ? 'var(--flat)' : s.efficiency >= 0 ? 'var(--acc)' : 'var(--neg)';
  const per = yr ? String(YEAR) : `${MONTHS[m - 1]} ${YEAR}`;
  const nav = yr ? `<div class="seln"><button class="btn sm" data-act="yr" data-d="-1" ${YEAR <= firstYear() ? 'disabled' : ''} aria-label="Previous year">‹</button>${yearSelect('pick-year')}<button class="btn sm" data-act="yr" data-d="1" aria-label="Next year">›</button></div>` : ymNav(m, 'om');
  let h = `<div class="hd"><h2>${per}</h2><div class="seg">${[['month', 'Month'], ['year', 'Year']].map(([k, l]) => `<button class="btn sm ${UI.ovp === k ? 'pri' : ''}" data-act="ovp" data-m="${k}">${l}</button>`).join('')}</div>${nav}
    <div class="sub">${s.dayCount} logged trading day${s.dayCount === 1 ? '' : 's'} · ${s.valid} valid setups · ${esc(RTL[UI.ds])} records · today is ${esc(longDate(today()))}</div></div>`;
  if (!G.trades.length) h += `<div class="empty" style="margin-bottom:14px">No trades logged yet. Open the <a href="#journal" style="color:var(--acc)">Daily Journal</a> to record your first day${G.accounts.length ? '' : ', and set up your four prop accounts in the <a href="#accounts" style="color:var(--acc)">Account Tracker</a>'}.</div>`;
  const usd = UI.ds === 'live' ? C.dollars(ts) : null;
  const ratio = s.avgWin !== null && s.avgLoss !== null ? s.avgWin / Math.abs(s.avgLoss) : null;
  const pfShare = s.grossWin + s.grossLoss > 0 ? s.grossWin / (s.grossWin + s.grossLoss) * 100 : null;
  h += `<div class="stats">
    ${stat('Net actual R', `<span class="${tone(s.actualR)}">${fR(s.actualR)}</span>`, '', `Model ${fR(s.modelR)} · gap ${fR(s.gapR)}${usd && usd.count ? ` · <span class="${tone(usd.sum)}">${fUsd(usd.sum)}</span>` : ''}`, `${s.actualCount} trades`)}
    ${stat('Win rate', fP(s.winRate), semi(s.wins, s.be, s.losses), `<span class="wlb"><b class="pos">${s.wins}W</b><b class="mut">${s.be} BE</b><b class="neg">${s.losses}L</b></span>`)}
    ${stat('Profit factor', fPF(s.profitFactor), ring(pfShare, s.profitFactor !== null && s.profitFactor < 1 ? 'var(--neg)' : 'var(--pos)'), 'Gross win R ÷ gross loss R')}
    ${stat('Avg win / avg loss', ratio === null ? '—' : ratio.toFixed(2), '', `<span class="pos">${fR(s.avgWin)}</span> / <span class="neg">${fR(s.avgLoss)}</span>${s.avgWin !== null && s.avgLoss !== null ? `<div class="splitbar"><i style="width:${s.avgWin / (s.avgWin + Math.abs(s.avgLoss)) * 100}%;background:var(--pos)"></i><i style="flex:1;background:var(--neg)"></i></div>` : ''}`)}
    ${stat('Execution efficiency', fP(s.efficiency), ring(s.efficiency, effColor), 'Actual ÷ model R · uncapped')}
  </div>
  <div class="minis">
    ${mini('Model vs actual', `<span class="${tone(s.actualR)}">${fR(s.actualR)}</span> <span class="mut" style="font-size:13px">of ${fR(s.modelR)}</span>`, 'Captured of model-generated')}
    ${mini('Executed trades', s.executed, `${s.taken} on-model · ${s.offModel} off-model`)}
    ${mini('Missed valid setups', `<span class="${s.missed ? 'warn' : ''}">${s.missed}</span>`, `Model R missed ${fR(s.missedR)}`)}
    ${mini('Rule adherence', fP(s.ruleAdherence), 'Without rule-break tags')}
    ${mini('Max drawdown', `<span class="${seq.maxDrawdownR ? 'neg' : ''}">${seq.maxDrawdownR ? fR(-seq.maxDrawdownR) : '0.00R'}</span>`, 'Peak-to-trough, actual R')}
    ${mini('Streaks', `<span class="pos">${seq.maxWinStreak}W</span> · <span class="neg">${seq.maxLossStreak}L</span>`, 'Longest winning / losing run')}
  </div>${missingNote(s)}`;
  h += `<div class="dash2">${scoreCard(s)}${equityCard(a, b, ts, seq)}</div>`;
  h += `<div class="dash3"><div class="panel"><div class="ttl"><h2>${yr ? `Months of ${YEAR}` : `${MONTHS[m - 1]} calendar`}</h2>${yr ? '' : '<button class="linkb note" data-act="gocal">Open full calendar</button>'}</div>${yr ? yearTiles() : dashCal(m)}
      ${yr ? '' : '<div class="legend note" style="margin-top:10px"><span class="sw pos"></span>Profitable <span class="sw neg"></span>Losing <span class="sw flat"></span>No captured R <span class="sw none"></span>No valid setups <span class="dot"></span>Missed setup or mistake</div>'}</div>
    <div style="display:flex;flex-direction:column;gap:14px"><div class="panel"><div class="ttl"><h2>Recent entries</h2></div>${recentTrades(ts)}</div>
    <div class="panel"><div class="ttl"><h2>Where the gap came from (R)</h2></div>${leakBars(s)}</div></div></div>`;
  h += accountStrip();
  return h;
}
function leakBars(s) {
  const rows = C.NEG.map(k => [C.PAT[k].l, s.tagGap[k], s.tagCount[k]]).filter(r => r[2] > 0).sort((x, y) => y[1] - x[1]);
  if (!rows.length) return '<p class="muted">No emotions or execution struggles recorded in this period.</p>';
  const max = Math.max(1e-9, ...rows.map(r => Math.abs(r[1])));
  return `<div class="duo">${rows.map(([l, v, c]) => `<div style="grid-template-columns:minmax(0,1.3fr) 1fr 74px"><span title="${esc(l)}">${esc(l)} <span class="dim">×${c}</span></span><span class="t"><i style="width:${Math.abs(v) / max * 100}%;background:${v >= 0 ? 'var(--warn)' : 'var(--pos)'}"></i></span><em>${fR(v)}</em></div>`).join('')}</div>
    <p class="note">R left behind on entries where each emotion or struggle was recorded (model R − actual R). An entry with several counts under each. This shows co-occurrence, not cause.</p>`;
}
function cumChart(id, a, b, ts) {
  const last = ts.reduce((m, t) => t.date > m ? t.date : m, a);
  const dates = C.range(a, last > a ? last : b);
  const byD = C.groupBy(ts, t => t.date);
  let cm = 0, ca = 0; const M = [], A = [];
  for (const d of dates) { const s = C.stats(byD.get(d) || []); cm += s.modelR; ca += s.actualR; M.push(+cm.toFixed(4)); A.push(+ca.toFixed(4)); }
  chart(id, lineCfg(dates.map(shortDate), [{ label: 'Model', data: M, borderColor: COL.model, borderDash: [5, 4] }, { label: 'Actual', data: A, borderColor: COL.actual }]));
}
function accountStrip() {
  if (!G.accounts.length) return '';
  return `<div class="sec"><h2>Prop accounts</h2><div class="grid g3">${G.accounts.map(acctCard).join('')}</div></div>`;
}
function acctCard(ac) {
  const st = C.accountState(ac, G.live);
  const prog = st.progress;
  return `<div class="panel acard" data-act="acct-open" data-id="${esc(ac.id)}" role="button" tabindex="0">
    <div style="display:flex;justify-content:space-between;gap:8px"><strong>${esc(ac.name)}</strong><span class="chip ${ac.status === 'Active' ? 'b' : ac.status === 'Passed' ? 'g' : ac.status === 'Failed' ? 'r' : ''}">${esc(ac.status || 'Active')}</span></div>
    <div class="note">${esc(ac.challenge || '')} · ${phaseLabel(ac.phase)} · ${fBal(st.size)}</div>
    <div style="display:flex;justify-content:space-between;margin-top:8px;align-items:baseline"><span style="font-size:20px;font-weight:600">${fBal(st.balance)}</span><span class="${tone(st.pnl)}">${fUsd(st.pnl)} (${fP(st.pnlPct, 2)})</span></div>
    <div class="note" style="margin-top:4px">Target ${st.targetPct === null ? 'not set' : fP(st.targetPct, 0) + ' · ' + fP(prog) + ' done · ' + fBal(st.remaining) + ' to go'}</div>
    ${meter(prog, prog < 0 ? 'var(--neg)' : 'var(--pos)')}
  </div>`;
}
const phaseLabel = p => ({ p1: 'Phase 1', p2: 'Phase 2', funded: 'Funded' }[p] || p || '—');

/* ================= CALENDAR ================= */
function vCalendar() {
  const modes = [['year', 'Year'], ['month', 'Month'], ['week', 'Week']];
  let h = `<div class="hd"><h2>Calendar ${YEAR}</h2>${UI.cal !== 'year' ? '' : `<div class="seln"><button class="btn sm" data-act="yr" data-d="-1" ${YEAR <= firstYear() ? 'disabled' : ''} aria-label="Previous year">‹</button>${yearSelect('pick-year')}<button class="btn sm" data-act="yr" data-d="1" aria-label="Next year">›</button></div>`}<div class="seg tabs2">${modes.map(([k, l]) => `<button class="btn sm ${UI.cal === k ? 'pri' : ''}" data-act="cal" data-m="${k}">${l}</button>`).join('')}</div>
    <div class="sub legend"><span class="sw pos"></span>Profitable <span class="sw neg"></span>Losing <span class="sw flat"></span>No captured R <span class="sw none"></span>No valid setups <span class="sw nolog"></span>Not logged <span class="dot"></span>Missed setup or execution mistake</div></div>`;
  if (UI.cal === 'year') h += calYear();
  else if (UI.cal === 'month') h += `<div class="hd">${ymNav(UI.month, 'cm')}</div>` + calMonth(UI.month);
  else h += calWeek(UI.week);
  return h;
}
function calYear() {
  return `<div class="yeargrid">${MONTHS.map((n, i) => {
    const m = i + 1, [a, b] = monthRange(m), s = C.stats(inRange(a, b));
    const lead = (C.dow(a) + 6) % 7;
    let cells = '<span></span>'.repeat(lead);
    for (let d = 1; d <= C.daysInMonth(YEAR, m); d++) {
      const ds = C.ymd(YEAR, m, d), di = dayInfo(ds);
      const tip = di.state === 'traded' ? `${longDate(ds)} · actual ${fR(di.s.actualR)} · model ${fR(di.s.modelR)} · ${di.s.missed} missed` : `${longDate(ds)} · ${di.state === 'none' ? 'no valid setups' : 'not logged'}`;
      cells += `<button class="yd ${di.tn}${ds === today() ? ' td' : ''}" data-act="goday" data-d="${ds}" title="${esc(tip)}" aria-label="${esc(tip)}">${d}${di.flag ? '<i></i>' : ''}</button>`;
    }
    return `<div class="panel ym"><button class="ymh" data-act="gomonth" data-m="${m}"><strong>${n}</strong><span class="${tone(s.actualR)}">${s.n ? fR(s.actualR, 1) : ''}</span></button>
      <div class="ydw">${MON1.map(x => `<span>${x[0]}</span>`).join('')}</div><div class="ydg">${cells}</div></div>`;
  }).join('')}</div>`;
}
function calMonth(m) {
  const [a, b] = monthRange(m), lead = (C.dow(a) + 6) % 7, s = C.stats(inRange(a, b));
  const list = []; for (let i = 0; i < lead; i++) list.push(null);
  for (let d = 1; d <= C.daysInMonth(YEAR, m); d++) list.push(C.ymd(YEAR, m, d));
  while (list.length % 7) list.push(null);
  let cells = '';
  for (let i = 0, wn = 1; i < list.length; i += 7, wn++) {
    const wk = list.slice(i, i + 7);
    for (const ds of wk) {
      if (!ds) { cells += '<div class="mc pad"></div>'; continue; }
      const d = +ds.slice(8), di = dayInfo(ds), x = di.s;
      let body = '';
      if (di.state === 'traded') {
        const tags = [...new Set(di.ts.flatMap(t => C.patterns(t)))];
        body = `<div class="mcr ${tone(x.actualR)}">${x.actualCount ? fR(x.actualR) : '<span class="mut">no exec</span>'}</div>
          <div class="mcl">Model <b class="${tone(x.modelR)}">${fR(x.modelR)}</b></div>
          <div class="mcl">${x.valid} valid · ${x.executed} exec${x.missed ? ` · <b class="warn">${x.missed} missed</b>` : ''}</div>
          <div class="mct">${tags.map(k => { const p = C.PAT[k]; return `<span class="chip ${p.good ? 'g' : p.neutral ? '' : p.kind === 'emotion' ? 'e' : 'w'}" title="${esc(p.l)}">${esc(p.s)}</span>`; }).join('')}</div>`;
      } else if (di.state === 'none') body = '<div class="mcl mut">No valid setups</div>';
      cells += `<button class="mc ${di.tn}${ds === today() ? ' td' : ''}" data-act="goday" data-d="${ds}"><div class="mcd"><span>${d}</span>${di.flag ? '<i></i>' : ''}</div>${body}</button>`;
    }
    const ws = C.stats(wk.filter(Boolean).flatMap(d => G.byDate.get(d) || []));
    cells += `<div class="mwk"><span>Week ${wn}</span><b class="${tone(ws.actualR)}">${ws.actualCount ? fR(ws.actualR) : '—'}</b><span>Model ${fR(ws.modelR)}</span><span>${ws.dayCount} day${ws.dayCount === 1 ? '' : 's'} · ${ws.executed} exec</span></div>`;
  }
  return `<div class="mgrid wk">${MON1.map(x => `<div class="mh">${x}</div>`).join('')}<div class="mh wk">Week</div>${cells}</div>
    <div class="kpis sec">${kpi('Month actual R', `<span class="${tone(s.actualR)}">${fR(s.actualR)}</span>`)}${kpi('Month model R', fR(s.modelR))}${kpi('Valid setups', s.valid)}${kpi('Executed', s.executed)}${kpi('Missed', s.missed)}${kpi('Efficiency', fP(s.efficiency))}</div>
    <p class="note">Emotions: ${C.EMOTIONS.map(t => `<b>${t.s}</b> ${esc(t.l)}`).join(' · ')}<br>Execution: ${C.STRUGGLES.map(t => `<b>${t.s}</b> ${esc(t.l)}`).join(' · ')}</p>`;
}
function weekNav(act, w) {
  const first = C.mondayOf(Y0), last = C.mondayOf(Y1), atStart = YEAR <= firstYear() && w <= first;
  const opts = []; for (let d = first, i = 1; d <= last; d = C.addDays(d, 7), i++) opts.push(`<option value="${d}"${d === w ? ' selected' : ''}>Week ${i} · ${shortDate(d)} – ${shortDate(C.addDays(d, 6))}</option>`);
  return `<div class="seln"><button class="btn sm" data-act="wk" data-d="-7" ${atStart ? 'disabled' : ''} aria-label="Previous week">‹</button>${yearSelect('pick-year')}<select data-act="${act}-set" aria-label="Week">${opts.join('')}</select><button class="btn sm" data-act="wk" data-d="7" aria-label="Next week">›</button></div>`;
}
function calWeek(w) {
  const days = C.range(w, C.addDays(w, 6)), ts = inRange(days[0], days[6]), s = C.stats(ts);
  const cols = days.map(d => {
    const di = dayInfo(d), x = di.s, out = d < Y0 || d > Y1;
    const rows = sortByCandle(di.ts).map(t => `<div class="wt"><span>${esc(t.instrument)} <span class="mut">${esc(t.candle)}</span></span>${stBadge(C.status(t))}<span class="${tone(C.actualR(t))}">${t.executed ? fR(C.actualR(t)) : ''}</span></div>`).join('');
    return `<div class="panel wd ${di.tn}"><button class="wdh" data-act="goday" data-d="${d}" ${out ? 'disabled' : ''}><strong>${dayName(d).slice(0, 3)} ${shortDate(d)}</strong><span class="${tone(x.actualR)}">${di.state === 'traded' ? fR(x.actualR) : di.state === 'none' ? 'No setups' : ''}</span></button>
      ${di.state === 'traded' ? `<div class="note">Model ${fR(x.modelR)} · ${x.valid} valid · ${x.executed} exec · ${x.missed} missed</div>${rows}` : `<p class="note">${out ? 'Outside 2027' : di.state === 'none' ? 'Logged: no valid setups' : 'Not logged'}</p>`}</div>`;
  }).join('');
  return `<div class="hd">${weekNav('cw', w)}</div><div class="kpis">${kpi('Weekly model R', fR(s.modelR))}${kpi('Weekly actual R', `<span class="${tone(s.actualR)}">${fR(s.actualR)}</span>`)}${kpi('Execution efficiency', fP(s.efficiency))}${kpi('Missed opportunities', s.missed)}${kpi('Discipline', fP(s.ruleAdherence), `${s.perfect} perfectly executed · ${s.violationTrades} with a rule break`)}</div>
    <div class="weekgrid sec">${cols}</div>`;
}

/* ================= DAILY JOURNAL ================= */
function blankTrade(date, instrument, candle) {
  return { id: uid('t'), date, recordType: UI.ds, instrument: instrument || '', candle: candle || '', session: '', setupValid: null, modelR: '', modelOutcome: '',
    executed: null, actualR: '', entry: '', sl: '', tp: '', exitReason: '', alloc: [], emotions: [], emotionOther: '', struggles: [], reflection: '',
    bias: '', preAnalysis: '', reasoning: '', levels: '', postNotes: '', outcomeMatch: '', outcomeNotes: '', images: [], notes: '', _new: true };
}
function vJournal() {
  const d = UI.date, di = dayInfo(d), c = G.c, x = di.s;
  const drafts = [...UI.drafts.values()].filter(t => t.date === d);
  const saved = sortByCandle(di.ts);
  const others = G.yearAll.filter(t => t.date === d && rtype(t) !== UI.ds);
  let h = `<div class="hd"><h2>${esc(longDate(d))} <span class="chip ${UI.ds === 'live' ? 'b' : 'e'}" style="font-size:12px;vertical-align:middle">${esc(RTL[UI.ds])}</span></h2>
    <div class="seln"><button class="btn sm" data-act="jd" data-d="-1" ${d <= `${firstYear()}-01-01` ? 'disabled' : ''} aria-label="Previous day">‹ Prev</button>
    <input type="date" id="jdate" min="${firstYear()}-01-01" value="${d}" aria-label="Journal date"><button class="btn sm" data-act="jd" data-d="1" aria-label="Next day">Next ›</button>
    <button class="btn sm" data-act="jtoday">Today</button></div>
    <div class="sub">${di.state === 'traded' ? `${saved.length} entr${saved.length === 1 ? 'y' : 'ies'} logged` : di.state === 'none' ? 'Logged as a day with no valid setups' : 'Nothing logged for this day yet — an empty day is never counted as a loss'}${c.maxPerDay && saved.filter(t => t.executed).length > c.maxPerDay ? ` · <span class="warn">above your planned maximum of ${c.maxPerDay} trades per day</span>` : ''}</div></div>`;
  h += `<div class="kpis">${kpi('Model-generated R', `<span class="${tone(x.modelR)}">${fR(x.modelR)}</span>`)}${kpi('Personally captured R', `<span class="${tone(x.actualR)}">${fR(x.actualR)}</span>`)}${kpi('Execution gap', fR(x.gapR))}${kpi('Valid / executed / missed', `${x.valid} / ${x.executed} / <span class="${x.missed ? 'warn' : ''}">${x.missed}</span>`)}${kpi('Efficiency', fP(x.efficiency))}${UI.ds === 'live' ? kpi('Day $ P/L', `<span class="${tone(C.dollars(di.ts).sum)}">${fUsd(C.dollars(di.ts).sum)}</span>`, C.dollars(di.ts).missing ? `${C.dollars(di.ts).missing} allocation(s) without $` : 'All accounts') : ''}</div>${missingNote(x)}
  ${others.length ? `<p class="note">This day also has ${RTYPES.filter(([k]) => k !== UI.ds && others.some(t => rtype(t) === k)).map(([k, l]) => `${others.filter(t => rtype(t) === k).length} ${esc(l.toLowerCase())} entr${others.filter(t => rtype(t) === k).length === 1 ? 'y' : 'ies'} <button class="linkb" data-act="ds" data-v="${k}">show</button>`).join(', ')}.</p>` : ''}`;
  // Quick-add matrix
  h += `<div class="panel sec"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><h2 style="font-size:14px;margin-right:auto">Opportunities · instrument × H4 candle <span class="note">(${esc(c.timezone)})</span></h2>
      <button class="btn sm" data-act="addall">Add a row for every combination</button><button class="btn sm" data-act="addone">Add trade</button>
      ${!saved.length ? `<button class="btn sm ${di.doc && di.doc.noSetups ? 'pri' : ''}" data-act="nosetup">${di.doc && di.doc.noSetups ? '✓ No valid setups today' : 'Mark: no valid setups today'}</button>` : ''}</div>
    <div class="scroll"><table class="mx"><thead><tr><th>Instrument</th>${c.candles.map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>
    ${c.instruments.map(i => `<tr><td><strong>${esc(i)}</strong></td>${c.candles.map(k => {
      const here = saved.filter(t => t.instrument === i && t.candle === k);
      return `<td><div class="mxc">${here.map(t => { const st = C.status(t); return `<span class="chip ${st === 'taken' ? (N(t.actualR) > 0 ? 'g' : N(t.actualR) < 0 ? 'r' : 'b') : st === 'missed' ? 'w' : ''}" title="${esc(st)}">${st === 'taken' || st === 'offmodel' ? fR(N(t.actualR), 1) : st === 'missed' ? 'Missed' : 'No setup'}</span>`; }).join('')}
        <button class="btn sm ghost" data-act="add" data-i="${esc(i)}" data-k="${esc(k)}" aria-label="Add ${esc(i)} ${esc(k)}">+</button></div></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">Only log combinations that actually happened. A setup marked “not valid” is recorded but never counted as an opportunity or a miss.</p></div>`;
  // Drafts + saved
  h += `<div class="sec">`;
  if (drafts.length) h += `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px"><h2 style="font-size:15px">Unsaved entries (${drafts.length})</h2><div class="seln"><button class="btn sm" data-act="discardall">Discard all</button><button class="btn sm pri" data-act="saveall">Save all</button></div></div>` + drafts.map(t => editor(t)).join('');
  if (saved.length) h += `<h2 style="font-size:15px;margin:14px 0 8px">Logged entries</h2>` + saved.map(t => UI.drafts.has(t.id) ? '' : tradeRow(t)).join('');
  if (!drafts.length && !saved.length) h += `<div class="empty">Use the + buttons above to log each opportunity for this day.</div>`;
  h += `</div>`;
  // Day notes
  h += `<div class="panel sec"><label class="fl">Day notes<textarea id="daynote" rows="3" placeholder="Market context, mood, lessons…">${esc(di.doc && di.doc.notes || '')}</textarea></label><div style="margin-top:8px"><button class="btn sm" data-act="savenote">Save note</button></div></div>`;
  return h;
}
function tradeRow(t) {
  const st = C.status(t), g = C.gap(t), dl = C.dollars([t]);
  const accs = (t.alloc || []).map(a => { const ac = S.accounts.get(a.acct); return `<span class="chip b">${esc(ac ? ac.name : a.acct)} ${N(a.pnl) === null ? '<span class="warn">$?</span>' : fUsd(N(a.pnl))}</span>`; }).join('');
  return `<div class="panel trow"><div class="trh">
    <div class="tid">${isLive(t) ? '' : `<span class="chip e">${esc(RTL[rtype(t)])}</span>`}<strong>${esc(t.instrument)}</strong><span class="mut">${esc(t.candle)}${t.session ? ' · ' + esc(t.session) : ''}</span>${stBadge(st)}</div>
    <div class="tnums"><span>Model <b class="${tone(C.modelR(t))}">${t.setupValid === true ? fR(C.modelR(t)) : 'n/a'}</b></span><span>Actual <b class="${tone(C.actualR(t))}">${t.executed ? fR(C.actualR(t)) : 'not executed'}</b></span><span>Gap <b>${fR(g)}</b></span></div>
    <div class="seln"><button class="btn sm" data-act="edit" data-id="${esc(t.id)}">Edit</button><button class="btn sm" data-act="another" data-id="${esc(t.id)}" title="Add another trade on the same instrument and candle">+ Same combo</button><button class="btn sm dan" data-act="deltrade" data-id="${esc(t.id)}">Delete</button></div></div>
    ${C.patterns(t).length || accs || t.exitReason ? `<div class="trd">${accs}${tagChips(t)}${t.exitReason ? `<span class="chip">${esc(t.exitReason)}</span>` : ''}</div>` : ''}
    ${(t.images || []).length ? `<div class="imgs ro">${t.images.map((im, i) => `<figure class="thumb"><img src="${esc(imgSrc(im))}" alt="${esc(im.caption || 'Chart ' + (i + 1))}" loading="lazy" data-act="viewimg" data-id="${esc(t.id)}" data-i="${i}" tabindex="0">${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
    ${reviewDetails(t)}</div>`;
}
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
// URL for a stored file: inside Claude it's the artifact's own path; in your own cloud, a signed link fetched on demand.
const blobSrc = id => !id ? '' : BE ? (BE.blobUrl(id) || PIXEL) : '/_blob/' + encodeURIComponent(id);
addEventListener('tj:blobs', () => schedule());
const imgSrc = im => im._url || blobSrc(im.id);
function reviewDetails(t) {
  const F = [['Market bias', t.bias], ['Pre-trade analysis', t.preAnalysis], ['Bias reasoning', t.reasoning], ['Important price levels', t.levels],
    ['Planned levels', [t.entry !== null && t.entry !== undefined && t.entry !== '' ? 'Entry ' + t.entry : '', t.sl !== null && t.sl !== undefined && t.sl !== '' ? 'SL ' + t.sl : '', t.tp !== null && t.tp !== undefined && t.tp !== '' ? 'TP ' + t.tp : ''].filter(Boolean).join(' · ')],
    ['Post-trade observations', t.postNotes], ['Played out as analysed?', t.outcomeMatch], ['Analysis vs outcome', t.outcomeNotes], ['Personal reflection', t.reflection], ['Notes', t.notes]].filter(f => f[1]);
  if (!F.length) return '';
  return `<details class="rev"><summary>Analysis, review &amp; reflection</summary><dl>${F.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
}
function optList(arr, v, blank) {
  return (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + arr.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('') + (v && !arr.includes(v) ? `<option selected>${esc(v)}</option>` : '');
}
function yn(f, id, v, yes = 'Yes', no = 'No') {
  return `<div class="seg yn" role="radiogroup"><label><input type="radio" name="${f}-${id}" data-f="${f}" value="1"${v === true ? ' checked' : ''}><span>${yes}</span></label><label><input type="radio" name="${f}-${id}" data-f="${f}" value="0"${v === false ? ' checked' : ''}><span>${no}</span></label></div>`;
}
function editor(t) {
  const c = G.c, id = esc(t.id), st = t.setupValid === null || t.executed === null ? null : C.status({ ...t, setupValid: t.setupValid, executed: t.executed });
  const exec = t.executed === true, valid = t.setupValid === true, live = isLive(t);
  const g = C.gap({ ...t });
  const accRows = G.accounts.length ? G.accounts.map(ac => {
    const a = (t.alloc || []).find(x => x.acct === ac.id);
    return `<div class="arow"><label class="ck"><input type="checkbox" data-f="acct" data-a="${esc(ac.id)}"${a ? ' checked' : ''}><span>${esc(ac.name)}</span></label>
      <input type="text" inputmode="decimal" placeholder="$ P/L" data-f="pnl" data-a="${esc(ac.id)}" value="${esc(a ? a.pnl ?? '' : '')}" ${a ? '' : 'disabled'} aria-label="${esc(ac.name)} dollar P/L">
      <input type="text" inputmode="decimal" placeholder="Risk $/1R${N(ac.risk) !== null ? ' (' + N(ac.risk) + ')' : ''}" data-f="risk" data-a="${esc(ac.id)}" value="${esc(a ? a.risk ?? '' : '')}" ${a ? '' : 'disabled'} aria-label="${esc(ac.name)} risk per R"></div>`;
  }).join('') : '<p class="note">No accounts yet — add them in the Account Tracker to allocate trades.</p>';
  return `<div class="panel editor" data-id="${id}">
    <div class="edh"><strong>${t._new ? 'New entry' : 'Editing entry'} · ${esc(dayName(t.date))}</strong>${st ? stBadge(st) : '<span class="chip">Choose setup validity and execution</span>'}<span class="note">Trade gap: ${fR(g)}</span></div>
    <div class="egrid">
      <fieldset><legend>Trade identification</legend><div class="form">
        <label>Instrument<select data-f="instrument">${optList(c.instruments, t.instrument, 'Select…')}</select></label>
        <label>H4 candle<select data-f="candle">${optList(c.candles, t.candle, 'Select…')}</select></label>
        <label>Session (optional)<select data-f="session">${optList(c.sessions, t.session, '—')}</select></label>
        <div class="fl">Valid setup / opportunity?${yn('setupValid', t.id, t.setupValid)}</div>
      </div><div class="fl" style="margin-top:10px">Record type<div class="seg yn rt">${RTYPES.map(([k, l]) => `<label><input type="radio" name="rt-${id}" data-f="recordType" value="${k}"${rtype(t) === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div></fieldset>
      <fieldset ${valid ? '' : 'class="off"'}><legend>Model outcome</legend><div class="form">
        <label>Ideal model result (R)<input type="text" inputmode="decimal" data-f="modelR" value="${esc(t.modelR ?? '')}" placeholder="e.g. 2, -1, 0" ${valid ? '' : 'disabled'}></label>
        <label>Theoretical outcome<input type="text" data-f="modelOutcome" value="${esc(t.modelOutcome || '')}" placeholder="e.g. TP hit at 2R" ${valid ? '' : 'disabled'}></label>
        <div class="fl">Status<span class="stv">${st === 'taken' ? 'Taken' : st === 'missed' ? 'Missed' : st ? 'Not applicable' : '—'}</span></div>
      </div></fieldset>
      <fieldset><legend>My execution</legend><div class="form">
        <div class="fl">${live ? 'Executed?' : rtype(t) === 'backtest' ? 'Would you have taken it?' : 'Taken?'}${yn('executed', t.id, t.executed)}</div>
        <label>${live ? 'Actual result (R)' : rtype(t) === 'backtest' ? 'Result as you would have traded it (R)' : 'Result (R)'}<input type="text" inputmode="decimal" data-f="actualR" value="${esc(t.actualR ?? '')}" placeholder="e.g. 1.2" ${exec ? '' : 'disabled'}></label>
        <label>Exit reason<select data-f="exitReason" ${exec ? '' : 'disabled'}>${optList(c.exitReasons, t.exitReason, '—')}</select></label>
      </div>
      ${live ? `<div class="accs ${exec ? '' : 'off'}"><div class="fl" style="margin:10px 0 6px">Accounts that received this trade · actual $ P/L · risk per 1R (optional)</div>${accRows}
        ${G.accounts.length ? `<button class="btn sm" data-act="fillusd" ${exec ? '' : 'disabled'}>Fill blank $ from actual R × risk</button>` : ''}</div>` : `<p class="note" style="margin-top:10px">${esc(RTL[rtype(t)])} records are measured in R only. They never touch account balances or dollar P/L.</p>`}</fieldset>
      <fieldset><legend>Pre-trade analysis &amp; plan</legend><div class="form">
        <label>Market bias<select data-f="bias">${optList(['Bullish', 'Bearish', 'Neutral'], t.bias, '—')}</select></label>
        <label>Entry price<input type="text" inputmode="decimal" data-f="entry" value="${esc(t.entry ?? '')}"></label>
        <label>Stop loss<input type="text" inputmode="decimal" data-f="sl" value="${esc(t.sl ?? '')}"></label>
        <label>Take profit<input type="text" inputmode="decimal" data-f="tp" value="${esc(t.tp ?? '')}"></label></div>
        <label class="fl">Pre-trade analysis<textarea data-f="preAnalysis" rows="3" placeholder="What the chart showed before the candle">${esc(t.preAnalysis || '')}</textarea></label>
        <label class="fl">Bias reasoning<textarea data-f="reasoning" rows="2">${esc(t.reasoning || '')}</textarea></label>
        <label class="fl">Important price levels<textarea data-f="levels" rows="2" placeholder="e.g. PDH 21,450 · H4 FVG 21,380–21,395">${esc(t.levels || '')}</textarea></label></fieldset>
      <fieldset><legend>Charts &amp; screenshots</legend>
        <div class="imgs">${(t.images || []).map((im, i) => `<figure class="thumb"><img src="${esc(imgSrc(im))}" alt="${esc(im.caption || 'Chart ' + (i + 1))}" data-act="viewimg" data-id="${id}" data-i="${i}" tabindex="0"><input type="text" data-f="imgcap" data-i="${i}" value="${esc(im.caption || '')}" placeholder="Caption" aria-label="Caption for image ${i + 1}"><button type="button" class="btn sm dan" data-act="imgdel" data-id="${id}" data-i="${i}">Remove</button></figure>`).join('')}</div>
        ${ASSETS ? `<div class="seln"><label class="btn sm">Add images<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple data-f="imgfile" hidden></label><span class="note" id="up-${id}">or paste a screenshot (Ctrl/Cmd+V) while this entry is open</span></div>`
          : `<p class="note">${S.mode === 'cloud' || S.mode === 'own' ? 'Image uploads are not available in this view.' : 'Image attachments need private cloud storage, which isn\'t available in this view.'}</p>`}</fieldset>
      <fieldset><legend>Post-trade review</legend>
        <label class="fl">Post-trade observations<textarea data-f="postNotes" rows="3">${esc(t.postNotes || '')}</textarea></label>
        <div class="form"><label>Did the market play out as analysed?<select data-f="outcomeMatch">${optList(['Yes', 'Partly', 'No'], t.outcomeMatch, '—')}</select></label></div>
        <label class="fl">Original analysis vs actual outcome<textarea data-f="outcomeNotes" rows="2">${esc(t.outcomeNotes || '')}</textarea></label>
        <label class="fl">Other notes<textarea data-f="notes" rows="2">${esc(t.notes || '')}</textarea></label></fieldset>
      <fieldset><legend>Emotional state before execution</legend><div class="tags">${C.EMOTIONS.map(e => `<button type="button" class="tg emo ${(t.emotions || []).includes(e.k) ? 'on' : ''} ${e.good ? 'good' : ''}" data-f="emo" data-k="${e.k}" aria-pressed="${(t.emotions || []).includes(e.k)}">${esc(e.l)}</button>`).join('')}</div>
        ${(t.emotions || []).includes('other') ? `<label class="fl" style="margin-top:8px">Describe the other emotion<input type="text" data-f="emotionOther" value="${esc(t.emotionOther || '')}"></label>` : ''}</fieldset>
      <fieldset><legend>Execution struggles</legend><div class="tags">${C.STRUGGLES.map(e => `<button type="button" class="tg str ${(t.struggles || []).includes(e.k) ? 'on' : ''} ${e.good ? 'good' : ''}" data-f="str" data-k="${e.k}" aria-pressed="${(t.struggles || []).includes(e.k)}">${esc(e.l)}</button>`).join('')}</div>
        <label class="fl" style="margin-top:10px">Personal reflection<textarea data-f="reflection" rows="3" placeholder="What were you thinking and feeling, and what would you do differently?">${esc(t.reflection || '')}</textarea></label></fieldset>
    </div>
    <div class="edf"><span class="note err" id="err-${id}"></span><button class="btn" data-act="cancel" data-id="${id}">${t._new ? 'Discard' : 'Cancel'}</button><button class="btn pri" data-act="save" data-id="${id}">Save entry</button></div>
  </div>`;
}
function refreshEditor(id) {
  const el = document.querySelector(`.editor[data-id="${CSS.escape(id)}"]`), t = UI.drafts.get(id);
  if (!el || !t) return;
  const focusF = document.activeElement && document.activeElement.dataset ? [document.activeElement.dataset.f, document.activeElement.dataset.a, document.activeElement.dataset.k, document.activeElement.value] : null;
  buildCache();
  el.outerHTML = editor(t);
  if (focusF && focusF[0]) {
    const ne = document.querySelector(`.editor[data-id="${CSS.escape(id)}"]`);
    const sel = `[data-f="${focusF[0]}"]` + (focusF[1] ? `[data-a="${CSS.escape(focusF[1])}"]` : '') + (focusF[2] ? `[data-k="${focusF[2]}"]` : '') + (focusF[0] === 'setupValid' || focusF[0] === 'executed' || focusF[0] === 'recordType' ? `[value="${focusF[3]}"]` : '');
    const f = ne && ne.querySelector(sel); if (f) f.focus();
  }
  snapshotHot();
}
function validate(t) {
  const errs = [];
  if (!t.instrument) errs.push('choose an instrument');
  if (!t.candle) errs.push('choose an H4 candle');
  if (t.setupValid !== true && t.setupValid !== false) errs.push('say whether the setup was valid');
  if (t.executed !== true && t.executed !== false) errs.push('say whether you executed');
  const numF = [['modelR', 'model R'], ['actualR', 'actual R'], ['entry', 'entry'], ['sl', 'stop loss'], ['tp', 'take profit']];
  for (const [f, l] of numF) if (String(t[f] ?? '').trim() !== '' && N(t[f]) === null) errs.push(`${l} is not a number`);
  for (const a of t.alloc || []) {
    if (String(a.pnl ?? '').trim() !== '' && N(a.pnl) === null) errs.push('a $ P/L value is not a number');
    if (String(a.risk ?? '').trim() !== '' && N(a.risk) === null) errs.push('a risk value is not a number');
  }
  return errs;
}
function finalize(t) {
  const now = Date.now();
  const emotions = (t.emotions || []).filter(k => C.PAT['e:' + k]), struggles = (t.struggles || []).filter(k => C.PAT['s:' + k]);
  return {
    id: t.id, date: t.date, recordType: RTL[t.recordType] ? t.recordType : 'live', instrument: t.instrument, candle: t.candle, session: t.session || '',
    setupValid: t.setupValid, modelR: t.setupValid ? N(t.modelR) : null, modelOutcome: t.setupValid ? (t.modelOutcome || '') : '',
    executed: t.executed, actualR: t.executed ? N(t.actualR) : null,
    entry: N(t.entry), sl: N(t.sl), tp: N(t.tp), exitReason: t.executed ? (t.exitReason || '') : '',
    alloc: t.executed && (!t.recordType || t.recordType === 'live') ? (t.alloc || []).map(a => ({ acct: a.acct, pnl: N(a.pnl), risk: N(a.risk) })) : [],
    emotions, emotionOther: emotions.includes('other') ? String(t.emotionOther || '').trim() : '', struggles, reflection: t.reflection || '',
    bias: t.bias || '', preAnalysis: t.preAnalysis || '', reasoning: t.reasoning || '', levels: t.levels || '',
    postNotes: t.postNotes || '', outcomeMatch: t.outcomeMatch || '', outcomeNotes: t.outcomeNotes || '',
    images: (t.images || []).filter(im => im && im.id).map(im => ({ id: im.id, caption: im.caption || '', name: im.name || '' })),
    notes: t.notes || '', createdAt: t.createdAt || now, updatedAt: now
  };
}
async function saveDraft(id, silentDup) {
  const t = UI.drafts.get(id); if (!t) return false;
  const errs = validate(t), el = document.getElementById('err-' + id);
  if (errs.length) { if (el) el.textContent = 'To save: ' + errs.join('; ') + '.'; else toast('Entry not saved: ' + errs.join('; '), true); return false; }
  if (t._new && !t._dupOk && !silentDup) {
    const dup = [...S.trades.values()].find(x => x.date === t.date && x.instrument === t.instrument && x.candle === t.candle && rtype(x) === rtype(t));
    if (dup && !(await ask('Possible duplicate', `You already logged ${esc(t.instrument)} at ${esc(t.candle)} on ${esc(longDate(t.date))}. Save this as an additional, separate trade?`, 'Add as another trade'))) return false;
  }
  const o = finalize(t);
  UI.drafts.delete(id);
  try { await put('trades', o); toast(o.recordType === UI.ds ? 'Entry saved' : `Saved as ${RTL[o.recordType].toLowerCase()} — switch the record type at the top to see it`); dropAssets(t._removed); return true; }
  catch { UI.drafts.set(id, t); schedule(); return false; }
}

/* ================= REPORT CORE (weekly / monthly / yearly) ================= */
function periodAccounts(a, b) {
  if (!G.accounts.length) return '<p class="muted">No accounts set up.</p>';
  const ts = G.live.filter(t => t.date >= a && t.date <= b);
  const rows = G.accounts.map(ac => {
    const startBal = C.accountState(ac, G.live, C.addDays(a, -1)).balance;
    const endBal = C.accountState(ac, G.live, b).balance;
    const d = C.dollars(ts, ac.id), mine = ts.filter(t => C.allocFor(t, ac.id)), s = C.stats(mine);
    return { ac, startBal, endBal, d, s, chg: endBal - startBal };
  });
  const tot = rows.reduce((m, r) => m + r.d.sum, 0);
  return `<div class="scroll"><table><thead><tr><th>Account</th><th>Trades</th><th>Net R</th><th>Win rate</th><th>Trade $ P/L</th><th>Balance change</th><th>% change</th><th>Ending balance</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.ac.name)}</td><td>${r.s.n}</td><td class="${tone(r.s.actualR)}">${fR(r.s.actualR)}</td><td>${fP(r.s.winRate)}</td><td class="${tone(r.d.sum)}">${fUsd(r.d.sum)}${r.d.missing ? ` <span class="warn" title="allocations without a $ value">(${r.d.missing} blank)</span>` : ''}</td><td class="${tone(r.chg)}">${fUsd(r.chg)}</td><td class="${tone(r.chg)}">${fP(r.startBal ? r.chg / r.startBal * 100 : null, 2)}</td><td>${fBal(r.endBal)}</td></tr>`).join('')}
    <tr><td><strong>Combined</strong></td><td colspan="3" class="note">Model statistics are counted once per trade, not per account</td><td class="${tone(tot)}"><strong>${fUsd(tot)}</strong></td><td colspan="3"></td></tr></tbody></table></div>
    ${UI.ds !== 'live' ? `<p class="note warn">Account figures always come from live trades only. ${esc(RTL[UI.ds])} records never touch balances or dollar P/L.</p>` : ''}<p class="note">Balance change also includes any manual balance updates you entered in this period. % change is measured against the balance at the start of the period.</p>`;
}
function rankLine(ts, key, keys) {
  const r = C.rankGroups(ts, t => t[key], keys);
  return { best: r.best ? `${esc(r.best.key)} <span class="${tone(r.best.s.actualR)}">${fR(r.best.s.actualR)}</span>` : '—', worst: r.worst ? `${esc(r.worst.key)} <span class="${tone(r.worst.s.actualR)}">${fR(r.worst.s.actualR)}</span>` : '—', r };
}
function coreMetrics(ts, s) {
  const ins = rankLine(ts, 'instrument', G.c.instruments), cd = rankLine(ts, 'candle', G.c.candles);
  return `<div class="kpis">
    ${kpi('Model-generated R', `<span class="${tone(s.modelR)}">${fR(s.modelR)}</span>`)}
    ${kpi('Actual captured R', `<span class="${tone(s.actualR)}">${fR(s.actualR)}</span>`)}
    ${kpi('Execution gap', fR(s.gapR), 'Model R − actual R')}
    ${kpi('Valid opportunities', s.valid, `${s.invalid} logged without a valid setup`)}
    ${kpi('Executed trades', s.executed, `${s.offModel} off-model`)}
    ${kpi('Winning / losing', `<span class="pos">${s.wins}</span> / <span class="neg">${s.losses}</span>`, `${s.be} breakeven`)}
    ${kpi('Missed trades', `<span class="${s.missed ? 'warn' : ''}">${s.missed}</span>`, `${s.skipped} skipped deliberately`)}
    ${kpi('Win rate (actual)', fP(s.winRate), `Model win rate ${fP(s.modelWinRate)}`)}
    ${kpi('Profit factor', fPF(s.profitFactor))}
    ${kpi('Average R per trade', fR(s.avgR), `Model avg ${fR(s.modelAvgR)}`)}
    ${kpi('Execution efficiency', fP(s.efficiency), 'Comparative metric, uncapped')}
    ${kpi('Best / worst instrument', ins.best, 'Worst: ' + ins.worst)}
    ${kpi('Best / worst candle time', cd.best, 'Worst: ' + cd.worst)}
  </div>${missingNote(s)}`;
}
function psychReport(s) {
  const top = s.topMistake, c = s.tagCount;
  return `<div class="kpis">
    ${kpi('Most frequent negative pattern', top ? esc(C.PAT[top].l) : '—', top ? `${c[top]} record${c[top] > 1 ? 's' : ''}` : 'None recorded')}
    ${kpi('Hesitation incidents', c['s:hesitated'] + c['s:latefear'], `${c['s:hesitated']} hesitated · ${c['s:latefear']} late from fear · emotion recorded ${c['e:hesitation']}×`)}
    ${kpi('FOMO incidents', c['e:fomo'], `${c['s:impulsive']} impulsive entries`)}
    ${kpi('Premature exits', c['s:early'] + c['s:premature'], `${c['s:early']} early · ${c['s:premature']} winners closed early`)}
    ${kpi('Rule violations', s.violationTrades, 'Executed trades with a rule-break struggle')}
    ${kpi('Rule adherence', fP(s.ruleAdherence))}
    ${kpi('Risk-management consistency', fP(s.riskConsistency), 'Executed trades without a risk error')}
    ${kpi('Perfectly executed setups', `<span class="pos">${s.perfect}</span>`)}
  </div>`;
}
const VERD = { supported: '<span class="chip w">Seen in your data</span>', not: '<span class="chip g">Not seen in your data</span>', insufficient: '<span class="chip">Not enough records</span>' };
const pc = v => v === null || v === undefined ? '—' : Math.round(v * 100) + '%';
function assocTable(title, rows, groupN, what) {
  if (!groupN) return `<div><h3 class="h3">${title}</h3><p class="note">No ${what} in this period.</p></div>`;
  if (!rows.length) return `<div><h3 class="h3">${title}</h3><p class="note">${groupN} ${what}, with no emotion recorded on them.</p></div>`;
  return `<div><h3 class="h3">${title}</h3><table><thead><tr><th>Emotion</th><th>Recorded on</th><th>Rate</th><th>Elsewhere</th></tr></thead><tbody>${rows.slice(0, 5).map(r => `<tr><td>${esc(C.PAT[r.k].l)}</td><td>${r.c} of ${r.of}</td><td>${pc(r.rate)}</td><td class="mut">${pc(r.restRate)}</td></tr>`).join('')}</tbody></table></div>`;
}
// Full psychological analysis for a period (weekly / monthly / dashboard)
function psychBlock(ts, s, label) {
  const P = C.psych(ts, G.c.candles);
  if (!P.n) return '<p class="muted">Nothing logged for this period.</p>';
  const ck = id => P.checks.find(c => c.id === id);
  const checkRow = (q, c, detail) => `<tr><td style="white-space:normal">${q}<div class="note">${detail}</div></td><td>${VERD[c.verdict]}</td></tr>`;
  const cDet = c => c.n ? `${c.a} of ${c.n} with it (${pc(c.ra)}) · ${c.b} of ${c.nb} without (${pc(c.rb)})` : 'Not recorded';
  const al = P.afterLoss, rk = P.risk;
  const emo = P.emoFreq.slice(0, 6);
  return `${psychReport(s)}
  <div class="grid g2 sec">
    <div class="panel"><h3 class="h3">What your records show</h3>${P.conclusions.length ? `<ul class="concl">${P.conclusions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">No pattern stands out in this period\'s records yet.</p>'}
      <p class="note">These describe what was recorded together. They don't prove one thing caused another.</p></div>
    <div class="panel"><h3 class="h3">Most frequently experienced emotions</h3>${emo.length ? `<div class="wide">${duo(emo.map(k => [esc(C.PAT[k].l), P.freq[k], v => v + '×'])).replace(/var\(--pos\)/g, 'var(--acc)')}</div>` : '<p class="muted">No emotions recorded.</p>'}</div>
  </div>
  <div class="panel sec"><div class="grid g3">${assocTable('Emotions on missed setups', P.assocMissed, P.missedN, 'missed setups')}${assocTable('Emotions on losing trades', P.assocLosing, P.losingN, 'losing trades')}${assocTable('Emotions on premature exits', P.assocPrem, P.premN, 'premature exits')}</div>
    <p class="note">“Elsewhere” is how often the same emotion was recorded outside that group, so you can see whether it is unusually common there.</p></div>
  <div class="grid g2 sec">
    <div class="panel"><h3 class="h3">Pattern checks</h3><table><tbody>
      ${checkRow('Is fear leading to reduced risk or hesitation?', ck('fear'), cDet(ck('fear')) + ' reduced risk, hesitated, entered late or skipped')}
      ${checkRow('Is overconfidence leading to unnecessary risk?', ck('overconf'), cDet(ck('overconf')) + ' increased risk')}
      ${checkRow('Is FOMO leading to impulsive entries?', ck('fomo'), cDet(ck('fomo')) + ' impulsive')}
      ${checkRow('Is frustration leading to revenge trading?', ck('frustration'), cDet(ck('frustration')) + ' revenge mindset or bigger risk after a loss')}
      ${checkRow('Is poor risk management affecting profitability?', rk, rk.n ? `${rk.n} trades with a risk error averaged ${fR(rk.avgR)} · ${rk.goodN} without averaged ${fR(rk.goodAvg)}` : 'No risk errors recorded')}
      ${checkRow('Does execution slip after consecutive losses?', al, al.n ? `After 2+ losses: ${pc(al.exec)} of ${al.n} valid setups taken · otherwise ${pc(al.base)} of ${al.nBase}` : 'No valid setups followed two consecutive losses')}
    </tbody></table><p class="note">“Seen” needs at least two records and a rate at least 20 points higher than without the emotion.</p></div>
    <div class="panel"><h3 class="h3">Which patterns cost the most R</h3>${P.costs.length ? `<table><thead><tr><th>Pattern</th><th>Records</th><th>Missed</th><th>Losses</th><th>R not captured</th></tr></thead><tbody>${P.costs.slice(0, 8).map(c => `<tr><td style="white-space:normal">${esc(C.PAT[c.k].l)}</td><td>${c.n}</td><td>${c.missed}</td><td>${c.losses}</td><td class="${c.gap > 0 ? 'warn' : ''}">${fR(c.gap)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No negative patterns recorded.</p>'}</div>
  </div>
  <div class="panel sec assess"><p><b>${label} assessment.</b> ${weaknessText(P)}</p></div>`;
}
const ADVICE = {
  'e:fear': 'keep risk fixed and take every valid setup from a pre-written checklist; fear of losing is the cue to follow the plan, not to change it',
  'e:fomo': 'enter only on a confirmed valid setup at the model level; if price has left without you, let the trade go',
  'e:hesitation': 'decide entry, stop and target before the H4 candle opens so the trigger needs no new decision',
  'e:lowconf': 'review your model statistics before the session so confidence comes from the sample, not the last trade',
  'e:overconf': 'keep size and selection unchanged after wins',
  'e:frustration': 'stop for the session after a frustrating loss and review it before the next candle',
  'e:impatience': 'wait for the full model trigger; use alerts rather than watching price',
  'e:revenge': 'set a daily loss limit and stop as soon as it is hit',
  'e:anxiety': 'cut screen time between candles and rely on alerts and pre-placed orders',
  's:hesitated': 'decide entry, stop and target before the H4 candle opens and place the order as soon as the setup confirms',
  's:latefear': 'pre-place orders or alerts at the model entry instead of reacting after the trigger',
  's:impulsive': 'require the setup checklist before every entry',
  's:riskup': 'fix risk per trade for each account before the session and don\'t change it intraday',
  's:riskafterloss': 'keep risk fixed after a loss; never size up to recover',
  's:riskdown': 'keep risk at the planned amount on valid setups; reduce it only by a written rule',
  's:movedsl': 'leave the stop where the model puts it unless a written rule says otherwise',
  's:early': 'let trades reach the model exit unless a predefined exit rule fires',
  's:premature': 'hold winners to the model target; move to breakeven only by rule',
  's:heldloser': 'honour the planned stop; never widen or remove it',
  's:skip': 'write down the reason for every skip and check it against your rules',
  's:broke': 'write down which rule broke and add a hard check for it before entry'
};
function weaknessText(P) {
  const w = P.weakness;
  if (!w) return 'No negative emotions or execution struggles were recorded in this period.';
  const l = esc(C.PAT[w.k].l);
  const cost = w.gap > 0 ? `${w.n} record${w.n > 1 ? 's' : ''} carrying ${fR(w.gap)} of model R you didn't capture${w.missed ? `, including ${w.missed} missed setup${w.missed > 1 ? 's' : ''}` : ''}` : `recorded ${w.n} time${w.n > 1 ? 's' : ''}, with no measurable R cost`;
  return `Biggest psychological weakness: <b>${l}</b> — ${cost}. Work on this: ${esc(ADVICE[w.k] || 'review these entries')}.${w.n < 2 ? ' <span class="note">(Single record — treat as an early signal.)</span>' : ''}`;
}
function assessment(s) {
  const out = [];
  if (!s.n) return '<div class="assess"><p class="muted">Nothing logged for this period.</p></div>';
  out.push(`The model generated <b>${fR(s.modelR)}</b> across ${s.valid} valid setup${s.valid === 1 ? '' : 's'}; you captured <b class="${tone(s.actualR)}">${fR(s.actualR)}</b> on ${s.executed} executed trade${s.executed === 1 ? '' : 's'}${fin(s.efficiency) ? `, an execution efficiency of <b>${fP(s.efficiency)}</b>` : ''}.`);
  if (s.missed) out.push(`${s.missed} valid setup${s.missed > 1 ? 's were' : ' was'} not executed, worth <b>${fR(s.missedR)}</b> of model R net.`);
  if (s.offModel) out.push(`${s.offModel} trade${s.offModel > 1 ? 's were' : ' was'} taken without a valid setup.`);
  if (s.topLeak) out.push(`Biggest execution leak: <b>${esc(C.PAT[s.topLeak].l)}</b> — ${s.tagCount[s.topLeak]} incident${s.tagCount[s.topLeak] > 1 ? 's' : ''} carrying <b>${fR(s.tagGap[s.topLeak])}</b> of unrealised model R. Focus: ${esc(ADVICE[s.topLeak] || 'review these entries')}.`);
  else if (s.gapR > 0) out.push(`The gap of ${fR(s.gapR)} is not explained by any recorded emotion or struggle — record them on the affected entries to see the cause.`);
  else if (s.n) out.push('Execution matched or beat the model in this period.');
  if (s.modelMissing || s.actualMissing) out.push('<span class="warn">Some R values are missing; the figures above exclude them.</span>');
  return `<div class="assess">${out.map(p => `<p>${p}</p>`).join('')}</div>`;
}

/* ================= WEEKLY ================= */
function vWeekly() {
  const w = UI.week, e = C.addDays(w, 6), ts = inRange(w, e), s = C.stats(ts);
  const done = e < today();
  after(() => dailyBars('wkD', C.range(w, e), ts, d => dayName(d).slice(0, 3)));
  return `<div class="hd"><h2>Weekly report</h2>${weekNav('ww', w)}<div class="sub">${esc(longDate(w))} – ${esc(longDate(e))} · ${done ? 'Week complete' : w > today() ? 'Upcoming week' : 'Week in progress — figures update as you log'}</div></div>
    ${coreMetrics(ts, s)}
    <div class="grid g2 sec"><div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Daily results</h2><div class="ch sm"><canvas id="wkD"></canvas></div></div>
    <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Objective assessment</h2>${assessment(s)}</div></div>
    <div class="sec"><h2>Psychology report</h2>${psychBlock(ts, s, 'Weekly psychological')}</div>
    <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Accounts this week</h2>${periodAccounts(w, e)}</div>`;
}
function dailyBars(id, dates, ts, lab) {
  const byD = C.groupBy(ts, t => t.date);
  const M = dates.map(d => byD.has(d) ? C.stats(byD.get(d)).modelR : null), A = dates.map(d => byD.has(d) ? C.stats(byD.get(d)).actualR : null);
  chart(id, barCfg(dates.map(lab || shortDate), [{ label: 'Model R', data: M, backgroundColor: MF() }, { label: 'Actual R', data: A, backgroundColor: signColors(A) }]));
}

/* ================= MONTHLY ================= */
function vMonthly() {
  const m = UI.month, [a, b] = monthRange(m), ts = inRange(a, b), s = C.stats(ts), sq = C.sequence(ts, G.c.candles);
  const lastD = ts.reduce((x, t) => t.date > x ? t.date : x, a);
  const endD = today() >= a && today() <= b ? (today() > lastD ? today() : lastD) : (today() > b ? b : lastD);
  const curveDates = C.range(a, endD < a ? a : endD);
  const accDD = G.accounts.map(ac => ({ ac, c: C.accountCurve(ac, G.live, [C.addDays(a, -1), ...curveDates]) }));
  let h = `<div class="hd"><h2>Monthly report</h2>${ymNav(m, 'mm')}<div class="sub">${MONTHS[m - 1]} ${YEAR} · ${b < today() ? 'Month complete' : a > today() ? 'Upcoming month' : 'Month in progress'}</div></div>
    ${coreMetrics(ts, s)}
    <div class="kpis sec">${kpi('Max winning streak', sq.maxWinStreak)}${kpi('Max losing streak', sq.maxLossStreak)}${kpi('Max drawdown (R)', sq.maxDrawdownR ? '−' + sq.maxDrawdownR.toFixed(2) + 'R' : '0R', 'Peak-to-trough of cumulative actual R')}
      ${accDD.map(x => kpi(`Max drawdown · ${esc(x.ac.name)}`, x.c.maxDD ? '−' + fBal(x.c.maxDD) : '$0.00', 'End-of-day balance')).join('')}</div>
    <div class="grid g2 sec">
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Account equity curves</h2><div class="ch"><canvas id="mEq"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Cumulative R — model vs actual</h2><div class="ch"><canvas id="mCum"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Daily model vs actual R</h2><div class="ch"><canvas id="mDay"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Daily performance heatmap</h2>${heatmap(m)}</div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Instrument comparison</h2><div class="ch sm"><canvas id="mIns"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Candle-time comparison</h2><div class="ch sm"><canvas id="mCan"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Psychology breakdown (records)</h2><div class="ch sm"><canvas id="mPsy"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Execution efficiency trend (cumulative)</h2><div class="ch sm"><canvas id="mEff"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Win/loss distribution (actual R)</h2><div class="ch sm"><canvas id="mDist"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Objective assessment</h2>${assessment(s)}</div>
    </div>
    <div class="sec"><h2>Psychology report</h2>${psychBlock(ts, s, 'Monthly psychological')}</div>
    <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Monthly account summary</h2>${periodAccounts(a, b)}</div>`;
  after(() => {
    chart('mEq', lineCfg(['Start', ...curveDates.map(shortDate)], accDD.map((x, i) => ({ label: x.ac.name, data: x.c.pts.map(p => p.balance), borderColor: ACOL[i % ACOL.length] })), { ticks: { callback: v => '$' + Number(v).toLocaleString() } }));
    cumChart('mCum', a, b, ts);
    dailyBars('mDay', C.range(a, b), ts, d => String(C.parse(d).d));
    compareBars('mIns', ts, 'instrument', G.c.instruments);
    compareBars('mCan', ts, 'candle', G.c.candles);
    const ks = C.PATTERNS.map(p => p.k).filter(k => s.tagCount[k] > 0);
    chart('mPsy', barCfg(ks.map(k => C.PAT[k].l), [{ label: 'Records', data: ks.map(k => s.tagCount[k]), backgroundColor: ks.map(k => C.PAT[k].good ? COL.pos : C.PAT[k].kind === 'emotion' ? COL.emo : COL.warn) }], { h: true, yfmt: { ticks: { precision: 0 } } }));
    const byD = C.groupBy(ts, t => t.date); let cm = 0, ca = 0;
    const eff = curveDates.map(d => { const x = C.stats(byD.get(d) || []); cm += x.modelR; ca += x.actualR; return cm !== 0 ? +(ca / cm * 100).toFixed(1) : null; });
    chart('mEff', lineCfg(curveDates.map(shortDate), [{ label: 'Efficiency %', data: eff, borderColor: COL.acc }], { ticks: { callback: v => v + '%' } }));
    const BL = ['≤ −2', '−2 to −1', '−1 to 0', '0 (BE)', '0 to 1', '1 to 2', '2 to 3', '≥ 3'];
    const bk = v => v === 0 ? 3 : v < 0 ? (v <= -2 ? 0 : v <= -1 ? 1 : 2) : (v < 1 ? 4 : v < 2 ? 5 : v < 3 ? 6 : 7);
    const cnt = BL.map(() => 0); ts.filter(t => t.executed && N(t.actualR) !== null).forEach(t => cnt[bk(N(t.actualR))]++);
    chart('mDist', barCfg(BL, [{ label: 'Trades', data: cnt, backgroundColor: BL.map((_, i) => i < 3 ? COL.neg : i === 3 ? COL.mut : COL.pos) }], { yfmt: { ticks: { precision: 0 } } }));
  });
  return h;
}
function compareBars(id, ts, key, keys) {
  const g = C.groupBy(ts, t => t[key]);
  const st = keys.map(k => C.stats(g.get(k) || []));
  chart(id, barCfg(keys, [{ label: 'Model R', data: st.map(x => x.modelR), backgroundColor: MF() }, { label: 'Actual R', data: st.map(x => x.actualR), backgroundColor: signColors(st.map(x => x.actualR)) }]));
}
function heatmap(m) {
  const [a] = monthRange(m), lead = (C.dow(a) + 6) % 7;
  const vals = []; for (let d = 1; d <= C.daysInMonth(YEAR, m); d++) { const di = dayInfo(C.ymd(YEAR, m, d)); if (di.s.actualCount) vals.push(Math.abs(di.s.actualR)); }
  const max = Math.max(1, ...vals);
  let cells = '<span></span>'.repeat(lead);
  for (let d = 1; d <= C.daysInMonth(YEAR, m); d++) {
    const ds = C.ymd(YEAR, m, d), di = dayInfo(ds), v = di.s.actualR;
    let bg = 'var(--p2)', label = '';
    if (di.state === 'traded' && di.s.actualCount) { const al = .25 + .75 * Math.abs(v) / max; bg = v > 0 ? `rgba(47,191,127,${al})` : v < 0 ? `rgba(229,85,95,${al})` : 'var(--flat)'; label = fR(v, 1); }
    else if (di.state === 'traded') { bg = 'var(--flat)'; label = '0 exec'; }
    else if (di.state === 'none') { bg = 'color-mix(in srgb,var(--acc) 7%,var(--p2))'; label = '—'; }
    cells += `<button class="hm" style="background:${bg}" data-act="goday" data-d="${ds}" title="${esc(longDate(ds))}"><span>${d}</span><b>${label}</b></button>`;
  }
  return `<div class="hmw">${MON1.map(x => `<span class="note">${x[0]}</span>`).join('')}${cells}</div>`;
}

/* ================= MODEL ANALYTICS ================= */
function vModel() {
  const c = G.c, p = UI.maPeriod;
  const [a, b] = p ? monthRange(p) : [Y0, Y1];
  let ts = inRange(a, b);
  if (UI.maInst.size) ts = ts.filter(t => UI.maInst.has(t.instrument));
  if (UI.maCand.size) ts = ts.filter(t => UI.maCand.has(t.candle));
  const s = C.stats(ts);
  const cost = pred => { const sub = ts.filter(pred); let g = 0, miss = 0; sub.forEach(t => { const x = C.gap(t); if (x === null) miss++; else g += x; }); return { g, n: sub.length, miss }; };
  const has = (...ks) => t => C.patterns(t).some(k => ks.includes(k));
  const Q = [
    ['How much R did the model generate?', fR(s.modelR), `${s.modelCount} valid setups with a model R`, null],
    ['How much R did I actually capture?', fR(s.actualR), `${s.actualCount} executed trades with an actual R`, null],
    ['How much potential R did I leave behind?', fR(s.gapR), 'Model R − actual R, all trades', 'all'],
    ['How much did missed trades cost me?', fR(cost(t => C.status(t) === 'missed').g), `${s.missed} valid setups not executed (net of missed losers)`, 'missed'],
    ['How much did hesitation cost me?', fR(cost(has('s:hesitated', 's:latefear', 'e:hesitation')).g), `${cost(has('s:hesitated', 's:latefear', 'e:hesitation')).n} entries with hesitation or a late entry from fear`, 'hesitation'],
    ['How much did early exits cost me?', fR(cost(has('s:early', 's:premature')).g), `${cost(has('s:early', 's:premature')).n} trades exited prematurely or winners closed early`, 'early'],
    ['How much did FOMO and impulsive execution cost me?', fR(cost(has('e:fomo', 's:impulsive')).g), `${cost(has('e:fomo', 's:impulsive')).n} entries with FOMO or an impulsive entry`, 'fomo'],
    ['How much did rule violations affect my results?', fR(cost(has(...C.RULE_BREAKS)).g), `${cost(has(...C.RULE_BREAKS)).n} entries with a rule-breaking struggle`, 'broke']
  ];
  UI._drill = { all: ts, missed: ts.filter(t => C.status(t) === 'missed'), hesitation: ts.filter(has('s:hesitated', 's:latefear', 'e:hesitation')), early: ts.filter(has('s:early', 's:premature')), fomo: ts.filter(has('e:fomo', 's:impulsive')), broke: ts.filter(has(...C.RULE_BREAKS)) };
  const dg = C.dollarGap(ts, G.accounts);
  let h = `<div class="hd"><h2>Model vs my execution</h2><div class="seln"><select data-act="ma-period" aria-label="Period"><option value="0">Full year ${YEAR}</option>${MONTHS.map((n, i) => `<option value="${i + 1}"${p === i + 1 ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="sub">Filter: ${c.instruments.map(i => `<button class="tg ${UI.maInst.has(i) ? 'on' : ''}" data-act="ma-i" data-v="${esc(i)}">${esc(i)}</button>`).join('')} ${c.candles.map(k => `<button class="tg ${UI.maCand.has(k) ? 'on' : ''}" data-act="ma-c" data-v="${esc(k)}">${esc(k)}</button>`).join('')} ${UI.maInst.size || UI.maCand.size ? '<button class="btn sm ghost" data-act="ma-clear">Clear filters</button>' : '<span class="note">No filter — all instruments and candle times</span>'}</div></div>
    <div class="grid g2"><div class="panel"><table><tbody>${Q.map(([q, v, sub, k]) => `<tr ${k ? `class="click" data-act="drill" data-k="${k}" title="Show the trades behind this figure"` : ''}><td style="white-space:normal">${q}<div class="note">${sub}</div></td><td style="font-size:16px;font-weight:600">${v}</td></tr>`).join('')}</tbody></table>
      <p class="note">Cost = model R − actual R on the entries concerned, so a missed losing setup reduces the cost. It measures what was recorded together, not proof of cause. Click a row to see the underlying trades.</p></div>
    <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Execution gap in dollars, per account</h2>
      ${UI.ds !== 'live' ? `<p class="muted">Dollar figures apply to live trades only. ${esc(RTL[UI.ds])} records are measured in R.</p>` : G.accounts.length ? `<table><thead><tr><th>Account</th><th>Gap on executed trades</th><th>Missed setups (estimate)</th></tr></thead><tbody>${G.accounts.map(ac => `<tr><td>${esc(ac.name)}</td><td>${fUsd(dg[ac.id].actual)}</td><td>${ac.status === 'Active' && N(ac.risk) !== null ? fUsd(dg[ac.id].estMissed) : '<span class="note">needs default risk</span>'}</td></tr>`).join('')}</tbody></table>
      <p class="note">Uses each allocation's own risk per 1R (or the account's default risk), never one dollar value for all accounts. Missed setups were not placed on any account, so their dollar figure is an estimate at each active account's default risk.${Object.values(dg).some(x => x.noRisk) ? ' <span class="warn">Some trades have no risk value and are left out.</span>' : ''}</p>` : '<p class="muted">Add accounts to see dollar figures.</p>'}
      <div class="kpis" style="margin-top:12px">${kpi('Execution efficiency', fP(s.efficiency), 'Actual ÷ model R × 100. Comparative, not a win rate; can exceed 100% or go negative.')}${kpi('Model win rate', fP(s.modelWinRate))}${kpi('Actual win rate', fP(s.winRate))}</div></div></div>
    ${missingNote(s)}`;
  // Monthly table
  const mrows = MONTHS.map((n, i) => { let x = inRange(...monthRange(i + 1)); if (UI.maInst.size) x = x.filter(t => UI.maInst.has(t.instrument)); if (UI.maCand.size) x = x.filter(t => UI.maCand.has(t.candle)); return { n, s: C.stats(x) }; });
  h += `<div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Month by month</h2><div class="ch sm"><canvas id="maM"></canvas></div>
    <div class="scroll" style="margin-top:10px"><table><thead><tr><th>Month</th><th>Model net R</th><th>Actual net R</th><th>Gap</th><th>Model WR</th><th>Actual WR</th><th>Valid</th><th>Executed</th><th>Missed</th><th>Efficiency</th></tr></thead><tbody>
    ${mrows.map(({ n, s: x }) => `<tr><td>${n}</td><td class="${tone(x.modelR)}">${x.modelCount ? fR(x.modelR) : '—'}</td><td class="${tone(x.actualR)}">${x.actualCount ? fR(x.actualR) : '—'}</td><td>${x.n ? fR(x.gapR) : '—'}</td><td>${fP(x.modelWinRate)}</td><td>${fP(x.winRate)}</td><td>${x.valid}</td><td>${x.executed}</td><td>${x.missed}</td><td>${fP(x.efficiency)}</td></tr>`).join('')}</tbody></table></div></div>`;
  // Instrument & candle
  const grp = (key, keys, title) => {
    const r = C.rankGroups(ts, t => t[key], keys);
    return `<div class="panel"><h2 style="font-size:14px;margin-bottom:8px">${title}</h2><div class="scroll"><table><thead><tr><th>${key === 'instrument' ? 'Instrument' : 'Candle'}</th><th>Trades</th><th>Model WR</th><th>Actual WR</th><th>Model R</th><th>Actual R</th><th>Avg R</th><th>Missed</th><th>Efficiency</th></tr></thead><tbody>
      ${r.rows.map(({ key: k, s: x }) => `<tr class="click" data-act="drillg" data-g="${key}" data-v="${esc(k)}"><td>${esc(k)}</td><td>${x.n}</td><td>${fP(x.modelWinRate)}</td><td>${fP(x.winRate)}</td><td class="${tone(x.modelR)}">${fR(x.modelR)}</td><td class="${tone(x.actualR)}">${fR(x.actualR)}</td><td>${fR(x.avgR)}</td><td>${x.missed}</td><td>${fP(x.efficiency)}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">Best by actual R: <b>${r.best ? esc(r.best.key) : '—'}</b> · best by model R: <b>${r.bestModel ? esc(r.bestModel.key) : '—'}</b></p></div>`;
  };
  h += `<div class="grid g2 sec">${grp('instrument', c.instruments, 'Instruments')}${grp('candle', c.candles, 'H4 candle times')}</div>`;
  // Matrix
  h += `<div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Instrument × candle — actual R (model R)</h2><div class="scroll"><table class="mx"><thead><tr><th></th>${c.candles.map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>
    ${c.instruments.map(i => `<tr><td><strong>${esc(i)}</strong></td>${c.candles.map(k => { const x = C.stats(ts.filter(t => t.instrument === i && t.candle === k)); return `<td>${x.n ? `<b class="${tone(x.actualR)}">${fR(x.actualR)}</b> <span class="mut">(${fR(x.modelR)})</span><div class="note">${x.valid} valid · ${x.executed} exec · eff ${fP(x.efficiency, 0)}</div>` : '<span class="mut">—</span>'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  after(() => chart('maM', barCfg(MONTHS.map(n => n.slice(0, 3)), [{ label: 'Model R', data: mrows.map(x => x.s.modelR), backgroundColor: MF() }, { label: 'Actual R', data: mrows.map(x => x.s.actualR), backgroundColor: signColors(mrows.map(x => x.s.actualR)) }])));
  return h;
}
function drillDlg(title, ts) {
  const rows = C.sortTrades(ts, G.c.candles);
  openDlg(title, rows.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Trade</th><th>Status</th><th>Model</th><th>Actual</th><th>Gap</th><th>Tags</th></tr></thead><tbody>
    ${rows.map(t => `<tr class="click" data-act="goday" data-d="${t.date}"><td>${esc(shortDate(t.date))}</td><td>${esc(t.instrument)} ${esc(t.candle)}</td><td>${stBadge(C.status(t))}</td><td>${t.setupValid === true ? fR(C.modelR(t)) : 'n/a'}</td><td>${t.executed ? fR(C.actualR(t)) : '—'}</td><td>${fR(C.gap(t))}</td><td style="white-space:normal">${tagChips(t)}</td></tr>`).join('')}</tbody></table></div><p class="note">Click a row to open that day.</p>` : '<p class="muted">No trades.</p>');
}

/* ================= ACCOUNTS ================= */
const PRESET = [
  { name: 'FundingPips', challenge: '2-Step Flex', size: 100000, phase: 'p1', targets: { p1: 10, p2: 8, funded: null }, snapshots: [] },
  { name: 'FTMO', challenge: '2-Step', size: 100000, phase: 'p1', targets: { p1: 10, p2: 5, funded: null }, snapshots: [{ date: '2026-12-31', balance: 99000, equity: null, note: 'Opening balance from setup (−1%)' }] },
  { name: 'FundedNext A', challenge: '2-Step Stellar', size: 50000, phase: 'p1', targets: { p1: null, p2: null, funded: null }, snapshots: [{ date: '2026-12-31', balance: 48500, equity: null, note: 'Opening balance from setup (−3%)' }] },
  { name: 'FundedNext B', challenge: '2-Step Stellar', size: 50000, phase: 'p1', targets: { p1: null, p2: null, funded: null }, snapshots: [{ date: '2026-12-31', balance: 48500, equity: null, note: 'Opening balance from setup (−3%)' }] }
];
function vAccounts() {
  if (!G.accounts.length) return `<div class="hd"><h2>Account tracker</h2></div><div class="panel"><p>No accounts yet. Create the four prop accounts from your setup — FundingPips 2-Step Flex ($100k, targets 10% / 8%), FTMO 2-Step ($100k, 10% / 5%, opening at −$1,000), FundedNext A and B 2-Step Stellar ($50k each, opening at −$1,500). FundedNext targets weren't specified, so they start blank for you to fill in.</p>
    <div class="seln" style="margin-top:10px"><button class="btn pri" data-act="preset">Create my 4 accounts</button><button class="btn" data-act="acct-new">Add an account manually</button></div></div>`;
  const sel = UI.acct && S.accounts.get(UI.acct) ? UI.acct : null;
  let h = `<div class="hd"><h2>Account tracker</h2><div class="seln"><button class="btn sm ${!sel ? 'pri' : ''}" data-act="acct-open" data-id="">All accounts</button>${G.accounts.map(ac => `<button class="btn sm ${sel === ac.id ? 'pri' : ''}" data-act="acct-open" data-id="${esc(ac.id)}">${esc(ac.name)}</button>`).join('')}<button class="btn sm" data-act="acct-new">+ Account</button></div></div>`;
  if (!sel) {
    const tot = G.accounts.reduce((m, ac) => { const st = C.accountState(ac, G.live); m.size += st.size; m.bal += st.balance; return m; }, { size: 0, bal: 0 });
    const liveY = G.live.filter(t => t.date >= Y0 && t.date <= Y1), all = C.stats(liveY), allocs = liveY.reduce((m, t) => m + (t.alloc || []).length, 0), d = C.dollars(liveY);
    h += `<div class="grid g3">${G.accounts.map(acctCard).join('')}</div>
      <div class="sec"><h2>Combined performance</h2><div class="kpis">${kpi('Combined balance', fBal(tot.bal), `Starting ${fBal(tot.size)}`)}${kpi('Combined P/L', `<span class="${tone(tot.bal - tot.size)}">${fUsd(tot.bal - tot.size)}</span>`, 'Includes opening balances')}${kpi(`Trade $ P/L ${YEAR}`, `<span class="${tone(d.sum)}">${fUsd(d.sum)}</span>`, d.missing ? `${d.missing} allocations without $` : 'Sum of all account allocations')}
      ${kpi('Unique trades executed', all.executed, `${allocs} account allocations — model stats count each trade once`)}${kpi('Net R (unique trades)', `<span class="${tone(all.actualR)}">${fR(all.actualR)}</span>`)}${kpi('Win rate', fP(all.winRate))}</div></div>
      <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Equity curves ${YEAR}</h2><div class="ch lg"><canvas id="acAll"></canvas></div></div>`;
    after(() => { const ds = yearDates(); chart('acAll', lineCfg(['Open', ...ds.map(shortDate)], G.accounts.map((ac, i) => ({ label: ac.name, data: C.accountCurve(ac, G.live, [C.addDays(Y0, -1), ...ds]).pts.map(p => p.balance), borderColor: ACOL[i % ACOL.length] })), { ticks: { callback: v => '$' + Number(v).toLocaleString() } })); });
    return h;
  }
  const ac = S.accounts.get(sel), st = C.accountState(ac, G.live), mine = C.sortTrades(G.live.filter(t => t.date >= Y0 && t.date <= Y1 && C.allocFor(t, ac.id)), G.c.candles), x = st.stats;
  h += `<div class="panel"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h2 style="font-size:18px;margin-right:auto">${esc(ac.name)} <span class="note">${esc(ac.challenge || '')} · ${phaseLabel(ac.phase)} · ${esc(ac.status || 'Active')}</span></h2><button class="btn sm" data-act="acct-edit" data-id="${esc(ac.id)}">Edit account, phase &amp; targets</button></div>
    <div class="kpis" style="margin-top:10px">${kpi('Account balance', fBal(st.balance), `As of last entry · base ${st.base.implicit ? 'starting size' : 'update ' + esc(st.base.date)}`)}${kpi('Account equity', fBal(st.equity), st.equity === null ? 'Enter with a balance update' : 'From latest update')}${kpi('Starting balance', fBal(st.size))}
    ${kpi('Current P/L', `<span class="${tone(st.pnl)}">${fUsd(st.pnl)}</span>`, fP(st.pnlPct, 2))}${kpi('Current drawdown', `<span class="${tone(st.drawdown)}">${fUsd(st.drawdown)}</span>`, `${fP(st.drawdownPct, 2)} vs phase start ${fBal(st.phaseStart)}`)}
    ${kpi('Phase target', st.targetPct === null ? '<span class="mut">Not set</span>' : fP(st.targetPct, 1), st.targetAmt !== null ? fBal(st.targetAmt) + ' profit' : 'Set it in Edit account')}
    ${kpi('Target completed', fP(st.progress), '', meter(st.progress, (st.progress || 0) < 0 ? 'var(--neg)' : 'var(--pos)'))}${kpi('Remaining target', fBal(st.remaining))}
    ${kpi('Payouts received', (() => { const ps = C.payoutStats([...S.payouts.values()].filter(p => p.acct === ac.id)); const e = Object.entries(ps.byCur); return e.length ? e.map(([c, v]) => fCur(v.received, c)).join(' · ') : '—'; })())}${kpi('Trades on this account', st.tradeCount, st.pnlMissing ? `<span class="warn">${st.pnlMissing} without $ P/L</span>` : '')}${kpi('Account win rate', fP(x.winRate))}${kpi('Account net R', `<span class="${tone(x.actualR)}">${fR(x.actualR)}</span>`)}</div></div>
    <div class="grid g2 sec"><div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Equity curve</h2><div class="ch"><canvas id="acOne"></canvas></div></div>
    <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Update balance</h2><p class="note" style="margin-top:0">Enter the balance at the end of a day as shown by the firm. Trades dated after it are added on top.</p>
      <div class="form"><label>Date<input type="date" id="snD" value="${today()}" min="${firstYear() - 1}-12-01"></label><label>Balance ($)<input type="text" inputmode="decimal" id="snB"></label><label>Equity ($, optional)<input type="text" inputmode="decimal" id="snE"></label><label>Note<input type="text" id="snN"></label></div>
      <div style="margin-top:8px"><button class="btn pri sm" data-act="snap-add" data-id="${esc(ac.id)}">Save balance update</button></div>
      ${(ac.snapshots || []).length ? `<table style="margin-top:12px"><thead><tr><th>Date</th><th>Balance</th><th>Equity</th><th>Note</th><th></th></tr></thead><tbody>${(ac.snapshots || []).slice().sort((p, q) => p.date < q.date ? 1 : -1).map(sn => `<tr><td>${esc(sn.date)}</td><td>${fBal(N(sn.balance))}</td><td>${fBal(N(sn.equity))}</td><td style="white-space:normal">${esc(sn.note || '')}</td><td><button class="btn sm dan" data-act="snap-del" data-id="${esc(ac.id)}" data-s="${esc(sn.sid || sn.date)}">Remove</button></td></tr>`).join('')}</tbody></table>` : ''}</div></div>
    ${yearEnd(ac)}
    ${window.TJX ? window.TJX.acctSection(ac.id) : ''}
    <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Live trades allocated to ${esc(ac.name)} in ${YEAR}</h2>${mine.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Trade</th><th>Actual R</th><th>Risk $/R</th><th>$ P/L</th><th>Tags</th></tr></thead><tbody>${mine.map(t => { const a = C.allocFor(t, ac.id); return `<tr class="click" data-act="goday" data-d="${t.date}"><td>${esc(shortDate(t.date))}</td><td>${esc(t.instrument)} ${esc(t.candle)}</td><td class="${tone(C.actualR(t))}">${fR(C.actualR(t))}</td><td>${N(a.risk) !== null ? fBal(N(a.risk)) : '—'}</td><td class="${tone(N(a.pnl))}">${N(a.pnl) === null ? '<span class="warn">blank</span>' : fUsd(N(a.pnl))}</td><td style="white-space:normal">${tagChips(t)}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">No trades allocated yet.</p>'}</div>`;
  after(() => { const ds = yearDates(); chart('acOne', lineCfg(['Open', ...ds.map(shortDate)], [{ label: ac.name, data: C.accountCurve(ac, G.live, [C.addDays(Y0, -1), ...ds]).pts.map(p => p.balance), borderColor: COL.acc, fill: false }, ...(st.targetAmt !== null ? [{ label: 'Target', data: Array(ds.length + 1).fill(st.phaseStart + st.targetAmt), borderColor: COL.pos, borderDash: [4, 4], borderWidth: 1 }] : [])], { ticks: { callback: v => '$' + Number(v).toLocaleString() } })); });
  return h;
}
// Balance at the end of every year from the first year to now: a permanent history that later years never overwrite.
function yearEnd(ac) {
  const cy = C.parse(today()).y, ys = [], lastY = G.live.reduce((m, t) => C.allocFor(t, ac.id) ? Math.max(m, +t.date.slice(0, 4)) : m, 0);
  for (let y = firstYear(); y <= Math.max(cy, YEAR, lastY); y++) ys.push(y);
  const rows = ys.map(y => { const open = C.accountState(ac, G.live, `${y - 1}-12-31`).balance, close = C.accountState(ac, G.live, `${y}-12-31`).balance; const st = C.stats(G.live.filter(t => t.date.startsWith(y + '-') && C.allocFor(t, ac.id))); return { y, open, close, chg: close - open, n: st.n }; });
  return `<div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Year-by-year balances</h2><div class="scroll"><table><thead><tr><th>Year</th><th>Opening balance</th><th>Closing balance</th><th>Change</th><th>Live trades</th></tr></thead><tbody>
    ${rows.map(r => `<tr${r.y === YEAR ? ' style="background:var(--p2)"' : ''}><td>${r.y}${r.y > cy ? ' <span class="note">future</span>' : r.y === cy ? ' <span class="note">to date</span>' : ''}</td><td>${fBal(r.open)}</td><td>${fBal(r.close)}</td><td class="${tone(r.chg)}">${fUsd(r.chg)}</td><td>${r.n}</td></tr>`).join('')}</tbody></table></div>
    <p class="note">Each year opens with the previous year's closing balance. Balance updates and live trades are dated, so past years never change when a new year begins.</p></div>`;
}
function yearDates() {
  const lastTrade = G.live.concat(G.trades).filter(t => t.date >= Y0 && t.date <= Y1).reduce((m, t) => t.date > m ? t.date : m, Y0);
  const t = today(), end = t > Y1 ? Y1 : (t >= Y0 && t > lastTrade ? t : lastTrade < Y0 ? Y0 : lastTrade);
  return C.range(Y0, end);
}
function acctForm(ac) {
  const t = ac.targets || {};
  openDlg(ac.id ? 'Edit ' + ac.name : 'New account', `<div class="form">
    <label>Name<input type="text" id="afName" value="${esc(ac.name || '')}"></label><label>Challenge<input type="text" id="afCh" value="${esc(ac.challenge || '')}"></label>
    <label>Account size ($)<input type="text" inputmode="decimal" id="afSize" value="${esc(ac.size ?? '')}"></label>
    <label>Current phase<select id="afPh">${[['p1', 'Phase 1'], ['p2', 'Phase 2'], ['funded', 'Funded']].map(([v, l]) => `<option value="${v}"${ac.phase === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Phase start balance ($)<input type="text" inputmode="decimal" id="afPS" value="${esc(ac.phaseStart ?? '')}" placeholder="defaults to account size"></label>
    <label>Status<select id="afSt">${['Active', 'Passed', 'Failed', 'On Hold'].map(s => `<option${(ac.status || 'Active') === s ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>Phase 1 target (%)<input type="text" inputmode="decimal" id="afT1" value="${esc(t.p1 ?? '')}"></label><label>Phase 2 target (%)<input type="text" inputmode="decimal" id="afT2" value="${esc(t.p2 ?? '')}"></label><label>Funded target (%)<input type="text" inputmode="decimal" id="afT3" value="${esc(t.funded ?? '')}"></label>
    <label>Default risk per trade ($ per 1R)<input type="text" inputmode="decimal" id="afR" value="${esc(ac.risk ?? '')}" placeholder="optional"></label>
  </div><p class="note">When you move to a new phase, set the phase and its start balance here, then add a balance update on the Account Tracker.</p>`,
  `${ac.id ? `<button class="btn dan" data-act="acct-del" data-id="${esc(ac.id)}" style="margin-right:auto">Delete account</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn pri" data-act="acct-save" data-id="${esc(ac.id || '')}">Save</button>`);
}

/* ================= YEARLY ================= */
function vYearly() {
  const ts = G.trades, s = C.stats(ts);
  const months = MONTHS.map((n, i) => ({ n, m: i + 1, s: C.stats(inRange(...monthRange(i + 1))) }));
  const active = months.filter(x => x.s.actualCount);
  const best = active.slice().sort((p, q) => q.s.actualR - p.s.actualR)[0], worst = active.length > 1 ? active.slice().sort((p, q) => p.s.actualR - q.s.actualR)[0] : null;
  const ins = rankLine(ts, 'instrument', G.c.instruments), cd = rankLine(ts, 'candle', G.c.candles), d = C.dollars(G.live.filter(t => t.date >= Y0 && t.date <= Y1));
  const thr = N(G.c.verdictThreshold) ?? 70;
  let verdict;
  if (!s.modelCount) verdict = 'Not enough data yet: log valid setups with model R values to compare the model with your execution.';
  else if (s.modelR <= 0) verdict = `The model itself produced ${fR(s.modelR)} over ${s.modelCount} valid setups. With a non-positive model result, the limitation is in the model, not only in execution.`;
  else if (fin(s.efficiency) && s.efficiency < thr) verdict = `The model was profitable (${fR(s.modelR)}), but you captured ${fR(s.actualR)} — ${fP(s.efficiency)} efficiency, below your ${thr}% threshold. The main limitation is execution${s.topLeak ? `, led by ${esc(C.PAT[s.topLeak].l.toLowerCase())} (${fR(s.tagGap[s.topLeak])})` : ''}.`;
  else verdict = `You captured ${fP(s.efficiency)} of a profitable model (${fR(s.actualR)} of ${fR(s.modelR)}). Execution is not the main constraint; further gains depend on the model.`;
  let h = `<div class="hd"><h2>Year-end report ${YEAR}</h2><div class="sub">${esc(RTL[UI.ds])} records · ${today() > Y1 ? 'Year complete' : today() < Y0 ? 'Upcoming year — this report fills in as you log' : 'Year in progress — this report updates with every entry'} · ${s.dayCount} trading days logged</div></div>
    <div class="panel assess" style="border-left-width:3px"><p style="font-size:15px"><b>Model or execution?</b> ${verdict}</p><p class="note">Threshold is adjustable in Settings.</p></div>
    <div class="sec">${coreMetrics(ts, s)}</div>
    <div class="kpis sec">${kpi('Total missed opportunities', s.missed, `${fR(s.missedR)} model R`)}${kpi('Best month', best ? `${best.n} <span class="${tone(best.s.actualR)}">${fR(best.s.actualR)}</span>` : '—')}${kpi('Worst month', worst ? `${worst.n} <span class="${tone(worst.s.actualR)}">${fR(worst.s.actualR)}</span>` : '—')}
      ${kpi('Best instrument', ins.best)}${kpi('Best candle time', cd.best)}${kpi('Most frequent psychological mistake', s.topMistake ? esc(C.PAT[s.topMistake].l) : '—', s.topMistake ? s.tagCount[s.topMistake] + ' records' : '')}${kpi('Payouts received', payoutLine(String(YEAR)), 'Recorded in Payouts')}${kpi('Combined dollar P/L', `<span class="${tone(d.sum)}">${fUsd(d.sum)}</span>`, (d.missing ? `${d.missing} allocations without $ · ` : '') + `Live trades only, all accounts, ${YEAR}`)}</div>
    <div class="grid g2 sec"><div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Model vs actual R by month</h2><div class="ch"><canvas id="yM"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Execution efficiency by month</h2><div class="ch"><canvas id="yE"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Cumulative R through the year</h2><div class="ch"><canvas id="yC"></canvas></div></div>
      <div class="panel"><h2 style="font-size:14px;margin-bottom:8px">Valid, executed and missed by month</h2><div class="ch"><canvas id="yV"></canvas></div></div></div>
    <div class="sec"><h2>Psychology</h2>${psychBlock(ts, s, 'Year')}</div>
    <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Prop account performance</h2>${periodAccounts(Y0, Y1)}</div>
    <div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Assessment</h2>${assessment(s)}</div>`;
  after(() => {
    const L = MONTHS.map(n => n.slice(0, 3));
    chart('yM', barCfg(L, [{ label: 'Model R', data: months.map(x => x.s.modelR), backgroundColor: MF() }, { label: 'Actual R', data: months.map(x => x.s.actualR), backgroundColor: signColors(months.map(x => x.s.actualR)) }]));
    chart('yE', barCfg(L, [{ label: 'Efficiency %', data: months.map(x => fin(x.s.efficiency) ? +x.s.efficiency.toFixed(1) : null), backgroundColor: months.map(x => (x.s.efficiency || 0) >= 0 ? COL.acc : COL.neg) }], { yfmt: { ticks: { callback: v => v + '%' } } }));
    cumChart('yC', Y0, Y1, ts);
    chart('yV', barCfg(L, [{ label: 'Valid', data: months.map(x => x.s.valid), backgroundColor: MF() }, { label: 'Executed', data: months.map(x => x.s.executed), backgroundColor: COL.pos }, { label: 'Missed', data: months.map(x => x.s.missed), backgroundColor: COL.warn }], { yfmt: { ticks: { precision: 0 } } }));
  });
  return h;
}

/* ================= MULTI-YEAR ANALYTICS ================= */
const dayNum = d => { const p = C.parse(d); return Date.UTC(p.y, p.m - 1, p.d) / 864e5; };
const weekNo = (d, y) => Math.floor((dayNum(d) - dayNum(C.mondayOf(`${y}-01-01`))) / 7) + 1;
function vMulti() {
  const typeTs = k => G.all.filter(t => rtype(t) === k);
  const dsAll = typeTs(UI.ds);
  const dataYears = [...new Set(dsAll.map(t => +t.date.slice(0, 4)))].sort((a, b) => a - b);
  const allYears = yearsRange();
  if (!UI.myYears) UI.myYears = new Set(dataYears.length ? dataYears.slice(-3) : [YEAR]);
  const ys = [...UI.myYears].filter(y => allYears.includes(y)).sort((a, b) => a - b);
  const byYear = y => dsAll.filter(t => t.date.startsWith(y + '-'));
  const yS = Object.fromEntries(ys.map(y => [y, C.stats(byYear(y))]));
  const meas = { actual: ['Actual R', x => x.actualR], model: ['Model R', x => x.modelR], eff: ['Efficiency %', x => fin(x.efficiency) ? +x.efficiency.toFixed(1) : null], gap: ['Execution gap R', x => x.gapR] };
  const M = UI.myMonth;
  let h = `<div class="hd"><h2>Multi-year analytics</h2><div class="sub">${esc(RTL[UI.ds])} records. Pick the years to compare; years with ${esc(RTL[UI.ds].toLowerCase())} data are marked.</div></div>
    <div class="seln" style="margin-bottom:12px">${allYears.map(y => `<button class="tg ${UI.myYears.has(y) ? 'on' : ''} ${dataYears.includes(y) ? '' : 'nod'}" data-act="my-y" data-y="${y}" aria-pressed="${UI.myYears.has(y)}">${y}${dataYears.includes(y) ? ` · ${byYear(y).length}` : ''}</button>`).join('')}
      <button class="btn sm ghost" data-act="my-all">All years with data</button></div>`;
  if (!ys.length) return h + '<div class="empty">Select at least one year.</div>';
  // Summary table
  h += `<div class="panel"><h3 class="h3">Year by year</h3><div class="scroll"><table><thead><tr><th>Year</th><th>Entries</th><th>Valid</th><th>Executed</th><th>Missed</th><th>Model R</th><th>Actual R</th><th>Gap</th><th>Efficiency</th><th>Model WR</th><th>Actual WR</th><th>PF</th><th>Rule adherence</th><th>Risk consistency</th><th>Biggest weakness</th></tr></thead><tbody>
    ${ys.map(y => { const x = yS[y], w = C.psych(byYear(y), G.c.candles).weakness; return `<tr class="click" data-act="year" data-y="${y}" title="Open ${y}"><td><b>${y}</b></td><td>${x.n}</td><td>${x.valid}</td><td>${x.executed}</td><td>${x.missed}</td><td class="${tone(x.modelR)}">${x.modelCount ? fR(x.modelR) : '—'}</td><td class="${tone(x.actualR)}">${x.actualCount ? fR(x.actualR) : '—'}</td><td>${x.n ? fR(x.gapR) : '—'}</td><td>${fP(x.efficiency)}</td><td>${fP(x.modelWinRate)}</td><td>${fP(x.winRate)}</td><td>${fPF(x.profitFactor)}</td><td>${fP(x.ruleAdherence)}</td><td>${fP(x.riskConsistency)}</td><td style="white-space:normal">${w ? esc(C.PAT[w.k].l) : '—'}</td></tr>`; }).join('')}</tbody></table></div><p class="note">Click a year to open it across the whole journal.</p></div>`;
  h += `<div class="grid g2 sec">
    <div class="panel"><h3 class="h3">Cumulative R across the selected years</h3><div class="ch"><canvas id="myCum"></canvas></div></div>
    <div class="panel"><div class="seln" style="justify-content:space-between;margin-bottom:6px"><h3 class="h3" style="margin:0">Month by month, each year</h3><select data-act="my-meas" aria-label="Measure">${Object.entries(meas).map(([k, [l]]) => `<option value="${k}"${UI.myMeasure === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div><div class="ch"><canvas id="myMon"></canvas></div></div>
    <div class="panel"><h3 class="h3">Week by week · cumulative actual R within each year</h3><div class="ch"><canvas id="myWk"></canvas></div></div>
    <div class="panel"><div class="seln" style="justify-content:space-between;margin-bottom:6px"><h3 class="h3" style="margin:0">Same month across years</h3><select data-act="my-month" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i + 1}"${M === i + 1 ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="scroll"><table><thead><tr><th>${MONTHS[M - 1]}</th><th>Model R</th><th>Actual R</th><th>Gap</th><th>Efficiency</th><th>Valid</th><th>Exec</th><th>Missed</th><th>WR</th></tr></thead><tbody>
      ${ys.map(y => { const x = C.stats(byYear(y).filter(t => C.parse(t.date).m === M)); return `<tr><td>${y}</td><td class="${tone(x.modelR)}">${x.modelCount ? fR(x.modelR) : '—'}</td><td class="${tone(x.actualR)}">${x.actualCount ? fR(x.actualR) : '—'}</td><td>${x.n ? fR(x.gapR) : '—'}</td><td>${fP(x.efficiency)}</td><td>${x.valid}</td><td>${x.executed}</td><td>${x.missed}</td><td>${fP(x.winRate)}</td></tr>`; }).join('')}</tbody></table></div></div></div>`;
  // Instruments & candles
  const cross = (key, keys, title) => `<div class="panel"><h3 class="h3">${title} · actual R (model R)</h3><div class="scroll"><table><thead><tr><th></th>${ys.map(y => `<th>${y}</th>`).join('')}<th>All selected</th></tr></thead><tbody>
    ${keys.map(k => { const cells = ys.map(y => C.stats(byYear(y).filter(t => t[key] === k))); const tot = C.stats(ys.flatMap(y => byYear(y)).filter(t => t[key] === k)); return `<tr><td>${esc(k)}</td>${cells.concat([tot]).map(x => `<td>${x.n ? `<b class="${tone(x.actualR)}">${fR(x.actualR)}</b> <span class="mut">(${fR(x.modelR)})</span><div class="note">eff ${fP(x.efficiency, 0)} · WR ${fP(x.winRate, 0)}</div>` : '<span class="mut">—</span>'}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div></div>`;
  h += `<div class="grid g2 sec">${cross('instrument', G.c.instruments, 'Instruments')}${cross('candle', G.c.candles, 'H4 candle times')}</div>`;
  // Psychology over time
  const union = ys.flatMap(y => byYear(y)), us = C.stats(union);
  const topNeg = C.NEG.filter(k => us.tagCount[k] > 0).sort((a, b) => us.tagCount[b] - us.tagCount[a]).slice(0, 5);
  h += `<div class="sec panel"><h3 class="h3">Psychological and execution improvement over time</h3><div class="grid g2"><div class="ch"><canvas id="myPsy"></canvas></div><div class="ch"><canvas id="myDisc"></canvas></div></div>
    <div class="scroll" style="margin-top:10px"><table><thead><tr><th>Year</th>${topNeg.map(k => `<th style="white-space:normal">${esc(C.PAT[k].l)}</th>`).join('')}<th>Clean entries</th><th>Perfect executions</th></tr></thead><tbody>
    ${ys.map(y => { const x = yS[y]; const clean = x.n ? (byYear(y).filter(t => !C.patterns(t).some(k => C.NEG.includes(k))).length / x.n * 100) : null; return `<tr><td>${y}</td>${topNeg.map(k => `<td>${x.n ? pc(x.tagCount[k] / x.n) : '—'} <span class="note">(${x.tagCount[k]})</span></td>`).join('')}<td>${fP(clean)}</td><td>${x.perfect}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="note">Rates are records per logged entry, so years with different numbers of trades compare fairly. Lower is better for every pattern column.</p></div>`;
  // Record-type comparison, only on request
  h += `<div class="sec panel"><div class="seln" style="justify-content:space-between"><h3 class="h3" style="margin:0">Compare record types</h3><button class="btn sm ${UI.myTypes ? 'pri' : ''}" data-act="my-types">${UI.myTypes ? 'Hide comparison' : 'Show backtest vs live vs forward vs paper'}</button></div>
    ${UI.myTypes ? `<div class="scroll" style="margin-top:10px"><table><thead><tr><th>Year</th><th>Record type</th><th>Entries</th><th>Model R</th><th>Actual R</th><th>Efficiency</th><th>Model WR</th><th>Actual WR</th><th>Avg R</th></tr></thead><tbody>
      ${ys.map(y => RTYPES.map(([k, l]) => { const x = C.stats(typeTs(k).filter(t => t.date.startsWith(y + '-'))); return x.n ? `<tr><td>${y}</td><td>${l}</td><td>${x.n}</td><td class="${tone(x.modelR)}">${fR(x.modelR)}</td><td class="${tone(x.actualR)}">${fR(x.actualR)}</td><td>${fP(x.efficiency)}</td><td>${fP(x.modelWinRate)}</td><td>${fP(x.winRate)}</td><td>${fR(x.avgR)}</td></tr>` : ''; }).join('')).join('') || '<tr><td colspan="9" class="mut">No records in the selected years.</td></tr>'}</tbody></table></div>
      <p class="note">R only. Account balances and dollar figures always come from live trades alone and are never mixed with other record types.</p>` : '<p class="note">Shown only when you ask, so backtest results are never mixed into live performance by default.</p>'}</div>`;
  after(() => {
    // cumulative across years by month
    const labels = [], Mc = [], Ac = []; let cm = 0, ca = 0;
    for (const y of ys) for (let m = 1; m <= 12; m++) { const x = C.stats(byYear(y).filter(t => C.parse(t.date).m === m)); cm += x.modelR; ca += x.actualR; labels.push(`${MONTHS[m - 1].slice(0, 3)} ${String(y).slice(2)}`); Mc.push(+cm.toFixed(3)); Ac.push(+ca.toFixed(3)); }
    chart('myCum', lineCfg(labels, [{ label: 'Model R', data: Mc, borderColor: COL.model, borderDash: [5, 4] }, { label: 'Actual R', data: Ac, borderColor: COL.actual }]));
    const [ml, mf] = meas[UI.myMeasure];
    chart('myMon', lineCfg(MONTHS.map(n => n.slice(0, 3)), ys.map((y, i) => ({ label: String(y), data: MONTHS.map((_, m) => { const ts = byYear(y).filter(t => C.parse(t.date).m === m + 1); return ts.length ? mf(C.stats(ts)) : null; }), borderColor: ACOL[i % ACOL.length], pointRadius: 3 })), UI.myMeasure === 'eff' ? { ticks: { callback: v => v + '%' } } : undefined));
    chart('myWk', lineCfg(Array.from({ length: 53 }, (_, i) => 'W' + (i + 1)), ys.map((y, i) => { const arr = Array(53).fill(0); byYear(y).forEach(t => { const a = C.actualR(t); const w = weekNo(t.date, y); if (a !== null && w >= 1 && w <= 53) arr[w - 1] += a; }); let c = 0; const last = Math.max(0, ...byYear(y).map(t => weekNo(t.date, y))); return { label: String(y), data: arr.map((v, k) => k < last ? +(c += v).toFixed(3) : null), borderColor: ACOL[i % ACOL.length] }; })));
    chart('myPsy', barCfg(ys.map(String), topNeg.map((k, i) => ({ label: C.PAT[k].l, data: ys.map(y => yS[y].n ? +(yS[y].tagCount[k] / yS[y].n).toFixed(2) : null), backgroundColor: ACOL[i % ACOL.length] })), { yfmt: { ticks: { callback: v => v } } }));
    chart('myDisc', lineCfg(ys.map(String), [{ label: 'Rule adherence %', data: ys.map(y => fin(yS[y].ruleAdherence) ? +yS[y].ruleAdherence.toFixed(1) : null), borderColor: COL.acc, pointRadius: 4 }, { label: 'Risk consistency %', data: ys.map(y => fin(yS[y].riskConsistency) ? +yS[y].riskConsistency.toFixed(1) : null), borderColor: COL.warn, pointRadius: 4 }, { label: 'Efficiency %', data: ys.map(y => fin(yS[y].efficiency) ? +yS[y].efficiency.toFixed(1) : null), borderColor: COL.pos, pointRadius: 4 }], { ticks: { callback: v => v + '%' } }));
  });
  return h;
}

/* ================= SETTINGS / DATA / METHOD ================= */
function themeDlg() {
  const card = ([k, t]) => `<button class="thc ${THEME === k ? 'on' : ''}" data-act="theme" data-k="${k}" aria-pressed="${THEME === k}">
    <div class="thp" style="background:${t.bg}"><div class="sb" style="background:${t.p1};border:1px solid ${t.line}"></div><div class="mn">
      <div class="tb" style="background:${t.p2};width:70%;box-shadow:inset 3px 0 0 ${t.acc}"></div>
      <div class="cd" style="background:${t.p1};border:1px solid ${t.line}"><i style="background:${t.acc};height:60%"></i><i style="background:${t.acc3};height:85%"></i><i style="background:#2fbf7f;height:45%"></i><i style="background:#e5555f;height:30%"></i><i style="background:${t.acc};height:72%"></i></div></div></div>
    <div><strong>${esc(t.name)}</strong>${THEME === k ? ' <span class="chip b">Active</span>' : ''}<div class="note">${esc(t.feel)}</div></div>
    <div class="thsw">${[t.bg, t.p1, t.p3, t.acc, t.acc3, t.ink].map(c => `<span style="background:${c}" title="${c}"></span>`).join('')}</div></button>`;
  openDlg('Appearance', `<p class="note" style="margin-top:0">Pick a palette: six dark themes and one light theme. It applies instantly and is saved with your journal, so it stays active on any device. Profit green, loss red, neutral grey and warning amber stay the same in every theme.</p>
    <div class="thg">${Object.entries(THEMES).map(card).join('')}</div>`);
}
function settingsDlg() {
  const c = cfg();
  let tzs = []; try { tzs = Intl.supportedValuesOf('timeZone'); } catch {}
  openDlg('Settings', `<div class="form">
    <label>Timezone${tzs.length ? `<select id="stTz">${tzs.map(z => `<option${z === c.timezone ? ' selected' : ''}>${esc(z)}</option>`).join('')}</select>` : `<input type="text" id="stTz" value="${esc(c.timezone)}">`}</label>
    <label>Planned max trades per day (optional)<input type="text" inputmode="numeric" id="stMax" value="${esc(c.maxPerDay ?? '')}"></label>
    <label>Verdict efficiency threshold (%)<input type="text" inputmode="decimal" id="stThr" value="${esc(c.verdictThreshold ?? 70)}"></label>
    <label>First year of the journal<input type="text" inputmode="numeric" id="stFY" value="${esc(c.firstYear ?? 2026)}"></label></div>
    <div class="form" style="margin-top:12px;grid-template-columns:1fr">
    <label>Instruments (comma separated)<input type="text" id="stIns" value="${esc(c.instruments.join(', '))}"></label>
    <label>H4 candle times (comma separated, in the timezone above)<input type="text" id="stCan" value="${esc(c.candles.join(', '))}"></label>
    <label>Trading sessions (comma separated)<input type="text" id="stSes" value="${esc(c.sessions.join(', '))}"></label>
    <label>Exit reasons (comma separated)<input type="text" id="stEx" value="${esc(c.exitReasons.join(', '))}"></label></div>
    <p class="note">Renaming an instrument or candle time doesn't rewrite past entries; they keep the label they were saved with. Dates are calendar dates and are never shifted by a timezone change; the timezone sets what “today” is and labels your candle times.</p>`,
  `<button class="btn" data-close>Cancel</button><button class="btn pri" data-act="settings-save">Save settings</button>`);
}
function dataDlg() {
  const mode = { own: `Your own Supabase database and file storage, signed in as ${esc(BE ? BE.email : '')}. Saved instantly, synced to every device you sign in on, and copied nightly to your private GitHub backup repository.`, cloud: 'Private cloud storage tied to your Claude account. Only you can read it — not the artifact owner or anyone you share the page with.', local: 'Browser-only storage on this device. Download backups regularly.', memory: 'Not saved anywhere. Download a backup before leaving.' }[S.mode] || 'Loading…';
  openDlg('Data & backup', `<p><b>Storage:</b> ${mode}</p><p class="note">${S.trades.size} trades · ${S.accounts.size} accounts · ${S.payouts.size} payouts · ${S.certs.size} achievements · ${S.days.size} day notes</p>
    <div class="grid g2" style="margin-top:12px">
      <div class="panel"><h2 style="font-size:14px">Trades CSV</h2><p class="note">One row per trade, with per-account $ P/L and risk columns. Import updates rows whose id already exists and adds new ones; exact duplicates are skipped.</p><div class="seln"><button class="btn sm" data-act="csv-out">Export CSV</button><label class="btn sm">Import CSV<input type="file" accept=".csv,text/csv" id="csvIn" hidden></label></div></div>
      <div class="panel"><h2 style="font-size:14px">Full backup</h2><p class="note">Everything: settings, accounts, balance updates, trades, payouts, achievements and day notes, as one JSON file. Chart images and certificate files stay in the journal's file storage; the backup keeps the links to them. Restore replaces all current data.</p><div class="seln"><button class="btn sm" data-act="backup">Download backup</button><label class="btn sm">Restore backup<input type="file" accept=".json,application/json" id="bkIn" hidden></label></div></div>
      <div class="panel"><h2 style="font-size:14px">Full archive (everything, including files)</h2><p class="note">One ZIP with every record, setting, chart screenshot and certificate. Use it to move the journal between Claude and your own cloud, or to keep a complete copy anywhere you like.</p><div class="seln"><button class="btn sm" data-act="arch-out">Download full archive</button><label class="btn sm">Import full archive<input type="file" accept=".zip,application/zip" id="archIn" hidden></label></div><div id="archProg" class="note"></div></div>
      <div class="panel"><h2 style="font-size:14px">Certificate files</h2><p class="note">Save a copy of every original certificate (image or PDF) to your device, so they're safe outside the journal too.</p><button class="btn sm" data-act="ach-dlall" ${S.certs.size ? '' : 'disabled'}>Download all certificates</button></div>
    </div><div id="dataOut"></div>`);
}
async function offerFile(filename, data) {
  if (BE) { BE.save(filename, data); toast('Downloaded ' + filename); return; }
  let dl = null; try { dl = window.claude && await window.claude.use('downloads'); } catch {}
  if (dl) { try { await dl.save({ filename, data }); toast('File ready: ' + filename); return; } catch (e) { if (e && e.code === 'cancelled') return; } }
  if (typeof data !== 'string') { toast('Downloads aren\'t available in this view, so the file could not be saved.', true); return; }
  if (!dlg.open) dataDlg();
  const box = $('#dataOut'); if (!box) return;
  box.innerHTML = `<div class="panel sec"><p class="note" style="margin-top:0">Downloads aren't available in this view. Copy the contents below and save them as <b>${esc(filename)}</b>.</p><textarea id="dataTxt" rows="8" readonly></textarea><button class="btn sm" data-act="copy" style="margin-top:6px">Copy</button></div>`;
  $('#dataTxt').value = data;
}
const CSV_BASE = ['id', 'date', 'day', 'record_type', 'instrument', 'candle', 'session', 'setup_valid', 'model_r', 'model_outcome', 'status', 'executed', 'actual_r', 'gap_r', 'entry', 'stop_loss', 'take_profit', 'exit_reason', 'emotions', 'emotion_other', 'struggles', 'reflection', 'bias', 'pre_analysis', 'bias_reasoning', 'key_levels', 'post_observations', 'played_out', 'outcome_notes', 'image_count', 'notes'];
const csvCell = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function toCSV() {
  const accts = [...S.accounts.values()];
  const head = CSV_BASE.concat(accts.flatMap(a => [`${a.id}__on`, `${a.id}__pnl`, `${a.id}__risk`]));
  const rows = [...S.trades.values()].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0)).map(t => {
    const base = [t.id, t.date, dayName(t.date), rtype(t), t.instrument, t.candle, t.session, t.setupValid === true ? 'Yes' : t.setupValid === false ? 'No' : '', t.modelR ?? '', t.modelOutcome, C.status(t), t.executed ? 'Yes' : 'No', t.actualR ?? '', C.gap(t) ?? '', t.entry ?? '', t.sl ?? '', t.tp ?? '', t.exitReason, C.patterns(t).filter(k => k[0] === 'e').map(k => k.slice(2)).join(';'), t.emotionOther || '', C.patterns(t).filter(k => k[0] === 's').map(k => k.slice(2)).join(';'), t.reflection || '', t.bias || '', t.preAnalysis || '', t.reasoning || '', t.levels || '', t.postNotes || '', t.outcomeMatch || '', t.outcomeNotes || '', (t.images || []).length, t.notes];
    return base.concat(accts.flatMap(a => { const x = C.allocFor(t, a.id); return x ? ['Yes', x.pnl ?? '', x.risk ?? ''] : ['', '', '']; }));
  });
  return '# accounts: ' + accts.map(a => `${a.id}=${a.name}`).join('; ') + '\n' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
}
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.length > 1 || (r[0] || '').trim() !== '').filter(r => !String(r[0]).startsWith('#'));
}
async function importCSV(text) {
  const rows = parseCSV(text); if (rows.length < 2) { toast('CSV has no data rows', true); return; }
  const H = rows[0].map(h => h.trim().toLowerCase()), ix = k => H.indexOf(k);
  if (ix('date') < 0 || ix('instrument') < 0) { toast('CSV needs at least date and instrument columns', true); return; }
  const acctIds = [...new Set(H.filter(h => h.endsWith('__on')).map(h => h.slice(0, -4)))];
  const yes = v => /^(yes|y|true|1)$/i.test(String(v).trim()), no = v => /^(no|n|false|0)$/i.test(String(v).trim());
  let added = 0, updated = 0, dupes = 0; const errs = [];
  for (let r = 1; r < rows.length; r++) {
    const g = k => ix(k) >= 0 ? (rows[r][ix(k)] ?? '').trim() : '';
    const date = g('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < `${firstYear()}-01-01` || isNaN(Date.parse(date))) { errs.push(`row ${r + 1}: date must be YYYY-MM-DD, from ${firstYear()} onward`); continue; }
    const rtv = (g('record_type') || 'live').toLowerCase().replace(/[^a-z]/g, '').replace('livetrade', 'live').replace('forwardtest', 'forward').replace('papertrade', 'paper');
    if (!RTL[rtv]) { errs.push(`row ${r + 1}: record_type must be live, backtest, forward or paper`); continue; }
    const sv = g('setup_valid'), ex = g('executed');
    if (!yes(sv) && !no(sv)) { errs.push(`row ${r + 1}: setup_valid must be Yes or No`); continue; }
    if (!yes(ex) && !no(ex)) { errs.push(`row ${r + 1}: executed must be Yes or No`); continue; }
    const draft = { id: g('id') || uid('t'), date, recordType: rtv, instrument: g('instrument'), candle: g('candle'), session: g('session'), setupValid: yes(sv), modelR: g('model_r'), modelOutcome: g('model_outcome'),
      executed: yes(ex), actualR: g('actual_r'), entry: g('entry'), sl: g('stop_loss'), tp: g('take_profit'), exitReason: g('exit_reason'),
      ...(() => { const sp = v => v.split(/[;|]/).map(x => x.trim()).filter(Boolean); const leg = C.patterns({ tags: sp(g('tags')) });
        return { emotions: [...new Set(sp(g('emotions')).concat(leg.filter(k => k[0] === 'e').map(k => k.slice(2))))], struggles: [...new Set(sp(g('struggles')).concat(leg.filter(k => k[0] === 's').map(k => k.slice(2))))] }; })(),
      emotionOther: g('emotion_other'), reflection: g('reflection'), bias: g('bias'), preAnalysis: g('pre_analysis'), reasoning: g('bias_reasoning'), levels: g('key_levels'),
      postNotes: g('post_observations'), outcomeMatch: g('played_out'), outcomeNotes: g('outcome_notes'), notes: g('notes'),
      alloc: acctIds.filter(a => S.accounts.has(a) && yes(g(a + '__on'))).map(a => ({ acct: a, pnl: g(a + '__pnl'), risk: g(a + '__risk') })) };
    const v = validate(draft); if (v.length) { errs.push(`row ${r + 1}: ${v.join('; ')}`); continue; }
    const existing = S.trades.get(draft.id);
    const o = finalize({ ...draft, images: existing ? existing.images : [], createdAt: existing ? existing.createdAt : undefined });
    if (!existing) {
      const same = [...S.trades.values()].find(x => x.date === o.date && x.instrument === o.instrument && x.candle === o.candle && x.modelR === o.modelR && x.actualR === o.actualR && x.executed === o.executed && x.setupValid === o.setupValid && rtype(x) === o.recordType);
      if (same) { dupes++; continue; }
    }
    await put('trades', o); existing ? updated++ : added++;
  }
  toast(`Import: ${added} added, ${updated} updated, ${dupes} duplicates skipped${errs.length ? `, ${errs.length} rejected` : ''}`, errs.length > 0);
  const box = $('#dataOut'); if (box && errs.length) box.innerHTML = `<div class="panel sec"><b>Rejected rows</b><ul class="note">${errs.slice(0, 50).map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
}
async function restore(text) {
  let o; try { o = JSON.parse(text); } catch { toast('Not a valid backup file', true); return; }
  if (!o || o.app !== 'trading-journal-2027' || !Array.isArray(o.trades)) { toast('This file is not a Trading Journal backup', true); return; }
  if (!(await ask('Restore backup', `This replaces all current data (${S.trades.size} trades, ${S.accounts.size} accounts) with the backup from ${esc(o.exportedAt || 'unknown date')} (${o.trades.length} trades, ${(o.accounts || []).length} accounts). Download a backup of the current data first if you might need it.`, 'Replace everything', true))) return;
  for (const k of KINDS) {
    const keep = new Set((o[k] || []).map(x => x.id));
    for (const id of [...S[k].keys()]) if (!keep.has(id)) await del(k, id);
    for (const x of (o[k] || [])) if (x && x.id) await put(k, x);
  }
  if (o.settings) await putSettings(o.settings);
  toast('Backup restored'); closeDlg();
}
/* ================= Full archive (records + files) ================= */
function assetIds() {
  const ids = new Map();
  for (const t of S.trades.values()) (t.images || []).forEach(im => im && im.id && ids.set(im.id, im.name || ''));
  for (const c of S.certs.values()) { if (c.file && c.file.id) ids.set(c.file.id, c.file.name || ''); if (c.preview && c.preview.id) ids.set(c.preview.id, ''); }
  return ids;
}
async function fetchAsset(id) {
  if (BE) return new Uint8Array(await (await BE.assets.fetchBlob(id)).arrayBuffer());
  const r = await fetch('/_blob/' + encodeURIComponent(id)); if (!r.ok) throw new Error('HTTP ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
async function exportArchive() {
  const prog = $('#archProg'), say = t => { if (prog) prog.textContent = t; };
  const ids = [...assetIds().keys()], files = [], types = {}, missing = [];
  for (let i = 0; i < ids.length; i++) {
    say(`Collecting files ${i + 1} of ${ids.length}…`);
    try { const u8 = await fetchAsset(ids[i]); files.push({ name: 'files/' + ids[i], data: u8 }); } catch { missing.push(ids[i]); }
  }
  const backup = { ...dumpObj(), archive: { files: ids.length - missing.length, missing } };
  const z = window.TJZip.zip([{ name: 'backup.json', data: JSON.stringify(backup, null, 1) }, ...files]);
  say(missing.length ? `${missing.length} file(s) could not be read and are listed inside the archive.` : `Archive ready: ${S.trades.size} trades and ${files.length} files.`);
  await offerFile(`trading-journal-full-archive-${today()}.zip`, new Blob([z], { type: 'application/zip' }));
}
async function importArchive(u8) {
  const prog = $('#archProg'), say = t => { if (prog) prog.textContent = t; };
  let entries; try { entries = await window.TJZip.unzip(u8); } catch (e) { toast('Could not read the archive: ' + e.message, true); return; }
  if (!entries['backup.json']) { toast('This ZIP has no backup.json — is it a Trading Journal archive?', true); return; }
  let o; try { o = JSON.parse(new TextDecoder().decode(entries['backup.json'])); } catch { toast('backup.json is damaged', true); return; }
  if (!o || o.app !== 'trading-journal-2027' || !Array.isArray(o.trades)) { toast('This archive is not from the Trading Journal', true); return; }
  const fileNames = Object.keys(entries).filter(n => n.startsWith('files/'));
  if (fileNames.length && !ASSETS) { toast('This view cannot store files, so the archive cannot be imported here.', true); return; }
  if (!(await ask('Import full archive', `This replaces everything currently in this journal (${S.trades.size} trades, ${S.accounts.size} accounts) with the archive from ${esc(o.exportedAt || 'an unknown date')}: ${o.trades.length} trades, ${(o.accounts || []).length} accounts, ${(o.payouts || []).length} payouts, ${(o.certs || []).length} achievements and ${fileNames.length} files. Download a full archive of the current data first if you might need it.`, 'Replace everything', true))) return;
  const map = {}, mime = n => { const u = entries[n]; const h = Array.from(u.slice(0, 4)).map(b => b.toString(16).padStart(2, '0')).join(''); return h.startsWith('89504e47') ? 'image/png' : h.startsWith('ffd8') ? 'image/jpeg' : h === '25504446' ? 'application/pdf' : h.startsWith('47494638') ? 'image/gif' : h === '52494646' ? 'image/webp' : 'application/octet-stream'; };
  for (let i = 0; i < fileNames.length; i++) {
    const n = fileNames[i], oldId = n.slice(6); say(`Uploading files ${i + 1} of ${fileNames.length}…`);
    const blob = new Blob([entries[n]], { type: mime(n) });
    try { const r = ASSETS.uploadAs ? await ASSETS.uploadAs(oldId, blob, blob.type) : await ASSETS.upload(blob, { type: blob.type }); map[oldId] = r.id; }
    catch (e) { toast(`File ${i + 1} failed: ${e.message || e.code}`, true); }
  }
  const re = id => map[id] || id;
  (o.trades || []).forEach(t => (t.images || []).forEach(im => { if (im && im.id) im.id = re(im.id); }));
  (o.certs || []).forEach(c => { if (c.file && c.file.id) c.file.id = re(c.file.id); if (c.preview && c.preview.id) c.preview.id = re(c.preview.id); });
  say('Saving records…');
  for (const k of KINDS) {
    const keep = new Set((o[k] || []).map(x => x.id));
    for (const id of [...S[k].keys()]) if (!keep.has(id)) await del(k, id);
    const list = o[k] || [];
    for (let i = 0; i < list.length; i++) { if (list[i] && list[i].id) await put(k, list[i]); if (i % 50 === 0) say(`Saving ${k} ${i + 1} of ${list.length}…`); }
  }
  if (o.settings) await putSettings(o.settings);
  say(''); toast('Archive imported'); closeDlg();
}
function methodDlg() {
  openDlg('How each metric is calculated', `<div class="list">
    <p><b>Status of an entry.</b> Valid setup + executed = <i>taken</i>. Valid + not executed = <i>missed</i>. Not valid + executed = <i>off-model</i>. Not valid + not executed = <i>no valid setup</i> (never a missed opportunity).</p>
    <p><b>Model-generated R</b> = sum of the ideal model R of valid setups. Invalid setups contribute nothing. Each trade counts once, whatever number of accounts it went on.</p>
    <p><b>Actual captured R</b> = sum of actual R of executed trades (including off-model trades). Missed trades contribute 0.</p>
    <p><b>Execution gap</b> = model R − actual R. Per trade: (model R if valid, else 0) − (actual R if executed, else 0).</p>
    <p><b>Execution efficiency</b> = actual R ÷ model R × 100. A comparative metric, not a win rate. It's never capped; it can exceed 100% or go negative, and it's shown as “—” when model R is 0.</p>
    <p><b>Win rate</b> = wins ÷ (wins + losses). Breakeven trades (0R) are shown separately and excluded. Model win rate uses the model R of valid setups; actual win rate uses executed trades. Days with no valid setups never enter win rates.</p>
    <p><b>Profit factor</b> = gross winning R ÷ gross losing R (actual). <b>Average R per trade</b> = actual R ÷ executed trades with an R value.</p>
    <p><b>Rule adherence</b> = executed trades without a rule-breaking struggle (failed to follow the model, impulsive entry, increased risk, risked more after a loss, moved stop loss, held a loser past the stop) ÷ executed trades.</p>
    <p><b>Risk-management consistency</b> = executed trades without a risk struggle (increased risk, risked more after a loss, reduced risk from fear, moved stop, held a loser) ÷ executed trades.</p>
    <p><b>Cost of a pattern</b> = sum of the execution gap on entries where that emotion or struggle was recorded. An entry with several appears under each. This is co-occurrence, not proof of cause.</p>
    <p><b>Associations</b> (e.g. emotions on missed or losing trades) compare how often an emotion was recorded inside a group with how often it was recorded outside it. A pattern check is marked “seen in your data” only with at least two records and a rate at least 20 points higher than without the emotion.</p>
    <p><b>After consecutive losses</b>: valid setups that come after two or more executed losses in a row (date and candle order) are compared with all other valid setups: share taken and share with an execution struggle. Needs at least three setups on each side.</p>
    <p><b>Biggest weakness</b> = the negative pattern with the largest R cost among patterns recorded at least twice (otherwise the largest cost, otherwise the most frequent). <b>Most improved</b> = the negative pattern whose share of entries fell the most from the previous month (needs at least two records in the previous month).</p>
    <p><b>Payouts</b>: totals are kept per currency and never converted. Retained = received − reinvested; net cashflow after reinvestment is the same figure.</p>
    <p><b>Missing values.</b> A blank model R, actual R or dollar P/L is never treated as zero: it is excluded from totals and flagged.</p>
    <p><b>Accounts.</b> Balance = latest balance update on or before the date + dollar P/L of allocated trades dated after it (or account size if there is no update). P/L = balance − account size. Drawdown = balance − phase start balance when negative. Progress = (balance − phase start) ÷ (phase start × target %). Remaining = phase start × (1 + target %) − balance. Account win rate and net R use only trades allocated to that account.</p>
    <p><b>Dollar gap.</b> (model R − actual R) × that allocation's risk per 1R (or the account's default risk). Missed setups are estimated at each active account's default risk and labelled as estimates.</p>
    <p><b>Performance score</b> (Dashboard) = average of the available axes, each scored 0–100 from your own records: win % as is; profit factor ÷ 3 (3.0 or more = 100); average win ÷ average loss ÷ 3 (3.0 or more = 100); rule adherence as is; execution efficiency clamped to 0–100; risk-management consistency as is. An axis with no data is left out, never counted as zero. Shown only with at least 5 executed trades with an actual R and at least 3 scored axes. It summarises consistency, it doesn't predict results.</p>
    <p><b>Max drawdown (R)</b> = largest peak-to-trough fall of cumulative actual R. Streaks count consecutive winning or losing executed trades in date and candle order; a breakeven ends a streak.</p>
    <p><b>Weeks</b> run Monday to Sunday. Every date is computed from the calendar itself, for any year: ${YEAR} has ${C.range(Y0, Y1).length} days and January 1 is a ${DOWS[C.dow(Y0)]}.</p>
    <p><b>Record types.</b> Live, backtest, forward-test and paper records are reported separately; every report shows one type at a time. Only live trades can be allocated to accounts, so balances, dollar P/L, dollar gaps and payouts come from live trades alone. Record types are compared side by side (in R only) only in Multi-Year → Compare record types.</p>
    <p><b>Years.</b> Each year is a filter over the same records; nothing is stored per year. Account balances run continuously: a year opens with the previous year's closing balance.</p></div>`);
}

/* ================= Images ================= */
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
async function uploadImages(id, files) {
  const t = UI.drafts.get(id); if (!t) return;
  if (!ASSETS) { toast('Image attachments need private cloud storage, which isn\'t available in this view.', true); return; }
  let n = 0;
  for (const f of files) {
    if (!IMG_TYPES.includes(f.type)) { toast(`${f.name || 'File'}: use PNG, JPEG, GIF or WebP`, true); continue; }
    const st = document.getElementById('up-' + id); if (st) st.textContent = `Uploading ${f.name || 'image'}…`;
    try {
      const r = await ASSETS.upload(f, { type: f.type });
      const d = UI.drafts.get(id); if (!d) { dropAssets([r.id]); return; }
      (d.images = d.images || []).push({ id: r.id, caption: '', name: f.name || '', _url: r.url });
      (d._uploaded = d._uploaded || []).push(r.id); n++;
    } catch (e) {
      toast(e && e.code === 'unsupported_type' ? e.message : e && e.code === 'too_large' ? `${f.name || 'Image'} is over 32 MB` : e && e.code === 'quota_or_state' ? 'Image storage is full' : 'Upload failed: ' + (e && e.code || e), true);
    }
  }
  if (n) toast(`${n} image${n > 1 ? 's' : ''} attached — save the entry to keep ${n > 1 ? 'them' : 'it'}`);
  refreshEditor(id);
}
// Deletes stored images. Only called from a deliberate user action (remove, discard, delete entry).
function dropAssets(ids) {
  if (!ASSETS || !ids || !ids.length) return;
  for (const x of ids) ASSETS.delete(x).catch(() => {});
}
function viewImages(id, i) {
  const t = UI.drafts.get(id) || S.trades.get(id); if (!t) return;
  const imgs = t.images || [];
  openDlg(`${t.instrument} ${t.candle} · ${shortDate(t.date)}`, imgs.map((im, k) => `<figure class="full" id="im-${k}"><img src="${esc(imgSrc(im))}" alt="${esc(im.caption || 'Chart ' + (k + 1))}" onerror="this.replaceWith(Object.assign(document.createElement('p'),{className:'note',textContent:'Image could not be loaded.'}))">${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ''}</figure>`).join('') + reviewDetails(t).replace('<details class="rev">', '<details class="rev" open>'));
  const el = document.getElementById('im-' + i); if (el) el.scrollIntoView();
}

/* ================= PSYCHOLOGY DASHBOARD ================= */
function vPsych() {
  const p = UI.psPeriod, [a, b] = p ? monthRange(p) : [Y0, Y1], ts = inRange(a, b), s = C.stats(ts), P = C.psych(ts, G.c.candles);
  // Most improved: selected month vs the month before; full year: latest month with entries vs the one before it.
  let cm = p, prevTs = [], curTs = ts;
  if (!p) { const ms = [...new Set(G.trades.map(t => C.parse(t.date).m))].sort((x, y) => x - y); cm = ms[ms.length - 1] || 0; curTs = cm ? inRange(...monthRange(cm)) : []; }
  if (cm > 1) prevTs = inRange(...monthRange(cm - 1));
  const imp = C.improvement(curTs, prevTs);
  const w = P.weakness;
  const per = p ? `${MONTHS[p - 1]} ${YEAR}` : `Full year ${YEAR}`;
  let h = `<div class="hd"><h2>Psychological performance</h2><div class="seln"><button class="btn sm" data-act="ps" data-d="-1" ${p <= 0 ? 'disabled' : ''} aria-label="Previous">‹</button>
    <select data-act="ps-set" aria-label="Period"><option value="0">Full year ${YEAR}</option>${MONTHS.map((n, i) => `<option value="${i + 1}"${p === i + 1 ? ' selected' : ''}>${n} ${YEAR}</option>`).join('')}</select>
    <button class="btn sm" data-act="ps" data-d="1" ${p >= 12 ? 'disabled' : ''} aria-label="Next">›</button></div>
    <div class="sub">${per} · ${P.n} logged entr${P.n === 1 ? 'y' : 'ies'} · what stands between the model's result and your account result</div></div>`;
  h += `<div class="kpis">
    ${kpi('Most damaging recurring pattern', w ? esc(C.PAT[w.k].l) : '—', w ? (w.gap > 0 ? `${w.n} records · ${fR(w.gap)} not captured` : `${w.n} records`) : 'Nothing recorded', '', 'big')}
    ${kpi('Most improved behaviour', imp ? esc(C.PAT[imp.k].l) : '—', imp ? `${pc(imp.prevRate)} of entries in ${MONTHS[cm - 2]} → ${pc(imp.curRate)} in ${MONTHS[cm - 1]}` : 'Needs two months with records to compare', '', 'big')}
    ${kpi('Risk-management consistency', fP(s.riskConsistency), `${s.riskTrades} of ${s.executed} executed trades had a risk error`, meter(s.riskConsistency, 'var(--acc)'))}
    ${kpi('Rule adherence', fP(s.ruleAdherence), `${s.violationTrades} executed trades broke a rule`, meter(s.ruleAdherence, 'var(--acc)'))}
    ${kpi('Missed opportunities from hesitation', `<span class="${P.hes.missed ? 'warn' : ''}">${P.hes.missed}</span>`, `${P.hes.profitable} would have been profitable · ${fR(P.hes.profitR)} model R`)}
    ${kpi('Losses with impulsive behaviour', `<span class="${P.impulsive.losses ? 'neg' : ''}">${P.impulsive.losses}</span>`, `${fR(P.impulsive.lossR)} on entries with FOMO or an impulsive entry`)}
    ${kpi('Potential R lost to premature exits', `<span class="${P.premature.gap > 0 ? 'warn' : ''}">${fR(P.premature.gap)}</span>`, `${P.premature.n} trades exited early`)}
  </div>`;
  h += `<div class="grid g2 sec"><div class="panel"><h3 class="h3">Weekly trend · records per logged entry</h3><div class="ch"><canvas id="psW"></canvas></div><p class="note">The four most frequent negative patterns of the year. Lower is better.</p></div>
    <div class="panel"><h3 class="h3">Monthly trend · discipline</h3><div class="ch"><canvas id="psM"></canvas></div><p class="note">Rule adherence, risk-management consistency, and the share of entries with no negative pattern.</p></div></div>`;
  h += `<div class="sec">${psychBlock(ts, s, per)}</div>`;
  after(() => {
    const yr = C.stats(G.trades), top = C.NEG.filter(k => yr.tagCount[k] > 0).sort((x, y) => yr.tagCount[y] - yr.tagCount[x]).slice(0, 4);
    const weeks = []; for (let d = C.mondayOf(Y0); d <= Y1; d = C.addDays(d, 7)) weeks.push(d);
    const wk = weeks.map(d => inRange(d, C.addDays(d, 6))).map((x, i) => ({ d: weeks[i], x })).filter(o => o.x.length);
    chart('psW', lineCfg(wk.map(o => shortDate(o.d)), top.map((k, i) => ({ label: C.PAT[k].l, data: wk.map(o => +(o.x.filter(t => C.patterns(t).includes(k)).length / o.x.length).toFixed(2)), borderColor: ACOL[i % ACOL.length], pointRadius: 2 })), { ticks: { callback: v => v } }));
    const ms = MONTHS.map((n, i) => ({ n: n.slice(0, 3), x: inRange(...monthRange(i + 1)) }));
    const clean = x => x.length ? +(x.filter(t => !C.patterns(t).some(k => C.NEG.includes(k))).length / x.length * 100).toFixed(1) : null;
    chart('psM', lineCfg(ms.map(o => o.n), [
      { label: 'Rule adherence %', data: ms.map(o => { const v = C.stats(o.x).ruleAdherence; return fin(v) ? +v.toFixed(1) : null; }), borderColor: COL.acc, pointRadius: 2 },
      { label: 'Risk consistency %', data: ms.map(o => { const v = C.stats(o.x).riskConsistency; return fin(v) ? +v.toFixed(1) : null; }), borderColor: COL.warn, pointRadius: 2 },
      { label: 'Clean entries %', data: ms.map(o => clean(o.x)), borderColor: COL.pos, pointRadius: 2 }], { min: 0, max: 100, ticks: { callback: v => v + '%' } }));
  });
  return h;
}

/* ================= PAYOUTS ================= */
const PAY_METHODS = ['Bank transfer', 'Crypto (USDT)', 'Crypto (USDC)', 'Rise', 'Wise', 'PayPal', 'Deel', 'Other'];
const fCur = (v, cur) => fin(v) ? `${esc(cur)} ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
function payoutLine(year) {
  const st = C.payoutStats([...S.payouts.values()].filter(p => String(p.date).startsWith(year)));
  const cs = Object.entries(st.byCur);
  return cs.length ? cs.map(([c, v]) => fCur(v.received, c)).join(' · ') : '—';
}
function vPayouts() {
  const all = [...S.payouts.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
  let h = `<div class="hd"><h2>Payouts received</h2><button class="btn pri sm" data-act="payout-new">Record a payout</button><div class="sub">Only payouts you've actually received. Reinvested means money from a payout you put back into trading, such as new challenge fees.</div></div>`;
  if (!all.length) return h + '<div class="empty">No payouts recorded yet.</div>';
  const st = C.payoutStats(all), curs = Object.keys(st.byCur);
  h += curs.map(c => { const v = st.byCur[c]; return `<div class="kpis" style="margin-bottom:10px">${kpi(`Total received · ${esc(c)}`, fCur(v.received, c), `${v.count} payout${v.count > 1 ? 's' : ''}`)}${kpi('Reinvested', fCur(v.reinvested, c), v.received ? pc(v.reinvested / v.received) + ' of received' : '')}${kpi('Retained', fCur(v.retained, c), v.received ? pc(v.retained / v.received) + ' of received' : '')}${kpi('Net cashflow after reinvestment', `<span class="${tone(v.net)}">${fCur(v.net, c)}</span>`, 'Received − reinvested')}</div>`; }).join('');
  const years = [...new Set(all.map(p => String(p.date).slice(0, 4)))].sort();
  h += `<div class="grid g2 sec"><div class="panel"><h3 class="h3">Monthly payouts ${YEAR}</h3><div class="ch"><canvas id="poM"></canvas></div></div>
    <div class="panel"><h3 class="h3">By prop firm</h3><table><thead><tr><th>Firm</th>${curs.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${Object.entries(st.byFirm).sort((x, y) => (Object.values(y[1])[0] || 0) - (Object.values(x[1])[0] || 0)).map(([f, v]) => `<tr><td>${esc(f)}</td>${curs.map(c => `<td>${v[c] ? fCur(v[c], c) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <h3 class="h3" style="margin-top:14px">By year</h3><table><thead><tr><th>Year</th>${curs.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${years.map(y => { const ys = C.payoutStats(all.filter(p => String(p.date).startsWith(y))); return `<tr><td>${y}</td>${curs.map(c => `<td>${ys.byCur[c] ? fCur(ys.byCur[c].received, c) : '—'}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div></div>`;
  h += `<div class="sec panel"><h3 class="h3">All payouts</h3><div class="scroll"><table><thead><tr><th>Date</th><th>Firm</th><th>Account</th><th>Amount</th><th>Reinvested</th><th>Method</th><th>Reference</th><th>Notes</th><th></th></tr></thead><tbody>
    ${all.map(p => { const ac = S.accounts.get(p.acct); return `<tr><td>${esc(p.date)}</td><td>${esc(p.firm)}</td><td>${esc(ac ? ac.name : p.acctName || '—')}</td><td>${fCur(N(p.amount), p.currency)}</td><td>${fCur(N(p.reinvested), p.currency)}</td><td>${esc(p.method || '')}</td><td>${esc(p.ref || '')}</td><td style="white-space:normal">${esc(p.notes || '')}</td><td><button class="btn sm" data-act="payout-edit" data-id="${esc(p.id)}">Edit</button></td></tr>`; }).join('')}</tbody></table></div></div>`;
  after(() => {
    const ys = C.payoutStats(all.filter(p => String(p.date).startsWith(String(YEAR))));
    chart('poM', barCfg(MONTHS.map(n => n.slice(0, 3)), Object.entries(ys.byMonth).map(([c, arr], i) => ({ label: c, data: arr, backgroundColor: ACOL[i % ACOL.length] })), { yfmt: { ticks: { callback: v => Number(v).toLocaleString() } } }));
  });
  return h;
}
function payoutForm(p) {
  const firms = [...new Set([...S.accounts.values()].map(a => a.name.replace(/\s+[A-Z]$/, '')).concat([...S.payouts.values()].map(x => x.firm)).filter(Boolean))];
  openDlg(p.id ? 'Edit payout' : 'Record a payout', `<div class="form">
    <label>Date received<input type="date" id="poD" value="${esc(p.date || '')}"></label>
    <label>Prop firm<input type="text" id="poF" list="poFirms" value="${esc(p.firm || '')}"><datalist id="poFirms">${firms.map(f => `<option value="${esc(f)}">`).join('')}</datalist></label>
    <label>Account<select id="poA"><option value="">—</option>${G.accounts.map(a => `<option value="${esc(a.id)}"${p.acct === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <label>Amount received<input type="text" inputmode="decimal" id="poAmt" value="${esc(p.amount ?? '')}"></label>
    <label>Currency<input type="text" id="poC" list="poCurs" value="${esc(p.currency || 'USD')}"><datalist id="poCurs">${['USD', 'EUR', 'GBP', 'USDT', 'USDC', 'PKR'].map(c => `<option value="${c}">`).join('')}</datalist></label>
    <label>Payment method<input type="text" id="poM2" list="poMeth" value="${esc(p.method || '')}"><datalist id="poMeth">${PAY_METHODS.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
    <label>Amount reinvested<input type="text" inputmode="decimal" id="poRe" value="${esc(p.reinvested ?? '0')}"></label>
    <label>Transaction reference (optional)<input type="text" id="poRef" value="${esc(p.ref || '')}"></label></div>
    <label class="fl" style="margin-top:10px">Notes (optional)<textarea id="poN" rows="2">${esc(p.notes || '')}</textarea></label>`,
  `${p.id ? `<button class="btn dan" data-act="payout-del" data-id="${esc(p.id)}" style="margin-right:auto">Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn pri" data-act="payout-save" data-id="${esc(p.id || '')}">Save payout</button>`);
}
async function savePayout(id) {
  const amt = N($('#poAmt').value), re = N($('#poRe').value), d = $('#poD').value, firm = $('#poF').value.trim(), cur = $('#poC').value.trim().toUpperCase();
  const errs = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) errs.push('a date'); if (!firm) errs.push('the prop firm'); if (amt === null || amt <= 0) errs.push('a positive amount');
  if (!cur) errs.push('a currency'); if (re === null || re < 0) errs.push('a reinvested amount (0 if none)'); else if (amt !== null && re > amt) errs.push('a reinvested amount no larger than the payout');
  if (errs.length) { toast('Enter ' + errs.join(', '), true); return; }
  const old = id ? S.payouts.get(id) : null;
  const ac = S.accounts.get($('#poA').value);
  await put('payouts', { ...(old || { id: uid('p'), createdAt: Date.now() }), date: d, firm, acct: ac ? ac.id : '', acctName: ac ? ac.name : '', amount: amt, currency: cur, method: $('#poM2').value.trim(), ref: $('#poRef').value.trim(), notes: $('#poN').value.trim(), reinvested: re });
  closeDlg(); toast('Payout saved');
}

/* ================= Events ================= */
function go(view) { if (location.hash !== '#' + view) location.hash = view; else { UI.view = view; schedule(); } }
function route() { const v = location.hash.slice(1); UI.view = VIEWS.includes(v) ? v : 'overview'; schedule(); }
addEventListener('hashchange', route);
$('#bMenu').onclick = () => document.body.classList.toggle('navopen'); $('#scrim').onclick = () => document.body.classList.remove('navopen');
$('#bSettings').onclick = settingsDlg; $('#bTheme').onclick = themeDlg; $('#bData').onclick = dataDlg; $('#bMethod').onclick = methodDlg;

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, id = b.dataset.id;
  if (b.tagName === 'SELECT') return;
  switch (act) {
    case 'ym': case 'om': { const n = UI.month + +b.dataset.d;
      if (n < 1) { if (YEAR > firstYear()) { setYear(YEAR - 1); UI.month = 12; } }
      else if (n > 12) { setYear(YEAR + 1); UI.month = 1; }
      else UI.month = n;
      schedule(); break; }
    case 'cm': case 'mm': UI.month = Math.min(12, Math.max(1, UI.month + +b.dataset.d)); schedule(); break;
    case 'wk': case 'cw': case 'ww': { const nw = C.addDays(UI.week, +b.dataset.d), y = C.parse(nw).y, ye = C.parse(C.addDays(nw, 6)).y;
      // A week belongs to the year that holds its Monday, except the first week, which may start in late December.
      const target = nw > C.mondayOf(Y1) ? YEAR + 1 : nw < C.mondayOf(Y0) ? YEAR - 1 : YEAR;
      if (target !== YEAR) { if (target < firstYear()) break; setYear(target); }
      UI.week = nw; schedule(); break; }
    case 'yr': setYear(YEAR + +b.dataset.d); break;
    case 'cal': UI.cal = b.dataset.m; schedule(); break;
    case 'method': methodDlg(); break;
    case 'gocal': UI.cal = 'month'; go('calendar'); break;
    case 'ovp': UI.ovp = b.dataset.m === 'year' ? 'year' : 'month'; try { localStorage.setItem('tj.ovp', UI.ovp); } catch {} schedule(); break;
    case 'ovm': UI.month = +b.dataset.m; UI.ovp = 'month'; try { localStorage.setItem('tj.ovp', 'month'); } catch {} schedule(); break;
    case 'goday': if (setDate(b.dataset.d)) { closeDlg(); go('journal'); } break;
    case 'ds': setDs(b.dataset.v); break;
    case 'theme': applyTheme(b.dataset.k, true); themeDlg(); break;
    case 'my-y': { const y = +b.dataset.y; UI.myYears.has(y) ? UI.myYears.delete(y) : UI.myYears.add(y); schedule(); break; }
    case 'my-all': { const ys = [...new Set(G.all.filter(t => rtype(t) === UI.ds).map(t => +t.date.slice(0, 4)))]; UI.myYears = new Set(ys.length ? ys : [YEAR]); schedule(); break; }
    case 'my-types': UI.myTypes = !UI.myTypes; schedule(); break;
    case 'year': setYear(b.dataset.y); if (UI.view === 'multiyear') go('overview'); break;
    case 'gomonth': UI.month = +b.dataset.m; UI.cal = 'month'; schedule(); break;
    case 'jd': setDate(C.addDays(UI.date, +b.dataset.d)); break;
    case 'jtoday': setDate(today()); break;
    case 'add': case 'addone': { const t = blankTrade(UI.date, b.dataset.i, b.dataset.k); UI.drafts.set(t.id, t); schedule(); after(() => { const el = document.querySelector(`.editor[data-id="${t.id}"]`); if (el) { el.scrollIntoView({ block: 'center' }); const f = el.querySelector('input[data-f="setupValid"]'); f && f.focus(); } }); break; }
    case 'addall': G.c.instruments.forEach(i => G.c.candles.forEach(k => { const t = blankTrade(UI.date, i, k); UI.drafts.set(t.id, t); })); schedule(); break;
    case 'another': { const src = S.trades.get(id); if (!src) break; const t = blankTrade(src.date, src.instrument, src.candle); t._dupOk = true; t.session = src.session; UI.drafts.set(t.id, t); schedule(); break; }
    case 'edit': { const src = S.trades.get(id); if (!src) break; const d = JSON.parse(JSON.stringify({ ...src, _new: false })); const pk = C.patterns(src);
      d.emotions = pk.filter(k => k[0] === 'e').map(k => k.slice(2)); d.struggles = pk.filter(k => k[0] === 's').map(k => k.slice(2)); delete d.tags; d.images = d.images || [];
      UI.drafts.set(id, d); schedule(); break; }
    case 'cancel': { const d = UI.drafts.get(id); if (d) dropAssets(d._uploaded); UI.drafts.delete(id); schedule(); break; }
    case 'imgdel': { const d = UI.drafts.get(id); if (!d) break; const im = d.images[+b.dataset.i]; if (!im) break;
      if (!(await ask('Remove image', 'Remove this image from the entry?' + ((d._uploaded || []).includes(im.id) ? '' : ' It is deleted for good when you save the entry.'), 'Remove', true))) break;
      d.images.splice(+b.dataset.i, 1);
      if ((d._uploaded || []).includes(im.id)) { d._uploaded = d._uploaded.filter(x => x !== im.id); dropAssets([im.id]); } else (d._removed = d._removed || []).push(im.id);
      refreshEditor(id); break; }
    case 'viewimg': viewImages(id, +b.dataset.i); break;
    case 'payout-new': payoutForm({ date: clampY(today()) > today() ? today() : clampY(today()), currency: 'USD', reinvested: '0' }); break;
    case 'payout-edit': payoutForm(S.payouts.get(id)); break;
    case 'payout-save': await savePayout(id); break;
    case 'payout-del': { const p = S.payouts.get(id); closeDlg(); if (p && await ask('Delete payout', `Delete the ${esc(p.currency)} ${esc(p.amount)} payout from ${esc(p.firm)} on ${esc(p.date)}?`, 'Delete', true)) { await del('payouts', id); toast('Payout deleted'); } break; }
    case 'ps': UI.psPeriod = Math.min(12, Math.max(0, UI.psPeriod + +b.dataset.d)); schedule(); break;
    case 'save': await saveDraft(id); break;
    case 'saveall': { const ids = [...UI.drafts.values()].filter(t => t.date === UI.date).map(t => t.id); for (const x of ids) { if (!(await saveDraft(x))) break; } break; }
    case 'discardall': if (await ask('Discard unsaved entries', 'Remove all unsaved entries for this day?', 'Discard', true)) { [...UI.drafts.values()].filter(t => t.date === UI.date).forEach(t => { dropAssets(t._uploaded); UI.drafts.delete(t.id); }); schedule(); } break;
    case 'deltrade': { const t = S.trades.get(id); const ni = t ? (t.images || []).length : 0; if (t && await ask('Delete entry', `Delete ${esc(t.instrument)} ${esc(t.candle)} on ${esc(longDate(t.date))}${ni ? ` and its ${ni} chart image${ni > 1 ? 's' : ''}` : ''}? All statistics will recalculate.`, 'Delete', true)) { await del('trades', id); dropAssets((t.images || []).map(im => im.id)); toast('Entry deleted'); } break; }
    case 'fillusd': { const ed = b.closest('.editor'), t = UI.drafts.get(ed.dataset.id); const r = N(t.actualR); if (r === null) { toast('Enter the actual R first', true); break; }
      let n = 0; (t.alloc || []).forEach(a => { const ac = S.accounts.get(a.acct); const risk = N(a.risk) ?? N(ac && ac.risk); if (String(a.pnl ?? '').trim() === '' && risk !== null) { a.pnl = String(+(r * risk).toFixed(2)); n++; } });
      toast(n ? `Filled ${n} blank value${n > 1 ? 's' : ''}` : 'Nothing to fill — needs a risk value and an empty $ field', !n); refreshEditor(t.id); break; }
    case 'nosetup': { const cur = S.days.get(UI.date) || { id: UI.date, date: UI.date, notes: '' }; await put('days', { ...cur, noSetups: !cur.noSetups }); break; }
    case 'savenote': { const cur = S.days.get(UI.date) || { id: UI.date, date: UI.date, noSetups: false }; await put('days', { ...cur, notes: $('#daynote').value }); toast('Note saved'); break; }
    case 'ma-i': case 'ma-c': { const set = act === 'ma-i' ? UI.maInst : UI.maCand; set.has(b.dataset.v) ? set.delete(b.dataset.v) : set.add(b.dataset.v); schedule(); break; }
    case 'ma-clear': UI.maInst.clear(); UI.maCand.clear(); schedule(); break;
    case 'drill': drillDlg(b.querySelector('td').childNodes[0].textContent, UI._drill[b.dataset.k] || []); break;
    case 'drillg': { let ts = G.trades; const p = UI.maPeriod; if (p) { const [a, z] = monthRange(p); ts = ts.filter(t => t.date >= a && t.date <= z); } drillDlg(`${b.dataset.v} trades`, ts.filter(t => t[b.dataset.g] === b.dataset.v)); break; }
    case 'preset': { if (S.accounts.size) break; for (let i = 0; i < PRESET.length; i++) { const p = PRESET[i]; await put('accounts', { ...p, id: 'acct-' + p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), order: i, status: 'Active', phaseStart: null, risk: null, snapshots: p.snapshots.map(sn => ({ ...sn, sid: uid('s'), at: Date.now() })) }); } toast('Accounts created'); break; }
    case 'acct-open': UI.acct = id || null; if (UI.view !== 'accounts') go('accounts'); else schedule(); break;
    case 'acct-new': acctForm({ phase: 'p1', status: 'Active', targets: {} }); break;
    case 'acct-edit': acctForm(S.accounts.get(id)); break;
    case 'acct-save': {
      const size = N($('#afSize').value), name = $('#afName').value.trim();
      if (!name || size === null || size <= 0) { toast('Name and a positive account size are required', true); break; }
      const old = id ? S.accounts.get(id) : null;
      const o = { ...(old || { id: 'acct-' + uid(''), order: S.accounts.size, snapshots: [] }), name, challenge: $('#afCh').value.trim(), size, phase: $('#afPh').value, phaseStart: N($('#afPS').value), status: $('#afSt').value,
        targets: { p1: N($('#afT1').value), p2: N($('#afT2').value), funded: N($('#afT3').value) }, risk: N($('#afR').value) };
      await put('accounts', o); closeDlg(); toast('Account saved'); break; }
    case 'acct-del': { const ac = S.accounts.get(id); const used = G.live.filter(t => C.allocFor(t, id)).length; closeDlg();
      if (await ask('Delete account', `Delete ${esc(ac.name)}? ${used} trade allocation(s) reference it; those trades stay in your journal and model statistics, but this account's dollar figures will no longer be shown.`, 'Delete account', true)) { await del('accounts', id); UI.acct = null; } break; }
    case 'snap-add': { const ac = S.accounts.get(id), d = $('#snD').value, bal = N($('#snB').value), eq = $('#snE').value.trim();
      if (!d || bal === null) { toast('Enter a date and a numeric balance', true); break; }
      if (eq && N(eq) === null) { toast('Equity must be a number', true); break; }
      await put('accounts', { ...ac, snapshots: [...(ac.snapshots || []), { sid: uid('s'), date: d, balance: bal, equity: eq ? N(eq) : null, note: $('#snN').value.trim(), at: Date.now() }] }); toast('Balance updated'); break; }
    case 'snap-del': { const ac = S.accounts.get(id); if (await ask('Remove balance update', 'Remove this balance update? The balance will be recalculated from earlier updates and trades.', 'Remove', true)) await put('accounts', { ...ac, snapshots: (ac.snapshots || []).filter(sn => (sn.sid || sn.date) !== b.dataset.s) }); break; }
    case 'settings-save': {
      const list = v => v.split(',').map(x => x.trim()).filter(Boolean);
      const o = { ...(S.settings || {}), timezone: $('#stTz').value.trim() || DEF.timezone, instruments: list($('#stIns').value), candles: list($('#stCan').value), sessions: list($('#stSes').value), exitReasons: list($('#stEx').value), maxPerDay: N($('#stMax').value), verdictThreshold: N($('#stThr').value) ?? 70, firstYear: Math.floor(N($('#stFY').value) || 2026) };
      try { new Intl.DateTimeFormat('en', { timeZone: o.timezone }); } catch { toast('Unknown timezone', true); break; }
      if (!o.instruments.length || !o.candles.length) { toast('Keep at least one instrument and one candle time', true); break; }
      await putSettings(o); closeDlg(); toast('Settings saved'); break; }
    case 'arch-out': await exportArchive(); break;
    case 'csv-out': await offerFile(`trading-journal-trades-all-years-${today()}.csv`, toCSV()); break;
    case 'backup': await offerFile(`trading-journal-backup-all-years-${today()}.json`, JSON.stringify(dumpObj(), null, 1)); break;
    case 'copy': try { await navigator.clipboard.writeText($('#dataTxt').value); toast('Copied'); } catch { $('#dataTxt').select(); toast('Select-all done — press Ctrl/Cmd+C', true); } break;
  }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.acard')) { e.preventDefault(); e.target.click(); } });
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'jdate') { if (!setDate(t.value)) toast(`Choose a date from ${firstYear()} onward`, true); return; }
  if (t.id === 'yearSel') { setYear(t.value); return; }
  if (t.id === 'dsSel') { setDs(t.value); return; }
  if (t.id === 'csvIn' && t.files[0]) { await importCSV(await t.files[0].text()); t.value = ''; return; }
  if (t.id === 'archIn' && t.files[0]) { await importArchive(new Uint8Array(await t.files[0].arrayBuffer())); t.value = ''; return; }
  if (t.id === 'bkIn' && t.files[0]) { await restore(await t.files[0].text()); t.value = ''; return; }
  const act = t.dataset.act;
  if (act === 'om-year' || act === 'pick-year') { setYear(+t.value); return; }
  if (act === 'om-set' || act === 'cm-set' || act === 'mm-set') { UI.month = +t.value; schedule(); return; }
  if (act === 'cw-set' || act === 'ww-set') { UI.week = t.value; schedule(); return; }
  if (act === 'ma-period') { UI.maPeriod = +t.value; schedule(); return; }
  if (act === 'ps-set') { UI.psPeriod = +t.value; schedule(); return; }
  if (act === 'my-meas') { UI.myMeasure = t.value; schedule(); return; }
  if (act === 'my-month') { UI.myMonth = +t.value; schedule(); return; }
  editorInput(e, true);
});
document.addEventListener('input', e => editorInput(e, false));
document.addEventListener('click', e => { const b = e.target.closest('.editor [data-f="emo"], .editor [data-f="str"]'); if (b) editorInput({ target: b }, true); });
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData && e.clipboardData.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  let ed = e.target.closest && e.target.closest('.editor');
  if (!ed) { const all = document.querySelectorAll('.editor'); if (all.length === 1) ed = all[0]; }
  if (!ed) { if (UI.view === 'journal') toast('Open an entry (Edit) to paste a screenshot into it', true); return; }
  e.preventDefault(); uploadImages(ed.dataset.id, files);
});
function editorInput(e, structural) {
  const el = e.target, ed = el.closest && el.closest('.editor'); if (!ed || !el.dataset.f) return;
  const t = UI.drafts.get(ed.dataset.id); if (!t) return;
  const f = el.dataset.f;
  if (f === 'emo' || f === 'str') { const arr = f === 'emo' ? (t.emotions = t.emotions || []) : (t.struggles = t.struggles || []); const k = el.dataset.k; arr.includes(k) ? arr.splice(arr.indexOf(k), 1) : arr.push(k); refreshEditor(t.id); return; }
  if (f === 'imgfile') { if (!structural) return; const files = [...el.files]; el.value = ''; uploadImages(t.id, files); return; }
  if (f === 'imgcap') { const im = (t.images || [])[+el.dataset.i]; if (im) im.caption = el.value; snapshotHot(); return; }
  if (f === 'setupValid' || f === 'executed') { if (!structural) return; t[f] = el.value === '1'; refreshEditor(t.id); return; }
  if (f === 'recordType') { if (!structural) return; t.recordType = el.value; refreshEditor(t.id); return; }
  if (f === 'acct') { if (!structural) return; t.alloc = t.alloc || []; if (el.checked) { if (!t.alloc.find(a => a.acct === el.dataset.a)) t.alloc.push({ acct: el.dataset.a, pnl: '', risk: '' }); } else t.alloc = t.alloc.filter(a => a.acct !== el.dataset.a); refreshEditor(t.id); return; }
  if (f === 'pnl' || f === 'risk') { const a = (t.alloc || []).find(x => x.acct === el.dataset.a); if (a) a[f] = el.value; snapshotHot(); return; }
  t[f] = el.value;
  if (f === 'actualR' || f === 'modelR') { const tag = ed.querySelector('.edh .note'); if (tag) tag.textContent = 'Trade gap: ' + fR(C.gap(t)); }
  snapshotHot();
}

/* ================= Hot-reload state ================= */
function snapshotHot() { /* registered once below */ }
const hot = window.claude && window.claude.hot;
function hotState() { return { view: UI.view, year: YEAR, ds: UI.ds, date: UI.date, month: UI.month, week: UI.week, cal: UI.cal, acct: UI.acct, maPeriod: UI.maPeriod, drafts: [...UI.drafts.values()] }; }
function start(d) {
  d = d || {};
  if (d.year) setYearVars(+d.year); if (d.ds && RTL[d.ds]) UI.ds = d.ds;
  if (d.date) UI.date = d.date; if (d.month) UI.month = d.month; if (d.week) UI.week = d.week; if (d.cal) UI.cal = d.cal; if (d.acct) UI.acct = d.acct; if (d.maPeriod) UI.maPeriod = d.maPeriod;
  (d.drafts || []).forEach(t => t && t.id && UI.drafts.set(t.id, t));
  if (hot && hot.snapshot) try { hot.snapshot(hotState); } catch {}
  route(); status(); initStore();
}
if (hot && hot.ready) hot.ready(start); else start(hot && hot.data || {});
window.__TJ = { S, UI, put, del, render, C, schedule, after, openDlg, closeDlg, ask, toast, esc, today, uid, MONTHS, getG: () => G || (buildCache(), G), assets: () => ASSETS, blobSrc, backend: () => BE, offerFile, year: () => YEAR, firstYear };
}
