# Cab Books iPhone and Android apps

Made 13 Dec 2026, copied from Taxi Knowledge's set-up.

- The apps are Capacitor apps in this `app/` folder: `ios/` (Xcode) and `android/` (Android Studio).
- They open the live website, https://cabbooks.allblacktaxis.co.uk (`server.url` in `capacitor.config.json`).
  So every change that goes live on Netlify is in the apps straight away. No App Store or Google Play release
  is needed for website changes. `www/index.html` is only shown when there is no internet.
- Bundle ID / package: `uk.co.allblacktaxis.cabbooks`. Return link from Stripe: `cabbooks://account?billing=…`.

## Subscriptions

| Where | Pays with | How |
| --- | --- | --- |
| Website | Stripe | Account settings → Membership & billing → Subscribe |
| Android app | Stripe | Same button; Stripe opens in the in-app browser and comes back with `cabbooks://` |
| iPhone app | Apple (App Store) | "Subscribe with App Store" and "Restore Purchases". Stripe is never shown or opened |

The pieces that make the iPhone different (don't remove or edit them during a sync):

| File | Role |
| --- | --- |
| `ios/App/App/NativePlugins.swift` | `AppleSubscriptionPlugin` (StoreKit 2 purchase, restore, manage), copied from Taxi Knowledge |
| `ios/App/App/SceneDelegate.swift` | Starts `CabBooksBridgeViewController`, which loads the plugin; passes `cabbooks://` links on |
| `ios/App/App/Info.plist` | `CabBooksSubscriptionProductID` = `uk.co.allblacktaxis.cabbooks.monthly` |
| `../web/public/mobile-runtime.js` (copy in `www/`) | Detects the iPhone app, gives the page the App Store calls, blocks any Stripe page |
| `../src/build_web.py` | The Membership & billing section and the paywall |
| `../netlify/functions/billing.mjs`, `../netlify/lib/billing.mjs` | Server: checks Apple's signed transaction against Apple Root CA - G3 |

`check-ios-subscription.js` checks all of this. `npm run sync:apps` runs it after every sync.
If it fails, don't build or ship the iPhone app until it passes.
`www/mobile-runtime.js` must stay identical to `web/public/mobile-runtime.js` (the check says so if not).

## Building the apps (Marcin, on the Mac)

Easiest: in Finder, double-click **`Update apps.command`** in the `app` folder. It pulls `main` from GitHub,
keeps the version numbers you raised in Xcode / Android Studio, installs the tools, runs
`npm run sync:apps` (with the iPhone subscription check) and opens Xcode and Android Studio.

By hand in Terminal, from the `app` folder:

```sh
git pull
npm ci
npm run sync:apps
npx cap open ios
npx cap open android
```

Then:
- **Xcode**: choose the team (Signing & Capabilities), add the **In-App Purchase** capability, press Play to test.
  To release: raise the version, then Product → Archive.
- **Android Studio**: press Play to test. To release: raise `versionCode`/`versionName` in `android/app/build.gradle`,
  then Build → Generate Signed App Bundle.

## One-off set-up before the first release

### App Store Connect (iPhone)
1. New app, bundle ID `uk.co.allblacktaxis.cabbooks`, name Cab Books.
2. Subscriptions → a subscription group "Cab Books" → an auto-renewable subscription with product ID
   `uk.co.allblacktaxis.cabbooks.monthly`, one month, price as on the website.
3. Add a Sandbox tester (Users and Access → Sandbox) to try purchases from Xcode/TestFlight.
4. For App Review, make a free account in Cab Books → Admin → Add a user, and give Apple its email and password.
   (Accounts added by an admin stay free.) Better: switch it to "Paid – new 14-day free trial" so the reviewer sees the subscription.

### Google Play (Android)
1. New app, package `uk.co.allblacktaxis.cabbooks`.
2. Note: Google Play normally expects digital subscriptions sold inside an Android app to use Google Play Billing.
   Taxi Knowledge's Android app uses Stripe the same way; check Google's current rules (in the UK, "user choice"
   or "alternative billing") when filling in the store listing.

### Stripe and Netlify (see TODO.md for the step-by-step list)
Netlify → Site configuration → Environment variables:
- `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (the monthly price), `STRIPE_WEBHOOK_SECRET`
- Subscriptions start as soon as `STRIPE_SECRET_KEY` and `STRIPE_PRICE_ID` are set. Drivers who signed up by
  13 Dec 2026 stay free; later ones get a 14-day trial, then must pay. Admins can make any account free.
  (`SUBSCRIPTIONS_FROM` can move that date if ever needed.)
- Optional: `APPLE_BUNDLE_ID`, `APPLE_PRODUCT_IDS` if they ever differ from the ones above.

Stripe → Developers → Webhooks → add endpoint
`https://cabbooks.allblacktaxis.co.uk/.netlify/functions/stripe-webhook` with the events
`checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
Stripe → Settings → Billing → Customer portal: switch it on (lets drivers change card or cancel).
