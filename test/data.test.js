const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { readCsv } = require('../core.js');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const countries = JSON.parse(read('data/units.json')), codes = new Set(countries.map(c => c[0]));
const place = ([name, lat, lng, code]) => name && codes.has(code) && lat !== '' && lng !== '' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

test('195 countries, with the UK as one', () => {
  assert.equal(new Set(countries.filter(c => c[3]).map(c => c[0].slice(0, 2))).size, 195);
  assert.equal(codes.size, countries.length);
});

test('every country has a shape in both maps', () => {
  for (const file of ['data/lo.json', 'data/hi.json']) {
    const shapes = new Map(JSON.parse(read(file)).objects.w.geometries.map(g => [g.id, g.arcs?.length]));
    for (const code of codes) assert.ok(shapes.get(code), `${code} is missing from ${file}`);
  }
});

test('every place has a name, a real country and a real position', () => {
  const kinds = new Set(['capital', 'city', 'island', 'region', 'attraction']);
  for (const row of readCsv(read('data/places.csv'))) assert.ok(row.length === 7 && kinds.has(row[1]) && place([row[0], row[4], row[5], row[3]]), row.join());
  for (const row of readCsv(read('data/towns.csv'))) assert.ok(row.length === 6 && place([row[0], row[3], row[4], row[2]]), row.join());
});

test('everything the app loads is kept for offline use', () => {
  const sw = read('sw.js'), kept = new Set([...sw.slice(sw.indexOf('FILES'), sw.indexOf('];')).matchAll(/'([^']+)'/g)].map(m => m[1]));
  const used = [
    ...[...read('index.html').matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]),
    ...[...read('style.css').matchAll(/url\(([^)"]+)\)/g)].map(m => m[1]),
    ...[...read('app.js').matchAll(/(?:file|later)\('([^']+)'/g)].map(m => 'data/' + m[1]),
    ...JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src),
  ];
  assert.ok(used.length > 20);
  for (const file of used) assert.ok(kept.has(file), `${file} is not in sw.js`);
  for (const file of kept) assert.ok(readFileSync(join(__dirname, '..', file === './' ? 'index.html' : file)).length, file);
});
