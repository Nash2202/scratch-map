'use strict';
// Keeps the Home Screen copy up to date. sw.js says when it has a newer version ready. If nothing has been touched
// yet, this switches straight over. Otherwise it shows the Update bar, so nothing half typed gets lost.
// It has a file to itself so that a mistake in app.js can't stop the fix for it getting through.
if ('serviceWorker' in navigator) {
  const worker = navigator.serviceWorker, bar = document.getElementById('newver');
  let used = false;
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { used = true; }, { once: true, capture: true });
  bar.querySelector('button').onclick = () => location.reload();

  worker.addEventListener('message', event => {
    if (event.data !== 'new version') return;
    let last = Date.now();
    try { last = Number(sessionStorage.getItem('switched')); sessionStorage.setItem('switched', Date.now()); } catch { /* storage is blocked, so ask */ }
    if (used || Date.now() - last < 60000) bar.hidden = false; else location.reload();   // one switch a minute at most, so it can't loop
  });
  worker.register('sw.js').catch(() => {});

  // An app left open in the background doesn't reload, so look again whenever it comes back
  document.addEventListener('visibilitychange', () => { if (!document.hidden) worker.controller?.postMessage('check'); });

  // Which version this is, going by when GitHub published it
  fetch('./').then(page => {
    const when = page.headers.get('last-modified');
    if (when) document.getElementById('ver').textContent = `Version from ${new Date(when).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
  }).catch(() => {});
}
