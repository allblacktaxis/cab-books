// Cab Books subscriptions: run with  node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.SUBSCRIPTIONS_FROM = '2027-01-01';
process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.STRIPE_PRICE_ID = 'price_x';
const B = await import('../netlify/lib/billing.mjs');
const { isOurSubscription } = await import('../netlify/functions/stripe-webhook.mjs');
const DAY = 864e5, FROM = Date.parse('2027-01-01');

test('drivers who signed up by 13 Dec 2026 stay free by default', () => {
  const was = process.env.SUBSCRIPTIONS_FROM; delete process.env.SUBSCRIPTIONS_FROM;
  try {
    assert.equal(B.defaultBilling({ createdAt: Date.parse('2026-12-13T20:00:00Z') }).policy, 'free');
    assert.equal(B.defaultBilling({ createdAt: Date.parse('2026-12-14T09:00:00Z') }, Date.parse('2026-12-14T10:00:00Z')).policy, 'paid');
  } finally { process.env.SUBSCRIPTIONS_FROM = was; }
});
test('signed up before Stripe was ready: the 14 days start now', () => {
  const b = B.defaultBilling({ createdAt: FROM + DAY }, FROM + 20 * DAY);
  assert.equal(b.trialEndsAt, FROM + 34 * DAY);
});
test('accounts made before subscriptions start stay free', () => {
  const b = B.defaultBilling({ createdAt: FROM - DAY }, FROM + DAY);
  assert.equal(b.policy, 'free');
  assert.equal(B.trialStatus(b, { now: FROM + DAY }).requires_subscription, false);
});
test('accounts an admin added stay free', () => {
  assert.equal(B.defaultBilling({ createdAt: FROM + DAY, adminAdded: true }).policy, 'free');
});
test('new accounts get a 14-day trial, then must subscribe', () => {
  const b = B.defaultBilling({ createdAt: FROM + DAY }, FROM + DAY);
  assert.equal(b.policy, 'paid');
  const during = B.trialStatus(b, { now: FROM + 3 * DAY });
  assert.equal(during.trial_active, true); assert.equal(during.trial_days_remaining, 12); assert.equal(during.requires_subscription, false);
  const after = B.trialStatus(b, { now: FROM + 16 * DAY });
  assert.equal(after.trial_expired, true); assert.equal(after.requires_subscription, true);
  assert.equal(B.adminState(b, FROM + 3 * DAY), 'trial');
  assert.equal(B.adminState(b, FROM + 16 * DAY), 'inactive');
});
test('Stripe or Apple makes a paid account active; admins never pay', () => {
  const now = FROM + 30 * DAY, b = { policy: 'paid', trialEndsAt: FROM };
  assert.equal(B.trialStatus(Object.assign({}, b, { stripeState: 'active' }), { now }).requires_subscription, false);
  assert.equal(B.billingSource(Object.assign({}, b, { stripeState: 'past_due', appleExpiresAt: now + DAY }), now), 'apple');
  assert.equal(B.trialStatus(Object.assign({}, b, { appleExpiresAt: now - 1 }), { now }).requires_subscription, true);
  assert.equal(B.trialStatus(b, { now, isAdmin: true }).requires_subscription, false);
  assert.equal(B.combinedStatus({ policy: 'free', status: 'inactive' }), 'inactive');
});
test('until the Stripe keys are in Netlify nobody is asked to pay', () => {
  const was = process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_SECRET_KEY;
  try {
    assert.equal(B.defaultBilling({ createdAt: Date.now() }).policy, 'free');
    assert.equal(B.trialStatus({ policy: 'paid', trialEndsAt: 1 }).requires_subscription, false);
  } finally { process.env.STRIPE_SECRET_KEY = was; }
});
test('Stripe webhook signature', () => {
  const secret = 'whsec_test', payload = '{"id":"evt_1"}', t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(t + '.' + payload).digest('hex');
  assert.equal(B.verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret), true);
  assert.equal(B.verifyStripeSignature(payload + ' ', `t=${t},v1=${sig}`, secret), false);
  assert.equal(B.verifyStripeSignature(payload, `t=${t - 1000},v1=${sig}`, secret), false);
});
test('only Cab Books subscriptions are taken from a shared Stripe account', () => {
  assert.equal(isOurSubscription({ metadata: { app: 'cabbooks' } }), true);
  assert.equal(isOurSubscription({ metadata: { app: 'knowledge' } }), false);
  assert.equal(isOurSubscription({ items: { data: [{ price: { id: 'price_x' } }] } }, 'price_x'), true);
});
test('pinned Apple root matches Apple Root CA - G3', () => {
  assert.equal(crypto.createHash('sha256').update(Buffer.from(B.APPLE_ROOT_CA_G3_BASE64, 'base64')).digest('hex'), B.APPLE_ROOT_CA_G3_SHA256);
});

// --- Apple signed transactions, with a test chain carrying Apple's marker extensions
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-jws-'));
const cnf = path.join(dir, 'o.cnf');
fs.writeFileSync(cnf, `[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n[inter]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n1.2.840.113635.100.6.2.1=ASN1:NULL\n[leaf]\nbasicConstraints=critical,CA:FALSE\n1.2.840.113635.100.6.11.1=ASN1:NULL\n[plain]\nbasicConstraints=critical,CA:TRUE\n`);
const ossl = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: 'pipe' });
for (const k of ['root', 'inter', 'leaf']) ossl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', k + '.key');
ossl('req', '-x509', '-new', '-key', 'root.key', '-subj', '/CN=Test Root', '-days', '3650', '-config', cnf, '-extensions', 'ca', '-out', 'root.pem');
function issue(name, key, issuer, ext) {
  ossl('req', '-new', '-key', key + '.key', '-subj', '/CN=' + name, '-config', cnf, '-out', name + '.csr');
  ossl('x509', '-req', '-in', name + '.csr', '-CA', issuer + '.pem', '-CAkey', issuer + '.key', '-CAcreateserial', '-days', '3650', '-extfile', cnf, '-extensions', ext, '-out', name + '.pem');
}
issue('inter', 'inter', 'root', 'inter');
issue('leaf', 'leaf', 'inter', 'leaf');
issue('plain', 'inter', 'root', 'plain');
const der = n => new crypto.X509Certificate(fs.readFileSync(path.join(dir, n + '.pem'))).raw.toString('base64');
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const leafKey = crypto.createPrivateKey(fs.readFileSync(path.join(dir, 'leaf.key')));
function sign(payload, chain, alg = 'ES256') {
  const h = b64u(JSON.stringify({ alg, x5c: chain })), p = b64u(JSON.stringify(payload));
  return h + '.' + p + '.' + b64u(crypto.sign('sha256', Buffer.from(h + '.' + p), { key: leafKey, dsaEncoding: 'ieee-p1363' }));
}
const now = Date.now();
const tx = { transactionId: '2000000123456789', originalTransactionId: '2000000111111111', bundleId: 'uk.co.allblacktaxis.cabbooks', productId: 'uk.co.allblacktaxis.cabbooks.monthly', type: 'Auto-Renewable Subscription', environment: 'Sandbox', purchaseDate: now - 6e4, expiresDate: now + 3e5, signedDate: now };
const chain = [der('leaf'), der('inter'), der('root')];

test('a valid signed transaction is accepted', () => {
  const s = B.appleSubscriptionFromTransaction(B.verifyAppleJWS(sign(tx, chain), der('root')));
  assert.equal(s.originalTransactionId, tx.originalTransactionId);
  assert.equal(s.expiresAt, tx.expiresDate);
});
test('tampering, other roots, missing markers and other apps are refused', () => {
  const jws = sign(tx, chain), parts = jws.split('.');
  parts[1] = b64u(JSON.stringify(Object.assign({}, tx, { expiresDate: now + 1e10 })));
  assert.throws(() => B.verifyAppleJWS(parts.join('.'), der('root')), /signature is not valid/);
  assert.throws(() => B.verifyAppleJWS(jws), /not signed by Apple/); // test chain against Apple's real root
  assert.throws(() => B.verifyAppleJWS(sign(tx, [der('leaf'), der('plain'), der('root')]), der('root')), /not signed by Apple/);
  assert.throws(() => B.verifyAppleJWS(sign(tx, chain, 'RS256'), der('root')), /unexpected algorithm/);
  assert.throws(() => B.appleSubscriptionFromTransaction(Object.assign({}, tx, { bundleId: 'uk.co.allblacktaxis.knowledge' })), /another app/);
  assert.throws(() => B.appleSubscriptionFromTransaction(Object.assign({}, tx, { revocationDate: now })), /refunded/);
});

test('iPhone App Store subscription check passes', () => {
  execFileSync(process.execPath, [new URL('../app/check-ios-subscription.js', import.meta.url).pathname], { stdio: 'pipe' });
});

test('the "paid until" stamp the database checks before every save', () => {
  const now = FROM + 30 * DAY;
  assert.equal(B.accessUntil({ policy: 'free', status: 'active' }, { now }), null);          // free: no limit
  assert.equal(B.accessUntil({ policy: 'free', status: 'inactive' }, { now }), 0);           // blocked
  assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: FROM }, { now, isAdmin: true }), null);
  assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: FROM + 14 * DAY }, { now }), FROM + 14 * DAY);
  assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: FROM, stripeState: 'active', stripePeriodEnd: now + 5 * DAY }, { now }), now + 5 * DAY + B.STRIPE_GRACE);
  assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: FROM, stripeState: 'past_due', stripePeriodEnd: now }, { now }), FROM);
  assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: FROM, appleExpiresAt: now + DAY }, { now }), now + DAY);
  const was = process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_SECRET_KEY;
  try { assert.equal(B.accessUntil({ policy: 'paid', trialEndsAt: 1 }), null); } finally { process.env.STRIPE_SECRET_KEY = was; }
});
