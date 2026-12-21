// Cab Books – admin panel data (who has signed up and how they use Cab Books).
// GET /.netlify/functions/admin  with  Authorization: Bearer <the signed-in admin's Firebase ID token>
//   ?check=1  → { admin: true|false }   (quick check, used to show the Admin button)
//   otherwise → totals and one row per driver account.
// Admins: the emails in the Netlify variable ADMIN_EMAILS (comma separated), or the two below.
// PRIVACY: account details only – never jobs, money, expenses or anything else in a driver's books.
// Needs FIREBASE_SERVICE_ACCOUNT.
import { serviceAccount, token, getDocs, collectionGroup, updateFields, encode } from '../lib/firestore.mjs';
import { verifyIdToken } from '../lib/fbauth.mjs';
import { deleteUserData } from './deletions.mjs';
import { admins, defaultBilling, adminState, originLabel, billingSource, combinedStatus, writeBilling, readBilling, subscriptionsOn, TRIAL_DAYS, syncAccessClaim, isAdminEmail } from '../lib/billing.mjs';
const json = (b, s) => new Response(JSON.stringify(b), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
// The Firebase sign-in check now lives in ../lib/fbauth.mjs (shared with routing-rules).
export { verifyIdToken };

async function listAccounts(sa) {
  const out = [];
  let offset = 0;
  for (let page = 0; page < 20; page++) {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:query`, {
      method: 'POST', headers: { authorization: 'Bearer ' + await token(sa, 'https://www.googleapis.com/auth/cloud-platform'), 'content-type': 'application/json' },
      body: JSON.stringify({ returnUserInfo: true, limit: '500', offset: String(offset) })
    });
    const j = await r.json();
    if (!r.ok) throw new Error('accounts_' + r.status);
    const list = j.userInfo || [];
    out.push(...list);
    if (list.length < 500) break;
    offset += list.length;
  }
  return out;
}

export function summarise(accounts, docs, phones, now) {
  const day = 864e5, t = now || Date.now();
  const rows = accounts.map(a => {
    const uid = a.localId;
    const seen = docs[`users/${uid}/meta/seen`] || {};
    const dev = docs[`users/${uid}/meta/device`] || {}; // one device at a time (Matt, 21 Dec 2026): the phone or computer signed in now
    const mode = (docs[`users/${uid}/settings/mode`] || {}).mode || '';
    const names = (docs[`users/${uid}/settings/drivers`] || {}).names;
    const added = docs[`adminAdded/${uid}`] || null;
    const lastSeen = Number(seen.at) || 0;
    // Subscriptions (Matt, 13 Dec 2026): billing/<uid>, or what it will be when the driver next opens the app.
    const isAdm = admins().includes(String(a.email || '').toLowerCase());
    const b = docs[`billing/${uid}`] || defaultBilling({ createdAt: Number(a.createdAt), adminAdded: !!added, email: a.email }, t);
    const state = isAdm ? 'active' : adminState(b, t), paid = !isAdm && b.policy === 'paid';
    const access = isAdm ? 'Admin' : paid ? 'Paid' : 'Free';
    const stLabel = state === 'trial' ? 'Trial' : state === 'active' ? 'Active' : 'Inactive';
    return {
      access, state, billingFrom: isAdm ? '' : originLabel(b, t), paying: !isAdm && !!billingSource(b, t) && b.policy === 'paid',
      trialEndsAt: Number(b.trialEndsAt) || 0,
      addedByAdmin: !!added, note: added ? String(added.note || '') : '',
      uid, verified: !!a.emailVerified, email: a.email || '', name: Array.isArray(names) && names.length ? names[0] : (a.displayName || ''),
      created: Number(a.createdAt) || 0, lastSignIn: a.lastRefreshAt ? Date.parse(a.lastRefreshAt) : Number(a.lastLoginAt) || 0,
      lastSeen, mode: mode === 'track' ? 'Lite' : mode === 'full' ? 'Pro' : 'Not set up yet',
      phoneAlerts: phones[uid] || 0, device: seen.device || '', signedInOn: dev.id ? (dev.kind || 'a device') : '', signedInAt: Number(dev.at) || 0, disabled: !!a.disabled, subscription: access + ' · ' + stLabel
    };
  }).sort((x, y) => (y.lastSeen || y.lastSignIn) - (x.lastSeen || x.lastSignIn));
  const active = d => rows.filter(r => (r.lastSeen || r.lastSignIn) > t - d * day).length;
  const monthStart = new Date(new Date(t).getFullYear(), new Date(t).getMonth(), 1).getTime();
  return {
    totals: { signedUp: rows.length, activeToday: active(1), activeWeek: active(7), activeMonth: active(30), newThisMonth: rows.filter(r => r.created >= monthStart).length, phoneAlerts: rows.filter(r => r.phoneAlerts > 0).length, paying: rows.filter(r => r.paying).length,
      onTrial: rows.filter(r => r.state === 'trial').length, lapsed: rows.filter(r => r.access === 'Paid' && r.state === 'inactive').length, subscriptionsOn: subscriptionsOn() },
    users: rows
  };
}

export default async (req) => {
  const sa = serviceAccount();
  if (!sa) return json({ error: 'not_set_up' }, 503);
  let claims;
  try { claims = await verifyIdToken((req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), sa.project_id); }
  catch (e) { return json({ error: 'not_signed_in' }, 401); }
  const isAdmin = admins().includes(String(claims.email || '').toLowerCase());
  if (new URL(req.url).searchParams.get('check')) return json({ admin: isAdmin });
  if (!isAdmin) return json({ error: 'not_admin' }, 403);
  // POST {action:'verify', uid}: an admin confirms a driver's email when the confirmation email never arrives (Matt 3 Dec).
  // POST {action:'add', email, password, name, note, access?: free|trial|paid}: an admin adds a user by hand, e.g. with a made-up email, for a demo,
  //   Apple's app review, or someone who uses Cab Books free (Matt 6 Dec). The email is marked confirmed, so nothing is sent.
  // POST {action:'edit', uid, name, email, note, password?}: change an account an admin added (never a driver's own account).
  // POST {action:'delete', uid}: delete an account an admin added – everything in its books, then the sign-in (Matt 6 Dec).
  //   These accounts stay free (Matt 6 Dec).
  // Made-up jobs for an account an admin added, so someone can see Cab Books as if it had been used for a year (Matt 6 Dec):
  //   POST {action:'demoClear', uid}            removes every record marked madeUp:true (jobs, costs, statements, bank lines)
  //     – and dm-… records marked demo:true from the first try (demo:true means practice mode in the app, which hides them)
  //   POST {action:'demoSetup', uid, pro, start} sets Lite/Pro, moves the VAT start month back and marks earlier takings done
  //   POST {action:'demoAdd', uid, ops:[[collection,id,data]]}  up to 500 records a call, each id dm-…, each record madeUp:true
  //   The app makes the records (the same generator as "Load sample data", scaled to the takings asked for).
  if (req.method === 'POST') {
    let b = {}; try { b = await req.json(); } catch {}
    const idt = async (path, body) => fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/${path}`, {
      method: 'POST', headers: { authorization: 'Bearer ' + await token(sa, 'https://www.googleapis.com/auth/cloud-platform'), 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const goodUid = u => /^[A-Za-z0-9]{10,64}$/.test(String(u || ''));
    const goodPw = p => typeof p === 'string' && p.length >= 6 && p.length <= 100;
    if (b.action === 'verify') {
      if (!goodUid(b.uid)) return json({ error: 'bad_request' }, 400);
      const r = await idt('accounts:update', { localId: b.uid, emailVerified: true });
      if (!r.ok) return json({ error: 'verify_' + r.status }, 502);
      return json({ ok: true });
    }
    // POST {action:'billing', uid, choice}: an admin changes an account's access, as in Taxi Knowledge's admin page (Matt, 13 Dec 2026).
    //   choice 'free'     – free, no subscription needed
    //   choice 'trial'    – paid, with a new 14-day free trial from now
    //   choice 'paid'     – paid, no trial: must subscribe (or keep paying through Stripe/Apple)
    //   choice 'blocked'  – free but switched off: can't use the app until an admin changes it
    // A Stripe or Apple subscription already on record keeps a Paid account active whatever is chosen.
    const setAccess = async (uid, choice, cur, email) => {
      const now = Date.now(), f = { policy: choice === 'free' || choice === 'blocked' ? 'free' : 'paid', setBy: String(claims.email || ''), setAt: now };
      if (email) f.email = email;
      if (choice === 'trial') { f.trialStartedAt = now; f.trialEndsAt = now + TRIAL_DAYS * 864e5; }
      else if (choice === 'paid') f.trialEndsAt = Math.min(Number(cur.trialEndsAt) || now, now);
      f.status = choice === 'blocked' ? 'inactive' : choice === 'free' ? 'active' : combinedStatus(Object.assign({}, cur, f));
      await writeBilling(sa, uid, f);
      const next = Object.assign({}, cur, f);
      await syncAccessClaim(sa, uid, next, { isAdmin: isAdminEmail(next.email) }); // the database's own check
    };
    if (b.action === 'billing') {
      if (!goodUid(b.uid) || !['free', 'trial', 'paid', 'blocked'].includes(b.choice)) return json({ error: 'bad_request' }, 400);
      try {
        const cur = (await readBilling(sa, [b.uid]))[b.uid] || {};
        await setAccess(b.uid, b.choice, cur);
      } catch (e) { return json({ error: String(e.message || e) }, 502); }
      return json({ ok: true });
    }
    if (b.action === 'add') {
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 60), note = String(b.note || '').trim().slice(0, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return json({ error: 'bad_email' }, 400);
      if (!goodPw(b.password)) return json({ error: 'short_password' }, 400);
      const body = { email, password: b.password, emailVerified: true };
      if (name) body.displayName = name;
      const r = await idt('accounts', body);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: /EMAIL_EXISTS/.test(JSON.stringify(j)) ? 'email_exists' : 'add_' + r.status }, r.status === 400 ? 409 : 502);
      try { await updateFields(sa, `projects/${sa.project_id}/databases/(default)/documents/adminAdded/${j.localId}`, { addedBy: String(claims.email || ''), at: Date.now(), note }); }
      catch (e) { return json({ ok: true, uid: j.localId, warning: 'note_not_saved' }); }
      // Access when added (Matt/Marcin, 13 Dec, like TaxiTracker's "Create user"): free (the default), paid with a
      // 14-day free trial, or paid and must subscribe straight away.
      if (b.access === 'trial' || b.access === 'paid') {
        try { await setAccess(j.localId, b.access, {}, email); }
        catch (e) { return json({ ok: true, uid: j.localId, warning: 'access_not_saved' }); }
      }
      return json({ ok: true, uid: j.localId });
    }
    if (b.action === 'demoClear' || b.action === 'demoSetup' || b.action === 'demoAdd') {
      if (!goodUid(b.uid)) return json({ error: 'bad_request' }, 400);
      const d0 = await getDocs(sa, [`adminAdded/${b.uid}`]);
      if (!d0[`adminAdded/${b.uid}`]) return json({ error: 'not_admin_added' }, 403);
      const home = `projects/${sa.project_id}/databases/(default)/documents/users/${b.uid}`;
      const commit = async writes => {
        for (let i = 0; i < writes.length; i += 450) {
          const r = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:commit`, {
            method: 'POST', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' }, body: JSON.stringify({ writes: writes.slice(i, i + 450) })
          });
          if (!r.ok) throw new Error('commit_' + r.status);
        }
      };
      const fieldsOf = o => { const f = {}; for (const k of Object.keys(o)) f[k] = encode(o[k]); return f; };
      try {
        if (b.action === 'demoClear') {
          const names = [];
          for (const c of ['entries', 'stmts', 'tosort']) for (const f of ['madeUp', 'demo']) {
            const r = await fetch(`https://firestore.googleapis.com/v1/${home}:runQuery`, {
              method: 'POST', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' },
              body: JSON.stringify({ structuredQuery: { from: [{ collectionId: c }], where: { fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { booleanValue: true } } }, select: { fields: [{ fieldPath: '__name__' }] } } })
            });
            const rows = await r.json();
            if (!r.ok) throw new Error('query_' + r.status);
            for (const x of Array.isArray(rows) ? rows : []) if (x.document && (f === 'madeUp' || /\/dm-[^/]*$/.test(x.document.name)) && !names.includes(x.document.name)) names.push(x.document.name);
          }
          // Each delete also leaves a note (gone/<collection>~<id>) so the driver's phones and computers drop the record (13 Dec 2026).
          const u = Date.now(), notes = names.map(n => { const m = /\/(entries|stmts|tosort)\/([^/]+)$/.exec(n); return m ? { update: { name: `${home}/gone/${m[1]}~${m[2]}`, fields: fieldsOf({ c: m[1], i: m[2], _u: u }) } } : null; }).filter(Boolean);
          await commit(names.map(n => ({ delete: n })).concat(notes));
          return json({ ok: true, removed: names.length });
        }
        if (b.action === 'demoSetup') {
          const start = String(b.start || '');
          if (!/^\d{4}-\d{2}$/.test(start)) return json({ error: 'bad_request' }, 400);
          const cur = await getDocs(sa, [`users/${b.uid}/settings/main`, `users/${b.uid}/settings/opening`, `users/${b.uid}/settings/providers`]);
          const main = cur[`users/${b.uid}/settings/main`] || {}, opening = cur[`users/${b.uid}/settings/opening`] || {}, prov = cur[`users/${b.uid}/settings/providers`];
          // _u: when it changed, so the driver's phones and computers pick it up (the app only asks for what changed, 13 Dec 2026)
          const u = Date.now();
          const w = [{ update: { name: `${home}/settings/mode`, fields: fieldsOf({ mode: b.pro ? 'full' : 'track', _u: u }) } }];
          if (!main.start || start < main.start) w.push({ update: { name: `${home}/settings/main`, fields: fieldsOf({ start, _u: u }) }, updateMask: { fieldPaths: ['start', '_u'] } });
          w.push({ update: { name: `${home}/settings/opening`, fields: fieldsOf(Object.assign({}, opening, { done: true, recStart: start, ts: u, _u: u })) } });
          if (prov && Array.isArray(prov.shown) && prov.shown.length) {
            const sh = prov.shown.slice(); for (const p of ['Freenow', 'Gett', 'Uber', 'Curb', 'Hand']) if (!sh.includes(p)) sh.push(p);
            w.push({ update: { name: `${home}/settings/providers`, fields: fieldsOf({ shown: sh, _u: u }) }, updateMask: { fieldPaths: ['shown', '_u'] } });
          }
          await commit(w);
          return json({ ok: true });
        }
        const ops = Array.isArray(b.ops) ? b.ops : [];
        if (!ops.length || ops.length > 500) return json({ error: 'bad_request' }, 400);
        const w = [], u = Date.now();
        for (const o of ops) {
          const [c, id, data] = Array.isArray(o) ? o : [];
          if (!['entries', 'stmts', 'tosort'].includes(c) || !/^dm-[A-Za-z0-9_-]{1,80}$/.test(String(id || '')) || !data || typeof data !== 'object' || Array.isArray(data) || data.madeUp !== true || data.demo) return json({ error: 'bad_record' }, 400);
          w.push({ update: { name: `${home}/${c}/${id}`, fields: fieldsOf(Object.assign({}, data, { _u: u })) } });
        }
        await commit(w);
        return json({ ok: true, added: w.length });
      } catch (e) { return json({ error: String(e.message || e) }, 502); }
    }
    if (b.action === 'edit' || b.action === 'delete') {
      if (!goodUid(b.uid)) return json({ error: 'bad_request' }, 400);
      const markPath = `adminAdded/${b.uid}`, markName = `projects/${sa.project_id}/databases/(default)/documents/${markPath}`;
      const d = await getDocs(sa, [markPath]);
      if (!d[markPath]) return json({ error: 'not_admin_added' }, 403);
      if (b.action === 'delete') {
        if (b.uid === claims.sub) return json({ error: 'own_account' }, 400);
        try {
          const { last } = await deleteUserData(sa, b.uid);
          if (last) await fetch('https://firestore.googleapis.com/v1/' + last, { method: 'DELETE', headers: { authorization: 'Bearer ' + await token(sa) } });
        } catch (e) { return json({ error: 'delete_data_' + String(e.message || e) }, 502); }
        const r = await idt('accounts:delete', { localId: b.uid });
        if (!r.ok) return json({ error: 'delete_account_' + r.status }, 502);
        await fetch('https://firestore.googleapis.com/v1/' + markName, { method: 'DELETE', headers: { authorization: 'Bearer ' + await token(sa) } });
        return json({ ok: true });
      }
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 60), note = String(b.note || '').trim().slice(0, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return json({ error: 'bad_email' }, 400);
      if (b.password && !goodPw(b.password)) return json({ error: 'short_password' }, 400);
      const body = { localId: b.uid, email, emailVerified: true };
      if (name) body.displayName = name; else body.deleteAttribute = ['DISPLAY_NAME'];
      if (b.password) body.password = b.password;
      const r = await idt('accounts:update', body);
      if (!r.ok) { const j = await r.json().catch(() => ({})); return json({ error: /EMAIL_EXISTS/.test(JSON.stringify(j)) ? 'email_exists' : 'edit_' + r.status }, r.status === 400 ? 409 : 502); }
      try { await updateFields(sa, markName, { note }); } catch (e) { return json({ ok: true, warning: 'note_not_saved' }); }
      return json({ ok: true });
    }
    return json({ error: 'bad_request' }, 400);
  }
  try {
    const accounts = await listAccounts(sa);
    const paths = accounts.flatMap(a => [`users/${a.localId}/meta/seen`, `users/${a.localId}/meta/device`, `users/${a.localId}/settings/mode`, `users/${a.localId}/settings/drivers`, `adminAdded/${a.localId}`, `billing/${a.localId}`]);
    // The panel always opens (Matt, 6 Dec): the accounts come from Firebase sign-in, which is separate. If the database
    // won't give the extra details (last used, Lite/Pro, train alerts, added by admin), show the accounts anyway and say why.
    let docs = {}, phones = {}, warning = '';
    try { docs = await getDocs(sa, paths); } catch (e) { warning = String(e.message || e); }
    try { for (const p of await collectionGroup(sa, 'push')) { const m = /\/users\/([^/]+)\/push\//.exec(p.name); if (m) phones[m[1]] = (phones[m[1]] || 0) + 1; } }
    catch (e) { warning = warning || String(e.message || e); }
    const out = Object.assign({ checkedAt: new Date().toISOString() }, summarise(accounts, docs, phones));
    if (warning) out.warning = warning;
    return json(out);
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
};
