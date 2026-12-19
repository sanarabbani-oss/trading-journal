/* Trading Journal — Achievements: certificate gallery, timeline, privacy masks and social showcase. */
{
'use strict';
const T = window.__TJ;
const { C, S, esc } = T;
const N = C.num;

const TYPES = [
  { k: 'started', l: 'Challenge started', cat: 'start' },
  { k: 'p1', l: 'Phase 1 passed', cat: 'eval' },
  { k: 'p2', l: 'Phase 2 passed', cat: 'eval' },
  { k: 'funded', l: 'Funded trader', cat: 'funded' },
  { k: 'payout', l: 'Payout received', cat: 'payout' },
  { k: 'purchased', l: 'New account purchased', cat: 'start' },
  { k: 'upgrade', l: 'Account upgrade', cat: 'funded' },
  { k: 'other', l: 'Other achievement', cat: 'other' }
];
const TY = Object.fromEntries(TYPES.map((t, i) => [t.k, { ...t, i }]));
const CATL = { eval: 'Evaluation', funded: 'Funded', payout: 'Payout', start: 'Milestone', other: 'Achievement' };
const MONTHS = T.MONTHS;
const fmtD = d => { if (!d) return '—'; const p = C.parse(d); return `${MONTHS[p.m - 1]} ${p.d}, ${p.y}`; };
const fmtM = d => { const p = C.parse(d); return `${MONTHS[p.m - 1]} ${p.y}`; };
const money = v => N(v) === null ? '' : '$' + N(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
const cur = (v, c) => N(v) === null ? '' : `${c || 'USD'} ${N(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const certs = () => [...S.certs.values()];
const label = c => (TY[c.type] || TY.other).l;
const cat = c => (TY[c.type] || TY.other).cat;

const A = {
  mode: 'gallery', group: 'date', firm: '', acct: '', type: '', sort: 'desc',
  sc: { layout: 'single', ratio: '9:16', sel: [], idx: 0, headline: '', handle: '', period: 'year', month: 1, acctFilter: '', auto: 0, masks: true,
    show: { firm: true, size: true, type: true, date: true, title: true, notes: false, acctName: false, payout: true, login: false, ref: false, txref: false } }
};

/* ---------- Certificate rendering (SVG keeps the certificate's own proportions at any size) ---------- */
let sid = 0;
function certSvg(c, o = {}) {
  const p = c.preview;
  if (!p || !p.id) {
    const isPdf = c.file && c.file.type === 'application/pdf';
    return `<div class="noprev ${o.cls || ''}"><span>${isPdf ? 'PDF — no preview' : c.file ? 'No preview' : 'No certificate file'}</span></div>`;
  }
  const w = p.w || 1600, h = p.h || 1131, href = T.blobSrc(p.id);
  const ms = o.masks === false ? [] : (c.masks || []);
  const n = ++sid, solid = c.maskStyle === 'solid';
  const rects = ms.map(m => `<rect x="${(m.x * w).toFixed(1)}" y="${(m.y * h).toFixed(1)}" width="${(m.w * w).toFixed(1)}" height="${(m.h * h).toFixed(1)}"/>`).join('');
  const maskLayer = !ms.length ? '' : solid
    ? `<g style="fill:var(--p1)">${rects}</g>`
    : `<g clip-path="url(#cp${n})"><image href="${href}" width="${w}" height="${h}" filter="url(#bl${n})"/><rect width="${w}" height="${h}" style="fill:var(--bg)" opacity=".55"/></g>`;
  return `<svg class="cert ${o.cls || ''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(label(c) + ' certificate' + (c.firm ? ', ' + c.firm : ''))}">
    ${ms.length && !solid ? `<defs><filter id="bl${n}" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="${(Math.max(w, h) / 70).toFixed(1)}"/></filter><clipPath id="cp${n}">${rects}</clipPath></defs>` : ''}
    <image href="${href}" width="${w}" height="${h}"/>${maskLayer}</svg>`;
}

/* ---------- Timeline items: recorded certificates/milestones + payouts from the Payouts tab ---------- */
function timelineItems(f = {}) {
  const cs = certs();
  const items = cs.map(c => ({ date: c.date, type: c.type, firm: c.firm, acct: c.acct, acctName: c.acctName, size: c.size, title: c.title, amount: c.payoutAmount, currency: c.payoutCurrency, cert: c }));
  for (const p of S.payouts.values()) {
    const dup = cs.some(c => c.type === 'payout' && c.date === p.date && String(c.firm || '').toLowerCase() === String(p.firm || '').toLowerCase());
    if (!dup) items.push({ date: p.date, type: 'payout', firm: p.firm, acct: p.acct, acctName: p.acctName, size: null, title: '', amount: p.amount, currency: p.currency, payout: p });
  }
  return items.filter(x => x.date && (!f.acct || x.acct === f.acct) && (!f.firm || x.firm === f.firm) && (!f.from || x.date >= f.from) && (!f.to || x.date <= f.to))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (TY[a.type] || TY.other).i - (TY[b.type] || TY.other).i));
}

/* ---------- Main view ---------- */
function view() {
  const G = T.getG();
  const tabs = [['gallery', 'Gallery'], ['timeline', 'Timeline'], ['showcase', 'Showcase']];
  let h = `<div class="hd"><h2>Achievements</h2><div class="seg">${tabs.map(([k, l]) => `<button class="btn sm ${A.mode === k ? 'pri' : ''}" data-act="ach-mode" data-m="${k}">${l}</button>`).join('')}</div>
    <button class="btn sm pri" data-act="ach-new">Add achievement</button>
    <div class="sub">Certificates and milestones you've recorded, linked to their prop firm and account. Nothing appears here unless you add it.</div></div>`;
  if (A.mode === 'gallery') h += gallery(G);
  else if (A.mode === 'timeline') h += timelineView(G);
  else h += showcase(G);
  return h;
}
function filterBar(G, withType = true) {
  const firms = [...new Set(certs().map(c => c.firm).filter(Boolean))].sort();
  const accts = [...new Map(certs().filter(c => c.acct || c.acctName).map(c => [c.acct || c.acctName, c.acctName || c.acct])).entries()];
  return `<div class="seln fbar">
    <select data-ach="firm" aria-label="Prop firm"><option value="">All firms</option>${firms.map(f => `<option${A.firm === f ? ' selected' : ''}>${esc(f)}</option>`).join('')}</select>
    <select data-ach="acct" aria-label="Account"><option value="">All accounts</option>${accts.map(([k, n]) => `<option value="${esc(k)}"${A.acct === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
    ${withType ? `<select data-ach="type" aria-label="Achievement type"><option value="">All types</option>${TYPES.map(t => `<option value="${t.k}"${A.type === t.k ? ' selected' : ''}>${t.l}</option>`).join('')}</select>` : ''}
  </div>`;
}
function filtered() {
  return certs().filter(c => (!A.firm || c.firm === A.firm) && (!A.acct || (c.acct || c.acctName) === A.acct) && (!A.type || c.type === A.type))
    .sort((a, b) => (A.sort === 'desc' ? (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) : (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) || (TY[a.type] || TY.other).i - (TY[b.type] || TY.other).i);
}
function card(c) {
  return `<button class="cc cat-${cat(c)}" data-act="ach-open" data-id="${esc(c.id)}">
    <div class="ccimg">${certSvg(c)}</div>
    <div class="ccb"><span class="ccbadge">${esc(label(c))}</span><strong>${esc(c.title || c.firm || label(c))}</strong>
      <span class="mut">${esc([c.firm, money(c.size)].filter(Boolean).join(' · '))}</span><span class="note">${esc(fmtD(c.date))}${(c.masks || []).length ? ' · masked' : ''}</span></div></button>`;
}
function gallery(G) {
  const all = certs();
  if (!all.length) return `<div class="empty">No achievements yet. Use “Add achievement” to upload a certificate (image or PDF) or record a milestone such as a challenge you started.</div>`;
  const list = filtered();
  const counts = TYPES.map(t => [t, all.filter(c => c.type === t.k).length]).filter(x => x[1]);
  let h = `<div class="kpis" style="margin-bottom:12px">${counts.map(([t, n]) => `<div class="kpi cat-${t.cat} kk"><span class="l">${t.l}</span><span class="v">${n}</span></div>`).join('')}</div>`;
  h += `<div class="seln" style="margin-bottom:12px">${filterBar(G)}
    <select data-ach="group" aria-label="Group by">${[['date', 'Group by month'], ['firm', 'Group by prop firm'], ['account', 'Group by account'], ['type', 'Group by achievement']].map(([k, l]) => `<option value="${k}"${A.group === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <select data-ach="sort" aria-label="Order"><option value="desc"${A.sort === 'desc' ? ' selected' : ''}>Newest first</option><option value="asc"${A.sort === 'asc' ? ' selected' : ''}>Oldest first</option></select></div>`;
  if (!list.length) return h + '<div class="empty">Nothing matches these filters.</div>';
  const key = c => A.group === 'firm' ? (c.firm || 'No firm') : A.group === 'account' ? (c.acctName || 'No account') : A.group === 'type' ? label(c) : fmtM(c.date);
  const groups = new Map(); list.forEach(c => { const k = key(c); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
  if (A.group === 'type') { const ord = [...groups.keys()].sort((a, b) => TYPES.findIndex(t => t.l === a) - TYPES.findIndex(t => t.l === b)); const g2 = new Map(ord.map(k => [k, groups.get(k)])); groups.clear(); g2.forEach((v, k) => groups.set(k, v)); }
  for (const [k, cs] of groups) h += `<div class="sec"><h3 class="ghd">${esc(k)} <span class="note">${cs.length}</span></h3><div class="cgrid">${cs.map(card).join('')}</div></div>`;
  return h;
}
function timelineView(G) {
  const items = timelineItems({ firm: A.firm, acct: A.acct && S.accounts.has(A.acct) ? A.acct : '' }).filter(x => !A.acct || S.accounts.has(A.acct) || x.acctName === A.acct);
  let h = `<div class="seln" style="margin-bottom:12px">${filterBar(G, false)}</div>`;
  if (!items.length) return h + '<div class="empty">No milestones recorded yet. The timeline only shows what you add here and payouts recorded in the Payouts tab.</div>';
  const years = new Map(); items.forEach(x => { const y = x.date.slice(0, 4); if (!years.has(y)) years.set(y, []); years.get(y).push(x); });
  h += `<div class="tl">${[...years].map(([y, xs]) => `<h3 class="ghd">${y}</h3>${xs.map(x => `
    <div class="tli cat-${(TY[x.type] || TY.other).cat}"><span class="tld"></span>
      <div class="tlc"><div class="note">${esc(fmtD(x.date))}</div><strong>${esc((TY[x.type] || TY.other).l)}${x.title ? ' — ' + esc(x.title) : ''}</strong>
        <div class="mut">${esc([x.firm, x.acctName, money(x.size), x.type === 'payout' && N(x.amount) !== null ? cur(x.amount, x.currency) : ''].filter(Boolean).join(' · '))}${x.payout ? ' <span class="chip">from Payouts</span>' : ''}</div></div>
      ${x.cert && x.cert.preview ? `<button class="tlt" data-act="ach-open" data-id="${esc(x.cert.id)}" aria-label="Open certificate">${certSvg(x.cert)}</button>` : ''}</div>`).join('')}`).join('')}</div>`;
  return h;
}

/* ---------- Record dialog ---------- */
function openCert(id, unmasked) {
  const c = S.certs.get(id); if (!c) return;
  const sens = [['Account ID / login', c.login], ['Certificate reference', c.certRef], ['Transaction reference', c.txRef]].filter(x => x[1]);
  const meta = [['Achievement', label(c)], ['Prop firm', c.firm], ['Account', c.acctName], ['Account size', money(c.size)], ['Date achieved', fmtD(c.date)],
    ['Payout', c.type === 'payout' ? cur(c.payoutAmount, c.payoutCurrency) : ''], ['Title', c.title], ['Notes', c.notes], ['File', c.file ? `${c.file.name || 'certificate'} (${c.file.type === 'application/pdf' ? 'PDF' : 'image'})` : '']].filter(x => x[1]);
  T.openDlg(c.title || label(c), `<div class="recimg">${certSvg(c, { masks: !unmasked })}</div>
    ${(c.masks || []).length ? `<p class="note">${unmasked ? 'Showing the original without privacy masks.' : `${c.masks.length} privacy mask${c.masks.length > 1 ? 's' : ''} applied.`} <button class="linkb" data-act="ach-open" data-id="${esc(c.id)}" data-u="${unmasked ? '' : '1'}">${unmasked ? 'Apply masks' : 'Show original'}</button></p>` : ''}
    <dl class="meta">${meta.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}
    ${sens.map(([k, v]) => `<dt>${k}</dt><dd><span class="sens" data-v="${esc(v)}">${'•'.repeat(Math.min(12, String(v).length))}</span> <button class="linkb" data-act="ach-reveal">Show</button></dd>`).join('')}</dl>
    <p class="note">Sensitive fields are never shown in showcase mode unless you switch them on there.</p>`,
  `<button class="btn dan" data-act="ach-del" data-id="${esc(c.id)}" style="margin-right:auto">Delete</button>
   ${c.preview ? `<button class="btn" data-act="ach-mask" data-id="${esc(c.id)}">Privacy masks</button>` : ''}
   ${c.file ? `<button class="btn" data-act="ach-dl" data-id="${esc(c.id)}">Download original</button>` : ''}
   <button class="btn" data-act="ach-show1" data-id="${esc(c.id)}">Showcase this</button>
   <button class="btn pri" data-act="ach-edit" data-id="${esc(c.id)}">Edit details</button>`);
}

/* ---------- Add / edit form ---------- */
function form(c) {
  const G = T.getG(), assets = T.assets();
  const firms = [...new Set(G.accounts.map(a => a.name.replace(/\s+[A-Z]$/, '')).concat(certs().map(x => x.firm), [...S.payouts.values()].map(p => p.firm)).filter(Boolean))];
  const isNew = !c.id;
  T.openDlg(isNew ? 'Add achievement' : 'Edit achievement', `<div class="form">
    <label>Achievement type<select id="afType">${TYPES.map(t => `<option value="${t.k}"${c.type === t.k ? ' selected' : ''}>${t.l}</option>`).join('')}</select></label>
    <label>Date achieved<input type="date" id="afDate" value="${esc(c.date || '')}"></label>
    <label>Prop firm<input type="text" id="afFirm" list="afFirms" value="${esc(c.firm || '')}"><datalist id="afFirms">${firms.map(f => `<option value="${esc(f)}">`).join('')}</datalist></label>
    <label>Account<select id="afAcct"><option value="">—</option>${G.accounts.map(a => `<option value="${esc(a.id)}"${c.acct === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}${c.acct && !S.accounts.has(c.acct) ? `<option value="${esc(c.acct)}" selected>${esc(c.acctName || 'Removed account')}</option>` : ''}</select></label>
    <label>Account size ($)<input type="text" inputmode="decimal" id="afSize" value="${esc(c.size ?? '')}"></label>
    <label>Title (optional)<input type="text" id="afTitle" value="${esc(c.title || '')}" placeholder="e.g. First funded account"></label>
  </div>
  <div class="form payf" style="margin-top:10px;${c.type === 'payout' ? '' : 'display:none'}">
    <label>Payout amount<input type="text" inputmode="decimal" id="afPay" value="${esc(c.payoutAmount ?? '')}"></label>
    <label>Currency<input type="text" id="afCur" value="${esc(c.payoutCurrency || 'USD')}"></label>
    <label>Transaction reference (private)<input type="text" id="afTx" value="${esc(c.txRef || '')}"></label></div>
  <label class="fl" style="margin-top:10px">Personal notes (optional)<textarea id="afNotes" rows="2">${esc(c.notes || '')}</textarea></label>
  <details style="margin-top:10px"><summary class="linkb">Private details (never shown in showcase unless you switch them on)</summary><div class="form" style="margin-top:8px">
    <label>Account ID / login<input type="text" id="afLogin" value="${esc(c.login || '')}" autocomplete="off"></label>
    <label>Certificate reference number<input type="text" id="afRef" value="${esc(c.certRef || '')}" autocomplete="off"></label></div></details>
  <div class="panel" style="margin-top:12px"><div class="fl">Certificate file (image or PDF)${c.file ? ` · current: ${esc(c.file.name || 'file')}` : ''}</div>
    ${assets ? `<input type="file" id="afFile" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" style="margin-top:6px">
      <p class="note">${isNew ? 'Optional for milestones like “Challenge started”.' : 'Choose a file only to replace the current one.'} PDFs get a preview image made from their first page.</p>`
      : `<p class="note">File uploads need private cloud storage, which isn't available in this view. You can still record the milestone.</p>`}
    <div id="afProg" class="note"></div></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn pri" data-act="ach-save" data-id="${esc(c.id || '')}">Save</button>`);
  const ty = document.getElementById('afType');
  ty.addEventListener('change', () => { document.querySelector('.payf').style.display = ty.value === 'payout' ? '' : 'none'; });
  document.getElementById('afAcct').addEventListener('change', e => {
    const a = S.accounts.get(e.target.value); if (!a) return;
    const f = document.getElementById('afFirm'), s = document.getElementById('afSize');
    if (!f.value) f.value = a.name.replace(/\s+[A-Z]$/, ''); if (!s.value) s.value = a.size;
  });
}
async function imgSize(blob) {
  const url = URL.createObjectURL(blob);
  try { const im = new Image(); im.src = url; await im.decode(); return { w: im.naturalWidth, h: im.naturalHeight }; } finally { URL.revokeObjectURL(url); }
}
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }); }
async function pdfjs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  const B = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  await loadScript(B + 'pdf.worker.min.js'); // runs the PDF parser on the page itself
  await loadScript(B + 'pdf.min.js');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = B + 'pdf.worker.min.js';
  return window.pdfjsLib;
}
async function pdfPreview(file) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(4, 2200 / Math.max(v1.width, v1.height)) });
  const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  return { blob, w: cv.width, h: cv.height };
}
async function save(id) {
  const g = k => document.getElementById(k);
  const old = id ? S.certs.get(id) : null;
  const type = g('afType').value, date = g('afDate').value, firm = g('afFirm').value.trim();
  const errs = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.push('the date achieved');
  if (!firm) errs.push('the prop firm');
  const size = g('afSize').value.trim(); if (size && N(size) === null) errs.push('a numeric account size');
  const pay = g('afPay').value.trim(); if (type === 'payout' && pay && N(pay) === null) errs.push('a numeric payout amount');
  if (errs.length) { T.toast('Enter ' + errs.join(', '), true); return; }
  const fileIn = g('afFile'), file = fileIn && fileIn.files[0];
  const prog = g('afProg'), btn = document.querySelector('[data-act="ach-save"]');
  let fileRec = old ? old.file : null, preview = old ? old.preview : null, masks = old ? old.masks || [] : [], newIds = [];
  if (file) {
    const assets = T.assets();
    const ok = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
    if (!ok.includes(file.type)) { T.toast('Use a PNG, JPEG, WebP, GIF or PDF file', true); return; }
    btn.disabled = true;
    try {
      prog.textContent = 'Uploading certificate…';
      const up = await assets.upload(file, { type: file.type }); newIds.push(up.id);
      fileRec = { id: up.id, type: file.type, name: file.name || '' };
      if (file.type === 'application/pdf') {
        prog.textContent = 'Making a preview from the PDF…';
        try { const pv = await pdfPreview(file); const up2 = await assets.upload(pv.blob, { type: 'image/png' }); newIds.push(up2.id); preview = { id: up2.id, w: pv.w, h: pv.h }; }
        catch (e) { preview = null; T.toast('The PDF was saved, but a preview could not be made here. Upload a PNG or JPEG of it as well if you want it in the gallery.', true); }
      } else { const sz = await imgSize(file); preview = { id: up.id, w: sz.w, h: sz.h }; }
      masks = []; // masks belong to the old image
    } catch (e) {
      btn.disabled = false; prog.textContent = '';
      T.toast(e && e.code === 'unsupported_type' ? e.message : e && e.code === 'too_large' ? 'That file is over 32 MB' : e && e.code === 'quota_or_state' ? 'File storage is full' : 'Upload failed: ' + (e && e.code || e.message || e), true);
      dropAssets(newIds); return;
    }
  }
  const acct = g('afAcct').value, ac = S.accounts.get(acct);
  const rec = { ...(old || { id: T.uid('c'), createdAt: Date.now() }), type, date, firm, acct, acctName: ac ? ac.name : (old && old.acct === acct ? old.acctName : ''),
    size: N(size), title: g('afTitle').value.trim(), notes: g('afNotes').value.trim(), login: g('afLogin').value.trim(), certRef: g('afRef').value.trim(),
    payoutAmount: type === 'payout' ? N(pay) : null, payoutCurrency: type === 'payout' ? (g('afCur').value.trim().toUpperCase() || 'USD') : '', txRef: type === 'payout' ? g('afTx').value.trim() : '',
    file: fileRec, preview, masks, maskStyle: old ? old.maskStyle || 'blur' : 'blur', updatedAt: Date.now() };
  try { await T.put('certs', rec); } catch { dropAssets(newIds); btn.disabled = false; return; }
  if (file && old) dropAssets([old.file && old.file.id, old.preview && old.preview.id].filter(x => x && !newIds.includes(x)));
  T.closeDlg(); T.toast('Achievement saved');
  if (preview && file && !old) setTimeout(() => T.ask('Hide private details?', 'Certificates often show account numbers, names or reference numbers. Draw privacy masks over them now?', 'Add privacy masks').then(y => y && maskEditor(rec.id)), 200);
}
function dropAssets(ids) { const a = T.assets(); if (!a || !ids) return; ids.filter(Boolean).forEach(x => a.delete(x).catch(() => {})); }

/* ---------- Privacy mask editor ---------- */
function maskEditor(id) {
  const c = S.certs.get(id); if (!c || !c.preview) return;
  let ms = JSON.parse(JSON.stringify(c.masks || [])), style = c.maskStyle || 'blur';
  const w = c.preview.w || 1600, h = c.preview.h || 1131;
  T.openDlg('Privacy masks', `<p class="note" style="margin-top:0">Drag across anything private — account numbers, your name, reference numbers, QR codes. Masks apply in the gallery and in showcase mode. The original file is kept unchanged.</p>
    <div class="medit" style="aspect-ratio:${w}/${h};width:min(100%, calc(62vh * ${(w / h).toFixed(4)}))">${certSvg(c, { masks: false })}<div class="mk"></div></div>
    <div class="seln" style="margin-top:10px"><span class="note">Mask style</span><div class="seg yn"><label><input type="radio" name="mst" value="blur"${style === 'blur' ? ' checked' : ''}><span>Blur</span></label><label><input type="radio" name="mst" value="solid"${style === 'solid' ? ' checked' : ''}><span>Solid</span></label></div>
    <button class="btn sm" id="mUndo">Undo last</button><button class="btn sm" id="mClear">Clear all</button><span class="note" id="mCount"></span></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn pri" id="mSave">Save masks</button>`);
  const box = document.querySelector('.medit'), mk = box.querySelector('.mk');
  const draw = tmp => {
    mk.innerHTML = ms.concat(tmp ? [tmp] : []).map((m, i) => `<div class="mrect ${style}" style="left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%">${i < ms.length ? `<button class="mrx" data-i="${i}" aria-label="Remove mask">×</button>` : ''}</div>`).join('');
    document.getElementById('mCount').textContent = `${ms.length} mask${ms.length === 1 ? '' : 's'}`;
  };
  let start = null;
  const pt = e => { const r = box.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  box.addEventListener('pointerdown', e => { if (e.target.closest('.mrx')) return; start = pt(e); box.setPointerCapture(e.pointerId); e.preventDefault(); });
  box.addEventListener('pointermove', e => { if (start) draw(rect(start, pt(e))); });
  box.addEventListener('pointerup', e => { if (!start) return; const r = rect(start, pt(e)); start = null; if (r.w > 0.005 && r.h > 0.005) ms.push(r); draw(); });
  mk.addEventListener('click', e => { const b = e.target.closest('.mrx'); if (b) { ms.splice(+b.dataset.i, 1); draw(); } });
  document.querySelectorAll('input[name=mst]').forEach(r => r.addEventListener('change', () => { style = r.value; draw(); }));
  document.getElementById('mUndo').onclick = () => { ms.pop(); draw(); };
  document.getElementById('mClear').onclick = () => { ms = []; draw(); };
  document.getElementById('mSave').onclick = async () => { await T.put('certs', { ...S.certs.get(id), masks: ms, maskStyle: style }); T.closeDlg(); T.toast('Privacy masks saved'); };
  draw();
}

/* ---------- Showcase ---------- */
const RATIOS = { '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080], '16:9': [1920, 1080] };
const LAYOUTS = [['single', 'Single certificate'], ['collage', 'Collage'], ['timeline', 'Progression timeline'], ['summary', 'Monthly / yearly summary']];
const SHOW = [['firm', 'Prop firm'], ['size', 'Account size'], ['type', 'Achievement type'], ['date', 'Date'], ['title', 'Title'], ['notes', 'Personal notes'], ['acctName', 'Account name'], ['payout', 'Payout amounts']];
const SENS = [['login', 'Account ID / login'], ['ref', 'Certificate reference'], ['txref', 'Transaction reference']];
const withPrev = () => certs().filter(c => c.preview).sort((a, b) => (a.date < b.date ? 1 : -1));
function selCerts() { return A.sc.sel.map(id => S.certs.get(id)).filter(c => c && c.preview); }

function metaLines(c, sc) {
  const s = sc.show, out = [];
  if (s.title && c.title) out.push(['t', c.title]);
  const l2 = [s.firm ? c.firm : '', s.acctName ? c.acctName : ''].filter(Boolean).join(' · '); if (l2) out.push(['m', l2]);
  if (s.date) out.push(['d', fmtD(c.date)]);
  if (s.payout && c.type === 'payout' && N(c.payoutAmount) !== null) out.push(['p', cur(c.payoutAmount, c.payoutCurrency)]);
  if (s.notes && c.notes) out.push(['n', c.notes]);
  if (s.login && c.login) out.push(['s', 'Account ' + c.login]);
  if (s.ref && c.certRef) out.push(['s', 'Ref ' + c.certRef]);
  if (s.txref && c.txRef) out.push(['s', 'Tx ' + c.txRef]);
  return out;
}
function frame(sc, idx) {
  const [W, H] = RATIOS[sc.ratio], land = W > H, opt = { masks: sc.masks };
  const head = `<div class="sfh"><span>${esc(sc.handle)}</span><span>${esc(sc.headline)}</span></div>`;
  let body = '';
  if (sc.layout === 'single') {
    const list = selCerts(), c = list.length ? list[((idx % list.length) + list.length) % list.length] : null;
    if (!c) body = `<div class="sfempty">Select a certificate</div>`;
    else {
      const m = metaLines(c, sc);
      body = `<div class="sfs ${land ? 'land' : ''}"><div class="sfimg" style="aspect-ratio:${c.preview.w || 4}/${c.preview.h || 3}">${certSvg(c, opt)}</div><div class="sfmeta">
        ${sc.show.type ? `<div class="sftag cat-${cat(c)}">${esc(label(c))}</div>` : ''}
        ${sc.show.size && N(c.size) !== null ? `<div class="sfbig">${money(c.size)}</div>` : ''}
        ${m.map(([k, v]) => `<div class="sfl sfl-${k}">${esc(v)}</div>`).join('')}</div></div>`;
    }
  } else if (sc.layout === 'collage') {
    const list = selCerts().slice(0, 9), n = list.length;
    const cols = !n ? 1 : land ? (n <= 3 ? n : n <= 6 ? 3 : 4) : sc.ratio === '9:16' ? (n <= 3 ? 1 : n <= 8 ? 2 : 3) : (n <= 1 ? 1 : n <= 4 ? 2 : 3);
    body = n ? `<div class="sfg" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${list.map(c => `<div class="sfgc"><div class="sfimg">${certSvg(c, opt)}</div>
        <div class="sfgcap">${sc.show.type ? `<span class="cat-${cat(c)}">${esc(label(c))}</span>` : ''}${esc([sc.show.firm ? c.firm : '', sc.show.size ? money(c.size) : '', sc.show.date ? fmtD(c.date) : ''].filter(Boolean).join(' · '))}</div></div>`).join('')}</div>`
      : `<div class="sfempty">Select certificates for the collage</div>`;
  } else if (sc.layout === 'timeline') {
    const [from, to] = periodRange(sc);
    let items = timelineItems({ acct: sc.acctFilter, from, to });
    const max = land ? 6 : sc.ratio === '9:16' ? 9 : sc.ratio === '4:5' ? 7 : 6;
    const earlier = Math.max(0, items.length - max); items = items.slice(-max);
    body = items.length ? `<div class="sft ${land ? 'land' : ''}">${earlier ? `<div class="sfmore">+${earlier} earlier milestone${earlier > 1 ? 's' : ''}</div>` : ''}${items.map(x => `<div class="sfti cat-${(TY[x.type] || TY.other).cat}"><span class="sftd"></span><div>
        <div class="sftl">${esc((TY[x.type] || TY.other).l)}</div><div class="sftm">${esc([sc.show.firm ? x.firm : '', sc.show.acctName ? x.acctName : '', sc.show.size ? money(x.size) : '', sc.show.payout && x.type === 'payout' && N(x.amount) !== null ? cur(x.amount, x.currency) : ''].filter(Boolean).join(' · '))}</div>
        ${sc.show.date ? `<div class="sftdate">${esc(fmtD(x.date))}</div>` : ''}</div></div>`).join('')}</div>`
      : `<div class="sfempty">No milestones recorded for this selection</div>`;
  } else {
    const [from, to] = periodRange(sc);
    const items = timelineItems({ acct: sc.acctFilter, from, to });
    const cnt = k => items.filter(x => k.includes(x.type)).length;
    const funded = items.filter(x => x.type === 'funded');
    const cap = funded.reduce((s, x) => s + (N(x.size) || 0), 0);
    const pays = {}; items.filter(x => x.type === 'payout' && N(x.amount) !== null).forEach(x => { const c = x.currency || 'USD'; pays[c] = (pays[c] || 0) + N(x.amount); });
    const per = sc.period === 'year' ? `${from.slice(0, 4)} in review` : `${MONTHS[sc.month - 1]} ${from.slice(0, 4)}`;
    const thumbs = items.filter(x => x.cert && x.cert.preview).slice(-4).map(x => x.cert);
    const stats = [['Evaluations passed', cnt(['p1', 'p2']), 'eval'], ['Funded accounts', cnt(['funded']), 'funded'], ['Payouts received', cnt(['payout']), 'payout']];
    if (sc.show.size && cap) stats.push(['Funded capital', money(cap), 'funded']);
    if (sc.show.payout && Object.keys(pays).length) stats.push(['Total payouts', Object.entries(pays).map(([c, v]) => cur(v, c)).join(' · '), 'payout']);
    body = items.length ? `<div class="sfsum ${land ? 'land' : ''}"><div class="sfper">${esc(per)}</div><div class="sfstats">${stats.map(([l, v, ct]) => `<div class="sfst cat-${ct}"><div class="sfv">${esc(v)}</div><div class="sfk">${l}</div></div>`).join('')}</div>
        ${thumbs.length ? `<div class="sfth">${thumbs.map(c => `<div class="sfimg">${certSvg(c, opt)}</div>`).join('')}</div>` : ''}</div>`
      : `<div class="sfempty">Nothing recorded in ${esc(per)}</div>`;
  }
  return `<div class="sf ${land ? 'is-land' : ''} r${sc.ratio.replace(':', '')}" style="width:${W}px;height:${H}px">${head}<div class="sfbody">${body}</div><div class="sff">${esc(sc.handle)}</div></div>`;
}
function periodRange(sc) {
  const y = T.year();
  if (sc.period === 'year') return [`${y}-01-01`, `${y}-12-31`];
  return [C.ymd(y, sc.month, 1), C.ymd(y, sc.month, C.daysInMonth(y, sc.month))];
}
function fitFrame(host) {
  const f = host.querySelector('.sf'); if (!f) return;
  const W = parseFloat(f.style.width), H = parseFloat(f.style.height), r = host.getBoundingClientRect();
  const s = Math.min(r.width / W, r.height / H);
  f.style.transform = `scale(${s})`; f.style.left = `${(r.width - W * s) / 2}px`; f.style.top = `${(r.height - H * s) / 2}px`;
}
let prevRO = null;
function showcase(G) {
  const sc = A.sc, list = withPrev(), accts = [...new Map(timelineItems().filter(x => x.acct).map(x => [x.acct, x.acctName || x.acct]))];
  const needSel = sc.layout === 'single' || sc.layout === 'collage';
  let h = `<div class="scw"><div class="panel scctl">
    <div class="fl">Layout<select data-sc="layout">${LAYOUTS.map(([k, l]) => `<option value="${k}"${sc.layout === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="fl" style="margin-top:10px">Format<div class="seg">${[['9:16', 'Stories / Reels 9:16'], ['4:5', 'Feed 4:5'], ['1:1', 'Square 1:1'], ['16:9', 'X 16:9']].map(([k, l]) => `<button class="btn sm ${sc.ratio === k ? 'pri' : ''}" data-act="ach-ratio" data-r="${k}">${l}</button>`).join('')}</div></div>
    ${sc.layout === 'timeline' || sc.layout === 'summary' ? `<div class="form" style="margin-top:10px">
      <label>Period<select data-sc="period"><option value="year"${sc.period === 'year' ? ' selected' : ''}>Year ${T.year()}</option><option value="month"${sc.period === 'month' ? ' selected' : ''}>One month</option></select></label>
      ${sc.period === 'month' ? `<label>Month<select data-sc="month">${MONTHS.map((n, i) => `<option value="${i + 1}"${sc.month === i + 1 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
      <label>Account<select data-sc="acctFilter"><option value="">All accounts</option>${accts.map(([k, n]) => `<option value="${esc(k)}"${sc.acctFilter === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div>` : ''}
    ${needSel ? `<div class="fl" style="margin-top:12px">Certificates ${sc.layout === 'collage' ? '(up to 9, in the order you pick)' : '(present cycles through them)'}</div>
      ${list.length ? `<div class="scsel">${list.map(c => { const i = sc.sel.indexOf(c.id); return `<label class="scpick ${i >= 0 ? 'on' : ''}"><input type="checkbox" data-scsel="${esc(c.id)}"${i >= 0 ? ' checked' : ''}><span class="scth">${certSvg(c, { masks: true })}</span><span><b>${i >= 0 ? i + 1 + '. ' : ''}${esc(label(c))}</b><br><span class="note">${esc([c.firm, fmtD(c.date)].filter(Boolean).join(' · '))}</span></span></label>`; }).join('')}</div>`
        : '<p class="note">No certificates with a preview yet. Add some in the gallery.</p>'}` : ''}
    <div class="fl" style="margin-top:12px">Details shown</div><div class="tags">${SHOW.map(([k, l]) => `<button class="tg ${sc.show[k] ? 'on' : ''}" data-act="ach-show" data-k="${k}" aria-pressed="${sc.show[k]}">${l}</button>`).join('')}</div>
    <div class="fl" style="margin-top:12px">Private details <span class="note">— off unless you switch them on</span></div><div class="tags">${SENS.map(([k, l]) => `<button class="tg ${sc.show[k] ? 'on sensitive' : ''}" data-act="ach-show" data-k="${k}" aria-pressed="${sc.show[k]}">${l}</button>`).join('')}
      <button class="tg ${sc.masks ? 'on good' : 'sensitive'}" data-act="ach-masks" aria-pressed="${sc.masks}">${sc.masks ? 'Privacy masks applied' : 'Privacy masks OFF'}</button></div>
    <div class="form" style="margin-top:12px"><label>Headline (optional)<input type="text" data-sc="headline" value="${esc(sc.headline)}" placeholder="e.g. 2027 funded journey"></label><label>Handle (optional)<input type="text" data-sc="handle" value="${esc(sc.handle)}" placeholder="@yourhandle"></label>
      ${sc.layout === 'single' ? `<label>Auto-advance when presenting<select data-sc="auto">${[[0, 'Off'], [3, 'Every 3 s'], [5, 'Every 5 s'], [8, 'Every 8 s']].map(([v, l]) => `<option value="${v}"${+sc.auto === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}</div>
  </div>
  <div class="scright"><div class="scprev" id="scPrev">${frame(sc, sc.idx)}</div>
    <div class="seln" style="margin-top:10px;justify-content:center">${sc.layout === 'single' && selCerts().length > 1 ? `<button class="btn sm" data-act="ach-idx" data-d="-1">‹</button><span class="note">${(sc.idx % selCerts().length + selCerts().length) % selCerts().length + 1} of ${selCerts().length}</span><button class="btn sm" data-act="ach-idx" data-d="1">›</button>` : ''}
      <button class="btn pri" data-act="ach-present">Present full screen</button></div>
    <p class="note" style="text-align:center">Presentation mode shows only the frame on black — no buttons or menus — ready for a screenshot or screen recording. Esc to exit${sc.layout === 'single' ? ', ← → to switch certificates' : ''}.</p></div></div>`;
  T.after(() => { const host = document.getElementById('scPrev'); if (!host) return; if (prevRO) prevRO.disconnect(); prevRO = new ResizeObserver(() => fitFrame(host)); prevRO.observe(host); fitFrame(host); });
  return h;
}
function present() {
  const sc = A.sc; let idx = sc.idx, timer = null, idle = null;
  const ov = document.createElement('div'); ov.className = 'pres'; ov.tabIndex = -1;
  ov.innerHTML = `<div class="preshost">${frame(sc, idx)}</div><div class="preshint">Esc to exit${sc.layout === 'single' ? ' · ← → to switch' : ''}</div>`;
  document.body.appendChild(ov); document.body.style.overflow = 'hidden';
  const host = ov.querySelector('.preshost'); const ro = new ResizeObserver(() => fitFrame(host)); ro.observe(host); fitFrame(host);
  const redraw = () => { host.innerHTML = frame(sc, idx); fitFrame(host); };
  const n = selCerts().length;
  const step = d => { if (sc.layout === 'single' && n > 1) { idx += d; redraw(); } };
  const close = () => { clearInterval(timer); clearTimeout(idle); ro.disconnect(); document.removeEventListener('keydown', key, true); ov.remove(); document.body.style.overflow = ''; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); sc.idx = idx; T.schedule(); };
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); };
  document.addEventListener('keydown', key, true);
  ov.addEventListener('dblclick', close);
  document.addEventListener('fullscreenchange', function fc() { if (!document.fullscreenElement && document.body.contains(ov)) { document.removeEventListener('fullscreenchange', fc); close(); } });
  const hint = ov.querySelector('.preshint'); setTimeout(() => { hint.hidden = true; }, 2500);
  const wake = () => { ov.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => ov.classList.add('idle'), 1800); };
  ov.addEventListener('pointermove', wake); wake();
  if (+sc.auto && sc.layout === 'single' && n > 1) timer = setInterval(() => step(1), +sc.auto * 1000);
  try { const p = ov.requestFullscreen && ov.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch {}
  ov.focus();
}

/* ---------- Account Tracker hook ---------- */
function acctSection(acctId) {
  const cs = certs().filter(c => c.acct === acctId).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!cs.length) return '';
  return `<div class="sec panel"><h2 style="font-size:14px;margin-bottom:8px">Achievements on this account</h2><div class="cgrid sm">${cs.map(card).join('')}</div></div>`;
}

/* ---------- Downloads ---------- */
async function download(c) {
  if (!c || !c.file) return;
  const be = T.backend();
  let dl = null; if (!be) { try { dl = await window.claude.use('downloads'); } catch {} }
  const ext = c.file.type === 'application/pdf' ? 'pdf' : (c.file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
  const base = (c.file.name || `${c.firm || 'certificate'} ${label(c)} ${c.date}`).replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'certificate';
  try {
    let blob;
    if (be) blob = await be.assets.fetchBlob(c.file.id);
    else { const res = await fetch('/_blob/' + encodeURIComponent(c.file.id)); if (!res.ok) throw new Error('missing'); blob = await res.blob(); }
    if (be) { be.save(`${base}.${ext}`, blob); return; }
    if (!dl) { T.toast('Downloads aren\'t available in this view', true); return; }
    await dl.save({ filename: `${base}.${ext}`, data: blob });
  } catch (e) { if (!(e && e.code === 'declined')) T.toast('Could not download: ' + (e && (e.code || e.message) || e), true); }
}
async function downloadAll() {
  const cs = certs().filter(c => c.file);
  if (!cs.length) { T.toast('No certificate files stored yet'); return; }
  for (const c of cs) await download(c);
}

/* ---------- Events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act^="ach-"]'); if (!b) return;
  const act = b.dataset.act, id = b.dataset.id, sc = A.sc;
  switch (act) {
    case 'ach-mode': A.mode = b.dataset.m; T.schedule(); break;
    case 'ach-new': form({ type: 'p1', date: T.today() }); break;
    case 'ach-open': openCert(id, b.dataset.u === '1'); break;
    case 'ach-edit': form(S.certs.get(id)); break;
    case 'ach-save': await save(id); break;
    case 'ach-mask': maskEditor(id); break;
    case 'ach-dl': await download(S.certs.get(id)); break;
    case 'ach-dlall': await downloadAll(); break;
    case 'ach-reveal': { const s = b.previousElementSibling; if (s.dataset.shown) { s.textContent = '•'.repeat(Math.min(12, s.dataset.v.length)); delete s.dataset.shown; b.textContent = 'Show'; } else { s.textContent = s.dataset.v; s.dataset.shown = '1'; b.textContent = 'Hide'; } break; }
    case 'ach-del': { const c = S.certs.get(id); T.closeDlg(); if (c && await T.ask('Delete achievement', `Delete “${esc(c.title || label(c))}” (${esc(c.firm)}, ${esc(fmtD(c.date))})${c.file ? ' and its stored certificate file' : ''}? This can't be undone.`, 'Delete', true)) { await T.del('certs', id); dropAssets([c.file && c.file.id, c.preview && c.preview.id]); A.sc.sel = A.sc.sel.filter(x => x !== id); T.toast('Achievement deleted'); } break; }
    case 'ach-show1': T.closeDlg(); A.mode = 'showcase'; sc.layout = 'single'; sc.sel = [id]; sc.idx = 0; T.schedule(); break;
    case 'ach-ratio': sc.ratio = b.dataset.r; T.schedule(); break;
    case 'ach-idx': sc.idx += +b.dataset.d; T.schedule(); break;
    case 'ach-show': { const k = b.dataset.k;
      if (!sc.show[k] && SENS.some(s => s[0] === k) && !(await T.ask('Show private detail?', `This puts the ${esc(SENS.find(s => s[0] === k)[1].toLowerCase())} on the presentation, where anyone who sees your screenshot or recording can read it.`, 'Show it', true))) break;
      sc.show[k] = !sc.show[k]; T.schedule(); break; }
    case 'ach-masks': if (sc.masks && !(await T.ask('Turn off privacy masks?', 'Certificates will be shown without the areas you masked, including any account numbers or names under them.', 'Turn masks off', true))) break; sc.masks = !sc.masks; T.schedule(); break;
    case 'ach-present': present(); break;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.ach) { A[t.dataset.ach] = t.value; T.schedule(); return; }
  if (t.dataset.sc) { const k = t.dataset.sc; A.sc[k] = k === 'month' || k === 'auto' ? +t.value : t.value; if (k === 'layout') A.sc.idx = 0; T.schedule(); return; }
  if (t.dataset.scsel) { const id = t.dataset.scsel, sel = A.sc.sel; if (t.checked) { if (A.sc.layout === 'collage' && sel.length >= 9) { t.checked = false; T.toast('A collage holds up to 9 certificates', true); return; } if (!sel.includes(id)) sel.push(id); } else A.sc.sel = sel.filter(x => x !== id); T.schedule(); }
});
document.addEventListener('input', e => { const t = e.target; if (t.dataset.sc === 'headline' || t.dataset.sc === 'handle') { A.sc[t.dataset.sc] = t.value; const host = document.getElementById('scPrev'); if (host) { host.innerHTML = frame(A.sc, A.sc.idx); fitFrame(host); } } });

window.TJX = { view, acctSection, downloadAll, timelineItems, A };
T.schedule();
}
