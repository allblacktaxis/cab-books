// Cab Books – a driver's subscription (Matt, 13 Dec 2026; copied from Taxi Knowledge).
// All calls need  Authorization: Bearer <the signed-in driver's Firebase ID token>.
//   GET                                   → status: Free/Paid, Active/Inactive, trial days left, whether to show the paywall,
//                                            where the subscription comes from (stripe|apple), the Stripe price.
//   POST {action:'checkout', native}      → {url} Stripe Checkout (website and Android app; never the iPhone app)
//   POST {action:'portal', native}        → {url} Stripe's page to change card or cancel
//   POST {action:'apple', signed_transaction, transaction_id}
//                                         → checks Apple's signed transaction from the iPhone app and unlocks the account
// "native" sends the driver back to the Android app (cabbooks://account?billing=…) instead of the website.
// See ../lib/billing.mjs for where it is kept and the Netlify settings it needs.
import { serviceAccount } from '../lib/firestore.mjs';
import { verifyIdToken } from '../lib/fbauth.mjs';
import {
  SITE, APP_TAG, isAdminEmail, ensureBilling, refreshStatus, writeBilling, readBilling, trialStatus, billingSource,
  stripe, stripeReady, stripePriceLabel, subscriptionsOn, verifyAppleJWS, appleSubscriptionFromTransaction, combinedStatus,
  syncAccessClaim, accessUntil
} from '../lib/billing.mjs';
import { getDocs, updateFields } from '../lib/firestore.mjs';

const json = (b, s) => new Response(JSON.stringify(b), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const back = (native, notice) => (native ? 'cabbooks://account' : SITE + '/') + '?billing=' + encodeURIComponent(notice);

export default async (req) => {
  const sa = serviceAccount();
  if (!sa) return json({ error: 'not_set_up' }, 503);
  let claims;
  try { claims = await verifyIdToken((req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), sa.project_id); }
  catch { return json({ error: 'not_signed_in' }, 401); }
  const uid = claims.sub, email = String(claims.email || ''), isAdmin = isAdminEmail(email);

  let b;
  try { b = await ensureBilling(sa, uid, email); }
  catch (e) { return json({ error: 'billing_unavailable: ' + String(e.message || e) }, 502); }

  if (req.method !== 'POST') {
    try { if (subscriptionsOn() && b.policy) b = await refreshStatus(sa, uid, b); } catch {}
    // The database's own check: keep the stamp on the sign-in up to date (the app refreshes its sign-in if it changed).
    let until = accessUntil(b, { isAdmin });
    try { until = await syncAccessClaim(sa, uid, b, { isAdmin }); } catch (e) { console.error('Cab Books access stamp failed for ' + uid + ': ' + (e.message || e)); }
    const t = trialStatus(b, { isAdmin });
    return json(Object.assign(t, { access_until: until,
      ok: true, subscriptions_on: subscriptionsOn(), is_admin: isAdmin,
      billing_source: billingSource(b), stripe_ready: stripeReady(), price: await stripePriceLabel(),
      paid_until: billingSource(b) === 'stripe' ? (b.stripePeriodEnd || null) : billingSource(b) === 'apple' ? (b.appleExpiresAt || null) : null,
      has_stripe_customer: !!b.stripeCustomerId
    }));
  }

  let body = {}; try { body = await req.json(); } catch {}
  const native = !!body.native;

  // ---------------------------------------------------------------- Stripe Checkout (create_stripe_checkout.php)
  if (body.action === 'checkout') {
    if (!stripeReady()) return json({ ok: false, error: 'Stripe is not configured yet.', billing_message: 'stripe_not_configured' }, 503);
    if (isAdmin || b.policy !== 'paid') return json({ ok: false, error: 'This account does not need a subscription.', billing_message: 'free_user' }, 403);
    if (combinedStatus(b) === 'active') return json({ ok: false, error: 'This account already has an active subscription.', billing_message: 'already_active' }, 409);
    try {
      let customer = String(b.stripeCustomerId || '');
      if (customer) { try { const c = await stripe('GET', 'customers/' + encodeURIComponent(customer)); if (c.deleted) customer = ''; } catch { customer = ''; } }
      if (!customer) {
        const c = await stripe('POST', 'customers', { email, metadata: { user_id: uid, app: APP_TAG } });
        customer = String(c.id || '');
        if (customer) await writeBilling(sa, uid, { stripeCustomerId: customer });
      }
      const s = await stripe('POST', 'checkout/sessions', {
        mode: 'subscription', customer, client_reference_id: uid,
        success_url: back(native, 'checkout_success'), cancel_url: back(native, 'checkout_cancelled'),
        line_items: { 0: { price: process.env.STRIPE_PRICE_ID, quantity: 1 } },
        allow_promotion_codes: 'true',
        metadata: { user_id: uid, app: APP_TAG },
        subscription_data: { metadata: { user_id: uid, app: APP_TAG } }
      });
      if (!s.url) throw new Error('no url');
      return json({ ok: true, url: s.url });
    } catch (e) {
      console.error('Cab Books Stripe checkout failed for ' + uid + ': ' + (e.message || e));
      return json({ ok: false, error: 'Stripe could not start checkout. Please try again.', billing_message: 'stripe_error' }, 502);
    }
  }

  // ---------------------------------------------------------------- Stripe customer portal (create_stripe_portal.php)
  if (body.action === 'portal') {
    if (!stripeReady()) return json({ ok: false, error: 'Stripe is not configured yet.' }, 503);
    if (!b.stripeCustomerId) return json({ ok: false, error: 'Start a subscription before opening the customer portal.', billing_message: 'no_customer_portal' }, 409);
    try {
      const s = await stripe('POST', 'billing_portal/sessions', { customer: b.stripeCustomerId, return_url: back(native, 'portal_return') });
      if (!s.url) throw new Error('no url');
      return json({ ok: true, url: s.url });
    } catch (e) {
      console.error('Cab Books Stripe portal failed for ' + uid + ': ' + (e.message || e));
      return json({ ok: false, error: 'Stripe could not open the customer portal.', billing_message: 'portal_error' }, 502);
    }
  }

  // ---------------------------------------------------------------- Apple (verify_apple_subscription.php)
  if (body.action === 'apple') {
    const signed = String(body.signed_transaction || '').trim(), txId = String(body.transaction_id || '').trim();
    if (!signed) return json({ ok: false, error: 'A signed App Store transaction is required.' }, 400);
    if (!/^\d+$/.test(txId)) return json({ ok: false, error: 'A valid App Store transaction is required.' }, 400);
    try {
      const sub = appleSubscriptionFromTransaction(verifyAppleJWS(signed));
      const ownerPath = `appleTxn/${sub.originalTransactionId}`;
      const owner = (await getDocs(sa, [ownerPath]))[ownerPath];
      if (owner && owner.uid && owner.uid !== uid) return json({ ok: false, error: 'This App Store subscription is linked to another Cab Books account.' }, 409);
      if (sub.expiresAt <= Date.now()) return json({ ok: false, error: 'This App Store subscription has expired.' }, 422);
      if (!owner) await updateFields(sa, `projects/${sa.project_id}/databases/(default)/documents/${ownerPath}`, { uid, at: Date.now() });
      // An App Store subscriber on a Free account stays Free (as Taxi Knowledge); the subscription is kept on record.
      const fields = { appleOriginalTransactionId: sub.originalTransactionId, appleProductId: sub.productId, appleExpiresAt: sub.expiresAt, appleEnvironment: sub.environment };
      Object.assign(b, fields); fields.status = combinedStatus(b);
      await writeBilling(sa, uid, fields);
      const fresh = (await readBilling(sa, [uid]))[uid] || b;
      await syncAccessClaim(sa, uid, fresh, { isAdmin });
      return json({ ok: true, subscription_status: isAdmin ? 'active' : combinedStatus(fresh), billing_source: billingSource(fresh) || 'apple' });
    } catch (e) {
      console.error('Cab Books Apple check failed for ' + uid + ': ' + (e.message || e));
      return json({ ok: false, error: String(e.message || e) }, 422);
    }
  }

  return json({ error: 'bad_request' }, 400);
};
