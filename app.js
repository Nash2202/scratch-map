'use strict';
// Saving, the lists, search and the panel. map.js does the drawing, core.js the sums.
//
// What is saved: one entry per country, keyed by its ISO code (the UK is GB-ENG, GB-SCT, GB-WLS and GB-NIR, and SEA is open water)
//   { name, s: 'been' | 'want' | 'plan' | '', when, note, pins: { <id>: { n: name, k: 'city' | 'sight', a: area, lat, lng, s, when, note } } }
// "when" is free text for been ("June 2019") and yyyy-mm-dd for planned.

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const icon = name => `<svg class="i" aria-hidden="true"><use href="#${name}"/></svg>`;
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

const CONTINENT = { EU: 'Europe', AF: 'Africa', AS: 'Asia', NA: 'North America', SA: 'South America', OC: 'Oceania', AN: 'Antarctica' };
const HUE = { EU: '#7860df', AS: '#e6533a', AF: '#1c9a6c', NA: '#3a82e6', SA: '#8ebc30', OC: '#cc4a9a', AN: '#9cc4d0' };
const ST = { been: ['Been', 'tick'], want: ['Want to go', 'heart'], plan: ['Planned', 'plane'] };
const KIND = { city: 'City', town: 'Town', island: 'Island', region: 'Region', attraction: 'Attraction' };

const U = {};         // every country and territory by code, plus SEA
const order = [];     // their codes, in alphabetical order

/* ---------- saving: on this device only ---------- */

const KEY = 'my-scratch-map';
let S = {}, undoList = [];

const entryOf = cc => S[cc] ?? {};
const status = cc => S[cc]?.s ?? '';
const pinsOf = cc => Object.entries(S[cc]?.pins ?? {}).map(([id, p]) => ({ ...p, id, cc }));

function read() {
  try { S = tidy(JSON.parse(localStorage.getItem(KEY))?.places, U); } catch { S = {}; }
}
function write() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ app: KEY, version: 1, places: S }));
    if (!write.asked) { write.asked = true; navigator.storage?.persist?.().catch(() => {}); }   // asks the browser not to clear this out when space is tight
    return true;
  } catch { return false; }
}

// Every change goes through here, so every change can be undone
function commit(changes, message, quiet) {
  const before = changes.map(({ cc }) => [cc, S[cc]]);
  for (const { cc, patch } of changes) S[cc] = mix(S[cc], { name: U[cc].name, ...patch });
  if (!write()) {
    for (const [cc, was] of before.reverse()) if (was) S[cc] = was; else delete S[cc];
    toast('That didn’t save. Your phone may be low on space, so nothing has been changed.');
  } else {
    undoList.push(before);
    if (undoList.length > 60) undoList.shift();
    if (message) toast(message, true);
  }
  toast.hold = 0;
  showPins();
  if (!quiet) render();
}
function undo() {
  const before = undoList.pop();
  if (!before) return;
  for (const [cc, was] of before.reverse()) { if (was) S[cc] = was; else delete S[cc]; map.forget(cc); }
  write(); showPins(); render(); toast('Undone');
}

/* ---------- changing things ---------- */

const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function setCountry(cc, s, byHand) {
  const was = status(cc), { name } = U[cc];
  if (was === s) s = '';
  toast.hold = s === 'been' && !byHand ? 800 : 0;   // let the scratch be seen before the message covers it
  commit([{ cc, patch: { s, when: carry(entryOf(cc).when, s) } }], s === 'been' ? `${name} scratched off` : s ? `${name}: ${ST[s][0].toLowerCase()}` : `${name} cleared`);
  if (status(cc) !== s) return;   // it didn't save
  if (s === 'been' && !byHand) map.reveal(cc, was); else if (s !== 'been') map.forget(cc);
}

const findPin = place => pinsOf(place.cc).find(p => p.k === place.k && norm(p.n) === norm(place.n) && Math.abs(p.lat - place.lat) + Math.abs(p.lng - place.lng) < .4);

// Pins a place and brings its country along: you can't have been to Lisbon without having been to Portugal
function savePlace(place, s) {
  const { cc } = place, same = findPin(place), id = same?.id ?? newId(), was = status(cc);
  const patch = { pins: { [id]: same ? { s, when: carry(same.when, s) } : { n: place.n, k: place.k, a: place.a ?? '', lat: place.lat, lng: place.lng, s, when: '', note: '' } } };
  const lift = cc !== 'SEA' && (s === 'been' ? was !== 'been' : s === 'plan' ? !was || was === 'want' : !was);
  if (lift) { patch.s = s; patch.when = carry(entryOf(cc).when, s); }
  if (lift && s === 'been') toast.hold = 800;
  commit([{ cc, patch }], `${place.n} pinned` + (!lift ? '' : s === 'been' ? `. ${U[cc].name} scratched off too` : `. ${U[cc].name} marked too`));
  if (lift && s === 'been') map.reveal(cc, was);
  return id;
}
const setPin = (cc, id, patch, message, quiet) => commit([{ cc, patch: { pins: { [id]: patch } } }], message, quiet);

/* ---------- the map ---------- */

// What the panel shows: null for the lists, or { u: country }, { p: country, id }, { pl: place not pinned yet }, { many: [pins] }, { drop: pin being placed }
let sel = null;
let tab = 'been', panel = 'peek', coin = false, more = false;

const map = makeMap($('#map'), {
  status,
  touch() { if (document.activeElement !== $('#map')) document.activeElement?.blur?.(); },
  tapUnit(cc, lng, lat) {
    if (sel?.drop) return map.goPoint(lng, lat, 0, 260);
    if (cc) choose({ u: cc }, true); else if (sel) close(); else setPanel('peek');
  },
  tapPins(list) { choose(list.length === 1 ? { p: list[0].cc, id: list[0].id } : { many: list.map(({ cc, id }) => ({ cc, id })) }, true); },
  tapPlace(g) { choose({ pl: g.place }, true); },
  hold(lng, lat) { drop({ lng, lat }); },
  scratched(cc) { try { navigator.vibrate?.(18); } catch { /* not allowed here */ } setCountry(cc, 'been', true); },
  rubbing(cc) { hint(`Keep rubbing to finish ${U[cc].name}`, 2200); },
  moved() {
    if (sel?.drop) aim();
    try { localStorage.setItem(KEY + '-view', JSON.stringify(map.view())); } catch { /* storage is full or blocked */ }
  },
});

function showPins() {
  const list = Object.keys(S).flatMap(pinsOf).map(p => ({ ...p, key: p.cc + '/' + p.id, x: X(p.lng), y: Y(p.lat) }));
  if (sel?.pl && !findPin(sel.pl)) list.push({ ...sel.pl, key: 'new', id: 'new', s: 'been', x: X(sel.pl.lng), y: Y(sel.pl.lat) });
  map.setPins(list);
}

const RUB = 'Rub a country to scratch it off. Two fingers move the map.';
function hint(text, ms) {
  $('#hint').textContent = text; $('#hint').hidden = !text;
  clearTimeout(hint.timer);
  if (ms) hint.timer = setTimeout(() => hint(coin ? RUB : ''), ms);
}
function setCoin(on) {
  if (on) close();
  coin = map.scratch = on;
  $('#coin').setAttribute('aria-pressed', on); $('#coin').textContent = on ? 'Done' : 'Scratch';
  hint(on ? RUB : '');
}

/* ---------- the panel ---------- */

const wide = matchMedia('(min-width:900px)'), dark = matchMedia('(prefers-color-scheme:dark)');
const inset = () => { const s = getComputedStyle($('#inset')); return { top: parseFloat(s.paddingTop) || 0, bottom: parseFloat(s.paddingBottom) || 0 }; };

function heights() {
  const list = $('#list'), safe = inset();
  return { peek: Math.min(innerHeight * .55, (list ? list.offsetTop + 8 : 210) + safe.bottom), half: Math.round(innerHeight * .54), full: innerHeight - 72 - safe.top };
}
function setPanel(size) {
  panel = size;
  const h = Math.round(heights()[size]);
  $('#app').style.setProperty('--h', h + 'px'); $('#app').dataset.panel = size;
  map.setPad(wide.matches ? { l: 392, b: 0, t: 0 } : { l: 0, t: 62 + inset().top, b: Math.min(h, innerHeight * .54) }, 280);
}

function choose(next, tapped) {
  $('#body').querySelector(':focus')?.now?.();   // keep anything half typed
  if (coin) setCoin(false);
  if (!$('#results').hidden) endSearch();
  sel = next; more = false;
  $('#aim').style.display = sel?.drop ? '' : 'none';
  map.select(sel?.u ?? (sel?.p ? sel.p + '/' + sel.id : sel?.pl ? 'new' : null));
  showPins(); render(true); setPanel(sel ? 'half' : 'peek');
  if (sel?.u) tapped ? map.show(sel.u) : map.goUnit(sel.u);
  else if (sel?.p) { const p = entryOf(sel.p).pins?.[sel.id]; if (p) map.goPoint(p.lng, p.lat, tapped ? 0 : p.k === 'sight' ? 70 : 24); }
  else if (sel?.pl) map.goPoint(sel.pl.lng, sel.pl.lat, tapped ? 0 : { attraction: 70, region: 11, island: 18 }[sel.pl.kind] ?? 24);
}
const close = () => choose(null);

function flag(cc, large) {
  const i = U[cc]?.flag ?? -1;
  if (i < 0) return `<span class="mark">${icon('pin')}</span>`;
  return `<span class="flag${large ? ' lg' : ''}" style="--x:${i % 16 / 15 * 100}%;--y:${Math.floor(i / 16) / 15 * 100}%"></span>`;
}
const pick = s => `<div class="pick" role="group" aria-label="Status">${Object.entries(ST).map(([k, [name, i]]) => `<button class="${k}" data-st="${k}" aria-pressed="${s === k}">${icon(i)}${name}</button>`).join('')}</div>`;
const shut = `<button class="bare" data-do="close" aria-label="Close">${icon('cross')}</button>`;
const kindIcon = p => icon(p.k === 'sight' ? 'star' : 'pin');
function where(p) {
  const land = p.cc === 'SEA' ? 'open water' : U[p.cc].name;
  if (p.kind === 'capital') return `Capital of ${land}`;
  const near = p.a?.startsWith('near ');
  return `${KIND[p.kind] ?? (p.k === 'sight' ? 'Attraction' : 'Place')} in ${p.a && !near ? p.a + ', ' : ''}${land}${near ? `, ${p.a}` : ''}`;
}

const countdown = when => {
  const n = daysTo(when);
  if (n == null) return '';
  if (n >= 0) return `<p class="count">${inDays(n)}</p>`;
  return `<p class="count">That was ${inDays(n).toLowerCase()}. Did you go?</p><button class="big" data-st="been">${icon('tick')}Yes, mark it as been</button>`;
};
const dateField = d => d.s !== 'plan' ? '' : `<label class="field">Going on<input id="when" type="date"${asDate(d.when) ? ' class="has"' : ''} value="${esc(asDate(d.when) ? d.when : '')}"></label><div id="left">${countdown(d.when)}</div>`;
const noteField = d => !d.s ? '' : (d.s === 'been' ? `<label class="field">When<input id="when" maxlength="80" placeholder="June 2019" value="${esc(d.when)}"></label>` : '') + `<label class="field">Notes<textarea id="note" maxlength="2000">${esc(d.note)}</textarea></label>`;

const VIEW = {
  home() {
    const t = tally(S, U), n = t.countries.size, percent = v => v && v < 1 ? 'under 1' : Math.round(v);
    const facts = [`${String(percent(n / 1.95)).replace('u', 'U')}% of countries, ${percent(t.land / 1461155)}% of the land, ${t.continents.size} of 7 continents.`, t.territories && `Plus ${plural(t.territories, 'territory', 'territories')}.`, t.pins && `${plural(t.pins, 'place')} pinned.`];
    return `<div class="head"><h1>My scratch map</h1></div><div class="score"><b>${n}</b><span>of 195 countries scratched off</span></div>
      <p class="sub">${n || t.territories ? facts.filter(Boolean).join(' ') : 'Tap a country, or search for somewhere you have been.'}</p>
      <div class="tabs" role="tablist">${[...Object.entries(ST).map(([k, [name]]) => [k, name]), ['all', 'All']].map(([k, name]) => `<button role="tab" class="${k}" data-tab="${k}" aria-selected="${tab === k}">${name}</button>`).join('')}</div>
      <div id="list">${tab === 'all' ? listAll() : listOf(tab)}</div>`;
  },
  u({ u: cc }) {
    if (cc === 'SEA') return `<div class="head"><h2>At sea</h2>${shut}</div><ul>${pinsOf(cc).map(pinRow).join('')}</ul>`;
    const u = U[cc], d = entryOf(cc), pins = pinsOf(cc), left = suggest(cc), show = more ? 60 : 9;
    const ask = { been: 'Been to any of these?', want: 'Want to see any of these?', plan: 'Going to any of these?' }[d.s || 'been'];
    return `<div class="head">${flag(cc, true)}<div><h2>${esc(u.name)}</h2><p class="sub">${cc.startsWith('GB-') ? 'United Kingdom' : CONTINENT[u.c]}${u.capital && u.capital !== u.name ? `. Capital: ${esc(u.capital)}` : ''}</p></div>${shut}</div>
      ${pick(d.s)}${dateField(d)}
      ${d.s === 'been' && pins.some(p => p.s === 'plan') ? `<button class="big alt" data-do="allBeen">${icon('tick')}Mark planned places as been too</button>` : ''}
      ${pins.length ? `<h3>${plural(pins.length, 'place')} pinned</h3><div class="chips">${pins.map(p => `<button class="on ${p.s}" data-p="${cc}/${p.id}">${kindIcon(p)}${esc(p.n)}</button>`).join('')}</div>` : ''}
      ${left.length ? `<h3>${ask}</h3><div class="chips">${left.slice(0, show).map(p => `<button data-add="${p.i}">${kindIcon(p)}${esc(p.n)}</button>`).join('')}${left.length > show ? '<button data-do="more">More</button>' : ''}</div>` : ''}
      ${noteField(d)}
      <button class="big alt" data-do="find">${icon('find')}Search for somewhere else</button>`;
  },
  p({ p: cc, id }) {
    const p = entryOf(cc).pins?.[id];
    if (!p) return VIEW.home();
    return `<div class="head"><span class="mark ${p.s}">${kindIcon(p)}</span><div><h2>${esc(p.n)}</h2><p class="sub">${esc(where({ ...p, cc }))}</p></div>${shut}</div>
      ${pick(p.s)}${dateField(p)}${noteField(p)}
      <div class="pair"><button class="big alt" data-do="move">${icon('move')}Rename or move</button><button class="big alt" data-do="remove">${icon('bin')}Remove pin</button></div>${goTo(cc)}`;
  },
  pl({ pl }) {
    return `<div class="head"><span class="mark">${kindIcon(pl)}</span><div><h2>${esc(pl.n)}</h2><p class="sub">${esc(where(pl))}</p></div>${shut}</div>
      ${pick('')}<button class="big alt" data-do="adjust">${icon('move')}Place it by hand instead</button>${goTo(pl.cc)}`;
  },
  many({ many }) {
    const pins = many.map(m => ({ ...entryOf(m.cc).pins?.[m.id], ...m })).filter(p => p.n);
    return `<div class="head"><h2>${plural(pins.length, 'pin')} here</h2>${shut}</div><ul>${pins.map(pinRow).join('')}</ul>`;
  },
  drop({ drop: d }) {
    return `<div class="head"><h2>${d.edit ? 'Rename or move' : 'Drop a pin'}</h2>${shut}</div><p class="sub">Slide the map so the marker sits on the right spot. <b id="spot"></b></p>
      <label class="field">Name<input id="dname" maxlength="80" value="${esc(d.n)}" placeholder="Name of the place"></label>
      <div class="chips" role="group" aria-label="Type">${[['city', 'pin', 'Town, city or area'], ['sight', 'star', 'Attraction']].map(([k, i, name]) => `<button data-kind="${k}" class="${d.k === k ? 'on' : ''}" aria-pressed="${d.k === k}">${icon(i)}${name}</button>`).join('')}</div>
      ${d.edit ? '<button class="big" data-do="saveMove">Save</button>' : `<h3>Save it as</h3>${pick('')}`}<p class="err" id="derr" role="alert"></p>`;
  },
};
const goTo = cc => cc === 'SEA' ? '' : `<button class="big alt" data-u="${cc}">${flag(cc)}Go to ${esc(U[cc].name)}</button>`;

function render(fromTop) {
  if (!order.length) return;
  const body = $('#body'), at = body.scrollTop, typing = body.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  if (typing && !fromTop) { render.late = true; return; }   // never redraw a field someone is typing in
  render.late = false;
  const html = VIEW[sel ? Object.keys(VIEW).find(v => sel[v]) : 'home'](sel ?? {});
  if (fromTop || html !== render.last) { body.innerHTML = render.last = html; body.scrollTop = fromTop ? 0 : at; }
  if (sel?.drop) aim();
  if (panel === 'peek' && !wide.matches) $('#app').style.setProperty('--h', Math.round(heights().peek) + 'px');
}

const pinRow = p => `<li><button class="row pinned ${p.s}" data-p="${p.cc}/${p.id}"><span class="mark">${kindIcon(p)}</span><span>${esc(p.n)}${p.when && p.s === 'been' ? `<small>${esc(p.when)}</small>` : ''}</span>${p.s === 'plan' && daysTo(p.when) != null ? `<em>${inDays(daysTo(p.when))}</em>` : ''}</button></li>`;

const EMPTY = {
  been: '<b>Nothing scratched off yet</b>Tap a country on the map and choose Been, or press Scratch and rub it off yourself.',
  want: '<b>No wish list yet</b>Tap a country or search for a place, then choose Want to go.',
  plan: '<b>Nothing planned yet</b>Mark a country or place as Planned and add a date to get a countdown.',
};
function listOf(s) {
  const rows = [...order, 'SEA']
    .map(cc => ({ cc, d: entryOf(cc), pins: pinsOf(cc).filter(p => p.s === s).sort((a, b) => a.n.localeCompare(b.n)) }))
    .filter(r => r.d.s === s || r.pins.length);
  if (!rows.length) return `<div class="empty">${EMPTY[s]}<button class="big" data-tab="all">Tick countries off a list</button><button class="big alt" data-do="paste">Paste a list of places</button></div>`;
  if (s === 'plan') {
    const soonest = r => Math.min(...[r.d.s === s ? r.d.when : '', ...r.pins.map(p => p.when)].map(w => +(asDate(w) ?? 8e15)));
    rows.sort((a, b) => soonest(a) - soonest(b));
  }
  return `<ul>${rows.map(({ cc, d, pins }) => {
    const mine = d.s === s, n = mine && s === 'plan' ? daysTo(d.when) : null;
    const info = mine ? [s === 'plan' ? niceDate(d.when) : d.when, d.note?.split('\n')[0]].filter(Boolean).join('. ').slice(0, 90) : '';
    return `<li><button class="row" data-u="${cc}">${flag(cc)}<span><b>${esc(U[cc].name)}</b>${info ? `<small>${esc(info)}</small>` : ''}</span>${n == null ? '' : `<em>${inDays(n)}</em>`}</button></li>${pins.slice(0, 8).map(pinRow).join('')}${pins.length > 8 ? `<li><button class="row pinned" data-u="${cc}"><span class="mark"></span><span class="sub">and ${pins.length - 8} more</span></button></li>` : ''}`;
  }).join('')}</ul>`;
}
function listAll() {
  const key = `<p class="key">${Object.entries(ST).map(([k, [name, i]]) => `<span class="${k}">${icon(i)}${name}</span>`).join('')}</p>`;
  return key + Object.keys(CONTINENT).map(c => {
    const list = order.filter(cc => U[cc].c === c), all = new Set(list.filter(cc => U[cc].un).map(nation)), got = new Set(list.filter(cc => U[cc].un && status(cc) === 'been').map(nation));
    return `<h2 class="group">${CONTINENT[c]} <small>${all.size ? `${got.size} of ${plural(all.size, 'country', 'countries')}` : ''}</small></h2>
      ${all.size ? `<div class="track" style="--k:${HUE[c]}"><i style="width:${got.size / all.size * 100}%"></i></div>` : ''}
      <ul>${list.map(cc => `<li class="row">${flag(cc)}<button class="bare name" data-u="${cc}">${esc(U[cc].name)}</button>${Object.entries(ST).map(([k, [name, i]]) => `<button class="tg ${k}" data-tg="${cc}/${k}" aria-pressed="${status(cc) === k}" aria-label="${esc(U[cc].name)}: ${name}">${icon(i)}</button>`).join('')}</li>`).join('')}</ul>`;
  }).join('');
}

/* ---------- places and search ---------- */

let places = [], byCountry = {}, index = [], towns = null, townsIn = false;

const file = async name => { const r = await fetch('data/' + name); if (!r.ok) throw new Error(name); return r; };
function place([n, kind, a, cc, lat, lng, people]) {
  const crowd = Math.log10((+people || 0) + 1) * 1.5;
  const weight = { attraction: 10, island: 13, region: 11, town: Math.min(9, crowd * 1.2) }[kind] ?? Math.max(8, 4 + crowd);
  return { n, kind, k: kind === 'attraction' ? 'sight' : 'city', a, cc, lat: +lat, lng: +lng, q: norm(n), weight };
}
function addPlaces(text) {
  places = readCsv(text).filter(r => U[r[3]]).map((r, i) => ({ ...place(r), i }));
  byCountry = {};
  for (const p of places) (byCountry[p.cc] ??= []).push(p);
  const spots = {};
  for (const cc in byCountry) {   // two towns, then a sight, so the map and the suggestions mix both
    const cities = byCountry[cc].filter(p => p.k === 'city'), sights = byCountry[cc].filter(p => p.k === 'sight'), mixed = [];
    while (cities.length || sights.length) mixed.push(...cities.splice(0, 2), ...sights.splice(0, 1));
    byCountry[cc] = mixed;
    spots[cc] = mixed.map(p => ({ n: p.n, x: X(p.lng), y: Y(p.lat), star: p.k === 'sight', place: p }));
  }
  index = places.slice();
  map.setPlaces(spots);
}
function suggest(cc) {
  const have = new Set(pinsOf(cc).map(p => norm(p.n) + p.k));
  return (byCountry[cc] ?? []).filter(p => !have.has(p.q + p.k));
}
// The long list of small towns is only read when someone searches
const loadTowns = () => towns ??= file('towns.csv').then(r => r.text()).then(text => {
  index = places.concat(readCsv(text).filter(r => U[r[2]]).map(([n, a, cc, ...rest]) => place([n, 'town', a, cc, ...rest])));
  townsIn = true;
}).catch(() => { towns = null; });

function search(text, most = 30) {
  const typed = wanted(text), out = [];
  if (!typed) return out;
  for (const cc of order) {
    const u = U[cc], also = ` ${u.also} `;
    let fit = score(typed, u.q);
    if (fit < 95 && also.includes(` ${typed} `)) fit = 95; else if (!fit && also.includes(' ' + typed)) fit = 76;
    if (fit) out.push({ fit: fit + 30, unit: cc });
  }
  for (const p of index) {
    const fit = score(typed, p.q, () => `${norm(p.a)} ${U[p.cc].q} ${U[p.cc].also}`);
    if (fit) out.push({ fit: fit + p.weight, place: p });
  }
  return out.sort((a, b) => b.fit - a.fit).slice(0, most);
}

const POPULAR = ['Paris', 'Tenerife', 'Rome', 'Amsterdam', 'Magic Kingdom', 'Dubai', 'Barcelona', 'New York City', 'Santorini', 'Eiffel Tower', 'Edinburgh', 'Majorca'];
let found = [];

function resultRow({ unit, place: p }, i) {
  const s = unit ? status(unit) : findPin(p)?.s, name = unit ? U[unit].name : p.n;
  return `<li class="row"><button class="bare hit" data-r="${i}">${unit ? flag(unit) : `<span class="mark ${s ?? ''}">${kindIcon(p)}</span>`}<span><b>${esc(name)}</b><small>${esc(!unit ? where(p) : unit.startsWith('GB-') ? 'Part of the UK' : 'Country or territory')}</small></span></button><button class="tg been word" data-q="${i}" aria-pressed="${s === 'been'}" aria-label="Been to ${esc(name)}">Been</button></li>`;
}
function drawResults() {
  const typed = $('#q').value.trim(), byHand = `<button class="big alt" data-do="drop">${icon('pin')}Drop a pin by hand</button>`;
  $('#wipe').hidden = !typed;
  found = search(typed);
  $('#results').innerHTML = !typed
    ? `<h2>Popular</h2><div class="chips">${POPULAR.map(name => `<button data-tip="${name}">${name}</button>`).join('')}</div><button class="big alt" data-do="paste">Paste a list of places</button>${byHand}<p class="sub">You can also press and hold anywhere on the map.</p>`
    : `<ul>${found.map(resultRow).join('')}</ul>${townsIn ? '' : '<p class="sub">Loading smaller towns…</p>'}${found[0]?.fit > 86 ? '' : `<p class="sub">${found.length ? 'Not the one you meant?' : 'Not in the built-in list.'}</p>`}${byHand}`;
}
function startSearch() {
  if (!$('#results').hidden) return;
  if (coin) setCoin(false);
  $('#results').hidden = $('#cancel').hidden = false; $('#more').hidden = $('#tools').hidden = true;
  loadTowns().then(() => { if (!$('#results').hidden && $('#q').value) drawResults(); });
  drawResults();
}
function endSearch() {
  $('#results').hidden = $('#cancel').hidden = $('#wipe').hidden = true; $('#more').hidden = $('#tools').hidden = false;
  $('#q').value = ''; $('#q').blur();
}

/* ---------- placing a pin by hand ---------- */

function drop({ n = '', k = 'sight', lat, lng, zoom = 0, edit }) {
  choose({ drop: { n, k, edit } });
  if (lat != null) map.goPoint(lng, lat, zoom, 260);
}
function aim() {
  const [left, top] = map.focus(), at = map.centre(), cc = map.countryOf(at.lng, at.lat);
  Object.assign($('#aim').style, { left: left + 'px', top: top + 'px' });
  Object.assign(sel.drop, { at, cc });
  if ($('#spot')) $('#spot').textContent = cc === 'SEA' ? 'Open water.' : U[cc].name + '.';
}
function saveDrop(s) {
  const d = sel.drop, n = $('#dname').value.trim();
  aim();
  if (!n) { $('#derr').textContent = 'Give the place a name first.'; return $('#dname').focus(); }
  const spot = { lat: +d.at.lat.toFixed(4), lng: +d.at.lng.toFixed(4) };
  if (!d.edit) return choose({ p: d.cc, id: savePlace({ n, k: d.k, cc: d.cc, ...spot }, s) }, true);
  const { cc, id } = d.edit, pin = { ...entryOf(cc).pins[id], n, k: d.k, ...spot };
  if (d.cc === cc) setPin(cc, id, pin, `${n} updated`);
  else commit([{ cc, patch: { pins: { [id]: null } } }, { cc: d.cc, patch: { pins: { [id]: pin } } }], `${n} moved to ${U[d.cc].name}`);
  choose({ p: d.cc, id }, true);
}

/* ---------- menu: paste a list, picture, backup ---------- */

const menu = $('#menu');
const title = text => `<div class="head"><h2>${text}</h2><button class="bare" data-do="shut" aria-label="Close">${icon('cross')}</button></div>`;
function openMenu(html) { menu.innerHTML = html; if (!menu.open) menu.showModal(); menu.scrollTop = 0; }

const mainMenu = () => openMenu(`${title('More')}<button class="big alt" data-do="paste">Paste a list of places</button><button class="big alt" data-do="picture" disabled>Save a picture of my map</button>
  <div class="pair"><button class="big alt" data-do="backup">Save a backup</button><button class="big alt" data-do="restore">Restore a backup</button></div>
  <button class="big alt" data-do="clear">Clear the whole map</button><input id="file" type="file" accept=".json,application/json" hidden>
  <p><b>Everything is saved on this device and nowhere else.</b> Save a backup now and then, in case you lose or change your phone.</p>
  <p class="sub">The 195 are the 193 United Nations members plus its two observer states, Vatican City and Palestine. Everywhere else on the map, such as Greenland, Hong Kong, Kosovo and Taiwan, can be scratched too and is counted separately. The four UK nations scratch separately but count once. A pin belongs to the country whose outline it falls in.</p>
  <p class="sub">Borders: Natural Earth. Towns: GeoNames (CC BY 4.0). Country facts: mledoze/countries (ODbL). Flags: flag-icons (MIT).</p>`);

function openPaste() {
  openMenu(`${title('Paste a list')}<p>One place per line, or separated by commas. Countries, cities and attractions all work.</p><label class="field">Places<textarea id="many" placeholder="Lisbon&#10;Eiffel Tower&#10;Japan"></textarea></label><button class="big" data-do="match">Find them</button><div id="hits"></div>`);
  $('#many').focus(); loadTowns();
}
let hits = [];
async function matchList(button) {
  button.disabled = true; button.textContent = 'Finding…';
  await loadTowns();
  button.disabled = false; button.textContent = 'Find them';
  const text = $('#many').value.trim(), lines = (text.includes('\n') ? text.split('\n') : text.split(/[,;]/)).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean).slice(0, 1000);
  const seen = new Set(), lost = []; hits = [];
  for (const line of lines) {
    let hit = search(line, 1)[0];
    if (!hit || hit.fit < 86) {   // "Paris, Texas"
      const [first, ...rest] = line.split(',');
      hit = rest.length ? search(line, 20).find(h => h.place?.q === norm(first)) ?? search(first, 1).find(h => h.fit >= 86) : null;
    }
    if (!hit) { lost.push(line); continue; }
    const key = hit.unit ?? hit.place.cc + hit.place.q + hit.place.k;
    if (!seen.has(key)) { seen.add(key); hits.push(hit); }
  }
  $('#hits').innerHTML = (!hits.length ? '' : `<h3>${plural(hits.length, 'match', 'matches')}. Untick any that are wrong.</h3><ul>${hits.map((h, i) => `<li><label class="row"><input type="checkbox" checked data-hit="${i}"><span><b>${esc(h.unit ? U[h.unit].name : h.place.n)}</b><small>${esc(h.unit ? 'Country or territory' : where(h.place))}</small></span></label></li>`).join('')}</ul><h3>Add them as</h3>${pick('')}`)
    + (!lost.length ? '' : `<p class="err">Not found: ${esc(lost.slice(0, 30).join(', '))}${lost.length > 30 ? ' and more' : ''}.</p><p class="sub">Drop a pin by hand for these.</p>`);
}
function addHits(s) {
  const chosen = [...menu.querySelectorAll('[data-hit]')].filter(box => box.checked).map(box => hits[box.dataset.hit]), by = {};
  for (const { unit, place: p } of chosen) {
    const cc = unit ?? p.cc, patch = by[cc] ??= {}, was = patch.s ?? status(cc);
    if (unit || s === 'been' || !was || (s === 'plan' && was === 'want')) patch.s = s;
    if (!p) continue;
    const same = findPin(p);
    (patch.pins ??= {})[same?.id ?? newId()] = same ? { s } : { n: p.n, k: p.k, a: p.a, lat: p.lat, lng: p.lng, s, when: '', note: '' };
  }
  if (!chosen.length) return;
  menu.close(); tab = s; close();
  commit(Object.entries(by).map(([cc, patch]) => ({ cc, patch })), `${plural(chosen.length, 'place')} added`);
  map.goPoints(chosen.map(({ unit, place: p }) => unit ? [U[unit].lng, U[unit].lat] : [p.lng, p.lat]));
}

// Phones get the share sheet, which can save to Photos or Files. Computers get a download.
async function give(blob, name) {
  const out = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [out] })) {
    try { return await navigator.share({ files: [out] }); } catch (problem) { if (problem.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(out);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const stamp = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

// Drawn when the menu opens rather than when the button is pressed: a share sheet has to open straight from the tap
let shot = null;
function drawPicture() {
  const c = map.picture(2400, 1860), g = c.getContext('2d'), t = tally(S, U);
  g.fillStyle = '#fff';
  g.font = '700 230px Barlow,sans-serif'; g.fillText(t.countries.size, 80, 1200);
  g.font = '600 56px Barlow,sans-serif'; g.fillText('of 195 countries', 88, 1280);
  if (t.been) g.fillText(`${plural(t.been, 'place')} pinned`, 88, 1350);
  c.toBlob(blob => { shot = blob; const button = $('[data-do=picture]'); if (button) button.disabled = !blob; }, 'image/png');
}

async function restore(from) {
  let data = null;
  try { data = JSON.parse(await from.text()); } catch { /* not a backup */ }
  const kept = data?.app === KEY ? tidy(data.places, U) : {};
  if (!Object.keys(kept).length) return toast('That file isn’t a scratch map backup');
  menu.close();
  commit(Object.entries(kept).map(([cc, patch]) => ({ cc, patch })), 'Backup restored');
}

/* ---------- messages and buttons ---------- */

function toast(text, back) {
  clearTimeout(toast.timer);
  if (toast.hold) { const wait = toast.hold; toast.hold = 0; toast.timer = setTimeout(() => toast(text, back), wait); return; }
  $('#toast').innerHTML = `<span>${esc(text)}</span>${back ? '<button data-do="undo">Undo</button>' : ''}`;
  $('#toast').hidden = false;
  toast.timer = setTimeout(() => { $('#toast').hidden = true; }, back ? 6500 : 4000);
}

const DO = {
  close, undo() { $('#toast').hidden = true; undo(); },
  more() { more = true; render(); },
  find() { $('#q').focus(); startSearch(); },
  paste: openPaste, match: matchList, shut: () => menu.close(),
  picture() { give(shot, `my-scratch-map-${stamp()}.png`); },
  backup() { give(new Blob([JSON.stringify({ app: KEY, version: 1, places: S })], { type: 'application/json' }), `scratch-map-backup-${stamp()}.json`); },
  restore() { $('#file').click(); },
  clear(button) {
    if (!button.dataset.sure) { button.dataset.sure = 1; button.textContent = 'Tap again to clear everything'; return; }
    menu.close(); close();
    commit(Object.keys(S).map(cc => ({ cc, patch: { s: '', when: '', note: '', pins: Object.fromEntries(pinsOf(cc).map(p => [p.id, null])) } })), 'Map cleared');
    map.home();
  },
  drop() { const n = $('#q').value.trim(); if (!$('#results').hidden) endSearch(); drop({ n }); },
  adjust() { drop({ ...sel.pl, zoom: 40 }); },
  move() { const { p: cc, id } = sel; drop({ ...entryOf(cc).pins[id], zoom: 30, edit: { cc, id } }); },
  saveMove() { saveDrop(); },
  remove() { const { p: cc, id } = sel, { n } = entryOf(cc).pins[id]; close(); setPin(cc, id, null, `${n} removed`); },
  allBeen() {
    const list = pinsOf(sel.u).filter(p => p.s === 'plan');
    commit([{ cc: sel.u, patch: { pins: Object.fromEntries(list.map(p => [p.id, { s: 'been', when: carry(p.when, 'been') }])) } }], `${plural(list.length, 'place')} marked as been`);
  },
};

// Which button was pressed is in its data- attribute
const PRESS = {
  do(name, button) { DO[name](button); },
  tab(name) { tab = name; render(true); if (panel === 'peek') setPanel('half'); },
  u(cc) { choose({ u: cc }); },
  p(key) { const [cc, id] = key.split('/'); choose({ p: cc, id }); },
  tg(key) { setCountry(...key.split('/')); },
  add(i) { savePlace(places[i], status(places[i].cc) || 'been'); },
  kind(k) { sel.drop.n = $('#dname').value; sel.drop.k = k; render(true); },
  tip(name) { $('#q').value = name; drawResults(); },
  r(i) { const { unit, place: p } = found[i], pin = p && findPin(p); choose(unit ? { u: unit } : pin ? { p: p.cc, id: pin.id } : { pl: p }); },
  q(i) {
    const { unit, place: p } = found[i], pin = p && findPin(p);
    if (unit) setCountry(unit, 'been'); else if (pin?.s === 'been') setPin(p.cc, pin.id, null, `${pin.n} removed`); else savePlace(p, 'been');
    drawResults();
  },
  st(s, button) {
    if (menu.contains(button)) addHits(s);
    else if (sel.u) setCountry(sel.u, s);
    else if (sel.pl) choose({ p: sel.pl.cc, id: savePlace(sel.pl, s) }, true);
    else if (sel.drop) saveDrop(s);
    else if (sel.p) { const pin = entryOf(sel.p).pins[sel.id]; if (pin.s !== s) savePlace({ ...pin, cc: sel.p }, s); }
  },
};
document.addEventListener('click', e => {
  const button = e.target.closest('button');
  for (const key in PRESS) if (button?.dataset[key] !== undefined) return PRESS[key](button.dataset[key], button);
});

// Dates and notes save themselves a moment after you stop typing
$('#body').addEventListener('input', e => {
  const box = e.target, key = { when: 'when', note: 'note' }[box.id], mine = sel;
  if (!key || !sel) return;
  const save = () => {
    clearTimeout(box.timer); box.now = null;
    if (sel !== mine) return;
    if (sel.u) commit([{ cc: sel.u, patch: { [key]: box.value } }], '', true); else if (sel.p) setPin(sel.p, sel.id, { [key]: box.value }, '', true);
  };
  clearTimeout(box.timer); box.timer = setTimeout(save, 450); box.now = save;
  if (box.type === 'date') { box.classList.toggle('has', !!box.value); $('#left').innerHTML = countdown(box.value); }
});
$('#body').addEventListener('focusin', e => { if (/INPUT|TEXTAREA/.test(e.target.tagName) && !wide.matches && !sel?.drop) setPanel('full'); });
document.addEventListener('focusout', e => {
  e.target.now?.();
  if (render.late) setTimeout(render);
  setTimeout(() => { if (!/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) scrollTo(0, 0); }, 60);   // iPhones can leave the page nudged up after typing
});

$('#q').addEventListener('focus', startSearch);
$('#q').addEventListener('input', () => { clearTimeout(drawResults.timer); drawResults.timer = setTimeout(drawResults, 90); });
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(drawResults.timer); drawResults(); $('#results [data-r]')?.click(); } });
$('#wipe').onclick = e => { e.preventDefault(); $('#q').value = ''; drawResults(); $('#q').focus(); };
$('#cancel').onclick = endSearch;
$('#more').onclick = () => { mainMenu(); setTimeout(drawPicture, 80); };
$('#coin').onclick = () => setCoin(!coin);
$('#world').onclick = () => map.world();
$('#drop').onclick = () => drop({});
$('#in').onclick = () => map.zoom(1.8);
$('#out').onclick = () => map.zoom(1 / 1.8);
menu.addEventListener('click', e => { if (e.target === menu) menu.close(); });
menu.addEventListener('change', e => { if (e.target.id === 'file' && e.target.files[0]) restore(e.target.files[0]); });
addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA/.test(e.target.tagName);
  if (e.key === 'Escape' && !menu.open) { if (!$('#results').hidden) endSearch(); else if (coin) setCoin(false); else if (sel) close(); }
  else if (e.key === '/' && !typing) { e.preventDefault(); $('#q').focus(); }
  else if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !typing) { e.preventDefault(); undo(); }
});

/* ---------- dragging the panel by its handle or heading ---------- */

let drag = null, dragged = 0;
$('#panel').addEventListener('pointerdown', e => {
  if (wide.matches || !e.target.closest('#grab,.head,.score') || e.target.closest('button:not(#grab)')) return;
  drag = { y: e.clientY, h: $('#panel').offsetHeight, t: performance.now() };
});
addEventListener('pointermove', e => {
  if (!drag || (!drag.moved && Math.abs(drag.y - e.clientY) < 6)) return;
  drag.moved = true; $('#app').classList.add('drag');
  $('#app').style.setProperty('--h', Math.max(90, Math.min(heights().full, drag.h + drag.y - e.clientY)) + 'px');
});
function letGo(e) {
  if (!drag) return;
  const { y, h, t, moved } = drag, now = h + y - e.clientY, speed = (y - e.clientY) / (performance.now() - t);
  drag = null; $('#app').classList.remove('drag');
  if (!moved) return;
  const sizes = Object.entries(heights()).sort((a, b) => a[1] - b[1]), at = sizes.findIndex(([size]) => size === panel);
  const nearest = sizes.reduce((a, b) => Math.abs(b[1] - now) < Math.abs(a[1] - now) ? b : a);
  setPanel((Math.abs(speed) > .45 ? sizes[Math.max(0, Math.min(2, at + Math.sign(speed)))] : nearest)[0]);
  dragged = performance.now();
}
addEventListener('pointerup', letGo); addEventListener('pointercancel', letGo);
$('#grab').onclick = () => { if (performance.now() - dragged > 250) setPanel({ peek: 'half', half: 'full', full: 'peek' }[panel]); };

/* ---------- starting up ---------- */

const root = document.documentElement;
root.classList.toggle('ios', CSS.supports('-webkit-touch-callout', 'none'));
map.theme(dark.matches);
dark.addEventListener('change', () => map.theme(dark.matches));
wide.addEventListener('change', () => setPanel(panel));
addEventListener('resize', () => setPanel(panel));
document.addEventListener('gesturestart', e => e.preventDefault());   // pinching moves the map, not the page
visualViewport?.addEventListener('resize', () => root.style.setProperty('--keys', Math.max(0, innerHeight - visualViewport.height) + 'px'));
document.addEventListener('visibilitychange', () => { if (document.hidden) document.activeElement?.now?.(); else render(); });   // countdowns move on overnight
addEventListener('storage', e => { if (e.key === KEY) { read(); showPins(); render(); } });   // open in two tabs

// On an iPhone, Safari and the Home Screen app keep separate storage, so say so before anything is added
function askToInstall() {
  if (navigator.standalone !== false || navigator.maxTouchPoints < 2 || Object.keys(S).length) return;
  openMenu(`${title('Add it to your Home Screen first')}<p>On an iPhone, Safari and the Home Screen app keep separate storage. Places you add here in Safari won’t show up in the app.</p><ol><li>Tap Share, then Add to Home Screen.</li><li>Open it from there.</li><li>Then start scratching.</li></ol><button class="big" data-do="shut">Carry on in Safari anyway</button>`);
}

async function start() {
  try {
    const [countries, shapes] = await Promise.all([file('units.json').then(r => r.json()), file('lo.json').then(r => r.json())]);
    countries.map(r => r[0]).sort().forEach((cc, i) => { U[cc] = { flag: i }; });   // flags.webp holds them in this order, 16 to a row
    for (const [cc, name, c, un, lng, lat, capital, also, area] of countries) {
      Object.assign(U[cc], { name, c, un, lng, lat, capital, also: norm(also), area, q: norm(name) });
      order.push(cc);
    }
    U.SEA = { name: 'At sea', c: 'AN', un: 0, area: 0, q: '', also: '' };
    read();
    map.addShapes(shapes, U, 'lo');
    render(true); setPanel('peek');
    let last = null;
    try { last = JSON.parse(localStorage.getItem(KEY + '-view')); } catch { /* start fresh */ }
    if (last?.k) map.view(last); else if (Object.keys(S).length) map.world(0); else map.home(0);
    showPins(); askToInstall();
  } catch (problem) {
    console.error(problem);
    $('#wait').textContent = 'The map didn’t load. Check your connection and open it again.';
    return;
  }
  const later = (name, use) => file(name).then(use).catch(console.error);
  later('hi.json', async r => map.addShapes(await r.json(), U, 'hi'));
  later('places.csv', async r => { addPlaces(await r.text()); render(); });
  later('lines.json', async r => map.addStates(await r.json()));
}
start();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
