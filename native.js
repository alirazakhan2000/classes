/* Runs the Class attendance page inside the iPhone app.
   The page talks to Google through google.script.run, which only exists on pages Google serves.
   This file provides the same google.script.run here, sending each call to the Bridge script instead. */
(() => {
  const cap = window.capacitorExports, isNative = !!(cap && cap.Capacitor.isNativePlatform());
  const plug = n => cap.registerPlugin(n);
  const Preferences = isNative && plug('Preferences'), Filesystem = isNative && plug('Filesystem'), Share = isNative && plug('Share');
  const $ = id => document.getElementById(id);
  const URL_OK = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  const TEST = !isNative && ['localhost', '127.0.0.1'].includes(location.hostname);

  const store = {
    async get(k) { return isNative ? (await Preferences.get({ key: k })).value : localStorage.getItem('sh-' + k); },
    async set(k, v) { return isNative ? Preferences.set({ key: k, value: v }) : localStorage.setItem('sh-' + k, v); }
  };
  let conn = null;

  const NET = () => new Error('NetworkError');
  async function post(body, c = conn, timeout = 60000) {
    const data = { ...body, key: c.key };
    let res;
    try {
      if (isNative) {
        // Native request: no CORS, and iOS follows Google's redirect by itself.
        const r = await cap.CapacitorHttp.post({ url: c.url, headers: { 'Content-Type': 'application/json' }, data, connectTimeout: timeout, readTimeout: timeout });
        res = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      } else {
        const r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(data) });
        res = await r.json();
      }
    } catch (e) {
      // Google answers with a web page instead of data when the link or its access setting is wrong.
      if (e instanceof SyntaxError) throw new Error('BAD_REPLY');
      throw NET();
    }
    if (!res || typeof res !== 'object') throw new Error('BAD_REPLY');
    if (!res.ok) throw new Error(res.error || 'The request failed');
    return res.result;
  }

  /* ---------- offline saving ----------
     A new class or payment that can't reach Google is kept on this iPhone and sent later.
     Each one has its own ID, and the sheet is checked for that ID first, so nothing is added twice.
     Everything else (edits, deletions, new students) still needs internet. */
  const TABS = {
    0: { name: 'Log', id: 12, sid: 11, all: 'Log!A2:P', ids: 'Log!M:M', head: 'Log!A1:P1', want: { 0: 'Date', 7: 'Hours', 11: 'Student ID', 12: 'Class ID', 13: 'Date key', 14: 'Start' } },
    5: { name: 'Payments', id: 5, sid: 4, all: 'Payments!A2:F', ids: 'Payments!F:F', head: 'Payments!A1:F1', want: { 0: 'Date', 2: 'Amount', 4: 'Student ID', 5: 'Payment ID' } }
  };
  const isDown = e => /^(NetworkError|BAD_REPLY)$/.test(String(e && e.message));
  let queue = [], feeSids = [], stuck = '', lastFail = 0, justKept = false, running = null, writes = Promise.resolve();
  const saveQueue = () => (writes = writes.catch(() => {}).then(() => store.set('queue', JSON.stringify({ queue, feeSids }))));
  async function loadQueue() { try { const q = JSON.parse(await store.get('queue')); if (q) { queue = q.queue || []; feeSids = q.feeSids || []; } } catch (e) {} }

  const plain = c => { const v = (c && c.userEnteredValue) || {}; return v.stringValue ?? (v.numberValue != null ? String(v.numberValue) : ''); };
  /* the new row, if this save only adds one class or one payment (and re-sorts the tab) */
  function newRow(action, args) {
    const input = action === 'update_spreadsheet' && args && args[0], q = (input && input.requests) || [];
    const add = q[0] && q[0].appendCells, tab = add && TABS[add.sheetId];
    if (!tab || add.rows.length !== 1 || !q.slice(1).every(x => x.sortRange)) return null;
    const row = add.rows[0].values.map(plain);
    return row[tab.id] && row[tab.sid] ? { id: row[tab.id], sid: row[tab.sid], tab: add.sheetId, row, input } : null;
  }
  function bar() {
    let b = $('mv-wait');
    if (!queue.length) { if (b) b.remove(); return; }
    if (!$('main')) return;
    if (!b) { b = document.createElement('div'); b.id = 'mv-wait'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
    b.textContent = stuck || queue.length + ' saved on this iPhone, waiting for internet';
  }
  async function keep(item, slow) {
    // After a slow failure the save may still arrive, so wait before checking the sheet for it.
    queue.push({ ...item, after: Date.now() + (slow ? 60000 : 0) });
    try { await saveQueue(); } catch (e) { queue = queue.filter(q => q.id !== item.id); throw NET(); }
    justKept = true; bar();
  }
  const read = (range, ver, input) => post({ action: 'get_values', args: [{ spreadsheetId: input.spreadsheetId, range }], ver }, conn, 25000).then(r => (r && r.values) || []);
  async function sendAll() {
    let sent = 0;
    try {
      const ver = await post({ action: 'ver' }, conn, 15000), seen = {};
      while (queue.length) {
        const it = queue[0], tab = TABS[it.tab];
        if (it.after > Date.now()) break;
        if (!seen[it.tab]) {
          const head = (await read(tab.head, ver, it.input))[0] || [];
          if (!Object.entries(tab.want).every(([i, n]) => String(head[i] || '').trim() === n)) throw new Error('The ' + tab.name + ' tab\u2019s columns have changed');
          seen[it.tab] = new Set((await read(tab.ids, ver, it.input)).map(r => r[0]));
        }
        if (!seen[it.tab].has(it.id)) {
          try { await post({ action: 'update_spreadsheet', args: [it.input], ver }, conn, 25000); }
          catch (e) { if (isDown(e)) it.after = Date.now() + 60000; throw e; }
          seen[it.tab].add(it.id);
        }
        queue = queue.filter(q => q.id !== it.id);
        if (!feeSids.includes(it.sid)) feeSids.push(it.sid);
        sent++; stuck = ''; await saveQueue();
      }
    } catch (e) {
      if (isDown(e)) { lastFail = Date.now(); stuck = ''; } else stuck = queue.length + ' not in the sheet yet. ' + why(e);
      await saveQueue().catch(() => {});
    }
    bar();
    return sent;
  }
  const flush = () => running || (running = sendAll().finally(() => { running = null; }));

  /* once sent: show the sheet's latest records, then bring those students' fees up to date */
  let settling = false;
  async function settle(reload) {
    if (settling || !window.__mv) return;
    settling = true;
    try {
      const { S, loadAll, syncFees } = window.__mv;
      const quiet = () => !S.busy && !/^(INPUT|SELECT)$/.test((document.activeElement || {}).tagName || '');
      for (let i = 0; i < 120 && !quiet(); i++) await new Promise(r => setTimeout(r, 1000));
      if (!quiet()) return;
      if (reload) await loadAll();
      for (let i = 0; i < 60 && !S.loaded; i++) await new Promise(r => setTimeout(r, 500));
      if (!S.loaded || S.err) return;
      while (feeSids.length) {
        const before = lastFail;
        await syncFees(feeSids[0]);
        if (lastFail !== before) return;
        feeSids.shift(); await saveQueue();
      }
    } finally { settling = false; }
  }
  async function tick() {
    if (!conn || document.hidden) return;
    if (queue.length) { if (await flush()) await settle(true); } else if (feeSids.length) await settle(true);
  }
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, 20000);

  /* every call from the page goes through here */
  async function send(action, args, ver) {
    const item = newRow(action, args), t0 = Date.now(), range = (action === 'get_values' && args && args[0] && args[0].range) || '';
    if (/^(Log|Payments)!/.test(range) && queue.length) { if (await flush()) settle(false); }
    if (action === 'get_values' && queue.length && Date.now() - lastFail < 5000) throw NET();
    // Looking up a row to change or delete it: anything still waiting has to reach the sheet first.
    if (queue.some(q => TABS[q.tab].ids === range)) throw new Error('A saved entry is still syncing. Try this again in a minute.');
    try {
      const out = await post({ action, args, ver }, conn, item ? 25000 : 60000);
      const tab = Object.values(TABS).find(t => t.all === range);
      // Still waiting to be sent: show them alongside the sheet's own rows.
      if (tab && queue.length) { const have = new Set((out.values || []).map(r => r[tab.id])); out.values = (out.values || []).concat(queue.filter(q => TABS[q.tab] === tab && !have.has(q.id)).map(q => q.row)); }
      return out;
    } catch (e) {
      if (isDown(e)) lastFail = Date.now();
      if (!item || !isDown(e)) throw e;
      await keep(item, Date.now() - t0 > 3000);
      return { ok: true };
    }
  }
  window.__mvToast = t => { if (justKept && / saved$/.test(t)) { justKept = false; return t + ' on this iPhone. It will sync when you\u2019re online.'; } return t; };

  /* google.script.run, as the page expects it */
  function runner(ok, bad) {
    return {
      withSuccessHandler: f => runner(f, bad),
      withFailureHandler: f => runner(ok, f),
      api(action, args, ver) {
        send(action, args, ver).then(v => ok && ok(v), e => bad && bad(e));
      }
    };
  }

  /* PDF reports: open the iPhone share sheet (WhatsApp, Files, Mail) instead of a browser download */
  async function sharePdf(blobUrl, name) {
    const blob = await (await fetch(blobUrl)).blob();
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: 'CACHE' });
    try { await Share.share({ files: [uri] }); } catch (e) { if (!/cancel/i.test(String(e && e.message))) throw e; }
  }
  if (isNative) {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) { sharePdf(this.href, this.download).catch(() => alert('Couldn\u2019t open the PDF. Try again.')); return; }
      return click.call(this);
    };
  }
  /* The page's "Refresh" button points at the web app. In here it reloads the app, which fetches the new page. */
  document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('#oldcopy a')) { e.preventDefault(); location.reload(); }
  }, true);

  function loadScript(src) {
    return new Promise(res => { const s = document.createElement('script'); s.src = src; s.onload = s.onerror = res; document.body.appendChild(s); });
  }
  async function show(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (!doc.getElementById('main')) throw new Error('BAD_REPLY');
    const scripts = [...doc.querySelectorAll('script')];
    scripts.forEach(s => s.remove());
    doc.head.querySelectorAll('style,link[rel=stylesheet],link[rel=preconnect]').forEach(n => document.head.insertBefore(document.importNode(n, true), document.head.querySelector('link[href="native.css"]')));
    window.google = { script: { run: runner() } };
    // Keep the opening animation on top while the page draws, then fade it out.
    const sp = $('splash'), keepIt = sp && !sp.hidden;
    if (sp && !keepIt) sp.remove();
    const nodes = [...doc.body.childNodes].map(n => document.importNode(n, true));
    if (keepIt) {
      [...document.body.childNodes].forEach(n => { if (n !== sp) n.remove(); });
      document.body.append(...nodes);
      // The gold circle takes about 2 seconds. The page loads behind it meanwhile.
      const wait = Math.max(150, 2000 - performance.now());
      setTimeout(() => sp.classList.add('out'), wait); setTimeout(() => sp.remove(), wait + 550);
    } else document.body.replaceChildren(...nodes);
    for (const s of scripts) {
      const src = s.getAttribute('src');
      if (src) { await loadScript(/jspdf/.test(src) ? 'lib/jspdf.umd.min.js' : src); continue; }
      const n = document.createElement('script');
      let code = s.textContent.replace('loadCache();render();', () => 'window.__mv={S,loadAll,syncFees};loadCache();render();').replace('function toast(t){', () => 'function toast(t){t=window.__mvToast(t);');
      if (isNative) code = code.replace('PDF downloaded. Look in your Downloads.', 'PDF ready to share');
      n.textContent = code;
      document.body.appendChild(n);
    }
    bar();
    if (feeSids.length) settle(false);
  }

  function why(e) {
    const m = String((e && e.message) || e);
    if (m === 'NetworkError') return 'Couldn\u2019t reach Google. Check your internet and try again.';
    if (m === 'WRONG_KEY') return 'That secret key isn\u2019t right.';
    if (m === 'BAD_REPLY') return 'That link didn\u2019t answer like your script. Check the link, and that its access is set to Anyone.';
    return 'Google said: ' + m;
  }
  function setup(msg) {
    if ($('splash')) $('splash').hidden = true;
    $('shell-msg').textContent = ''; $('shell-retry').hidden = true; $('shell-setup').hidden = false; $('su-err').textContent = msg || '';
    if (conn) $('su-url').value = conn.url;
    $('shell-setup').onsubmit = async e => {
      e.preventDefault();
      const c = { url: $('su-url').value.trim(), key: $('su-key').value.trim() }, btn = $('shell-setup').querySelector('button');
      if (!URL_OK.test(c.url) && !TEST) return void ($('su-err').textContent = 'The link should start with https://script.google.com/macros/s/ and end in /exec.');
      if (!c.key) return void ($('su-err').textContent = 'Paste your secret key.');
      btn.disabled = true; btn.textContent = 'Connecting\u2026'; $('su-err').textContent = '';
      try {
        const p = await post({ action: 'page' }, c);
        conn = c;
        await store.set('conn', JSON.stringify(c)); await store.set('page', JSON.stringify(p));
        await show(p.html);
      } catch (err) { $('su-err').textContent = why(err); btn.disabled = false; btn.textContent = 'Connect'; }
    };
  }
  async function start() {
    $('shell-retry').hidden = true; $('shell-msg').textContent = '';
    try { conn = JSON.parse(await store.get('conn')); } catch (e) { conn = null; }
    if (!conn) return setup();
    await loadQueue();
    let saved = null;
    try { saved = JSON.parse(await store.get('page')); } catch (e) {}
    try {
      const p = await post({ action: 'page', ver: saved && saved.ver }, conn, 20000);
      if (p.html) { saved = p; await store.set('page', JSON.stringify(p)); }
    } catch (e) {
      const m = String(e && e.message);
      if (m === 'WRONG_KEY') return setup('Your secret key has changed. Paste the new one.');
      if (!saved || !saved.html) { $('shell-msg').textContent = why(e); $('shell-retry').hidden = false; $('shell-retry').onclick = start; return; }
      // Offline: open the saved page, which shows the copy of your records kept on this phone.
    }
    await show(saved.html);
  }
  start();
})();
