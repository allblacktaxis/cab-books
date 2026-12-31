// Cab Books – the subscription price for the sign-up screen, before anyone is signed in (Matt, 31 Dec 2026).
//   GET → {price:"£4.99 a month"} read from Stripe, or {price:""} if Stripe can't be reached. Nothing private in it.
import { stripePriceLabel } from '../lib/billing.mjs';

export default async (req) => {
  if (req.method !== 'GET') return new Response('{"error":"bad_request"}', { status: 405, headers: { 'content-type': 'application/json' } });
  const price = await stripePriceLabel();
  return new Response(JSON.stringify({ price }), { headers: { 'content-type': 'application/json', 'cache-control': price ? 'public, max-age=600' : 'no-store' } });
};
