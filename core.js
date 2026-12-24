'use strict';
// The sums, text matching and file checking, kept apart from the page so Node can test them.

const STATUSES = ['been', 'want', 'plan'];

/* ---------- matching names ---------- */

// Letters that don't split into a plain letter and an accent
const LETTERS = { ø: 'o', ł: 'l', ı: 'i', đ: 'd', ð: 'd', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ħ: 'h' };

// "Saint-Malo", "St Malo" and "st malo" all come out the same
function norm(text) {
  return String(text)
    .toLowerCase()
    .replace(/[øłıđðßæœþħ]/g, letter => LETTERS[letter])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9\u0400-\uffff]+/g, ' ')
    .replace(/\bsaint\b/g, 'st')
    .trim();
}

// Other names people type
const ALSO = {
  saigon: 'ho chi minh city', bombay: 'mumbai', bangalore: 'bengaluru', calcutta: 'kolkata', madras: 'chennai', kiev: 'kyiv',
  marrakech: 'marrakesh', nyc: 'new york city', 'new york': 'new york city', 'washington d c': 'washington dc', zante: 'zante zakynthos',
  'mount snowdon': 'snowdon yr wyddfa', 'harry potter world': 'harry potter studio tour warner bros', 'disney world': 'magic kingdom',
  'walt disney world': 'magic kingdom', 'peppa pig world': 'paultons park peppa pig world', 'the louvre': 'louvre museum',
  'ayers rock': 'uluru', 'nou camp': 'camp nou',
};
const wanted = text => ALSO[norm(text)] ?? norm(text);

// How well a name fits what was typed, from 0 (not at all) to 100 (exactly).
// around() gives the words that may back it up, so "paris texas" finds the right Paris.
function score(typed, name, around = () => '') {
  if (name === typed) return 100;
  if (name.startsWith(typed + ' ')) return 87;
  if (name.startsWith(typed)) return 80;
  if ((' ' + name).includes(' ' + typed)) return 64;
  if (typed.includes(' ')) {
    const words = ' ' + name + ' ' + around();
    if (typed.split(' ').every(word => words.includes(' ' + word))) return 58;
  }
  return typed.length > 3 && name.includes(typed) ? 36 : 0;
}

/* ---------- files ---------- */

// Rows of a CSV file, without its heading
function readCsv(text) {
  return text.split('\n').slice(1).filter(Boolean).map(line => {
    if (!line.includes('"')) return line.split(',');
    const cells = [];
    for (let i = 0; i <= line.length; i++) {
      let cell = '';
      if (line[i] === '"') {
        for (i++; i < line.length; i++) {
          if (line[i] === '"' && line[++i] !== '"') break;   // two quotes together stand for one
          cell += line[i];
        }
      } else while (i < line.length && line[i] !== ',') cell += line[i++];
      cells.push(cell);
    }
    return cells;
  });
}

const short = (text, most) => String(text ?? '').slice(0, most);

// Everything read back in is checked, because a backup file could contain anything
function tidy(places, known) {
  const out = {};
  for (const [cc, d] of Object.entries(places ?? {})) {
    if (!known[cc] || !d || typeof d !== 'object') continue;
    const pins = {};
    for (const [id, p] of Object.entries(d.pins ?? {})) {
      if (!p || !/^[\w-]{1,40}$/.test(id) || !(Math.abs(p.lat) <= 90) || !(Math.abs(p.lng) <= 180)) continue;
      pins[id] = {
        n: short(p.n, 80) || 'Unnamed', k: p.k === 'sight' ? 'sight' : 'city', a: short(p.a, 60), lat: +p.lat, lng: +p.lng,
        s: STATUSES.includes(p.s) ? p.s : 'been', when: short(p.when, 80), note: short(p.note, 2000),
      };
    }
    out[cc] = { name: known[cc].name, s: STATUSES.includes(d.s) ? d.s : '', when: short(d.when, 80), note: short(d.note, 2000), pins };
  }
  return out;
}

// A country with some changes made to it. A pin set to null is removed.
function mix(country = {}, changes) {
  const out = { ...country, ...changes, pins: { ...country.pins } };
  for (const id in changes.pins) {
    if (changes.pins[id]) out.pins[id] = { ...out.pins[id], ...changes.pins[id] };
    else delete out.pins[id];
  }
  return out;
}

/* ---------- counting ---------- */

const nation = cc => cc.startsWith('GB-') ? 'GB' : cc;   // the four UK nations count once

function tally(places, known) {
  const t = { countries: new Set(), territories: 0, continents: new Set(), land: 0, been: 0, pins: 0 };
  for (const cc in places) {
    const list = Object.values(places[cc].pins ?? {}), country = known[cc];
    t.pins += list.length;
    t.been += list.filter(p => p.s === 'been').length;
    if (places[cc].s !== 'been' || !country?.area && !country?.un) continue;
    if (country.un) t.countries.add(nation(cc)); else t.territories++;
    t.continents.add(country.c);
    t.land += country.area;
  }
  return t;
}

/* ---------- dates: planned trips are kept as yyyy-mm-dd ---------- */

function asDate(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text ?? '');
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
}
function daysTo(text, now = new Date()) {
  const d = asDate(text);
  return d ? Math.round((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5) : null;
}
function inDays(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 0 ? `In ${n.toLocaleString('en-GB')} days` : `${(-n).toLocaleString('en-GB')} days ago`;
}
const niceDate = text => asDate(text)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) ?? text ?? '';

// A trip's date becomes "March 2027" once you've been. Other text doesn't carry over to a planned date.
function carry(when, status) {
  const d = asDate(when);
  if (status === 'been') return d ? d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : when ?? '';
  return status === 'plan' && d ? when : '';
}

if (typeof module === 'object') module.exports = { norm, wanted, score, readCsv, tidy, mix, tally, asDate, daysTo, inDays, niceDate, carry };
