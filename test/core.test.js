const test = require('node:test');
const assert = require('node:assert/strict');
const { norm, wanted, score, readCsv, tidy, mix, tally, daysTo, inDays, niceDate, carry } = require('../core.js');

const known = { 'GB-ENG': { name: 'England', un: 1, c: 'EU', area: 10 }, 'GB-SCT': { name: 'Scotland', un: 1, c: 'EU', area: 10 }, PT: { name: 'Portugal', un: 1, c: 'EU', area: 10 }, VA: { name: 'Vatican City', un: 1, c: 'EU', area: 0 }, GL: { name: 'Greenland', un: 0, c: 'NA', area: 100 }, SEA: { name: 'At sea', un: 0, c: 'AN', area: 0 } };
const pin = (more = {}) => ({ n: 'Lisbon', k: 'city', a: '', lat: 38.7, lng: -9.1, s: 'been', when: '', note: '', ...more });

test('accents, apostrophes and Saint do not get in the way of a match', () => {
  assert.equal(norm('Kraków'), 'krakow');
  assert.equal(norm('Łódź'), 'lodz');
  assert.equal(norm('Tromsø'), 'tromso');
  assert.equal(norm('Çeşme'), 'cesme');
  assert.equal(norm('Saint-Malo'), norm('St Malo'));
  assert.equal(norm("Land's End"), norm('Land’s End'));
  assert.equal(wanted('Saigon'), 'ho chi minh city');
});

test('better matches score higher', () => {
  const fit = (typed, name, around) => score(norm(typed), norm(name), around && (() => norm(around)));
  assert.equal(fit('york', 'York'), 100);
  assert.ok(fit('york', 'York') > fit('york', 'Yorkville') && fit('york', 'Yorkville') > fit('york', 'New York City'));
  assert.ok(fit('paris texas', 'Paris', 'Texas United States') > 0);
  assert.equal(fit('paris texas', 'Paris', 'France'), 0);
  assert.equal(fit('zz', 'Paris'), 0);
});

test('reads quoted commas in the place files', () => {
  assert.deepEqual(readCsv('name,kind\n"Atlantis, The Palm",attraction\nRome,\n"say ""hi""",x\n'), [['Atlantis, The Palm', 'attraction'], ['Rome', ''], ['say "hi"', 'x']]);
});

test('the UK nations count as one country, territories count separately', () => {
  const t = tally({ 'GB-ENG': { s: 'been', pins: { a: pin(), b: pin({ s: 'want' }) } }, 'GB-SCT': { s: 'been' }, PT: { s: 'plan' }, VA: { s: 'been' }, GL: { s: 'been' }, SEA: { pins: { c: pin() } } }, known);
  assert.equal(t.countries.size, 2);
  assert.equal(t.territories, 1);
  assert.equal(t.continents.size, 2);
  assert.equal(t.land, 120);
  assert.deepEqual([t.pins, t.been], [3, 2]);
});

test('changes merge, and a pin set to null goes', () => {
  const before = { name: 'Portugal', s: 'want', pins: { a: pin(), b: pin() } };
  const after = mix(before, { s: 'been', pins: { a: { note: 'Trams' }, b: null } });
  assert.equal(after.s, 'been');
  assert.equal(after.pins.a.note, 'Trams');
  assert.equal(after.pins.a.n, 'Lisbon');
  assert.ok(!('b' in after.pins) && 'b' in before.pins);
  assert.deepEqual(mix(undefined, { s: 'plan' }), { s: 'plan', pins: {} });
});

test('a backup is checked before it is used', () => {
  const out = tidy({ PT: { s: 'nonsense', when: 5, pins: { ok: pin({ s: 'plan', extra: 1 }), far: pin({ lat: 200 }), 'bad id!': pin(), none: null, nan: pin({ lng: 'x' }) } }, XX: { s: 'been' }, GL: null }, known);
  assert.deepEqual(Object.keys(out), ['PT']);
  assert.equal(out.PT.s, '');
  assert.equal(out.PT.when, '5');
  assert.deepEqual(Object.keys(out.PT.pins), ['ok']);
  assert.ok(!('extra' in out.PT.pins.ok));
  assert.deepEqual(tidy(null, known), {});
});

test('counts whole days to a trip', () => {
  const now = new Date(2026, 11, 24, 23, 59);
  assert.equal(daysTo('2026-12-24', now), 0);
  assert.equal(daysTo('2026-12-25', now), 1);
  assert.equal(daysTo('2026-12-21', now), -3);
  assert.equal(daysTo('2027-03-29', new Date(2027, 2, 27)), 2);   // UK clocks go forward on 28 March 2027
  assert.equal(daysTo('June 2019', now), null);
  assert.deepEqual([0, 1, 43, -1, -3].map(inDays), ['Today', 'Tomorrow', 'In 43 days', 'Yesterday', '3 days ago']);
  assert.equal(niceDate('2027-02-05'), '5 Feb 2027');
});

test('a trip date turns into a month once you have been', () => {
  assert.equal(carry('2027-02-05', 'been'), 'February 2027');
  assert.equal(carry('Summer 2019', 'been'), 'Summer 2019');
  assert.equal(carry('Summer 2019', 'plan'), '');
  assert.equal(carry('2027-02-05', 'want'), '');
  assert.equal(carry(undefined, 'been'), '');
});
