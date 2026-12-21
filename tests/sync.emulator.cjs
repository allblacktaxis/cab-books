// Cab Books – "only what changed" syncing (13 Dec 2026), checked end to end with the real Firebase SDK (10.12.2)
// against the Firebase emulators, with two pretend devices (phone A, computer B) opening and closing the app.
// Not part of the quick tests. To run:
//   1. In an empty folder: npm i firebase@10.12.2 firebase-tools playwright
//      echo '{"firestore":{"rules":"firestore.rules"},"emulators":{"firestore":{"port":8085},"auth":{"port":9099},"ui":{"enabled":false}}}' > firebase.json
//      cp <cab-books>/firestore.rules . ; npx firebase emulators:start --only firestore,auth --project cab-books-test
//   2. Build the site (src/build_web.py), then: CB_FIREBASE_JS=<that folder>/node_modules/firebase/ node tests/sync.emulator.cjs
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = require('path').join(__dirname, '..', 'web', 'public'), FB = process.env.CB_FIREBASE_JS || 'node_modules/firebase/';
const html = fs.readFileSync(ROOT + '/index.html', 'utf8').replace("  var S = {db:null,", "  var S = window.__S = {db:null,");
const EMU = 'http://127.0.0.1:9099', PRJ = 'cab-books-test';
const post = (u, b, h = {}) => fetch(u, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, h), body: JSON.stringify(b) }).then(r => r.json());
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const cfg = `window.CB_FIREBASE={apiKey:'fake',projectId:'${PRJ}',authDomain:'localhost'};
(function(){ var init=firebase.initializeApp; firebase.initializeApp=function(){ var a=init.apply(this,arguments); firebase.firestore().useEmulator('127.0.0.1',8085); firebase.auth().useEmulator('${EMU}',{disableWarnings:true}); return a; };
  window.__q=[]; var Q=firebase.firestore.Query.prototype, CR=firebase.firestore.CollectionReference.prototype, on=Q.onSnapshot, wh=Q.where;
  CR.where=Q.where=function(){ var q=wh.apply(this,arguments); q.__col=this.__col||this.id; return q; };
  Q.onSnapshot=function(){ window.__q.push({col:this.__col||this.id, full:this instanceof firebase.firestore.CollectionReference}); return on.apply(this,arguments); };
  CR.onSnapshot=Q.onSnapshot; })();`;
async function open(profile, label) {
  const ctx = await chromium.launchPersistentContext(profile, { args: ['--no-proxy-server','--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'], viewport: { width: 420, height: 800 } });
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', e => console.log(label, 'PAGE ERROR', e.message));
  await page.route('http://localhost/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (u.pathname === '/firebase-config.js') return route.fulfill({ contentType: 'text/javascript', body: cfg });
    if (u.pathname === '/version.json') return route.fulfill({ contentType: 'application/json', headers: { date: new Date().toUTCString() }, body: '{"commit":"test"}' });
    if (u.pathname === '/.netlify/functions/billing') return route.fulfill({ contentType: 'application/json', body: '{"ok":true,"billing_policy":"free","subscription_status":"active","requires_subscription":false}' });
    if (u.pathname.startsWith('/.netlify/functions/')) return route.fulfill({ contentType: 'application/json', body: '{"admin":false}' });
    const p = path.join(ROOT, u.pathname); if (fs.existsSync(p) && fs.statSync(p).isFile()) return route.fulfill({ body: fs.readFileSync(p) });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route('https://www.gstatic.com/**', route => { const f = path.basename(new URL(route.request().url()).pathname); return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(FB + f) }); });
  await page.goto('http://localhost/');
  return { ctx, page };
}
const ents = page => page.evaluate(() => (window.__S.entriesRaw || []).map(e => e.id + ':' + (e.amount || '') + (('_u' in e) ? ':HAS_U' : '')).sort());
// One device at a time (21 Dec 2026): switching between phone A and computer B means signing in again on the one being opened.
let EM = '', PW = '';
const useHere = async page => {
  await page.waitForFunction(() => window.__S && window.__S.auth && (window.__S.uid || !document.getElementById('signin').hidden), null, { timeout: 30000 });
  await page.waitForTimeout(3000);
  if (await page.evaluate(() => !!window.__S.uid && !!window.__S.auth.currentUser)) return;
  await page.fill('#si-email', EM); await page.fill('#si-pass', PW); await page.click('#si-go');
  await page.waitForFunction(() => window.__S.uid && document.getElementById('signin').hidden, null, { timeout: 20000 });
};
const waitLoaded0 = page => page.waitForFunction(() => window.__S && window.__S.loaded && window.__S.loaded.entries, null, { timeout: 30000 });
const waitLoaded = page => useHere(page).then(() => waitLoaded0(page));
const settle = page => page.waitForTimeout(2500);
(async () => {
  const email = 'sync' + Date.now() + '@test.com', password = 'secret123'; EM = email; PW = password;
  const su = await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { email, password, returnSecureToken: true });
  await post(`${EMU}/identitytoolkit.googleapis.com/v1/projects/${PRJ}/accounts:update`, { localId: su.localId, emailVerified: true }, { authorization: 'Bearer owner' });
  const A = require('os').tmpdir() + '/cb-sync-A', B = require('os').tmpdir() + '/cb-sync-B';
  fs.rmSync(A, { recursive: true, force: true }); fs.rmSync(B, { recursive: true, force: true });

  // A record saved before this change (no _u stamp), written straight into the database
  await fetch(`http://127.0.0.1:8085/v1/projects/${PRJ}/databases/(default)/documents/users/${su.localId}/entries/old1`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { amount: { integerValue: '7' }, kind: { stringValue: 'fare' }, date: { stringValue: '2026-12-01' } } }) });

  // 1. Phone A, first time: reads everything once
  let { ctx, page } = await open(A, 'A1');
  await waitLoaded(page); await settle(page);
  let q = await page.evaluate(() => window.__q.filter(x => x.col === 'entries'));
  ok(q.length && q.every(x => x.full), 'first open on phone A: full read of entries ' + JSON.stringify(q));
  await page.evaluate(() => { const b = window.__S.fs.batch(), h = window.__S.fs.collection('users').doc(window.__S.uid);
    for (let i = 1; i <= 50; i++) b.set(h.collection('entries').doc('j' + i), { kind: 'fare', amount: i, date: '2026-12-13' }); return b.commit(); });
  await settle(page);
  let e = await ents(page);
  ok(e.length === 51, 'phone A has 51 entries after saving 50: ' + e.length);
  ok(!e.some(x => x.includes('HAS_U')), 'the _u stamp is hidden from the app');
  const meta1 = await page.evaluate(() => localStorage.getItem('cb-sync-' + window.__S.uid));
  ok(/"entries":\{"at":\d/.test(meta1), 'phone A remembers when it last looked');
  await ctx.close();

  // 2. Phone A reopened: from its own copy + only what changed
  ({ ctx, page } = await open(A, 'A2'));
  await waitLoaded(page); await settle(page);
  q = await page.evaluate(() => window.__q.filter(x => x.col === 'entries'));
  ok(q.length && q.every(x => !x.full), 'reopen on phone A: no full read of entries ' + JSON.stringify(q));
  e = await ents(page); ok(e.length === 51 && e.includes('old1:7'), 'phone A shows all 51 from its copy (incl. the old unstamped one): ' + e.length);
  await ctx.close();

  // 3. Computer B: first time full; deletes j3, changes j4, adds j99, deletes the old unstamped one
  ({ ctx, page } = await open(B, 'B1'));
  await waitLoaded(page); await settle(page);
  ok((await ents(page)).length === 51, 'computer B sees 51');
  await page.evaluate(() => Promise.all([window.__S.db.collection('entries').doc('j3').delete(), window.__S.db.collection('entries').doc('j4').set({ kind: 'fare', amount: 444, date: '2026-12-13' }),
    window.__S.db.collection('entries').doc('j99').set({ kind: 'fare', amount: 99, date: '2026-12-13' }), window.__S.db.collection('entries').doc('old1').delete()]));
  await settle(page);
  e = await ents(page); ok(e.length === 50 && e.includes('j4:444') && e.includes('j99:99') && !e.includes('j3:3'), 'computer B after changes: ' + e.length);
  await ctx.close();

  // 4. Phone A reopened: picks up B's changes and deletes without a full read
  ({ ctx, page } = await open(A, 'A3'));
  await waitLoaded(page); await settle(page); await settle(page);
  q = await page.evaluate(() => window.__q.filter(x => x.col === 'entries'));
  ok(q.every(x => !x.full), 'phone A reopen: still no full read');
  e = await ents(page);
  ok(e.length === 50 && e.includes('j4:444') && e.includes('j99:99') && !e.some(x => x.startsWith('j3:')) && !e.some(x => x.startsWith('old1:')), 'phone A has B\'s edit, new job and both deletes: ' + e.length + ' ' + e.filter(x => /^(j3|j4|j99|old1):/.test(x)));
  // A deletes j5 and adds j100 while open
  await page.evaluate(() => Promise.all([window.__S.db.collection('entries').doc('j5').delete(), window.__S.db.collection('entries').doc('j100').set({ kind: 'fare', amount: 100, date: '2026-12-13' })]));
  await settle(page);
  e = await ents(page); ok(e.length === 50 && e.includes('j100:100') && !e.some(x => x.startsWith('j5:')), 'phone A own changes show at once: ' + e.length);
  await ctx.close();

  // 5. Phone A again: deleted records don't come back from the copy
  ({ ctx, page } = await open(A, 'A4'));
  await waitLoaded(page); await settle(page); await settle(page);
  e = await ents(page); ok(e.length === 50 && !e.some(x => /^(j3|j5|old1):/.test(x)), 'phone A next open: deletes stay deleted: ' + e.length);
  // 6. The copy on this phone was wiped (e.g. phone cleared website data) but the note of what it had stayed: read everything
  await page.evaluate(() => new Promise(r => { window.__S.fs.terminate().then(() => window.__S.fs.clearPersistence()).then(r, r); }));
  await ctx.close();
  ({ ctx, page } = await open(A, 'A5'));
  await waitLoaded(page); await settle(page);
  q = await page.evaluate(() => window.__q.filter(x => x.col === 'entries'));
  e = await ents(page);
  ok(q.some(x => x.full) && e.length === 50, 'copy wiped: falls back to a full read and shows all 50: ' + JSON.stringify(q) + ' ' + e.length);
  await ctx.close();

  // 7. Computer B reopened: gets A's changes
  ({ ctx, page } = await open(B, 'B2'));
  await waitLoaded(page); await settle(page); await settle(page);
  e = await ents(page); ok(e.length === 50 && e.includes('j100:100') && !e.some(x => x.startsWith('j5:')), 'computer B reopen: has A\'s changes: ' + e.length);
  await ctx.close();
  console.log(fails ? fails + ' FAILED' : 'ALL OK');
})().catch(e => { console.log('CRASH', e); process.exit(1); });
