// Cab Books – shared receipts between drivers who work together (Matt + Marcin, 7 Dec 2026).
// A driver ticks "Share" on a receipt; everyone linked with them sees it and can edit it. One driver usually bills the
// client and pays the others their share. Each driver's own books count only the job lines with their name as driver.
//
// POST /.netlify/functions/shared   Authorization: Bearer <Firebase ID token>   body {a: action, ...}
//   load              → { group: {code, members:[{uid,name,me}]} | null, bills: {no: bill} }
//   create {name}     → start a link and get a code to give the other driver
//   join {code,name}  → join a link with the other driver's code
//   leave             → unlink (shared receipts stay with the others)
//   save {no?, bill}  → save a shared receipt; a new one gets the next S- number
//   del {no}          → delete a shared receipt
//
// Stored only where the server can reach it (the database rules keep these closed to the app):
//   sharegroups/<gid> {code, members:{uid:{name,at}}, created}, sharegroups/<gid>/bills/<no> {json, by, ts}, shareof/<uid> {gid}
// Needs FIREBASE_SERVICE_ACCOUNT (already set for the admin panel).
import crypto from 'node:crypto';
import { serviceAccount, token, getDocs, decodeFields, encode, deleteDoc } from '../lib/firestore.mjs';
import { signedInUser } from '../lib/fbauth.mjs';

const json = (b, s) => new Response(JSON.stringify(b), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const MAX_MEMBERS = 5;
const docsBase = sa => `projects/${sa.project_id}/databases/(default)/documents`;
const api = 'https://firestore.googleapis.com/v1/';

async function setDoc(sa, path, obj) {
  const fields = {}; for (const k of Object.keys(obj)) fields[k] = encode(obj[k]);
  const r = await fetch(api + docsBase(sa) + '/' + path, {
    method: 'PATCH', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' }, body: JSON.stringify({ fields })
  });
  if (!r.ok) throw new Error('firestore_write_' + r.status);
}
async function query(sa, parent, structuredQuery) {
  const r = await fetch(api + docsBase(sa) + (parent ? '/' + parent : '') + ':runQuery', {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery })
  });
  const rows = await r.json().catch(() => null);
  if (!r.ok) throw new Error('firestore_query_' + r.status);
  return (Array.isArray(rows) ? rows : []).filter(x => x.document).map(x => ({ id: x.document.name.split('/').pop(), data: decodeFields(x.document.fields) }));
}
const cleanName = n => String(n || '').trim().slice(0, 30) || 'Driver';
const newCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; const b = crypto.randomBytes(6); for (const x of b) s += A[x % A.length]; return s; };

async function myGroup(sa, uid) {
  const d = await getDocs(sa, ['shareof/' + uid]);
  const gid = d['shareof/' + uid] && d['shareof/' + uid].gid;
  if (!gid) return null;
  const g = (await getDocs(sa, ['sharegroups/' + gid]))['sharegroups/' + gid];
  if (!g || !g.members || !g.members[uid]) return null;
  return { gid, ...g };
}
const groupOut = (g, uid) => g ? { code: g.code, members: Object.keys(g.members).map(k => ({ uid: k, name: g.members[k].name, me: k === uid })) } : null;
async function bills(sa, gid) {
  const out = {};
  for (const x of await query(sa, 'sharegroups/' + gid, { from: [{ collectionId: 'bills' }] })) {
    try { out[x.id] = Object.assign(JSON.parse(x.data.json || '{}'), { _by: x.data.by || '', _ts: x.data.ts || 0 }); } catch (e) {}
  }
  return out;
}
function nextNo(existing) {
  let mx = 0; for (const k of Object.keys(existing)) { const n = +String(k).replace(/\D/g, ''); if (n > mx) mx = n; }
  return 'S-' + String(mx + 1).padStart(4, '0');
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'post_only' }, 405);
  const user = await signedInUser(req);
  if (!user) return json({ error: 'not_signed_in' }, 401);
  const sa = serviceAccount();
  if (!sa) return json({ error: 'not_set_up' }, 503);
  const uid = user.sub;
  let body = {}; try { body = await req.json(); } catch (e) {}
  try {
    const a = body.a;
    if (a === 'load') {
      const g = await myGroup(sa, uid);
      return json({ group: groupOut(g, uid), bills: g ? await bills(sa, g.gid) : {} });
    }
    if (a === 'create') {
      let g = await myGroup(sa, uid);
      if (!g) {
        const gid = crypto.randomBytes(12).toString('hex');
        g = { gid, code: newCode(), members: { [uid]: { name: cleanName(body.name), at: Date.now() } }, created: Date.now() };
        await setDoc(sa, 'sharegroups/' + gid, { code: g.code, members: g.members, created: g.created });
        await setDoc(sa, 'shareof/' + uid, { gid });
      }
      return json({ group: groupOut(g, uid), bills: await bills(sa, g.gid) });
    }
    if (a === 'join') {
      const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 6) return json({ error: 'bad_code' }, 400);
      if (await myGroup(sa, uid)) return json({ error: 'already_linked' }, 400);
      const found = await query(sa, '', { from: [{ collectionId: 'sharegroups' }], where: { fieldFilter: { field: { fieldPath: 'code' }, op: 'EQUAL', value: { stringValue: code } } }, limit: 1 });
      if (!found.length) return json({ error: 'no_such_code' }, 404);
      const gid = found[0].id, g = found[0].data; g.members = g.members || {};
      if (Object.keys(g.members).length >= MAX_MEMBERS) return json({ error: 'full' }, 400);
      g.members[uid] = { name: cleanName(body.name), at: Date.now() };
      await setDoc(sa, 'sharegroups/' + gid, { code: g.code, members: g.members, created: g.created || Date.now() });
      await setDoc(sa, 'shareof/' + uid, { gid });
      return json({ group: groupOut({ gid, ...g }, uid), bills: await bills(sa, gid) });
    }
    const g = await myGroup(sa, uid);
    if (!g) return json({ error: 'not_linked' }, 400);
    if (a === 'leave') {
      delete g.members[uid];
      await setDoc(sa, 'sharegroups/' + g.gid, { code: g.code, members: g.members, created: g.created || Date.now() });
      await deleteDoc(sa, docsBase(sa) + '/shareof/' + uid);
      return json({ group: null, bills: {} });
    }
    if (a === 'save') {
      const b = body.bill;
      if (!b || typeof b !== 'object' || !Array.isArray(b.jobs)) return json({ error: 'bad_bill' }, 400);
      const s = JSON.stringify(b);
      if (s.length > 200000) return json({ error: 'too_big' }, 400);
      let no = String(body.no || '');
      if (no && !/^S-\d{4,}$/.test(no)) return json({ error: 'bad_no' }, 400);
      if (!no) no = nextNo(await bills(sa, g.gid));
      b.no = no;
      await setDoc(sa, 'sharegroups/' + g.gid + '/bills/' + no, { json: JSON.stringify(b), by: g.members[uid].name, ts: Date.now() });
      return json({ no, bill: Object.assign(b, { _by: g.members[uid].name, _ts: Date.now() }) });
    }
    if (a === 'del') {
      const no = String(body.no || '');
      if (!/^S-\d{4,}$/.test(no)) return json({ error: 'bad_no' }, 400);
      await deleteDoc(sa, docsBase(sa) + '/sharegroups/' + g.gid + '/bills/' + no);
      return json({ ok: true });
    }
    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    return json({ error: String(e && e.message || e).slice(0, 300) }, 500);
  }
};
