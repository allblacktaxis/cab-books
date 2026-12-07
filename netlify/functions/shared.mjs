// Cab Books – shared receipts between drivers who work together (Matt + Marcin, 7 Dec 2026).
// A driver names who they share receipts with (their Cab Books sign-in email) once, then ticks "Share" on a receipt.
// The people it's shared with see it straight away and can edit it – nothing for them to set up. One driver usually bills
// the client and pays the others their share. Each driver's own books count only the job lines with their name as driver.
//
// POST /.netlify/functions/shared   Authorization: Bearer <Firebase ID token>   body {a: action, ...}
//   load                      → { bills: {no: bill} }   every receipt shared with or by this driver
//   who {emails:[]}           → { people: [{email, name, found}] }   check the emails have Cab Books accounts
//   save {no?, bill, to:[]}   → save a shared receipt; a new one gets the next S- number and is shared with the
//                               emails in `to`. An existing one keeps who it's shared with (plus anyone new in `to`).
//   del {no}                  → delete a shared receipt (anyone it's shared with can)
//
// Stored where only the server can reach it (the database rules keep it closed to the app):
//   sharedbills/<no> {members:[uid…], names:{uid:name}, json, by, ts, seq}
// Needs FIREBASE_SERVICE_ACCOUNT (already set for the admin panel).
import { serviceAccount, token, getDocs, decodeFields, encode, deleteDoc } from '../lib/firestore.mjs';
import { signedInUser } from '../lib/fbauth.mjs';

const json = (b, s) => new Response(JSON.stringify(b), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const docsBase = sa => `projects/${sa.project_id}/databases/(default)/documents`;
const api = 'https://firestore.googleapis.com/v1/';
const MAX_TO = 5;

async function setDoc(sa, path, obj) {
  const fields = {}; for (const k of Object.keys(obj)) fields[k] = encode(obj[k]);
  const r = await fetch(api + docsBase(sa) + '/' + path, {
    method: 'PATCH', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' }, body: JSON.stringify({ fields })
  });
  if (!r.ok) throw new Error('firestore_write_' + r.status);
}
async function query(sa, structuredQuery) {
  const r = await fetch(api + docsBase(sa) + ':runQuery', {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery })
  });
  const rows = await r.json().catch(() => null);
  if (!r.ok) throw new Error('firestore_query_' + r.status);
  return (Array.isArray(rows) ? rows : []).filter(x => x.document).map(x => ({ id: x.document.name.split('/').pop(), data: decodeFields(x.document.fields) }));
}
// Cab Books accounts for these emails → [{email, uid}]
async function lookupEmails(sa, emails) {
  emails = [...new Set(emails.map(e => String(e || '').trim().toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))].slice(0, MAX_TO);
  if (!emails.length) return [];
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:lookup`, {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa, 'https://www.googleapis.com/auth/cloud-platform'), 'content-type': 'application/json' },
    body: JSON.stringify({ email: emails })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('accounts_' + r.status);
  const found = {}; for (const u of j.users || []) if (u.email) found[u.email.toLowerCase()] = u.localId;
  return emails.map(e => ({ email: e, uid: found[e] || '' }));
}
async function namesOf(sa, uids) {
  if (!uids.length) return {};
  const d = await getDocs(sa, uids.map(u => `users/${u}/settings/drivers`));
  const out = {}; for (const u of uids) { const n = (d[`users/${u}/settings/drivers`] || {}).names; out[u] = Array.isArray(n) && n[0] ? String(n[0]) : ''; }
  return out;
}
function billOut(id, x, uid) {
  try {
    const b = JSON.parse(x.json || '{}'), names = x.names || {};
    return Object.assign(b, { no: id, _by: x.by || '', _ts: x.ts || 0, _with: (x.members || []).filter(m => m !== uid).map(m => names[m] || 'another driver') });
  } catch (e) { return null; }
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
    const mine = async () => {
      const rows = await query(sa, { from: [{ collectionId: 'sharedbills' }], where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: { stringValue: uid } } } });
      const out = {}; for (const x of rows) { const b = billOut(x.id, x.data, uid); if (b) out[x.id] = b; } return out;
    };
    if (a === 'load') return json({ bills: await mine() });
    if (a === 'who') {
      const L = await lookupEmails(sa, Array.isArray(body.emails) ? body.emails : []);
      const nm = await namesOf(sa, L.filter(x => x.uid && x.uid !== uid).map(x => x.uid));
      return json({ people: L.map(x => ({ email: x.email, found: !!x.uid && x.uid !== uid, self: x.uid === uid, name: nm[x.uid] || '' })) });
    }
    if (a === 'save') {
      const b = body.bill;
      if (!b || typeof b !== 'object' || !Array.isArray(b.jobs)) return json({ error: 'bad_bill' }, 400);
      if (JSON.stringify(b).length > 200000) return json({ error: 'too_big' }, 400);
      let no = String(body.no || ''), old = null;
      if (no) {
        if (!/^S-\d{4,}$/.test(no)) return json({ error: 'bad_no' }, 400);
        old = (await getDocs(sa, ['sharedbills/' + no]))['sharedbills/' + no] || null;
        if (!old || !(old.members || []).includes(uid)) return json({ error: 'not_shared_with_you' }, 403);
      }
      const to = (await lookupEmails(sa, Array.isArray(body.to) ? body.to : [])).filter(x => x.uid && x.uid !== uid);
      if (!old && !to.length) return json({ error: 'no_one_to_share_with' }, 400);
      const members = [...new Set([...(old ? old.members : [uid]), uid, ...to.map(x => x.uid)])];
      const known = (old && old.names) || {};
      const names = Object.assign({}, known, await namesOf(sa, members.filter(m => !known[m] || m === uid)));
      let seq = old ? Number(old.seq) || 0 : 0;
      if (!old) {
        const top = await query(sa, { from: [{ collectionId: 'sharedbills' }], orderBy: [{ field: { fieldPath: 'seq' }, direction: 'DESCENDING' }], limit: 1 });
        seq = (top.length ? Number(top[0].data.seq) || 0 : 0) + 1;
        no = 'S-' + String(seq).padStart(4, '0');
      }
      b.no = no;
      const rec = { members, names, json: JSON.stringify(b), by: names[uid] || 'a driver', ts: Date.now(), seq };
      await setDoc(sa, 'sharedbills/' + no, rec);
      return json({ no, bill: billOut(no, rec, uid) });
    }
    if (a === 'del') {
      const no = String(body.no || '');
      if (!/^S-\d{4,}$/.test(no)) return json({ error: 'bad_no' }, 400);
      const old = (await getDocs(sa, ['sharedbills/' + no]))['sharedbills/' + no];
      if (!old || !(old.members || []).includes(uid)) return json({ error: 'not_shared_with_you' }, 403);
      await deleteDoc(sa, docsBase(sa) + '/sharedbills/' + no);
      return json({ ok: true });
    }
    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    return json({ error: String(e && e.message || e).slice(0, 300) }, 500);
  }
};
