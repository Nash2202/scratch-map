// Keeps a copy of the app on the phone, so it opens instantly and works with no signal. Whenever it's opened,
// this looks for newer files in the background and tells the page (update.js) once a new version is ready.
// There's no version number to raise. files.json lists what to keep, so any new file has to go in there.
const APP = 'scratch-map';

const NOTES = `${APP}-notes`;   // which saved copy is in use ('live') and which is waiting ('next')
const read = async key => (await (await caches.open(NOTES)).match(key))?.text() ?? '';
const write = async (key, copy) => (await caches.open(NOTES)).put(key, new Response(copy));

// Opens a saved copy, if it's really there
async function open(copy) {
  const cache = copy && await caches.has(copy) ? await caches.open(copy) : null;
  return await cache?.match('./') ? cache : null;
}

// GitHub dates every file afresh each time it publishes. Its servers don't quite agree, so one file can be dated a
// second or two apart depending on which of them answers. Anything within ten seconds counts as the same publish.
const SLACK = 10000;
const date = file => Date.parse(file.headers.get('last-modified')) || 0;
const newest = files => Math.max(...files.map(date)), oldest = files => Math.min(...files.map(date));
const same = async (a, b) => !!b && await a.clone().text() === await b.clone().text();

async function get(name, how = { cache: 'no-cache' }) {
  const file = await fetch(name, how);
  if (!file.ok) throw new Error(`${name}: ${file.status}`);
  return file;
}

// GitHub tells browsers to hold on to each file for ten minutes. Without this, a reload straight after an update
// can put the old scripts in the new page.
async function relabel(file) {
  const headers = new Headers(file.headers);
  headers.set('cache-control', 'no-cache');
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(await file.arrayBuffer(), { headers });
}

// Saves a complete new copy beside the one in use. It's all or nothing, so losing signal part way can't leave
// half an update behind, and old and new files never mix.
async function refresh() {
  const names = await (await get('files.json')).json(), all = how => Promise.all(names.map(name => get(name, how)));
  const kept = await open(await read('next')) ?? await open(await read('live'));
  const old = kept ? await Promise.all(names.map(name => kept.match(name))) : [];

  // Just ask for the dates first, which is next to nothing to download
  if (kept && old.every(Boolean)) {
    const latest = newest(await all({ method: 'HEAD', cache: 'no-store' }));
    if (latest && latest < oldest(old) + SLACK) return;   // nothing has been published since
  }
  let got = await all();
  if (kept && newest(got) > oldest(got) + SLACK) {   // caught GitHub part way through publishing, so give it a moment
    await new Promise(done => setTimeout(done, 3000));
    got = await all();
  }
  let changed = false;
  if (kept) for (const [i, file] of got.entries()) changed ||= !await same(file, old[i]);   // it could just be the README

  const copy = `${APP}-${Date.now()}`, cache = await caches.open(copy);
  try {
    await Promise.all(names.map(async (name, i) => cache.put(name, await relabel(got[i]))));
  } catch (problem) {
    await caches.delete(copy);
    throw problem;
  }
  await write('next', copy);
  if (changed) for (const page of await self.clients.matchAll()) page.postMessage('new version');
}
let busy = null;
const check = () => busy ??= refresh().catch(() => {}).finally(() => { busy = null; });

// Swaps a waiting copy in, but only as the app opens, and only if it's really there
async function current() {
  const next = await read('next');
  if (!await open(next)) return read('live');
  await write('live', next);
  await (await caches.open(NOTES)).delete('next');
  // Other apps on the same github.io address have caches of their own, so only clear out old copies of this one
  for (const name of await caches.keys()) if (name.startsWith(`${APP}-`) && name !== next && name !== NOTES) await caches.delete(name);
  return next;
}

async function answer(request, opening) {
  const wanted = opening ? './' : request, copy = opening ? await current() : await read('live');
  const kept = copy && await (await caches.open(copy)).match(wanted, { ignoreSearch: true });
  return kept || await caches.match(wanted, { ignoreSearch: true }) || fetch(request);
}

self.addEventListener('install', event => { self.skipWaiting(); event.waitUntil(refresh()); });
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => { if (event.data === 'check') event.waitUntil(check()); });
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  const opening = event.request.mode === 'navigate', reply = answer(event.request, opening);
  event.respondWith(reply);
  if (opening) event.waitUntil(reply.then(check, () => {}));
});
