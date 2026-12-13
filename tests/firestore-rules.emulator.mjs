// Cab Books database rules (firestore.rules) – checked against Google's Firestore emulator.
// Not part of the quick tests: it needs Java and firebase-tools. To run, in an empty folder:
//   npm i firebase-tools @firebase/rules-unit-testing firebase
//   cp <cab-books>/firestore.rules . && cp <cab-books>/tests/firestore-rules.emulator.mjs .
//   echo '{"firestore":{"rules":"firestore.rules"},"emulators":{"firestore":{"port":8085}}}' > firebase.json
//   npx firebase emulators:exec --only firestore --project cab-books-test "node firestore-rules.emulator.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import fs from 'node:fs';
const env = await initializeTestEnvironment({ projectId: 'cab-books-test', firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8085 } });
const now = Date.now();
const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
let fails = 0;
async function check(name, p) { try { await p; console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, e.message); } }
await env.withSecurityRulesDisabled(async c => { await c.firestore().doc('users/paid/entries/old').set({ a: 1 }); await c.firestore().doc('users/late/entries/old').set({ a: 1 }); });
const free = as('free', {}), paid = as('paid', { cbUntil: now + 864e5 }), late = as('late', { cbUntil: now - 1000 }), blocked = as('blocked', { cbUntil: 0 });
await check('free account (no stamp) can save', assertSucceeds(free.doc('users/free/entries/j1').set({ amount: 10 })));
await check('paid / trial account can save', assertSucceeds(paid.doc('users/paid/entries/j1').set({ amount: 10 })));
await check('trial ended: cannot save a job', assertFails(late.doc('users/late/entries/j1').set({ amount: 10 })));
await check('trial ended: cannot change settings', assertFails(late.doc('users/late/settings/main').set({ start: '2026-01' })));
await check('trial ended: cannot delete a job', assertFails(late.doc('users/late/entries/old').delete()));
await check('trial ended: can still read own books', assertSucceeds(late.doc('users/late/entries/old').get()));
await check('trial ended: can still ask to delete account', assertSucceeds(late.doc('users/late/meta/deletion').set({ requested: true })));
await check('trial ended: last-used still recorded', assertSucceeds(late.doc('users/late/meta/seen').set({ at: now })));
await check('blocked: cannot save', assertFails(blocked.doc('users/blocked/entries/j1').set({ amount: 1 })));
await check('nobody can save in another driver\'s books', assertFails(paid.doc('users/free/entries/x').set({ a: 1 })));
await check('nobody can read another driver\'s books', assertFails(paid.doc('users/late/entries/old').get()));
await check('nobody can write meta of another driver', assertFails(free.doc('users/late/meta/deletion').delete()));
await check('drivers cannot read or change billing', assertFails(free.doc('billing/free').set({ policy: 'free' })));
await check('drivers cannot read billing', assertFails(free.doc('billing/free').get()));
await env.cleanup();
process.exit(fails ? 1 : 0);
