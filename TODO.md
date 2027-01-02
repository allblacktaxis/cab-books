# Cab Books – shared to-do list

Read this at the start. Tick off (`[x]`) what you finish, and add anything new Matt asks for.
Before adding an item, check the code and git log so nothing already done is listed.

## To check on the live app
- [ ] £ an hour counts bonuses (Matt, 2 Jan): a bonus is in the hourly figure on the day it's paid, on Today and in Reports → Hours and £ an hour. Time of day and Which trips pay best still use jobs only.
- [ ] Uber bonus (Matt, 2 Jan): Add job → Uber → Bonus (next to Fare). No commission, not counted as a job, shown apart from fares in Reports. To fix a bonus typed in as a 1p fare plus tip: Edit → Bonus (the tip moves into the bonus box) → Update bonus. Bonuses count towards the VAT total, as they do from Uber statements (still a question for the accountant).
- [ ] Price shown at sign-up (Matt, 31 Dec): "Create an account" and the Lite or Pro step show "14 days free, then £4.99 a month" before anything is filled in; the trial banner (last 7 days) shows the price too. The figure is read from Stripe (netlify/functions/price.mjs); the iPhone app shows Apple's price. Check the live screen says the right amount.
- [ ] Shell fuel invoices (Matt, 28 Dec): Import → Taxi app statements takes the PDF from the Shell Fleet app. Each fill becomes a Petrol cost on its own day; the one payment Shell takes from the bank isn't counted again. Check on the first bank statement with a Shell payment that the bank names it with "SHELL" (the match needs the name, the exact total, and a date within 3 days before to 10 days after the due date).
- [ ] Days worked (26 Dec): only a real job makes a working day. A Sunday with just FreeNow airport fees (or cancellation fees, credits, Gett extras, ComCab adjustments, Curb payout fees) no longer counts as a day or a job; the money still counts.
- [ ] Reports → Average takings per day (26 Dec), under Days worked: takings divided by days worked. Replaced "Weeks by days worked", which Matt didn't want.
- [ ] Liverpool Street (Matt, 24 Dec): Tools → Trains shows a warning under it (live count kept) and Calendar has a driver notice each day 25 Dec–3 Jan: no trains through Forest Gate. Clears by itself on 4 Jan (`lstClosure`).
- [ ] Paddington closed (Matt, 24 Dec): Tools → Trains shows Paddington "Closed" 25–30 Dec, then the live count with "no Great Western trains" 31 Dec–3 Jan; Heathrow arrivals says no Heathrow Express or Elizabeth line 25–30 Dec; Calendar → driver notices on each day 25 Dec–3 Jan. All clears by itself on 4 Jan (`padClosure`).
- [ ] One device at a time (Matt, 21 Dec; admins too): sign in on the iPhone, then on the Mac. Within a few seconds the iPhone shows the sign-in screen with "You were signed out because your account was signed in on another device". Anything saved on the iPhone just before still arrives. Admin card → a driver shows "Signed in on iPhone since …". Phone alerts move with the sign-in: the old phone's alerts stop; signing back in on a phone that had them puts them back. Phones already signed in when this went live: the first one opened keeps the account, the others are signed out when opened. Note: demo or Apple-review accounts used by two people at once will keep signing each other out.
- [ ] New sign-up flow (Matt, 20 Dec): Home Screen step (phone browsers only; iPhone share-button steps, Android install button or three-dots steps) → Lite or Pro (Lite first, Recommended) → About you (name, first month) → Quick setup (Lite/Pro question no longer repeated there; card fee says "Please check the commission charge is correct"; "Skip for now" link) → Today. Skipping saves Lite/Pro and shows a "Finish your setup" card on Today until Quick setup is finished. Existing accounts are never sent through it. Check with a new test account on Matt's iPhone.
- [ ] Matt's iPhone showed no map (16 Dec): "London map: could not reach the map server: Load failed". Cause: the map check asked with cache 'no-store', which makes Safari add Cache-Control/Pragma headers; the Cloudflare map server only allows Range, so Safari refused (Android doesn't add them). Removing 'no-store' was not enough. Real cause: Safari sometimes adds Cache-Control/Pragma (e.g. after a reload or from the home screen) and Cloudflare's map storage (R2 CORS) only allowed Range. 17 Dec: CORS fixed on Cloudflare (allows cache-control, pragma, if-* headers; exposes ETag; max age 1 day); the short-lived Netlify relay was removed. Cloudflare cache rule added 17 Dec (zone allblacktaxi.co.uk, rule "Map tiles"): caches /map-tiles-v* (London maps, ~140 MB, used by Cab Books, Knowledge, Explore London) for 1 day; each app still gets its own CORS answer (tested). The GB map (1.75 GB) is left out on purpose: files over 512 MB can't be cached on the free plan, and when they were in the rule Cloudflare sent the whole file instead of a small piece. Satnav's map file not checked yet (satnav address didn't answer); only add it if it's under 512 MB. After re-uploading a map under the same name, purge the Cloudflare cache. Before 16 Dec iPhones had been silently using TaxiTracker's backup map. Check Matt's iPhone shows Ranks, Toilets and Fares maps.
- [ ] Toilets map, own list (16 Dec): no OpenStreetMap any more. Filters: Public, Free, Open now, Open 24 hours, Customers only / ask staff, Pubs (ask staff), Closure reported. Tapping a toilet shows "Open now / Closed now" when the hours are known, and "Information from" (official list, or Toilet Map with the date it was last checked). The list switched over at 17:41 on 16 Dec: 1,191 toilets and 2,505 pubs.
- [ ] Position → Last 12 months (15 Dec): the last column is now "12-month total", each month's own total with the 11 months before it (earlier takings included while inside those 12). The Jan 26 row should be well above the £11,124 that month earned.
- [ ] Shift clock and £/h (live 12 Dec): update the moment you unlock the phone or come back to the app, and the £/h appears by itself once 30 minutes pass.
- [ ] St Pancras Eurostar (12 Dec): Tools → Trains, the line under St Pancras opens the station's own live arrivals page, https://stpancras-highspeed.com/st-pancras-international/st-pancras-international-arrivals/ (Matt: arrivals are what matter). Changed 2 Jan: the old site, railwaytrains.uk, came up blank for Matt for a couple of days. Check it opens on his phone. Our own Eurostar screen (opendata?d=eurostar, renderEurostar) is still in the code, unused. Bring it back if we get an arrivals feed: the National Rail key only covers departure boards, so it needs the arrivals board product on the Rail Data Marketplace (set RAIL_ARRDEP_URL / RAIL_ARRDEP_KEY in Netlify).
- [ ] Shift auto-stop (live 10 Dec; the 14-hour question on Stop is gone): after 4 hours with no job the shift stops at the last job, and Today says so. Adding a job after that asks: carry on the same shift (no break) or start a new one.
- [ ] £ an hour on Today (fixed 10 Dec, sent live 10 Dec as b44d870; updates once a minute): while a shift is running it now goes down as time passes, not only when a job is added. Before, it froze at the figure from the last job (e.g. £40 when it should be £31).
- [ ] Fares address search (9 Dec): now uses only our own search (search.allblacktaxis.co.uk). Try a postcode, a street, a place and a house number such as "10 Downing Street": house numbers show "House number" under them.
- [ ] Full-screen Fares (7 Dec): streets show (new GB map), type or tap two places, the fare panel pulls up, Shortest/Quickest, extras, Copy a quote and Add as a job all work; try a journey outside London.
- [ ] Full-screen Ranks and Toilets maps (7 Dec): the London map shows streets, search finds a rank, tapping one slides details up, "find me" works, and on a computer the map sits beside the side bar.
- [ ] test@test.com made-up year (6 Dec): Admin → Edit on test@test.com → Fill with made-up jobs (£90,000, Pro). Then sign in as test@test.com and look at Position, Reports and the calendar.
- [ ] Moving menu buttons on a computer (fixed 6 Dec): hold a button on the left-hand bar, drag it up or down, let go. It should stay in the bar and keep its new place.
- [ ] Admin → Add a user (added 6 Dec): add a test user with "Make one up", sign in with it in a private window, then Edit it (change the name and password, sign in again) and Delete it.
- [ ] Shift timer (added 3 Dec): tap Start on Today, then Stop. Try Edit times on a past day to add hours. After a week or two of hours, look at Reports → Custom (or Month) → "Hours and £ an hour".
- [ ] Planned work days (added 2 Dec): Calendar → Plan work days, tick the days you'll work, then check the "You can earn today" box at the top of Today, and that it goes down as jobs are added.
- [ ] Voice entry ("Say jobs"): on 11 Nov it heard nothing. The microphone fix went in after that, so check it now hears speech.
- [ ] Uber March figures: fares £1,276.70, Quest £150, tips £43.83.
- [ ] Knowledge route on Tools → Shortest.
- [ ] Import tab on iPhone: tap a date box or a bank-line drop-down, then scroll. The bottom bar should stay at the bottom (fixed 18 Nov).
- [ ] Toilets and Ranks maps: pinch to zoom and drag with one finger. The map should move (fixed 24 Nov).
- [ ] Receipts: make one with "Discount in £" (e.g. £10 off) and one with "Discount as %". Check the totals, the PDF and "Copy as text" (added 24 Nov).

## Subscriptions (Matt, 13 Dec 2026) – copied from Taxi Knowledge
- [x] Server: Stripe checkout, Stripe "manage subscription" page, Stripe webhook, Apple purchase check (signed transactions, Apple Root CA - G3), one App Store subscription per account. netlify/lib/billing.mjs, functions billing.mjs and stripe-webhook.mjs. Tests in tests/.
- [x] Rules: one price for Lite and Pro; drivers who signed up before subscriptions start stay Free; new drivers get a 14-day free trial, then the paywall (books kept, "Download my data" still works); admins and accounts added by an admin stay free.
- [x] App: Account settings → Membership & billing (status, days left, Subscribe / Manage subscription); trial banner in the last 7 days; paywall when the trial ends; back from Stripe shows a thank-you.
- [x] Admin: Paying and On free trial counts; each account shows Free/Paid, Trial/Active/Inactive and where it's paid from (Stripe/Apple, paid until); "Change access": Free, Paid with a new 14-day trial, Paid (must subscribe), Blocked.
- [x] iPhone and Android apps in app/ (Capacitor, open the live website). iPhone: Apple's plugin from Taxi Knowledge, "Subscribe with App Store", "Restore Purchases", Stripe blocked. Android: Stripe in the in-app browser. app/MOBILE.md, "Update apps.command", check-ios-subscription.js.
- [x] Matt: Stripe account for Cab Books (the separate company?): a product "Cab Books" with a monthly price; switch on the Customer portal (Settings → Billing → Customer portal).
- [x] Matt: Stripe → Developers → Webhooks → add https://cabbooks.allblacktaxis.co.uk/.netlify/functions/stripe-webhook with checkout.session.completed, customer.subscription.created/updated/deleted, invoice.paid, invoice.payment_failed.
- [x] Matt: Netlify → Site configuration → Environment variables: STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET, then Trigger deploy (done 13 Dec: Stripe product, restricted rk_live key "Cab Books", webhook, customer portal, Netlify variables, rules published). Subscriptions start straight away (no switch-on date, Matt 13 Dec): drivers signed up by 13 Dec stay free, later ones get 14 days free then pay; admins make anyone else free.
- [ ] Marcin: App Store Connect: app uk.co.allblacktaxis.cabbooks, subscription uk.co.allblacktaxis.cabbooks.monthly, Sandbox tester; Google Play: app uk.co.allblacktaxis.cabbooks. Then "Update apps.command" and build (app/MOBILE.md).
- [ ] Check after the Stripe keys are in: a new test account shows the trial; Admin → Change access → "Paid – must subscribe" shows the paywall; Subscribe on the website with a Stripe test card; Manage subscription → cancel; iPhone Sandbox purchase and Restore Purchases.
- [ ] Not copied yet: Taxi Knowledge's trial welcome / trial ended emails (Cab Books has no email sender).
- [x] Database check (13 Dec): the server stamps each sign-in with "paid until" (cbUntil); firestore.rules refuses saves after it, so the paywall can't be got round. Reading and downloading their own books, "Delete my account" and "last used" still work. Tested in Google's Firestore emulator (tests/firestore-rules.emulator.mjs, 14 checks).
- [x] Matt or Marcin: paste the new firestore.rules into Firebase → Firestore Database → Rules → Publish. Do it before the Stripe keys go into Netlify.
- [x] Admin laid out like TaxiTracker (Marcin, 13 Dec): "Create user" (opens and closes; Access: Free, Paid with a 14-day free trial, or Paid – must subscribe), "Find users" (filters as you type by email, name or note, no extra database reads), "User list" (one line each with a Free/Trial/Paying/Must subscribe/Blocked/Admin label; tap to open details, Change access and Edit).
- [x] **Only what changed** (Marcin, 13 Dec): the app keeps its copy of the books on the phone or computer and asks Firebase only for records saved or deleted since it last looked (each save stamped _u, each delete leaves a note in gone/). Full read only the first time on a device, once a week, or if the copy was wiped. Checked end to end with the real Firebase SDK and emulators: tests/sync.emulator.cjs.
- [ ] **Firebase daily limit hit** (13 Dec, Admin showed "firestore_get_429: Quota exceeded"). The free Spark plan allows 50,000 reads a day; it resets at 8am UK time. Every time the app opens after a break it reads each driver's whole books again. Matt: switch the Firebase project to the Blaze (pay as you go) plan with a small budget alert.
- [ ] Google Play's rules on selling subscriptions with Stripe inside an Android app (Taxi Knowledge does the same): check before the Play listing.

## Waiting on Matt / accountant
- [ ] Real cash fares (October onward).
- [ ] Are Uber Quest, the £500 sign-up promotion and referral rewards VAT turnover?
- [ ] Curb "Manual Payments": £50 (18 Apr), £5 (30 May), £375 (17 Jun). What were they?
- [ ] What the payments to Marcin and Daniel Bowry were for.
- [ ] ICO registration.
- [ ] Add Claude and Netlify costs as business expenses.

## Waiting on Matt (card providers, 7 Dec)
- [ ] Fees still unknown for The Payment House, Viva Wallet (varies, can drop to 0% with their debit card), Acceptacard and CMT (custom pricing). Built in from published rates: Cab Vision 1.99% + 10p, CabCard 1.5% + 5p (other sources say + 10p).
- [ ] How each one's payouts show on the bank statement (payee name) – BK_INCOME has guesses.

## Full-screen maps, like TaxiTracker (Matt, 7 Dec)
- [x] Ranks and Toilets: map fills the screen above the bottom bar, search, filters and count float on top, details slide up from the bottom. Uses the taxi-knowledge London map (Cloudflare map-tiles-v4) and falls back to the GB map if Cloudflare says no. Live 7 Dec.
- [x] Fares: same full-screen map, laid out like TaxiTracker's fare calculator (address rows on the map, fare panel pulls up from the bottom), on a fresh Great Britain map (7 Dec). Live 7 Dec.
- [x] Fresh GB map: built 7 Dec from OpenStreetMap (UK extract via the OpenStreetMap France mirror, as Geofabrik refuses cloud computers) with Planetiler 0.10.2, uploaded to Cloudflare R2 `allblacktaxis-map-tiles` as `gb-map-tiles-v1.pmtiles` (1.7 GB, zoom 0–14). For a rebuild, use a new name (v2) so phones don't keep old tiles.
- [x] GB map renewed 23 Dec (roads of 22 Dec) and renamed `gb-map-tiles.pmtiles`: the name now stays the same for every rebuild (built on the Contabo server, see taxi-satnav `deploy/server/README.md`). The old v1 file stays on Cloudflare as a backup. Check Fares still shows streets in London and outside it.
- [x] Ranks, Toilets and Fares (8 Dec): yellow buttons now Cab Books orange; search box gone from Ranks and Toilets; Ranks has no Active/Suspended filter; find-me button sits at the right of the filter row. Credits for OpenStreetMap, TfL and toilet data in the map's ⓘ box; OS Open Names and Geoapify in the Fares panel. Live 8 Dec.

## Waiting on Marcin
- [ ] Live Eurostar arrivals and cancellations inside Cab Books (Matt, 2 Jan): Marcin adds the "Live Arrival and Departure Boards" feed on the Rail Data Marketplace and puts RAIL_ARRDEP_KEY and RAIL_ARRDEP_URL in Netlify. Then Claude checks real Eurostar arrivals come through and points the St Pancras Eurostar line at our own screen, so there is no extra tap. Steps: claude/Eurostar_Arrivals_Setup.md in the shared Claude project. Leave RAIL_API_KEY alone.
- [x] Cloudflare: add `https://cabbooks.allblacktaxis.co.uk` to the CORS allowed websites on the R2 bucket `allblacktaxis-map-tiles` (map-tiles-v4). Done by Matt 7 Dec.
- [ ] A sample FreeNow booking-record CSV. Then fix the misleading "not a Curb report" message it gives.
- [ ] Link Cab Books from TaxiTracker.

## Opening up to more drivers (Matt, 3 Dec)
- [x] Rename Basic and Full to **Lite** and **Pro** everywhere drivers see them (sign-up, Settings, guide, privacy page, Admin). Wording only: stored values stay `track` and `full`. (The guide branch `claude/zen-bohr-kkfepw` was already on main.) On branch `claude/sample-data-lite-pro` until Matt says "deploy".
- [x] **Try it with sample data** (built 3 Dec on `claude/sample-data-lite-pro`, tested with a pretend database: Pro ~4,400 records, VAT about 85% so amber; removal leaves the driver's own records and puts the start month, earlier takings and apps back). Settings → Changes to your setup → Lite or Pro, sample data and practice mode. Each load is ~4,400 database writes, so watch Firebase usage if many drivers try it.
  Original plan: after signing up, a driver can tap "Load sample data" to fill their own books with 12 invented months (Dec 2025 to Nov 2026): jobs on FreeNow, Gett, Uber, Curb card and cash, rent, fuel/charging, phone, airport drop-offs, receipts with photos, VAT position reaching amber. Pro drivers also get statements and bank lines with a few mismatches to find. Every sample record tagged `sample:true`. A banner shows while it's loaded. "Remove sample data" deletes only tagged records and leaves anything the driver added. No shared demo login, no nightly reset.
- [x] Admin: **Confirm email** button for drivers whose confirmation email never arrives (3 Dec, live in 1a626d7).
- [x] Admin: **Add a user** by hand with a made-up email (Matt, 6 Dec): for demos, Apple's app review, or someone who uses it free. Email is marked confirmed so nothing is sent; password shown once to copy; "New password" button for admin-added accounts only. Marked as "added by admin" in the list.
- [x] Admin: **Edit and delete** accounts an admin added (Matt, 6 Dec): name, email, password, note; Delete removes its books and sign-in. Real drivers' accounts can't be edited or deleted here.
- [x] Admin: **Made-up jobs** for admin-added accounts (Matt, 6 Dec, for test@test.com): Edit → Takings for the year (default £90,000), Lite/Pro → Fill with made-up jobs. 50% street jobs by Curb card, 10% street cash, 40% FreeNow/Gett/Uber; each month busier or quieter. A year to yesterday, no sample banner, records marked madeUp:true (not demo:true, which is practice mode and hid them on the first try) so "Remove made-up jobs" clears them. About 3,300 database writes per fill.
- [ ] **Confirmation emails don't arrive** (3 Dec: not in inbox or junk, Matt's wife's address). Send them from allblacktaxis.co.uk instead of noreply@cab-books-ba427.firebaseapp.com: Firebase → Authentication → Templates → custom domain, then add the DNS records it gives at IONOS (partner holds the IONOS login). Also check the templates are switched on and test with Gmail, Hotmail and Yahoo. Walk Matt through it step by step.
- [ ] Before a wider launch: ICO registration, privacy policy (what's stored, where, how to delete an account), "not tax advice" wording, test that two accounts can't see each other's books, make the repo private, support email.
- [ ] Long term: Making Tax Digital for Income Tax (over £30,000 from 6 Apr 2027, over £20,000 from 6 Apr 2028). Decide: HMRC-recognised software, or a clean export into bridging software.
- [ ] Long term: receipt photo storage (shrink photos, keep at least 6 years, full export, delete account), banks other than NatWest, warning when a statement doesn't read properly, April tax-year rollover.

## To check after the 7 Dec batch goes live
- [ ] Shared receipts: Marcin adds Matt's sign-in email under Receipts → Share receipts, makes a receipt for Robert Akkerman with Share ticked, Matt sees it, edits it, marks it paid and marks Marcin paid.

## Matt and Marcin run-through (7 Dec) – on branch `claude/refine-7dec` until Matt says "deploy"
- [x] Add job: tapping a provider picks Paid by and puts the cursor in Fare. FreeNow, Gett, Uber = Account; Street and Private = Card (the driver's own card machine); others = first option.
- [x] Today's shift line: £ an hour now worked out after fees (net), not on takings.
- [x] Schedule heading names notices in full: "Schedule · ⚠ Changing the Guard 11:00" instead of "nothing on · ⚠ Guard".
- [x] Today's job list: newest job at the top, compact rows (Receipt and Edit small under the provider, tip and note on the same line).
- [x] Clearer sections: lighter grey cards (whole app, dark look), and white section titles like Add job on Today: "Today's summary", "Jobs", "Expenses".
- [x] Expenses on Today: Snap a receipt button removed; Add an expense first in its own box (white title, Hide/Show), then the day's expenses and total (rules included). A photo on a typed card expense moves to the bank line when that replaces it. Guide section 6 updated.
- [x] Header: one "Account settings" button instead of Account + Settings, lined up with the logo.
- [x] Expenses help text: "Add all your expenses here as you go…" (was "Only add what the bank won't show").
- [x] Section titles white and larger on every page (all cards), lighter grey cards everywhere.
- [x] Shared receipts (Matt + Marcin): no codes. Receipts → "Share receipts": add the other driver's Cab Books sign-in email once. Then tick "Share with …" on a receipt; they see it straight away and can edit it. Shared receipts get S- numbers; each driver's books count only their own lines. Server function netlify/functions/shared.mjs (needs FIREBASE_SERVICE_ACCOUNT, already set).
- [x] Trains heading "National Rail · London terminals" and Tube heading "Tube status · all lines", each with a plain train icon (not the official logos).
- [x] Flights: City Airport first and the default; tap an hour in "Hour by hour" to open the flights landing in it (Landed hh:mm / On time / late). The full list underneath stays.
- [x] Reports: period buttons 4 to a row (Best fares next to Custom); 📅 by the arrows picks a date (a month picker in Month) and jumps to the day, week, month, quarter or tax year it falls in.
- [x] (Went live 7 Dec 12:30, version 9ff9494: everything above.)
- [x] Account settings → Appearance: "Grey of the sections" slider (Darker … Lighter, 5 steps), saved per driver. Marcin's Android looked nearly black.
- [x] Train cancellations: count the next 30 min / 1 hour (new standard) / 2 hours, chosen on the Trains page or in Alerts; banner and phone alerts use the same window.
- [x] New card providers for other drivers (7 Dec): The Payment House, Viva Wallet, Cab Vision, Acceptacard, Cab Card Services, CMT. Hidden until a driver picks them; fee typed by the driver.

## Build next
- [ ] How to download each provider's files, in the guide (help.html, section 9). Bank, FreeNow, Gett, Uber and Curb were already there.
  - [x] Heathrow drop-offs (on the Import screen 18 Nov; in the guide 24 Nov)
  - [ ] ComCab: driver statement PDF and pay sheet spreadsheet. Matt to say where he downloads them.
  - [ ] Taxiworld: "Payment from Taxiworld" PDFs. Matt to say where they come from.
  - [ ] Point the setup checklist's ComCab and Taxiworld "how to" links at their own sections.
- [ ] Reminders: a "To do" card on Today, month-end close nudges, unpaid receipts, set-aside shortfall. (The weekly statement reminder per app is already built.)
- [ ] Events alerts: phone alerts for venues the driver ticks. Go through the venue and annual events list with Matt first.
- [ ] Monday summary notification.
- [ ] Match bank payments to unpaid receipts.
- [x] Start/Stop shift button and £ per hour (Matt, 3 Dec). Live 3 Dec: Start/Stop and Edit times on Today; Reports → "Hours and £ an hour" card (by day of the week, time of day, best and slowest shifts, which trips pay best, airports included).

## Videos
- [ ] Matt to review every guide video so far (open the guide, tap each "Watch a short video"): 5.1 Add a job, 5.2 Position, 5.3 Reports, 5.4 Tonight, Flights, Trains and Tube, 7 Fixing mistakes (edit and delete a job). Add new ones here as they are made.
- [x] Captions or voice-over? Matt (11 Nov): silent is fine. Each guide section gets a "Watch a short video" button.
- [ ] Short silent walkthroughs in the guide, recorded on a test copy of the app with a pretend driver (no real data):
  - [x] Add a job (guide 5.1)
  - [x] Position and the VAT limit (guide 5.2)
  - [x] Reports (guide 5.3)
  - [ ] Sign up and Quick setup
  - [ ] Home screen icon
  - [ ] Train alerts
  - [ ] Bank statement
  - [ ] App statements
  - [ ] Receipt photos
  - [x] Tonight, Flights, Trains, Tube (guide 5.4, recorded with live data on 24 Nov)
  - [ ] Fares, Ranks, Toilets: blocked. The test computer can't reach the map server (taxitrackermap.allblacktaxis.co.uk). Add it under Allowed domains in the cloud environment's network settings, then record.
  - [x] Fixing mistakes: edit and delete a job (guide 7)
- [ ] A longer "How to use Cab Books" video for drivers (Matt, 11 Nov).

## Getting started guide run-through with Matt (help.html)
Work is on branch `claude/zen-bohr-kkfepw` until Matt says "deploy".
- [x] Top: privacy box; Open Cab Books opens in a new tab
- [x] 1. Sign up
- [x] 2. Home screen: icon picture, "go back to your home screen" step
- [x] 3. Quick setup: Basic and Full explained (Cab Books doesn't send anything to HMRC), card provider not listed, earlier takings
- [x] 4. Train alerts
- [x] 8. Bank statement (was 5): moved down, Full only, privacy reminder, CSV or Excel, real button name, bank replaces typed expenses, once a month
- [x] 9. App statements (was 6): moved down, Heathrow drop-off steps added, weekly (apps) and monthly (bank, Curb) routine, Import box name. ComCab and Taxiworld steps still waiting on Matt (see Build next).
- [x] 5. Everyday use (was 7): 1 Adding a job, 2 Position, 3 Reports, 4 Handy screens (map videos still to do, see Videos)
- [x] 6. Receipt photos (was 8) (reviewed; Add an expense → Cash)
- [x] 7. Fixing mistakes (was 9): current Settings paths, Update job, Tap again to delete, backup, contact us

## Toilets map (Matt, 16 Dec 2026)
- [x] Cab Books builds its own toilets list for taxi drivers (netlify/lib/toilets.mjs), refreshed weekly by netlify/functions/toilets-refresh.mjs into Firestore (opendata/toilets_*). Sources: TfL station toilets (includes the Network Rail terminals), Camden, City of London (+ Community Toilet Scheme), Lambeth (+ Community Toilet Scheme), Richmond (+ Community Toilet Scheme), Toilet Map (kept only if an official list has it or it was checked in the last 3 years). No OpenStreetMap.
- [x] Pubs from the Food Standards Agency register, only on the "Pubs (ask staff)" filter.
- [x] Dropped, as Matt asked: OpenStreetMap, driver reports, shared door codes, a public toilets page, Baby change / RADAR / Accessible filters, nearest-3 and near-a-rank.
- [x] Toilets that need a ticket (inside station ticket barriers) left out (16 Dec, Matt): 115 fewer, about 1,076 toilets. Map style file renamed to cabbooks-map.json.
- [x] Map credits (16 Dec, Matt): one short line in the ⓘ box ("© OpenStreetMap contributors · Toilets: TfL, councils, Toilet Map · Pubs: FSA · Sources"; Ranks: "… · Ranks: TfL · Sources"), shown when the map loads and folded away when the map is moved. "Sources" opens help.html#sources with the full list and licences.
- [x] TaxiTracker backups removed (16 Dec, Matt): no TaxiTracker toilets file and no TaxiTracker GB map. If one Cloudflare map file doesn't answer, the other Cloudflare file is used.
- Not usable: Changing Places (all rights reserved), Royal Parks and Network Rail (no data to download; Network Rail stations are in TfL's file), Westminster (site refuses downloads), Barnet / Brent / Hounslow (lists from 2014–2022, too old).

## Later / parked
- [ ] Bank statement PDFs (NatWest first).
- [x] Subscriptions: built 13 Dec 2026 (see "Subscriptions" near the top).
- [ ] Make the repo private again (install the Claude GitHub App at the same time).
- [ ] Uber Driver API link.
- [ ] Shared bookings calendar for Matt and Marcin.
