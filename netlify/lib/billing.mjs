// Cab Books – subscriptions (Matt, 13 Dec 2026). Copied from Taxi Knowledge's set-up:
//   website and Android pay through Stripe, the iPhone app pays through Apple (App Store in-app purchase),
//   new drivers get a 14-day free trial, drivers who signed up before subscriptions started stay free,
//   and an admin can make any account Free or Paid (and Active, Trial or Inactive) in the Admin panel.
//
// Where it is kept: Firestore billing/<uid> (outside the driver's own users/<uid> books, so the app can't change it;
// firestore.rules closes everything that isn't listed, so only these server functions read and write it).
//   policy 'free'|'paid', status 'active'|'inactive', trialStartedAt, trialEndsAt (ms),
//   stripeCustomerId, stripeSubscriptionId, stripePriceId, stripeState, stripePeriodEnd (ms),
//   appleOriginalTransactionId, appleProductId, appleExpiresAt (ms), email
// appleTxn/<originalTransactionId> {uid}: one App Store subscription unlocks one Cab Books account.
//
// Netlify environment variables:
//   STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET. Subscriptions start as soon as the first two are set
//                        (Matt, 13 Dec 2026: no separate switch-on date). Until then nobody is asked to pay.
//   SUBSCRIPTIONS_FROM   optional. Accounts made before it stay Free; default 14 Dec 2026, so every driver who had
//                        signed up by 13 Dec 2026 stays Free. Admins can make any other account Free in the Admin panel.
//   APPLE_BUNDLE_ID (default uk.co.allblacktaxis.cabbooks), APPLE_PRODUCT_IDS (comma separated, default uk.co.allblacktaxis.cabbooks.monthly)
import crypto from 'node:crypto';
import { token, getDocs, updateFields, decodeFields } from './firestore.mjs';

export const TRIAL_DAYS = 14;
const DAY = 864e5;
export const SITE = (process.env.PUBLIC_URL || 'https://cabbooks.allblacktaxis.co.uk').replace(/\/+$/, '');
export const APP_TAG = 'cabbooks'; // Stripe metadata[app], so one Stripe account can also serve Taxi Knowledge

const DEFAULT_ADMINS = ['mpinnock@hotmail.co.uk', 'marcin.klich@yahoo.co.uk'];
export const admins = () => (process.env.ADMIN_EMAILS ? process.env.ADMIN_EMAILS.split(',') : DEFAULT_ADMINS).map(e => e.trim().toLowerCase()).filter(Boolean);
export const isAdminEmail = email => admins().includes(String(email || '').toLowerCase());

export const stripeReady = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_ID);
export const subscriptionsOn = () => stripeReady();
export function subscriptionsFrom() {
  const t = Date.parse(process.env.SUBSCRIPTIONS_FROM || '2026-12-14T00:00:00Z');
  return Number.isFinite(t) ? t : Date.parse('2026-12-14T00:00:00Z');
}
export function appleSettings() {
  return {
    bundleId: process.env.APPLE_BUNDLE_ID || 'uk.co.allblacktaxis.cabbooks',
    productIds: (process.env.APPLE_PRODUCT_IDS || 'uk.co.allblacktaxis.cabbooks.monthly').split(',').map(s => s.trim()).filter(Boolean)
  };
}

const docName = (sa, path) => `projects/${sa.project_id}/databases/(default)/documents/${path}`;

// ---------------------------------------------------------------- status (trial_helpers.php + apple_subscription_helpers.php)
export const stripeActive = state => ['active', 'trialing'].includes(String(state || '').toLowerCase().trim());
export const appleActive = (expiresAt, now = Date.now()) => Number(expiresAt) > now;

export function billingSource(b, now = Date.now()) {
  if (!b || b.policy === 'free') return null;
  if (stripeActive(b.stripeState)) return 'stripe';
  if (appleActive(b.appleExpiresAt, now)) return 'apple';
  return null;
}
// Paid accounts are active while Stripe or Apple says so; Free accounts keep what an admin set.
export function combinedStatus(b, now = Date.now()) {
  if (!b) return 'inactive';
  if (b.policy === 'free') return b.status === 'inactive' ? 'inactive' : 'active';
  return billingSource(b, now) ? 'active' : 'inactive';
}

// What a new record looks like for an account with none yet.
export function defaultBilling({ createdAt, adminAdded, email }, now = Date.now()) {
  const from = subscriptionsFrom();
  const created = Number(createdAt) || now;
  // Subscriptions off, accounts made before they started, and accounts an admin added (demos, Apple's review, free users): free.
  if (!subscriptionsOn() || adminAdded || created < from) return { policy: 'free', status: 'active', email: email || '', since: now };
  // The trial runs from sign-up; someone who signed up before Stripe was ready gets their 14 days from now.
  const start = now - created < DAY ? created : now;
  return { policy: 'paid', status: 'inactive', trialStartedAt: start, trialEndsAt: start + TRIAL_DAYS * DAY, email: email || '', since: now };
}

export function trialStatus(b, { isAdmin = false, now = Date.now() } = {}) {
  b = b || {};
  const policy = b.policy === 'paid' ? 'paid' : 'free';
  const status = isAdmin ? 'active' : combinedStatus(b, now);
  const ends = Number(b.trialEndsAt) || 0;
  let trialActive = false, trialExpired = false, daysLeft = null;
  if (!isAdmin && policy === 'paid' && status !== 'active' && ends) {
    if (ends > now) { trialActive = true; daysLeft = Math.max(1, Math.ceil((ends - now) / DAY)); }
    else { trialExpired = true; daysLeft = 0; }
  }
  return {
    billing_policy: isAdmin ? 'free' : policy,
    subscription_status: status,
    trial_started_at: Number(b.trialStartedAt) || null,
    trial_ends_at: ends || null,
    trial_active: trialActive,
    trial_expired: trialExpired,
    trial_days_remaining: daysLeft,
    // Subscriptions switched off (no SUBSCRIPTIONS_FROM): nobody is asked to pay.
    requires_subscription: subscriptionsOn() && !isAdmin && status !== 'active' && !(policy === 'paid' && trialActive)
  };
}

// For the Admin panel (admin.php's state, origin and history labels).
export function adminState(b, now = Date.now()) {
  const policy = b && b.policy === 'paid' ? 'paid' : 'free';
  const status = combinedStatus(b, now);
  if (policy === 'paid' && status !== 'active' && Number(b.trialEndsAt) > now) return 'trial';
  return status;
}
const ukDate = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
export function originLabel(b, now = Date.now()) {
  if (!b || b.policy === 'free') return '';
  const src = billingSource(b, now);
  if (src === 'stripe') return b.stripePeriodEnd ? 'Stripe (paid until ' + ukDate(b.stripePeriodEnd) + ')' : 'Stripe';
  if (src === 'apple') return 'Apple (paid until ' + ukDate(b.appleExpiresAt) + ')';
  if (b.appleExpiresAt || b.appleOriginalTransactionId) return 'Apple – ended ' + (b.appleExpiresAt ? ukDate(b.appleExpiresAt) : '') + ' (renewal not confirmed yet; checked again when they open the app)';
  if (b.stripeState) return 'Stripe – ' + String(b.stripeState).replace(/_/g, ' ') + ' (not paying)';
  if (Number(b.trialEndsAt) > now) return 'Free trial until ' + ukDate(b.trialEndsAt);
  return b.trialEndsAt ? 'Never subscribed (free trial ended ' + ukDate(b.trialEndsAt) + ')' : 'Never subscribed';
}

// ---------------------------------------------------------------- The database's own check (Matt, 13 Dec 2026)
// The paywall in the app is only a cover; this is what really stops an unpaid account adding to its books.
// The server stamps each driver's sign-in with cbUntil (a Firebase "custom claim"): the time, in ms, until which
// they may save. firestore.rules refuses saves after it (reading and downloading their own books still work).
// No stamp = no limit (free accounts, admins, and everyone while subscriptions are off). 0 = blocked.
export const STRIPE_GRACE = 3 * DAY; // a renewal can take a day or two to be confirmed
export function accessUntil(b, { isAdmin = false, now = Date.now() } = {}) {
  b = b || {};
  if (isAdmin) return null;
  if (b.policy !== 'paid') return b.status === 'inactive' ? 0 : null;
  if (!subscriptionsOn()) return null;
  let until = Number(b.trialEndsAt) || 0;
  if (stripeActive(b.stripeState)) until = Math.max(until, (Number(b.stripePeriodEnd) || now) + STRIPE_GRACE);
  until = Math.max(until, Number(b.appleExpiresAt) || 0);
  return until;
}
// Put the stamp on the sign-in when it has changed (b.claimUntil remembers the last one). Returns the stamp.
export async function syncAccessClaim(sa, uid, b, opts = {}) {
  const until = accessUntil(b, opts);
  const had = b && b.claimUntil !== undefined ? b.claimUntil : null;
  if (until === had) return until;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:update`, {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa, 'https://www.googleapis.com/auth/cloud-platform'), 'content-type': 'application/json' },
    body: JSON.stringify({ localId: uid, customAttributes: JSON.stringify(until === null ? {} : { cbUntil: until }) })
  });
  if (!r.ok) throw new Error('claim_' + r.status);
  await writeBilling(sa, uid, { claimUntil: until });
  if (b) b.claimUntil = until;
  return until;
}

// ---------------------------------------------------------------- Firestore
export async function readBilling(sa, uids) {
  const d = await getDocs(sa, uids.map(u => `billing/${u}`));
  const out = {}; for (const u of uids) if (d[`billing/${u}`]) out[u] = d[`billing/${u}`];
  return out;
}
export async function writeBilling(sa, uid, fields) {
  await updateFields(sa, docName(sa, `billing/${uid}`), fields);
}
// Find billing records where field == value (for Stripe events that only carry a customer or subscription id).
export async function findBilling(sa, field, value) {
  if (!value) return [];
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`, {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'billing' }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: String(value) } } }, limit: 5 } })
  });
  const rows = await r.json().catch(() => []);
  if (!r.ok) throw new Error('billing_query_' + r.status);
  return (Array.isArray(rows) ? rows : []).filter(x => x.document).map(x => ({ uid: x.document.name.split('/').pop(), data: decodeFields(x.document.fields) }));
}
async function lookupAccount(sa, uid) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:lookup`, {
    method: 'POST', headers: { authorization: 'Bearer ' + await token(sa, 'https://www.googleapis.com/auth/cloud-platform'), 'content-type': 'application/json' },
    body: JSON.stringify({ localId: [uid] })
  });
  const j = await r.json().catch(() => ({}));
  return r.ok && j.users && j.users[0] ? j.users[0] : null;
}
// The driver's billing record, made on first use from when their account was created.
export async function ensureBilling(sa, uid, email) {
  const got = await getDocs(sa, [`billing/${uid}`, `adminAdded/${uid}`]);
  let b = got[`billing/${uid}`];
  if (b) return b;
  if (!subscriptionsOn()) return defaultBilling({ email }); // nothing stored while subscriptions are off
  const acct = await lookupAccount(sa, uid);
  b = defaultBilling({ createdAt: acct && Number(acct.createdAt), adminAdded: !!got[`adminAdded/${uid}`], email: email || (acct && acct.email) });
  await writeBilling(sa, uid, b);
  return b;
}
// Keep the stored status in step with Stripe/Apple (refresh_combined_subscription_status).
export async function refreshStatus(sa, uid, b) {
  const s = combinedStatus(b);
  if (s !== b.status) { b.status = s; await writeBilling(sa, uid, { status: s }); }
  return b;
}

// ---------------------------------------------------------------- Stripe (stripe_helpers.php)
function formEncode(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
  }
  return out.join('&');
}
export async function stripe(method, path, params = {}) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Stripe is not configured yet.');
  const body = formEncode(params);
  const url = 'https://api.stripe.com/v1/' + path.replace(/^\/+/, '') + (method === 'GET' && body ? '?' + body : '');
  const r = await fetch(url, {
    method, headers: { authorization: 'Bearer ' + key, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: method === 'POST' ? body : undefined
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.error && j.error.message) || 'Stripe returned HTTP ' + r.status);
  if (!j || typeof j !== 'object') throw new Error('Unexpected response from Stripe.');
  return j;
}
export function verifyStripeSignature(payload, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return false;
  const parts = {};
  for (const seg of String(header).split(',')) { const [k, v] = seg.trim().split('='); if (k && v) (parts[k] = parts[k] || []).push(v); }
  const t = parts.t && parts.t[0], sigs = parts.v1 || [];
  if (!t || !sigs.length || Math.abs(nowSec - Number(t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(t + '.' + payload).digest('hex');
  return sigs.some(s => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}
export const stripeLocalStatus = s => stripeActive(s) ? 'active' : 'inactive';
export function subscriptionPeriodEnd(sub) {
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return Number(end) > 0 ? Number(end) * 1000 : null;
}
let priceCache = null;
// "£4.99 a month", from the Stripe price, so the price isn't written into the app.
export async function stripePriceLabel() {
  if (!stripeReady()) return '';
  if (priceCache && priceCache.exp > Date.now()) return priceCache.label;
  try {
    const p = await stripe('GET', 'prices/' + encodeURIComponent(process.env.STRIPE_PRICE_ID));
    const amt = new Intl.NumberFormat('en-GB', { style: 'currency', currency: String(p.currency || 'gbp').toUpperCase() }).format((p.unit_amount || 0) / 100);
    const iv = p.recurring ? (p.recurring.interval_count > 1 ? ` every ${p.recurring.interval_count} ${p.recurring.interval}s` : ` a ${p.recurring.interval}`) : '';
    priceCache = { label: amt + iv, exp: Date.now() + 3600000 };
    return priceCache.label;
  } catch { return ''; }
}

// ---------------------------------------------------------------- Apple signed transactions (apple_jws_helpers.php)
// Apple Root CA - G3, from https://www.apple.com/certificateauthority/
export const APPLE_ROOT_CA_G3_BASE64 = 'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==';
export const APPLE_ROOT_CA_G3_SHA256 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';
// DER of the OIDs Apple puts on its leaf (1.2.840.113635.100.6.11.1) and intermediate (1.2.840.113635.100.6.2.1).
const OID_LEAF = Buffer.from('060a2a864886f76364060b01', 'hex');
const OID_INTERMEDIATE = Buffer.from('060a2a864886f76364060201', 'hex');
const SKEW = 60e3;
const unb64u = s => { const b = Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); if (!b.length) throw new Error('The App Store transaction is not valid (bad encoding).'); return b; };
function cert(b64) {
  try { return new crypto.X509Certificate(Buffer.from(String(b64), 'base64')); }
  catch { throw new Error('The App Store transaction is not valid (unreadable certificate).'); }
}
const validAt = (c, t) => Date.parse(c.validFrom) <= t + SKEW && Date.parse(c.validTo) >= t - SKEW;

// Checks leaf <- intermediate <- pinned Apple root, Apple's marker extensions and validity when it was signed.
export function verifyAppleJWS(jws, trustedRootB64) {
  const parts = String(jws || '').trim().split('.');
  if (parts.length !== 3) throw new Error('The App Store transaction is not valid (malformed).');
  let header, payload;
  try { header = JSON.parse(unb64u(parts[0])); payload = JSON.parse(unb64u(parts[1])); }
  catch { throw new Error('The App Store transaction is not valid (unreadable).'); }
  if (header.alg !== 'ES256') throw new Error('The App Store transaction is not valid (unexpected algorithm).');
  if (!Array.isArray(header.x5c) || header.x5c.length !== 3) throw new Error('The App Store transaction is not valid (certificate chain missing).');
  const rootB64 = trustedRootB64 || APPLE_ROOT_CA_G3_BASE64;
  if (!trustedRootB64 && crypto.createHash('sha256').update(Buffer.from(APPLE_ROOT_CA_G3_BASE64, 'base64')).digest('hex') !== APPLE_ROOT_CA_G3_SHA256) throw new Error('The pinned Apple root certificate is corrupt.');
  const root = cert(rootB64), inter = cert(header.x5c[1]), leaf = cert(header.x5c[0]);
  const ok = inter.checkIssued(root) && inter.verify(root.publicKey) && inter.ca
    && leaf.checkIssued(inter) && leaf.verify(inter.publicKey)
    && leaf.raw.includes(OID_LEAF) && inter.raw.includes(OID_INTERMEDIATE);
  if (!ok) throw new Error('The App Store transaction was not signed by Apple.');
  const signedAt = Number(payload.signedDate) || Date.now();
  if (![leaf, inter, root].every(c => validAt(c, signedAt))) throw new Error('The App Store transaction was signed with an expired certificate.');
  const good = crypto.verify('sha256', Buffer.from(parts[0] + '.' + parts[1]), { key: leaf.publicKey, dsaEncoding: 'ieee-p1363' }, unb64u(parts[2]));
  if (!good) throw new Error('The App Store transaction signature is not valid.');
  return payload;
}
// Checks a verified transaction is a Cab Books subscription.
export function appleSubscriptionFromTransaction(t) {
  const s = appleSettings();
  if (String(t.bundleId || '') !== s.bundleId) throw new Error('The transaction belongs to another app.');
  if (!s.productIds.includes(String(t.productId || ''))) throw new Error('No subscription was found in this App Store transaction.');
  if (t.type !== 'Auto-Renewable Subscription') throw new Error('The App Store transaction is not a subscription.');
  if (!['Production', 'Sandbox'].includes(String(t.environment || ''))) throw new Error('The App Store transaction comes from an unknown environment.');
  if (t.revocationDate) throw new Error('This App Store purchase was refunded or revoked.');
  const orig = String(t.originalTransactionId || ''), id = String(t.transactionId || '');
  if (!/^\d+$/.test(orig) || !/^\d+$/.test(id)) throw new Error('The App Store transaction is missing its ID.');
  return { originalTransactionId: orig, transactionId: id, productId: String(t.productId), expiresAt: Number(t.expiresDate) || 0, environment: String(t.environment) };
}
