/* Extras for the Home Screen version. Loaded after native.js, which does the real work. */
(() => {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* iPhones keep Safari's storage apart from the Home Screen app's, so connecting in Safari would be wasted.
     In Safari, show how to add the app instead. (?safari shows it on the test server.) */
  if (!installed && (!local || location.search === '?safari')) {
    const d = document.createElement('div');
    d.id = 'add-home';
    d.innerHTML = '<img src="icon-180.png" alt=""><h1>Classes</h1><p>Add it to your Home Screen to use it.</p>' +
      '<ol><li>Tap <b>Share</b> in Safari</li><li>Tap <b>Add to Home Screen</b></li><li>Open <b>Classes</b> from your Home Screen</li></ol>';
    document.documentElement.append(d);   // not in body: the app replaces everything in there
  }

  /* On a phone or iPad, PDF reports open the share sheet. On a computer they go to Downloads as usual.
     (An iPad calls itself a Mac, but only the iPad has a touch screen.) If iOS wants a fresh tap first, show a button for it. */
  const phone = /iPhone|iPad|Android/i.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const canShare = f => navigator.canShare && navigator.canShare({ files: [f] });
  const click = HTMLAnchorElement.prototype.click;
  async function sharePdf(a) {
    const f = new File([await (await fetch(a.href)).blob()], a.download, { type: 'application/pdf' });
    if (!canShare(f)) return click.call(a);
    try { await navigator.share({ files: [f] }); }
    catch (e) {
      if (e.name === 'AbortError') return;
      const old = document.getElementById('pdf-share'); if (old) old.remove();
      const b = document.createElement('button');
      b.id = 'pdf-share'; b.type = 'button'; b.textContent = 'Share the PDF';
      b.onclick = () => { b.remove(); navigator.share({ files: [f] }).catch(() => {}); };
      document.body.append(b);
    }
  }
  if (phone && (installed || local)) {
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) { sharePdf(this).catch(() => alert('Couldn\u2019t open the PDF. Try again.')); return; }
      return click.call(this);
    };
    const toast = window.__mvToast;
    window.__mvToast = t => toast(t).replace('PDF downloaded. Look in your Downloads.', 'PDF ready to share');
  }
})();
