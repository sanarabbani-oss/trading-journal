/* Trading Journal — your own cloud backend (Supabase).
   Loaded only in the standalone version. It gives the app the same small storage interface it uses inside
   Claude, so the rest of the app is identical: records live in one Postgres table protected by row-level
   security, files in a private storage bucket, and changes sync live between your devices. */
(function () {
  'use strict';
  const cfg = window.TJ_CONFIG || {};
  const BUCKET = 'files', TABLE = 'records', PAGE = 1000, SIGN_SECONDS = 7 * 24 * 3600;
  const KINDS = ['trades', 'accounts', 'days', 'payouts', 'certs', 'settings'];
  let sb = null, uid = null, email = '';
  const cache = Object.fromEntries(KINDS.map(k => [k, new Map()]));
  const listeners = Object.fromEntries(KINDS.map(k => [k, []]));
  let loaded = false;
  const err = (code, e) => ({ code, message: (e && (e.message || e.error_description || e.msg)) || String(e || code) });

  /* ---------- Sign-in screen ---------- */
  function overlay(html) {
    let o = document.getElementById('tjAuth');
    if (!o) { o = document.createElement('div'); o.id = 'tjAuth'; document.body.appendChild(o); }
    o.innerHTML = `<div class="authbox"><h1>Trading Journal</h1>${html}</div>`;
    return o;
  }
  function closeOverlay() { const o = document.getElementById('tjAuth'); if (o) o.remove(); }
  const css = document.createElement('style');
  css.textContent = `#tjAuth{position:fixed;inset:0;z-index:200;background:var(--bg,#0c0e12);display:flex;align-items:center;justify-content:center;padding:16px}
  #tjAuth .authbox{width:min(380px,100%);background:var(--p1,#13161c);border:1px solid var(--line,#262c38);border-radius:12px;padding:24px;display:flex;flex-direction:column;gap:12px;color:var(--ink,#e4e7ec)}
  #tjAuth h1{font-size:20px;margin:0 0 4px}#tjAuth label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--mut,#8b94a5)}
  #tjAuth input{background:var(--p2,#191d25);border:1px solid var(--line,#262c38);border-radius:6px;padding:9px 10px;font-size:16px;color:inherit}
  #tjAuth .msg{font-size:13px;min-height:18px}#tjAuth .msg.bad{color:#f08a91}#tjAuth .msg.ok{color:#6fd3a6}
  #tjAuth .row{display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap}
  #tjAuth .lk{background:none;border:0;color:var(--acc,#6b8fd6);text-decoration:underline;cursor:pointer;padding:0;font-size:13px}`;
  document.head.appendChild(css);

  function signInForm(resolve, mode = 'in', note = '') {
    const up = mode === 'up';
    const o = overlay(`<p style="margin:0;color:var(--mut,#8b94a5);font-size:13px">${up ? 'Create the one account for your journal. Afterwards, turn off new sign-ups in Supabase (see the setup guide).' : 'Sign in to your journal.'}</p>
      <form id="tjAuthF"><label>Email<input type="email" id="tjE" autocomplete="username" required></label>
      <label style="margin-top:10px">Password<input type="password" id="tjP" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="8" required></label>
      <div class="msg ${note ? 'ok' : ''}" id="tjM">${note}</div>
      <div class="row"><button class="btn pri" type="submit">${up ? 'Create account' : 'Sign in'}</button>
      <span><button type="button" class="lk" id="tjSw">${up ? 'I already have an account' : 'First time? Create account'}</button>${up ? '' : ` · <button type="button" class="lk" id="tjFg">Forgot password</button>`}</span></div></form>`);
    const m = o.querySelector('#tjM');
    o.querySelector('#tjSw').onclick = () => signInForm(resolve, up ? 'in' : 'up');
    const fg = o.querySelector('#tjFg');
    if (fg) fg.onclick = async () => {
      const e = o.querySelector('#tjE').value.trim(); if (!e) { m.className = 'msg bad'; m.textContent = 'Enter your email first.'; return; }
      const { error } = await sb.auth.resetPasswordForEmail(e, { redirectTo: location.origin + location.pathname });
      m.className = 'msg ' + (error ? 'bad' : 'ok'); m.textContent = error ? error.message : 'Check your email for a reset link.';
    };
    o.querySelector('#tjAuthF').onsubmit = async ev => {
      ev.preventDefault(); m.className = 'msg'; m.textContent = up ? 'Creating account…' : 'Signing in…';
      const creds = { email: o.querySelector('#tjE').value.trim(), password: o.querySelector('#tjP').value };
      const { data, error } = up ? await sb.auth.signUp(creds) : await sb.auth.signInWithPassword(creds);
      if (error) { m.className = 'msg bad'; m.textContent = error.message; return; }
      if (up && !data.session) { signInForm(resolve, 'in', 'Account created. Confirm it from the email Supabase sent, then sign in.'); return; }
      finish(data.session, resolve);
    };
    setTimeout(() => { const e = o.querySelector('#tjE'); if (e) e.focus(); }, 0);
  }
  function newPasswordForm(resolve) {
    const o = overlay(`<form id="tjNP"><label>New password<input type="password" id="tjP" autocomplete="new-password" minlength="8" required></label>
      <div class="msg" id="tjM"></div><button class="btn pri" type="submit">Save new password</button></form>`);
    o.querySelector('#tjNP').onsubmit = async ev => {
      ev.preventDefault();
      const { data, error } = await sb.auth.updateUser({ password: o.querySelector('#tjP').value });
      const m = o.querySelector('#tjM'); if (error) { m.className = 'msg bad'; m.textContent = error.message; return; }
      const { data: s } = await sb.auth.getSession(); finish(s.session, resolve);
    };
  }
  let finished = false;
  function finish(session, resolve) {
    if (finished || !session) return; finished = true;
    uid = session.user.id; email = session.user.email || '';
    closeOverlay(); resolve(api());
    loadAll().then(subscribeLive).catch(e => broadcastError(err('unavailable', e)));
  }

  /* ---------- Data ---------- */
  function snapOf(kind) {
    if (kind === 'settings') { const d = cache.settings.get('settings'); return { id: 'settings', exists: !!d, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } }; }
    const docs = [...cache[kind]].map(([id, d]) => ({ id, exists: true, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] };
  }
  function deliver(kind) { if (!loaded) return; const s = snapOf(kind); listeners[kind].forEach(l => { try { l.next(s); } catch (e) { console.error(e); } }); }
  function broadcastError(e) { KINDS.forEach(k => listeners[k].forEach(l => l.error && l.error(e))); }
  async function loadAll() {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.from(TABLE).select('kind,id,data').order('kind').order('id').range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...data); if (data.length < PAGE) break;
    }
    KINDS.forEach(k => cache[k].clear());
    for (const r of rows) if (cache[r.kind]) cache[r.kind].set(r.id, r.data);
    loaded = true; KINDS.forEach(deliver);
    prefetchBlobs();
  }
  let channel = null;
  function subscribeLive() {
    if (channel) return;
    channel = sb.channel('tj-records-' + uid)
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, p => {
        const row = p.eventType === 'DELETE' ? p.old : p.new;
        if (!row || (row.user_id && row.user_id !== uid) || !cache[row.kind]) return;
        if (p.eventType === 'DELETE') cache[row.kind].delete(row.id); else cache[row.kind].set(row.id, row.data);
        deliver(row.kind); prefetchBlobs();
      })
      .subscribe();
    // Safety net: refresh everything when you come back to the tab, in case a live update was missed.
    let last = Date.now();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 30000) { last = Date.now(); loadAll().catch(() => {}); } });
  }
  async function upsert(kind, id, data) {
    const { error } = await sb.from(TABLE).upsert({ user_id: uid, kind, id, data, updated_at: new Date().toISOString() }, { onConflict: 'user_id,kind,id' });
    if (error) throw err(/quota|size|limit/i.test(error.message || '') ? 'quota_exceeded' : 'unavailable', error);
    cache[kind].set(id, JSON.parse(JSON.stringify(data))); deliver(kind);
  }
  async function remove(kind, id) {
    const { error } = await sb.from(TABLE).delete().eq('kind', kind).eq('id', id);
    if (error) throw err('unavailable', error);
    cache[kind].delete(id); deliver(kind);
  }
  function collection(kind) {
    return {
      path: kind,
      onSnapshot(next, error) { const l = { next, error }; listeners[kind].push(l); if (loaded) setTimeout(() => next(snapOf(kind)), 0); return () => { listeners[kind] = listeners[kind].filter(x => x !== l); }; },
      doc(id) { return { id, set: d => upsert(kind, id, d), delete: () => remove(kind, id) }; }
    };
  }
  // Paths look like data/users/<uid>/<kind> (a per-kind document whose "items" collection holds the records).
  const db = {
    doc(path) {
      const kind = String(path).split('/')[3];
      if (kind === 'settings') return { id: 'settings', set: d => upsert('settings', 'settings', d), onSnapshot: (next, error) => collection('settings').onSnapshot(next, error) };
      return { collection: () => collection(kind) };
    }
  };

  /* ---------- Files ---------- */
  const signed = new Map(); let pending = new Set(), timer = null;
  const pathOf = id => `${uid}/${id}`;
  function blobUrl(id) {
    if (!id) return '';
    const s = signed.get(id); if (s && s.exp > Date.now()) return s.url;
    pending.add(id); if (!timer) timer = setTimeout(flushSign, 30);
    return '';
  }
  async function flushSign() {
    timer = null; const ids = [...pending]; pending = new Set();
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(batch.map(pathOf), SIGN_SECONDS);
      if (error || !data) continue;
      data.forEach((r, k) => { if (r && r.signedUrl) signed.set(batch[k], { url: r.signedUrl, exp: Date.now() + (SIGN_SECONDS - 3600) * 1000 }); });
    }
    window.dispatchEvent(new Event('tj:blobs'));
  }
  function prefetchBlobs() {
    const ids = [];
    cache.trades.forEach(t => (t.images || []).forEach(im => im && im.id && ids.push(im.id)));
    cache.certs.forEach(c => { if (c.preview && c.preview.id) ids.push(c.preview.id); if (c.file && c.file.id) ids.push(c.file.id); });
    ids.forEach(blobUrl);
  }
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(16) + Math.random().toString(16).slice(2)).replace(/-/g, '').slice(0, 32);
  const assets = {
    async upload(blob, o = {}) { return assets.uploadAs(newId(), blob, o.type || blob.type, false); },
    async uploadAs(id, blob, type, replace = true) {
      if (blob.size > 50 * 1024 * 1024) throw err('too_large', 'File over 50 MB');
      const { error } = await sb.storage.from(BUCKET).upload(pathOf(id), blob, { contentType: type || 'application/octet-stream', upsert: !!replace });
      if (error) throw err(/exceed|quota|size/i.test(error.message || '') ? 'quota_or_state' : 'upstream_error', error);
      const { data } = await sb.storage.from(BUCKET).createSignedUrl(pathOf(id), SIGN_SECONDS);
      if (data && data.signedUrl) signed.set(id, { url: data.signedUrl, exp: Date.now() + (SIGN_SECONDS - 3600) * 1000 });
      return { id, url: data ? data.signedUrl : '', sizeBytes: blob.size, contentType: type };
    },
    async delete(id) { const { error } = await sb.storage.from(BUCKET).remove([pathOf(id)]); if (error) throw err('upstream_error', error); signed.delete(id); return { deleted: true }; },
    async fetchBlob(id) { const { data, error } = await sb.storage.from(BUCKET).download(pathOf(id)); if (error) throw err('upstream_error', error); return data; }
  };
  function save(filename, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: /\.json$/.test(filename) ? 'application/json' : /\.csv$/.test(filename) ? 'text/csv' : 'application/octet-stream' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  async function signOut() { try { await sb.auth.signOut(); } catch {} location.reload(); }
  function api() { return { db, assets, uid, email, blobUrl, save, signOut, label: 'Your cloud (Supabase)' }; }

  /* ---------- Start ---------- */
  function ready() {
    return new Promise(resolve => {
      if (!window.supabase || !cfg.supabaseUrl || !cfg.supabaseAnonKey || /YOUR-/.test(cfg.supabaseUrl + cfg.supabaseAnonKey)) {
        overlay(`<p style="color:#f08a91">This copy isn't connected to a database yet.</p><p style="font-size:13px;color:var(--mut,#8b94a5)">Open <b>config.js</b> and paste your Supabase project URL and publishable key, as described in step 3 of the setup guide.${window.supabase ? '' : ' (The Supabase library also failed to load: check your internet connection.)'}</p>`);
        return;
      }
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
      sb.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') newPasswordForm(resolve);
        else if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && !/type=recovery/.test(location.hash)) finish(session, resolve);
      });
      sb.auth.getSession().then(({ data }) => { if (data && data.session && !/type=recovery/.test(location.hash)) finish(data.session, resolve); else if (!/type=recovery/.test(location.hash)) signInForm(resolve); });
    });
  }
  window.TJ_BACKEND = { ready };
})();
