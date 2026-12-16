// Cab Books – where the toilets map keeps the last good copy of each source (Firestore, collection "opendata").
// One document per source ("toilets_tm", "toilets_tfl", … and "toilets_pubs_<authority>"), each holding the
// tidied list gzipped (so even the Toilet Map's London list stays far under Firestore's 1 MB limit),
// plus "toilets_status", which says when each source was last downloaded. Only the server can read these.
import zlib from 'node:zlib';
import { getDocs, updateFields } from './firestore.mjs';

export const docPath = part => 'opendata/toilets_' + part;
export const STATUS = 'opendata/toilets_status';
const full = (sa, p) => `projects/${sa.project_id}/databases/(default)/documents/${p}`;

export const pack = list => zlib.gzipSync(Buffer.from(JSON.stringify(list))).toString('base64');
export const unpack = s => JSON.parse(zlib.gunzipSync(Buffer.from(s, 'base64')).toString('utf8'));

// { part: { list, at } } for every part that has been saved.
export async function readParts(sa, parts) {
  const docs = await getDocs(sa, parts.map(docPath));
  const out = {};
  for (const p of parts) {
    const d = docs[docPath(p)];
    if (!d || !d.data) continue;
    try { out[p] = { list: unpack(d.data), at: Number(d.at) || null }; } catch (e) { /* a damaged copy is ignored */ }
  }
  return out;
}
export async function savePart(sa, part, list, at) {
  await updateFields(sa, full(sa, docPath(part)), { data: pack(list), at, count: list.length });
}
export async function readStatus(sa) {
  const d = (await getDocs(sa, [STATUS]))[STATUS];
  return (d && d.parts) || {};
}
export async function saveStatus(sa, parts) {
  await updateFields(sa, full(sa, STATUS), { parts, updated: Date.now() });
}
