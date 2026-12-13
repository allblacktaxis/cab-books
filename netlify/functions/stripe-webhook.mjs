// Cab Books – Stripe tells us when a subscription starts, renews, fails or ends (copied from Taxi Knowledge's stripe_webhook.php).
// Stripe → Developers → Webhooks → endpoint https://cabbooks.allblacktaxis.co.uk/.netlify/functions/stripe-webhook
// Events: checkout.session.completed, customer.subscription.created, customer.subscription.updated,
//         customer.subscription.deleted, invoice.paid, invoice.payment_failed
// Its signing secret goes in the Netlify variable STRIPE_WEBHOOK_SECRET. Events for other apps on the same
// Stripe account (metadata app other than "cabbooks", or another price) are ignored.
import { serviceAccount } from '../lib/firestore.mjs';
import {
  APP_TAG, verifyStripeSignature, stripe, stripeLocalStatus, subscriptionPeriodEnd, writeBilling, readBilling, findBilling, combinedStatus,
  syncAccessClaim, isAdminEmail
} from '../lib/billing.mjs';

const text = (b, s) => new Response(b, { status: s || 200, headers: { 'content-type': 'text/plain' } });

export function isOurSubscription(obj, priceId = process.env.STRIPE_PRICE_ID) {
  const app = String(obj?.metadata?.app || '').toLowerCase().trim();
  if (app) return app === APP_TAG;
  const p = String(obj?.items?.data?.[0]?.price?.id || '');
  return !!p && !!priceId && p === priceId;
}
const invoiceSubscription = o => String(o.subscription || o.parent?.subscription_details?.subscription || '');

async function setAndRefresh(sa, uid, fields) {
  const cur = (await readBilling(sa, [uid]))[uid] || {};
  const next = Object.assign({}, cur, fields);
  // Free accounts keep the status an admin gave them; Paid ones follow Stripe and Apple.
  fields.status = combinedStatus(next);
  await writeBilling(sa, uid, fields);
  // and the stamp the database checks before every save
  await syncAccessClaim(sa, uid, Object.assign(next, fields), { isAdmin: isAdminEmail(next.email) });
}

async function updateFromSubscription(sa, sub, localStatus) {
  const fields = {
    stripeCustomerId: String(sub.customer || ''), stripeSubscriptionId: String(sub.id || ''),
    stripePriceId: String(sub.items?.data?.[0]?.price?.id || ''),
    stripeState: localStatus === 'inactive' && sub.status === 'active' ? 'canceled' : String(sub.status || '')
  };
  const end = subscriptionPeriodEnd(sub); if (end) fields.stripePeriodEnd = end;
  let uid = String(sub.metadata?.user_id || '');
  if (!uid && fields.stripeCustomerId) uid = ((await findBilling(sa, 'stripeCustomerId', fields.stripeCustomerId))[0] || {}).uid || '';
  if (uid) await setAndRefresh(sa, uid, fields);
}

export default async (req) => {
  if (req.method !== 'POST') return text('POST only', 405);
  const payload = await req.text();
  if (!verifyStripeSignature(payload, req.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET)) return text('Invalid signature', 400);
  let event; try { event = JSON.parse(payload); } catch { return text('Invalid payload', 400); }
  const sa = serviceAccount();
  if (!sa) return text('Not set up', 500);
  const obj = event?.data?.object || {};
  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        let ours = String(obj.metadata?.app || '').toLowerCase() === APP_TAG;
        if (!obj.metadata?.app && obj.subscription) ours = isOurSubscription(await stripe('GET', 'subscriptions/' + encodeURIComponent(obj.subscription)));
        const uid = String(obj.client_reference_id || obj.metadata?.user_id || '');
        if (ours && uid) await writeBilling(sa, uid, { stripeCustomerId: String(obj.customer || ''), stripeSubscriptionId: String(obj.subscription || '') });
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        if (isOurSubscription(obj)) await updateFromSubscription(sa, obj, stripeLocalStatus(obj.status));
        break;
      case 'customer.subscription.deleted':
        if (isOurSubscription(obj)) await updateFromSubscription(sa, Object.assign({}, obj, { status: obj.status || 'canceled' }), 'inactive');
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const subId = invoiceSubscription(obj);
        if (!subId) break;
        for (const m of await findBilling(sa, 'stripeSubscriptionId', subId)) {
          const fields = { stripeState: event.type === 'invoice.paid' ? 'active' : 'past_due' };
          const paidUntil = obj.lines?.data?.[0]?.period?.end;
          if (event.type === 'invoice.paid' && Number(paidUntil) > 0) fields.stripePeriodEnd = Number(paidUntil) * 1000;
          await setAndRefresh(sa, m.uid, fields);
        }
        break;
      }
    }
  } catch (e) {
    console.error('Cab Books Stripe webhook ' + event.type + ' failed: ' + (e.message || e));
    return text('Error', 500); // Stripe tries again later
  }
  return text('ok');
};
