# Cab Books

Income, expenses and VAT tracking for London taxi drivers (All Black Taxis).

- `web/public/` – the live website (Netlify publishes this folder on every push to `main`).
- Toilets map (16 Dec 2026): `netlify/lib/toilets.mjs` (sources, merging, opening hours), `netlify/functions/toilets-refresh.mjs` (hourly; downloads each source weekly into Firestore `opendata/toilets_*`), served by `opendata?d=toilets` and `?d=pubs`.
- `netlify/functions/arrivals.mjs` – airport arrivals (needs `AERODATABOX_KEY` set in Netlify).
- Subscriptions (copied from Taxi Knowledge, 13 Dec 2026): `netlify/lib/billing.mjs` (rules, Stripe, Apple checks),
  `netlify/functions/billing.mjs` (the app asks it), `netlify/functions/stripe-webhook.mjs` (Stripe tells it).
  Website and Android pay with Stripe, iPhone with Apple. Starts as soon as the Stripe keys are in Netlify; drivers who signed up by 13 Dec 2026 stay free. See `app/MOBILE.md`.
- `app/` – the iPhone and Android apps (Capacitor). They open the live website. See `app/MOBILE.md`.
- `tests/` – `node --test tests/*.test.mjs`; end-to-end with Firebase emulators: `sync.emulator.cjs` (only what changed) and `devices.emulator.cjs` (one device at a time) (toilets map sources and opening hours, subscription rules, Stripe and Apple checks, iPhone subscription guard).
- `firestore.rules` – Firebase security rules (paste into Firebase console → Firestore → Rules).
- `src/` – the app source and `build_web.py`. To rebuild: `cd src && python3 build_web.py source_index.html`, then copy `src/web/public/index.html` over `web/public/index.html`.

