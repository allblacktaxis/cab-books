// Cab Books – one device at a time (Matt, 21 Dec 2026), checked end to end with the real Firebase SDK (10.12.2)
// against the Firebase emulators, with two pretend devices (phone A, computer B) signing in to the same account.
// Not part of the quick tests. Set up as in tests/sync.emulator.cjs (firebase-tools 13 if Java is older than 25), then:
//   CB_FIREBASE_JS=<that folder>/node_modules/firebase/ node tests/devices.emulator.cjs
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

const signInForm = async (page, email, password) => {
  await page.waitForFunction(() => window.__S && window.__S.auth && !document.getElementById('signin').hidden);
  await page.fill('#si-email', email); await page.fill('#si-pass', password); await page.click('#si-go');
  await page.waitForFunction(() => window.__S.uid && document.getElementById('signin').hidden, null, { timeout: 20000 });
};
const fsDoc = (p) => fetch(`http://127.0.0.1:8085/v1/projects/${PRJ}/databases/(default)/documents/${p}`, { headers: { authorization: 'Bearer owner' } }).then(r => r.json());
const signedOut = page => page.waitForFunction(() => !window.__S.auth.currentUser && !document.getElementById('signin').hidden, null, { timeout: 30000 }).then(() => true, () => false);
(async () => {
  const email = 'dev' + Date.now() + '@test.com', password = 'secret123';
  const su = await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { email, password, returnSecureToken: true });
  await post(`${EMU}/identitytoolkit.googleapis.com/v1/projects/${PRJ}/accounts:update`, { localId: su.localId, emailVerified: true }, { authorization: 'Bearer owner' });
  const uid = su.localId, A = require('os').tmpdir() + '/cb-dev-A', B = require('os').tmpdir() + '/cb-dev-B';
  fs.rmSync(A, { recursive: true, force: true }); fs.rmSync(B, { recursive: true, force: true });

  // 1. Phone A signs in: it becomes the device
  const a = await open(A, 'A');
  ok(/one phone or computer at a time/.test(await a.page.textContent('#si-form')), 'sign-in screen says one device at a time');
  await signInForm(a.page, email, password);
  const devA = await a.page.evaluate(() => localStorage.getItem('cb-dev'));
  await a.page.waitForTimeout(2500);
  let d = await fsDoc(`users/${uid}/meta/device`);
  ok(d.fields && d.fields.id.stringValue === devA, 'meta/device names phone A');
  // phone A has alerts on (its push record), and an old phone's alerts record is left over
  await a.page.evaluate((dv) => window.__S.db.collection('push').doc(dv).set({ sub: 'x', ts: 1 }), devA);
  await a.page.evaluate(() => window.__S.db.collection('push').doc('dOLDPHONE').set({ sub: 'y', ts: 1 }));

  // 2. Phone A loses signal and saves a job; meanwhile computer B signs in
  await a.page.evaluate(() => window.__S.fs.disableNetwork());
  a.page.evaluate(() => window.__S.db.collection('entries').doc('offline1').set({ kind: 'fare', amount: 12, date: '2026-12-21' }));
  await a.page.waitForTimeout(500);
  const b = await open(B, 'B');
  await signInForm(b.page, email, password);
  const devB = await b.page.evaluate(() => localStorage.getItem('cb-dev'));
  ok(devA !== devB, 'the two devices have different ids');
  await b.page.waitForTimeout(3000);
  d = await fsDoc(`users/${uid}/meta/device`);
  ok(d.fields && d.fields.id.stringValue === devB, 'meta/device now names computer B');
  ok(!(await fsDoc(`users/${uid}/push/dOLDPHONE`)).fields && !(await fsDoc(`users/${uid}/push/${devA}`)).fields, 'B signing in removed the other devices\' phone alerts');
  await a.page.waitForTimeout(3000);
  ok(await a.page.evaluate(() => !!window.__S.auth.currentUser), 'phone A with no signal carries on (still signed in)');

  // 3. Phone A gets signal back: uploads the job it saved, then signs out with a message
  await a.page.evaluate(() => window.__S.fs.enableNetwork());
  ok(await signedOut(a.page), 'phone A is signed out once back online');
  ok(/signed in on another device/.test(await a.page.textContent('#si-err')), 'phone A says why: ' + await a.page.textContent('#si-err'));
  ok(!!(await fsDoc(`users/${uid}/entries/offline1`)).fields, 'the job phone A saved with no signal reached Firebase');
  ok(await b.page.evaluate(() => !!window.__S.auth.currentUser), 'computer B stays signed in');
  await a.ctx.close();

  // 4. Computer B reopened: still signed in (it is the device)
  await b.ctx.close();
  let b2 = await open(B, 'B2');
  await b2.page.waitForFunction(() => window.__S && window.__S.uid, null, { timeout: 20000 });
  await b2.page.waitForTimeout(4000);
  ok(await b2.page.evaluate(() => !!window.__S.auth.currentUser), 'computer B reopened: still signed in');
  await b2.ctx.close();

  // 5. Phone A signs in again while B is closed; B is signed out as soon as it opens
  const a2 = await open(A, 'A2');
  await signInForm(a2.page, email, password);
  await a2.page.waitForTimeout(3000);
  b2 = await open(B, 'B3');
  ok(await signedOut(b2.page), 'computer B opened later: signed out straight away');
  ok(await a2.page.evaluate(() => !!window.__S.auth.currentUser), 'phone A stays signed in');
  await b2.ctx.close();

  // 6. Accounts signed in before this went live: no device record, and the phone has never seen one. The first device opened claims it.
  await a2.page.evaluate(() => new Promise(r => { window.__S.fs.terminate().then(() => window.__S.fs.clearPersistence()).then(r, r); }));
  await a2.ctx.close();
  await fetch(`http://127.0.0.1:8085/v1/projects/${PRJ}/databases/(default)/documents/users/${uid}/meta/device`, { method: 'DELETE', headers: { authorization: 'Bearer owner' } });
  const a3 = await open(A, 'A3');
  await a3.page.waitForFunction(() => window.__S && window.__S.uid, null, { timeout: 20000 });
  await a3.page.waitForTimeout(4000);
  d = await fsDoc(`users/${uid}/meta/device`);
  ok(d.fields && d.fields.id.stringValue === devA && await a3.page.evaluate(() => !!window.__S.auth.currentUser), 'no device record yet: phone A claims the account and stays signed in');
  await a3.ctx.close();
  console.log(fails ? fails + ' FAILED' : 'ALL OK');
})().catch(e => { console.log('CRASH', e); process.exit(1); });
