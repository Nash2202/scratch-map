// Keeps a copy of the app on the phone, so it opens instantly and works with no signal. Whenever it's opened,
// this looks for newer files in the background and tells the page (update.js) once a new version is ready.
// There's no version number to raise. files.json lists what to keep, so any new file has to go in there.
const APP = 'scratch-map';

const NOTES = `${APP}-notes`;   // which saved copy is in use ('live') and which is waiting ('next')
const read = async key => (await (await caches.open(NOTES)).match(key))?.text() ?? '';
const write = async (key, copy) => (await caches.open(NOTES)).put(key, new Response(copy));
const there = async copy => !!copy && await caches.has(copy) && !!await (await caches.open(copy)).match('./');

const stamp = file => (file?.headers.get('etag') || file?.headers.get('last-modified') || '').replace('W/', '');
const date = file => Date.parse(file?.headers.get('last-modified')) || 0;
const same = async (a, b) => !!a && !!b && await a.clone().text() === await b.clone().text();

async function get(name) {
  const file = await fetch(name, { cache: 'no-cache' });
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
  const names = await (await get('files.json')).json(), got = await Promise.all(names.map(get));
  const next = await read('next'), now = await there(next) ? next : await read('live');
  const old = await there(now) ? await caches.open(now).then(cache => Promise.all(names.map(name => cache.match(name)))) : null;
  let changed = false;
  if (old) {
    if (got.every((file, i) => stamp(file) && stamp(file) === stamp(old[i]))) return;
    if (date(got[0]) < date(old[0])) return;   // GitHub's servers don't all update at once, so never go backwards
    for (const [i, file] of got.entries()) changed ||= !await same(file, old[i]);
  }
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
  if (!await there(next)) return read('live');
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
