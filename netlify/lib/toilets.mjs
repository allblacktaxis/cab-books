// Cab Books – London toilets for taxi drivers (Matt, 16 Dec 2026).
// Cab Books builds its own toilets list. It no longer borrows TaxiTracker's file and uses no OpenStreetMap.
// Official lists come first:
//   TfL station toilets (includes the big Network Rail stations), Camden Council, City of London
//   (public toilets and Community Toilet Scheme), Lambeth Council (public toilets and Community
//   Toilet Scheme), Richmond Council (public toilets and Community Toilet Scheme).
// Then the Toilet Map (toiletmap.org.uk, CC BY 4.0). A Toilet Map toilet stays only if
// an official list has the same toilet, or if it was checked or updated in the last 3 years.
// Toilets that need a ticket (inside station ticket barriers) are left out.
// Pubs come from the Food Standards Agency's food hygiene register (business type Pub/bar/nightclub).
// They are kept apart: the app shows them only with the "Pubs (ask staff)" filter.
// netlify/functions/toilets-refresh.mjs downloads each source about once a week and keeps the last good copy
// in Firestore; netlify/functions/opendata.mjs puts them together when the app asks.
import zlib from 'node:zlib';

// The boroughs the map covers (every borough touching a 6-mile circle round Trafalgar Square), named as the Toilet Map names them.
export const BOROUGHS = ['Barnet', 'Brent', 'Camden', 'City of London', 'Croydon', 'Ealing', 'Greenwich', 'Hackney',
  'Hammersmith and Fulham', 'Haringey', 'Hounslow', 'Islington', 'Kensington and Chelsea', 'Lambeth', 'Lewisham', 'Merton',
  'Newham', 'Richmond upon Thames', 'Southwark', 'Tower Hamlets', 'Waltham Forest', 'Wandsworth', 'Westminster'];
// Food Standards Agency local authority ids for the same boroughs.
export const FSA_AUTHORITIES = { 89: 'Barnet', 91: 'Brent', 93: 'Camden', 95: 'City of London', 94: 'Croydon', 96: 'Ealing',
  98: 'Greenwich', 99: 'Hackney', 100: 'Hammersmith and Fulham', 101: 'Haringey', 105: 'Hounslow', 106: 'Islington',
  107: 'Kensington and Chelsea', 109: 'Lambeth', 110: 'Lewisham', 111: 'Merton', 112: 'Newham', 114: 'Richmond upon Thames',
  115: 'Southwark', 117: 'Tower Hamlets', 118: 'Waltham Forest', 119: 'Wandsworth', 120: 'Westminster' };

export const SOURCES = {
  tfl: { name: 'TfL station toilets', url: 'https://tfl.gov.uk/info-for/open-data-users/our-open-data', official: true, min: 100 },
  camden: { name: 'Camden Council', url: 'https://opendata.camden.gov.uk/d/4b2v-65nr', official: true, min: 20 },
  city: { name: 'City of London Corporation', url: 'https://www.cityoflondon.gov.uk/services/streets/clean-streets/public-toilets', official: true, min: 10 },
  citycts: { name: 'City of London Community Toilet Scheme', url: 'https://www.cityoflondon.gov.uk/services/streets/clean-streets/public-toilets', official: true, min: 30 },
  lambeth: { name: 'Lambeth Council public toilets', url: 'https://gis.lambeth.gov.uk/arcgis/rest/services/LambethPublicToilets/MapServer/0', official: true, min: 15 },
  lambethcts: { name: 'Lambeth Community Toilet Scheme', url: 'https://gis.lambeth.gov.uk/arcgis/rest/services/LambethCommunityToiletSchemeMembers/MapServer/0', official: true, min: 5 },
  richmond: { name: 'Richmond Council', url: 'https://www.richmond.gov.uk/toilets', official: true, min: 60 },
  tm: { name: 'Toilet Map', url: 'https://www.toiletmap.org.uk/dataset', official: false, min: 800 }
};
export const TOILET_PARTS = ['tfl', 'camden', 'city', 'citycts', 'lambeth', 'lambethcts', 'richmond', 'tm'];
export const PUB_SOURCE = { name: 'Food Standards Agency', url: 'https://ratings.food.gov.uk/', min: 10 };
export const pubPart = id => 'pubs_' + id;
export const PUB_PARTS = Object.keys(FSA_AUTHORITIES).map(pubPart);

// A Toilet Map toilet that no official list confirms must have been checked or updated within this long.
export const TM_MAX_AGE_DAYS = 3 * 365;
// An official toilet and a Toilet Map toilet this close together are taken to be the same toilet.
const SAME_METRES = 40;

// Closures checked by hand that the sources don't show yet (TaxiTracker's review, 19 Sep 2026).
// Each is kept until its `until` date, if it has one.
export const KNOWN_CLOSURES = {
  'tm:0c129af6bd3171c92f440484': { note: 'Westminster Council reports the Covent Garden toilets closed; use Jubilee Hall instead.' },
  'tm:e08c6f473a16c1b1f237c6c9': { note: 'Westminster Council reports the Leicester Square toilets closed.' },
  'tm:3950a3d6253376394d9ca436': { note: 'Closed from September 2026 to January 2027.', until: '2027-02-01' }
};

const UA = { 'user-agent': 'CabBooks/1.0 (London taxi drivers\' toilets map)' };
const txt = v => (v == null ? '' : String(v)).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim();
const day = v => { const s = String(v || ''); const m = /^\d{4}-\d{2}-\d{2}/.exec(s); return m ? m[0] : null; };
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const yes = v => /^(yes|true|1|y)$/i.test(String(v == null ? '' : v).trim()) ? true : /^(no|false|0|n)$/i.test(String(v == null ? '' : v).trim()) ? false : null;
const inLondon = (lon, lat) => lon > -0.6 && lon < 0.4 && lat > 51.25 && lat < 51.75;

// ---------- Opening hours ----------
// A week is 7 days, Monday first. Each day is a list of [open, close] in minutes after midnight;
// close can go past 1440 when a toilet is open past midnight. [] means closed all day.
// null means the hours are not known well enough to say (the app then shows the text only).
export function parseTime(s) {
  s = String(s || '').trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'midnight') return 1440;
  if (s === 'noon' || s === 'midday') return 720;
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(s);
  if (!m) return null;
  let h = +m[1]; const mi = m[2] ? +m[2] : 0;
  if (mi > 59) return null;
  if (m[3]) { if (h > 12) return null; h = (h % 12) + (m[3] === 'pm' ? 12 : 0); }
  if (h > 24 || (h === 24 && mi)) return null;
  return h * 60 + mi;
}
export function parseRange(s) {
  const m = /^\s*([\d:.]+\s*(?:am|pm)?|midnight|noon|midday)\s*(?:-|–|—|to)\s*([\d:.]+\s*(?:am|pm)?|midnight|noon|midday)\s*$/i.exec(String(s || ''));
  if (!m) return null;
  const o = parseTime(m[1]); let c = parseTime(m[2]);
  if (o == null || c == null) return null;
  if (c === 0 || (o === 0 && c === 1440) || (o === c)) c = o === c && o !== 0 ? o + 1440 : 1440;
  else if (c < o) c += 1440;
  return [o === 1440 ? 0 : o, c];
}
// "08.00 - 18.00", "1100-2300", "05:30-10:00 and 15:30-19:30", "Closed", "24 hours"
export function parseRanges(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return null;
  if (/^closed$/i.test(s)) return [];
  if (/24\s*(hours|hrs|hr|h)\b|24\/7|open all day/i.test(s)) return [[0, 1440]];
  const parts = s.split(/\s*(?:\band\b|&|,|;)\s*/i).filter(Boolean);
  const out = [];
  for (const p of parts) { const r = parseRange(p); if (!r) return null; out.push(r); }
  return out.length ? out : null;
}
const DAY_RE = '(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?';
const dayIdx = s => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(String(s).toLowerCase().slice(0, 3));
export function parseDays(s) {
  s = String(s || '').trim().toLowerCase();
  if (/^(daily|every ?day|mon[a-z]*\.?\s*(?:-|–|to)\s*sun[a-z]*\.?)$/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
  if (/^(weekdays)$/.test(s)) return [0, 1, 2, 3, 4];
  if (/^(weekends?)$/.test(s)) return [5, 6];
  const m = new RegExp('^(' + DAY_RE + ')(?:\\s*(?:-|–|to)\\s*(' + DAY_RE + '))?$').exec(s);
  if (!m) return null;
  const a = dayIdx(m[1]), b = m[2] ? dayIdx(m[2]) : a;
  if (a < 0 || b < 0) return null;
  const out = []; for (let i = a; ; i = (i + 1) % 7) { out.push(i); if (i === b) break; }
  return out;
}
// Free text such as "Monday - Friday: 8am - 10pm Saturday - Sunday: 8am - 10pm" or "Mon to Fri 05:00-15:00".
// Days the text leaves out are taken as closed. Anything else with numbers in it makes the answer null.
export function parseHoursText(text) {
  let s = txt(text).toLowerCase().replace(/[–—]/g, '-').replace(/opening hours:?|\bhours:/g, ' ').trim();
  if (!s) return null;
  if (/^(open\s*)?24\s*(hours|hrs)|^24\/7|open 24 hours/.test(s) && !/\d+\s*(am|pm|[:.]\d\d)/.test(s.replace(/24\s*(hours|hrs)/, ''))) return week24();
  const T = '(?:\\d{1,2}(?:[:.]?\\d{2})?\\s*(?:am|pm)?|midnight|noon|midday)';
  const R = T + '\\s*(?:-|to)\\s*' + T;
  const DAYS = '(?:daily|every ?day|weekdays|weekends?|' + DAY_RE + '(?:\\s*(?:-|to)\\s*' + DAY_RE + ')?)';
  const seg = new RegExp('(' + DAYS + ')\\s*[:,\\-]?\\s*(closed|' + R + '(?:\\s*(?:and|&|,)\\s*' + R + ')*)', 'g');
  const back = new RegExp('(' + R + '(?:\\s*(?:and|&)\\s*' + R + ')*)\\s*,?\\s*(' + DAYS + ')(?![a-z])', 'g');
  // Bank holiday hours are left out: the map can't tell which days are bank holidays.
  s = s.replace(new RegExp('bank holidays?\\s*:?\\s*(closed|' + R + ')', 'g'), ' ');
  const week = [null, null, null, null, null, null, null];
  let any = false, rest = s, m;
  const put = (d, r) => { const days = parseDays(d), ranges = parseRanges(r); if (!days || !ranges) return false; for (const i of days) week[i] = (week[i] || []).concat(ranges); return true; };
  while ((m = seg.exec(s))) { if (!put(m[1], m[2])) return null; any = true; rest = rest.replace(m[0], ' '); }
  if (!any) while ((m = back.exec(s))) { if (!put(m[2], m[1])) return null; any = true; rest = rest.replace(m[0], ' '); }
  // Just times with no days ("7pm - 5am"): every day.
  if (!any && new RegExp('^(?:from\\s*)?' + R + '(?:\\s*(?:and|&|,)\\s*' + R + ')*\\.?$').test(s)) { const r = parseRanges(s.replace(/^from\s*/, '').replace(/\.$/, '')); if (r) return [0, 1, 2, 3, 4, 5, 6].map(() => r); }
  if (!any || /\d/.test(rest)) return null;
  return week.map(d => d || []);
}
export const week24 = () => [0, 1, 2, 3, 4, 5, 6].map(() => [[0, 1440]]);
export const is24 = w => Array.isArray(w) && w.length === 7 && w.every(d => d.length === 1 && d[0][0] === 0 && d[0][1] >= 1440);
const hhmm = m => { m = m % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function formatWeek(w) {
  if (!Array.isArray(w) || w.length !== 7) return '';
  if (is24(w)) return 'Open 24 hours';
  const key = d => d.length ? d.map(r => hhmm(r[0]) + '–' + (r[1] >= 1440 && r[1] % 1440 === 0 ? '24:00' : hhmm(r[1]))).join(', ') : 'closed';
  const out = []; let i = 0;
  while (i < 7) { let j = i; while (j + 1 < 7 && key(w[j + 1]) === key(w[i])) j++; out.push((i === 0 && j === 6 ? 'Daily' : j > i ? DN[i] + '–' + DN[j] : DN[i]) + ' ' + key(w[i])); i = j + 1; }
  return out.join('; ');
}
// Open at this moment? `when` gives London's day (0 = Monday) and minutes after midnight.
export function openAt(w, dow, min) {
  if (!Array.isArray(w) || w.length !== 7) return null;
  if ((w[dow] || []).some(r => min >= r[0] && min < r[1])) return true;
  const y = w[(dow + 6) % 7] || [];
  return y.some(r => r[1] > 1440 && min + 1440 < r[1]);
}

// ---------- Small helpers ----------
export function metres(a, b) {
  const k = Math.PI / 180, x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * k), y = b[1] - a[1];
  return Math.sqrt(x * x + y * y) * k * 6371000;
}
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}
// Files inside a .zip (TfL's station data comes as one).
export function unzip(buf) {
  const b = Buffer.from(buf), out = {};
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('bad_zip');
  let p = b.readUInt32LE(e + 16); const n = b.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl);
    const data = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    const raw = b.subarray(data, data + size);
    out[name] = method === 8 ? zlib.inflateRawSync(raw) : raw;
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function get(f, url, kind, headers) {
  const r = await f(url, { headers: Object.assign({}, UA, headers || {}) });
  if (!r.ok) throw new Error('http_' + r.status);
  return kind === 'buf' ? Buffer.from(await r.arrayBuffer()) : kind === 'text' ? r.text() : r.json();
}
const rec = o => Object.assign({ address: '', borough: '', category: 'public', access: 'public', fee: 'unknown', status: 'listed',
  accessible: null, men: null, women: null, allGender: null, urinalOnly: null, week: null, hours: '', notes: '', checked: null }, o);
const closedNote = s => /\b(permanently|currently|temporarily|now)\s+closed\b|\bclosed\s+(until|for|due|from)\b/i.test(s || '');

// ---------- The sources ----------
export async function fetchToiletMap(f = fetch) {
  const page = await get(f, 'https://www.toiletmap.org.uk/dataset', 'text');
  const m = /href="([^"]+\.json\?download=1)"/.exec(page);
  if (!m) throw new Error('toiletmap_no_download_link');
  const all = await get(f, m[1].replace(/&amp;/g, '&'), 'json');
  return toiletMapRecords(all);
}
export function toiletMapRecords(all) {
  const out = [];
  for (const x of Array.isArray(all) ? all : []) {
    const borough = x && x.areas && x.areas.name;
    const c = x && x.location && x.location.coordinates;
    if (!x.active || !BOROUGHS.includes(borough) || !Array.isArray(c) || !inLondon(c[0], c[1])) continue;
    const notes = txt(x.notes).slice(0, 400), name = txt(x.name) || 'Public toilet';
    const both = (name + ' ' + notes).toLowerCase();
    let week = null;
    if (Array.isArray(x.opening_times) && x.opening_times.length === 7) {
      week = x.opening_times.map(d => {
        if (!Array.isArray(d) || d.length < 2) return [];
        const r = parseRange(d[0] + '-' + d[1]); return r ? [r] : null;
      });
      if (week.some(d => d === null)) week = null;
    }
    const checked = [day(x.verified_at), day(x.updated_at)].filter(Boolean).sort().pop() || null;
    out.push(rec({
      id: 'tm:' + x.id, src: 'tm', name, borough, lon: +c[0].toFixed(6), lat: +c[1].toFixed(6), category: 'public',
      access: /customers? only|for customers|paying customers|patrons|with (a )?purchase|purchase required/.test(both) ? 'customers'
        : /ask (at |the )?(staff|bar|counter|reception|desk)|on request|key from/.test(both) ? 'permission' : 'unknown',
      fee: x.no_payment === true ? 'free' : x.no_payment === false ? 'paid' : 'unknown',
      status: closedNote(notes) ? 'reported_closed' : 'listed',
      accessible: x.accessible == null ? null : !!x.accessible, men: x.men == null ? null : !!x.men, women: x.women == null ? null : !!x.women,
      allGender: x.all_gender == null ? null : !!x.all_gender, urinalOnly: x.urinal_only == null ? null : !!x.urinal_only,
      week, hours: '', notes: [notes, txt(x.payment_details)].filter(Boolean).join(' '), checked, verified: day(x.verified_at)
    }));
  }
  return out;
}

export async function fetchTfl(f = fetch) {
  const files = unzip(await get(f, 'https://api.tfl.gov.uk/stationdata/tfl-stationdata-detailed.zip', 'buf'));
  const csv = name => { const k = Object.keys(files).find(n => n.toLowerCase().endsWith(name.toLowerCase())); if (!k) throw new Error('tfl_missing_' + name); return parseCSV(files[k].toString('utf8')); };
  let updated = null; try { updated = day((csv('FeedInfo.csv')[0] || {}).FeedStartDate); } catch (e) {}
  return tflRecords(csv('Toilets.csv'), csv('StationPoints.csv'), updated);
}
export function tflRecords(toilets, points, updated) {
  const pos = {};
  for (const p of points) { const lat = num(p.Lat), lon = num(p.Lon); if (lat == null || lon == null || !inLondon(lon, lat)) continue; (pos[p.StationUniqueId] = pos[p.StationUniqueId] || []).push([lon, lat]); }
  const byStation = {};
  for (const t of toilets) (byStation[t.StationUniqueId] = byStation[t.StationUniqueId] || []).push(t);
  const out = [];
  for (const id of Object.keys(byStation)) {
    const P = pos[id]; if (!P || !P.length) continue;
    const L = byStation[id], T = v => String(v).toUpperCase() === 'TRUE';
    const outside = L.filter(t => String(t.IsInsideGateLine).toUpperCase() === 'FALSE'), inside = L.filter(t => T(t.IsInsideGateLine));
    const where = arr => [...new Set(arr.map(t => txt(t.Location)).filter(Boolean))].join(', ');
    const notes = [outside.length && 'Outside the ticket barriers: ' + (where(outside) || 'yes') + '.',
      L.some(t => T(t.AskStaff)) && 'Ask staff for access.', L.some(t => T(t.RadarKey)) && 'Some need a RADAR key.'].filter(Boolean).join(' ');
    const use = outside.length ? outside : L;
    const hrs = [...new Set(use.map(t => txt(t.OpeningHours)).filter(Boolean))];
    const week = hrs.length === 1 ? parseHoursText(hrs[0]) : null;
    const types = new Set(L.map(t => String(t.Type)));
    out.push(rec({
      id: 'tfl:' + id, src: 'tfl', name: txt(L[0].Station) + ' station', category: 'station',
      lon: +(P.reduce((s, p) => s + p[0], 0) / P.length).toFixed(6), lat: +(P.reduce((s, p) => s + p[1], 0) / P.length).toFixed(6),
      access: outside.length ? (use.every(t => T(t.AskStaff)) ? 'permission' : 'public') : inside.length ? 'ticket' : 'unknown',
      fee: use.some(t => T(t.IsFeeCharged)) ? 'paid' : use.every(t => String(t.IsFeeCharged).toUpperCase() === 'FALSE') ? 'free' : 'unknown',
      accessible: L.some(t => T(t.IsAccessible)) ? true : null,
      men: types.has('Male') || null, women: types.has('Female') || null, allGender: types.has('All Genders') || null,
      week, hours: week ? '' : (hrs.join('; ').replace(/^Daily$/, 'Daily, with the station') || ''), notes, checked: updated
    }));
  }
  return out;
}

export async function fetchCamden(f = fetch) {
  return camdenRecords(await get(f, 'https://opendata.camden.gov.uk/resource/4b2v-65nr.json?$limit=5000', 'json'));
}
export function camdenRecords(rows) {
  return (rows || []).map(x => {
    const lon = num(x.longitude), lat = num(x.latitude); if (lon == null || lat == null || !inLondon(lon, lat)) return null;
    const tod = txt(x.time_of_day), hrs = txt(x.opening_hours);
    const week = /24 hours/i.test(tod) ? week24() : parseHoursText(hrs);
    return rec({
      id: 'camden:' + (x.socrata_id || x.name), src: 'camden', name: txt(x.name) || 'Public toilet', borough: 'Camden', lon, lat,
      address: [txt(x.building_number) + ' ' + txt(x.street), txt(x.postcode)].map(s => s.trim()).filter(Boolean).join(', '),
      status: /^(available|open)$/i.test(txt(x.status)) ? 'listed' : 'reported_closed',
      week, hours: week ? '' : (hrs || tod), checked: day(x.last_uploaded)
    });
  }).filter(Boolean);
}

const ARC = '?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=1000';
async function arcgis(f, url) {
  const j = await get(f, url + '/query' + ARC, 'json');
  if (!j || !Array.isArray(j.features)) throw new Error((j && j.error && j.error.message) || 'arcgis_bad_answer');
  return j.features.filter(x => x.geometry && Array.isArray(x.geometry.coordinates) && inLondon(x.geometry.coordinates[0], x.geometry.coordinates[1]));
}
const CITY = 'https://www.mapping.cityoflondon.gov.uk/arcgis/rest/services/COMPASS_City_and_Community_Toilets/MapServer/';
export async function fetchCity(f = fetch) { return cityRecords(await arcgis(f, CITY + '0'), false); }
export async function fetchCityCts(f = fetch) { return cityRecords(await arcgis(f, CITY + '1'), true); }
export function cityRecords(features, cts) {
  return features.map(x => {
    const p = x.properties || {}, c = x.geometry.coordinates;
    let week = null;
    if (cts && ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].every(k => p[k] != null)) {
      week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(k => parseRanges(p[k]));
      if (week.some(d => d === null)) week = null;
    }
    if (!week && p.OPEN_MONDAY_TO_FRIDAY != null) {
      const wd = parseRanges(p.OPEN_MONDAY_TO_FRIDAY), sa = parseRanges(p.OPEN_SATURDAY), su = parseRanges(p.OPEN_SUNDAY);
      if (wd && sa && su) week = [wd, wd, wd, wd, wd, sa, su];
    }
    const notes = txt(p.NOTES), fac = txt(p.FACILITIES);
    const hours = week ? '' : [p.OPEN_MONDAY_TO_FRIDAY && 'Mon–Fri ' + txt(p.OPEN_MONDAY_TO_FRIDAY), p.OPEN_SATURDAY && 'Sat ' + txt(p.OPEN_SATURDAY), p.OPEN_SUNDAY && 'Sun ' + txt(p.OPEN_SUNDAY)].filter(Boolean).join('; ');
    return rec({
      id: (cts ? 'citycts:' : 'city:') + p.OBJECTID, src: cts ? 'citycts' : 'city', name: txt(p.NAME) || 'Public toilet', borough: 'City of London',
      address: txt(p.ADDRESS), lon: +c[0].toFixed(6), lat: +c[1].toFixed(6), category: cts ? 'community' : 'public',
      fee: /\bfree\b/i.test(notes) ? 'free' : /charge|\d+p\b|£/i.test(notes) ? 'paid' : 'unknown',
      accessible: yes(p.ACCESSIBLE_TOILETS), men: /\bmale\b/i.test(fac) || null, women: /female/i.test(fac) || null,
      status: closedNote(notes) ? 'reported_closed' : 'listed',
      week, hours, notes: notes.replace(/please note from time to time public conveniences may be closed for maintenance, repair or other reasons\.?/i, '').trim()
    });
  });
}
const LAMBETH = 'https://gis.lambeth.gov.uk/arcgis/rest/services/';
export async function fetchLambeth(f = fetch) { return lambethRecords(await arcgis(f, LAMBETH + 'LambethPublicToilets/MapServer/0'), false); }
export async function fetchLambethCts(f = fetch) { return lambethRecords(await arcgis(f, LAMBETH + 'LambethCommunityToiletSchemeMembers/MapServer/0'), true); }
export function lambethRecords(features, cts) {
  return features.map(x => {
    const p = x.properties || {}, c = x.geometry.coordinates;
    const hoursText = cts ? txt(p.OPENING_TIMES) : txt(p.OPEN_HRS);
    const week = parseHoursText(hoursText);
    const notes = cts ? txt(p.COMMENTS).replace(/^open as normal.*covid.*$/i, '') : txt(p.NOTES);
    const name = cts ? txt(p.NAME) : [txt(p.BLDG_NAME), txt(p.PROPERTY)].filter(Boolean).join(' – ');
    const open = cts ? txt(p.OPEN) : txt(p.OPEN_CLOSE);
    return rec({
      id: (cts ? 'lambethcts:' : 'lambeth:') + p.OBJECTID, src: cts ? 'lambethcts' : 'lambeth', name: name || 'Public toilet', borough: 'Lambeth',
      address: txt(p.ADDRESS), lon: +c[0].toFixed(6), lat: +c[1].toFixed(6), category: cts ? 'community' : 'public',
      status: /^(no|closed)$/i.test(open) ? 'reported_closed' : 'listed', week, hours: week ? '' : hoursText.replace(/^12 hrs$/i, 'About 12 hours a day'), notes
    });
  });
}
export async function fetchRichmond(f = fetch) {
  const page = await get(f, 'https://www.richmond.gov.uk/services/roads_and_transport/toilets/find_a_toilet', 'text');
  const m = /fetch\('([^']+\.json)'\)/.exec(page);
  const json = m ? await get(f, new URL(m[1], 'https://www.richmond.gov.uk/').href, 'json') : { businesses: [] };
  return richmondRecords(json, page);
}
export function richmondRecords(json, page) {
  const out = [];
  for (const x of (json && json.businesses) || []) {
    const lon = num(x.long), lat = num(x.lat); if (lon == null || lat == null || !inLondon(lon, lat)) continue;
    const hrs = txt(x.openinghours).replace(/^opening hours:\s*/i, ''), fac = txt(x.toilets).replace(/^facilities:\s*,?\s*/i, '');
    const week = parseHoursText(hrs);
    out.push(rec({
      id: 'richmond:' + x.id, src: 'richmond', name: txt(x.name) || 'Community toilet', borough: 'Richmond upon Thames',
      address: [txt(x.address1), txt(x.address2), txt(x.town), txt(x.postcode)].filter(s => s && s !== '{}').join(', '), lon, lat,
      category: 'community', accessible: /disabled|accessible/i.test(fac) || null, men: /male/i.test(fac) || null, women: /female/i.test(fac) || null,
      week, hours: week ? '' : hrs, notes: fac ? 'Facilities: ' + fac + '.' : ''
    }));
  }
  // A second list sits in a table on the page (parks, Royal Parks and other public toilets).
  const t = /class="[^"]*additionalToilets[^"]*"[\s\S]*?<\/table>/i.exec(page || '');
  if (t) {
    const rows = t[0].match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const head = (rows.shift() || '').match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || [];
    const H = head.map(c => txt(c));
    for (const r of rows) {
      const cells = (r.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map(c => txt(c));
      const o = Object.fromEntries(H.map((h, i) => [h, cells[i] || '']));
      const lon = num(o.Long), lat = num(o.Lat); if (lon == null || lat == null || !inLondon(lon, lat)) continue;
      const kind = o['CTS or Other'] || '', hrs = o['Opening Hours'] || '';
      const week = /^https?:/.test(hrs) ? null : parseHoursText(hrs);
      const parts = [o.MorningOpening === '1' && 'mornings', o.AfternoonOpening === '1' && 'afternoons', o.EveningOpening === '1' && 'evenings'].filter(Boolean);
      out.push(rec({
        id: 'richmond:t:' + (o.UPRN && !/E\+/.test(o.UPRN) ? o.UPRN : o.BusinessName + '@' + lat), src: 'richmond', name: o.BusinessName || 'Public toilet',
        borough: 'Richmond upon Thames', address: [o.address1, o.Town, o.Postcode].filter(Boolean).join(', '), lon, lat,
        category: /community/i.test(kind) ? 'community' : 'public', accessible: o.AccesibleToilet === '1' || null,
        men: o.MaleToilet === '1' || null, women: o.FemaleToilet === '1' || null, allGender: o.UnisexToilet === '1' || null,
        week, hours: week ? '' : (/^https?:/.test(hrs) ? 'See ' + hrs : hrs) || (parts.length ? 'Open ' + parts.join(', ').replace(/, ([^,]*)$/, ' and $1') : ''),
        notes: kind ? kind.replace(/^Public Toilet - /, '') + '.' : ''
      }));
    }
  }
  return out;
}

// Pubs, bars and nightclubs on the food hygiene register, without the ones that are clearly night-time-only.
const NOT_A_PUB = /night\s*club|\bclub\b|cabaret|karaoke|casino|strip|members|lounge bar club/i;
export async function fetchPubs(f = fetch, laId) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    let j = null;
    for (let tries = 0; tries < 3; tries++) {
      const r = await f(`https://api.ratings.food.gov.uk/Establishments?localAuthorityId=${laId}&businessTypeId=7843&pageSize=200&pageNumber=${page}`, { headers: Object.assign({ 'x-api-version': '2', accept: 'application/json' }, UA) });
      j = await r.json().catch(() => null);
      if (r.ok && j && Array.isArray(j.establishments)) break;
      j = null; await new Promise(res => setTimeout(res, 800 * (tries + 1)));
    }
    if (!j) throw new Error('fsa_unavailable');
    out.push(...j.establishments);
    if (j.establishments.length < 200) break;
  }
  return pubRecords(out, FSA_AUTHORITIES[laId] || '');
}
export function pubRecords(list, borough) {
  const out = [], seen = new Set();
  for (const x of list || []) {
    const g = x.geocode || {}, lon = num(g.longitude), lat = num(g.latitude);
    const name = txt(x.BusinessName);
    if (!name || lon == null || lat == null || !inLondon(lon, lat) || NOT_A_PUB.test(name) || seen.has(x.FHRSID)) continue;
    seen.add(x.FHRSID);
    out.push(rec({
      id: 'fsa:' + x.FHRSID, src: 'fsa', name, borough, lon: +lon.toFixed(6), lat: +lat.toFixed(6), category: 'pub', access: 'customers',
      address: [x.AddressLine1, x.AddressLine2, x.AddressLine3, x.PostCode].map(txt).filter(Boolean).join(', ')
    }));
  }
  return out;
}

export const FETCHERS = { tm: fetchToiletMap, tfl: fetchTfl, camden: fetchCamden, city: fetchCity, citycts: fetchCityCts,
  lambeth: fetchLambeth, lambethcts: fetchLambethCts, richmond: fetchRichmond };
// Download one part ('tm', 'tfl', … or 'pubs_<authority id>') and check it looks complete.
export async function fetchPart(part, f = fetch) {
  let list, min;
  if (part.startsWith('pubs_')) { list = await fetchPubs(f, Number(part.slice(5))); min = PUB_SOURCE.min; }
  else { if (!FETCHERS[part]) throw new Error('unknown_part'); list = await FETCHERS[part](f); min = SOURCES[part].min; }
  if (!Array.isArray(list) || list.length < min) throw new Error('incomplete_' + (list ? list.length : 0));
  return list;
}

// ---------- Putting it together ----------
const cell = (lon, lat) => Math.floor(lon * 500) + ':' + Math.floor(lat * 500); // about 140 m by 220 m
function grid(list) { const g = {}; for (const r of list) (g[cell(r.lon, r.lat)] = g[cell(r.lon, r.lat)] || []).push(r); return g; }
function near(g, r, within) {
  let best = null, bd = within; const cx = Math.floor(r.lon * 500), cy = Math.floor(r.lat * 500);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const o of g[(cx + dx) + ':' + (cy + dy)] || []) {
    const d = metres([r.lon, r.lat], [o.lon, o.lat]); if (d <= bd) { bd = d; best = o; }
  }
  return best;
}
const srcRef = (key, r) => ({ name: SOURCES[key] ? SOURCES[key].name : PUB_SOURCE.name,
  url: key === 'tm' ? 'https://www.toiletmap.org.uk/loos/' + r.id.slice(3) : key === 'fsa' ? 'https://ratings.food.gov.uk/business/' + r.id.slice(4) : (SOURCES[key] || PUB_SOURCE).url });

// parts: { tm: {list, at}, tfl: {list, at}, … } as stored. Returns the GeoJSON the app shows.
export function buildToilets(parts, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  const cutoff = new Date(now - TM_MAX_AGE_DAYS * 864e5).toISOString().slice(0, 10);
  const official = [];
  for (const key of TOILET_PARTS) if (key !== 'tm' && parts[key] && Array.isArray(parts[key].list)) {
    for (const r of parts[key].list) official.push(Object.assign({}, r, { sources: [srcRef(key, r)], trust: 'official', checked: r.checked || day(new Date(parts[key].at || now).toISOString()) }));
  }
  const og = grid(official);
  const tm = (parts.tm && Array.isArray(parts.tm.list)) ? parts.tm.list : [];
  const kept = [], stats = { tmMatched: 0, tmKept: 0, tmTooOld: 0 };
  for (const t of tm) {
    const o = near(og, t, SAME_METRES);
    if (o) {
      // The same toilet: the official record wins, the Toilet Map fills gaps.
      stats.tmMatched++;
      o.sources.push(srcRef('tm', t));
      for (const k of ['accessible', 'men', 'women', 'allGender', 'urinalOnly']) if (o[k] == null && t[k] != null) o[k] = t[k];
      if (!o.week && !o.hours && t.week) o.week = t.week;
      if (o.fee === 'unknown' && t.fee !== 'unknown') o.fee = t.fee;
      if (!o.borough) o.borough = t.borough;
      if (KNOWN_CLOSURES[t.id]) o.closure = t.id;
      continue;
    }
    if (!t.checked || t.checked < cutoff) { stats.tmTooOld++; continue; }
    stats.tmKept++;
    kept.push(Object.assign({}, t, { sources: [srcRef('tm', t)], trust: 'checked' }));
  }
  const all = official.concat(kept);
  // Stations have no borough in TfL's file: take the nearest Toilet Map toilet's.
  const tg = grid(tm);
  for (const r of all) if (!r.borough) { const n = near(tg, r, 1500) || tm.reduce((b, t) => (!b || metres([r.lon, r.lat], [t.lon, t.lat]) < metres([r.lon, r.lat], [b.lon, b.lat]) ? t : b), null); if (n) r.borough = n.borough; }
  const features = [];
  stats.ticketOnly = 0;
  for (const r of all) {
    // Toilets only reachable with a ticket (inside station barriers) are no use to drivers (Matt, 16 Dec 2026).
    if (r.access === 'ticket') { stats.ticketOnly++; continue; }
    const kc = KNOWN_CLOSURES[r.closure || r.id];
    if (kc && (!kc.until || today < kc.until)) { r.status = 'reported_closed'; r.notes = [kc.note, r.notes].filter(Boolean).join(' '); }
    const week = r.status === 'reported_closed' ? null : r.week;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: {
      id: r.id, name: r.name, address: r.address || '', borough: r.borough || '', category: r.category, access: r.access, fee: r.fee, status: r.status,
      accessible: r.accessible, men: r.men, women: r.women, allGender: r.allGender, urinalOnly: r.urinalOnly,
      week: week || null, h24: is24(week), hours: week ? formatWeek(week) : (r.hours || ''), notes: String(r.notes || '').replace(/Inside the ticket barriers \(ticket needed\):[^.]*\.\s*/, '').trim(),
      trust: r.trust, checked: r.checked || null, sources: r.sources
    } });
  }
  const sources = TOILET_PARTS.map(k => ({ key: k, name: SOURCES[k].name, url: SOURCES[k].url, count: parts[k] && parts[k].list ? parts[k].list.length : 0, at: parts[k] ? parts[k].at || null : null }));
  return { type: 'FeatureCollection', features, metadata: { built: new Date(now).toISOString(), sources, stats, rule: 'Toilet Map toilets are kept only if an official list confirms them or they were checked or updated since ' + cutoff + '.' } };
}

export function buildPubs(parts) {
  const features = [], seen = new Set();
  for (const k of PUB_PARTS) for (const r of (parts[k] && parts[k].list) || []) {
    if (seen.has(r.id)) continue; seen.add(r.id);
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: {
      id: r.id, name: r.name, address: r.address, borough: r.borough, category: 'pub', access: 'customers', fee: 'unknown', status: 'listed',
      week: null, h24: false, hours: '', notes: '', trust: 'listed', checked: null, sources: [srcRef('fsa', r)]
    } });
  }
  const at = PUB_PARTS.map(k => parts[k] && parts[k].at).filter(Boolean);
  return { type: 'FeatureCollection', features, metadata: { source: PUB_SOURCE.name, boroughs: at.length, oldest: at.length ? new Date(Math.min(...at)).toISOString() : null } };
}
