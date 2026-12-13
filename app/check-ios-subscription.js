// Guard for the iPhone App Store subscription (Matt, 13 Dec 2026; copied from Taxi Knowledge).
// Runs after every app sync (`npm run sync:apps` does this) and in the tests.
//
// The iPhone app must sell the subscription through Apple, never Stripe. The apps open the live website, and the
// iPhone behaviour is switched on at run time by web/public/mobile-runtime.js plus the native AppleSubscription
// plugin. This script fails loudly if anything that makes that work has gone missing.
const fs = require("fs");
const path = require("path");

const app = __dirname;
const repo = path.join(app, "..");
const problems = [];
const read = (base, file) => {
  const full = path.join(base, file);
  if (!fs.existsSync(full)) { problems.push(`Missing file: ${path.relative(repo, full)}`); return ""; }
  return fs.readFileSync(full, "utf8");
};
const expect = (ok, message) => { if (!ok) problems.push(message); };

// 1. Native iPhone side: the Apple subscription plugin, its product ID and the view controller that loads it.
const plugins = read(app, "ios/App/App/NativePlugins.swift");
expect(/registerPluginInstance\(AppleSubscriptionPlugin\(\)\)/.test(plugins), "NativePlugins.swift no longer registers AppleSubscriptionPlugin.");
expect(/jsName = "AppleSubscription"/.test(plugins), "NativePlugins.swift: AppleSubscription plugin JS name changed.");
expect(/"signedTransaction": result\.jwsRepresentation/.test(plugins), "NativePlugins.swift no longer sends Apple's signed transaction.");
expect(/rootViewController = CabBooksBridgeViewController\(\)/.test(read(app, "ios/App/App/SceneDelegate.swift")), "SceneDelegate.swift no longer starts CabBooksBridgeViewController (the Apple plugin wouldn't load).");
expect(/NativePlugins\.swift in Sources/.test(read(app, "ios/App/App.xcodeproj/project.pbxproj")), "NativePlugins.swift is not in the Xcode project.");
expect(/<key>CabBooksSubscriptionProductID<\/key>\s*<string>[^<\s]+<\/string>/.test(read(app, "ios/App/App/Info.plist")), "Info.plist is missing CabBooksSubscriptionProductID (the App Store product).");

// 2. The server checks Apple's signed transactions against Apple's own root certificate.
const lib = read(repo, "netlify/lib/billing.mjs");
expect(/APPLE_ROOT_CA_G3_SHA256 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179'/.test(lib), "netlify/lib/billing.mjs lost the pinned Apple Root CA - G3 certificate.");
expect(/verifyAppleJWS\(signed\)/.test(read(repo, "netlify/functions/billing.mjs")), "netlify/functions/billing.mjs no longer checks Apple's signed transactions.");

// 3. The shared runtime that switches the iPhone to the App Store.
const runtime = read(repo, "web/public/mobile-runtime.js");
for (const [re, what] of [
  [/var isCabBooksNativeIOS = platform === 'ios'/, "iPhone detection"],
  [/window\.Capacitor\.Plugins\.AppleSubscription/, "use of the AppleSubscription plugin"],
  [/isCabBooksNativeIOS && \/\^https\?:\\\/\\\/\(\[\^\/\]\*\\\.\)\?stripe\\\.com\/i\.test\(url\)/, "blocking Stripe pages on iPhone"],
  [/stripe\\\.com\$\/i\.test/, "blocking Stripe links on iPhone"],
]) expect(re.test(runtime), `web/public/mobile-runtime.js lost its ${what}.`);
for (const copy of ["www/mobile-runtime.js", "ios/App/App/public/mobile-runtime.js", "android/app/src/main/assets/public/mobile-runtime.js"]) {
  const full = path.join(app, copy);
  if (copy === "www/mobile-runtime.js" || fs.existsSync(full))
    expect(fs.existsSync(full) && fs.readFileSync(full, "utf8") === runtime, `app/${copy} is missing or differs from web/public/mobile-runtime.js (copy it over).`);
}

// 4. The app itself: App Store buttons, and the iPhone never offered Stripe.
const build = read(repo, "src/build_web.py");
expect(/Subscribe with App Store/.test(build) && /Restore Purchases/.test(build), "src/build_web.py lost \"Subscribe with App Store\" or \"Restore Purchases\".");
expect(/if\(cbIOS\(\)\)\{ BILL\.err=/.test(build), "src/build_web.py: billStripe() no longer refuses Stripe on iPhone.");
for (const name of fs.readdirSync(path.join(repo, "web/public")).filter(n => n.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(repo, "web/public", name), "utf8");
  const head = html.split(/<\/head>/i)[0];
  const at = head.indexOf('<script src="/mobile-runtime.js"></script>');
  expect(at !== -1, `web/public/${name} does not load mobile-runtime.js.`);
  const other = head.search(/<script\b(?![^>]*mobile-runtime\.js)[^>]*\bsrc=/i);
  expect(at === -1 || other === -1 || at < other, `web/public/${name} loads other scripts before mobile-runtime.js.`);
  expect(!/https?:\/\/(?:checkout|buy|billing)\.stripe\.com/i.test(html), `web/public/${name} links straight to Stripe, which the iPhone app can't block.`);
}

// 5. The apps open the live website.
const cfg = JSON.parse(read(app, "capacitor.config.json") || "{}");
expect(cfg.server && cfg.server.url === "https://cabbooks.allblacktaxis.co.uk", "capacitor.config.json: server.url must be https://cabbooks.allblacktaxis.co.uk.");

if (problems.length) {
  console.error("\niOS subscription check FAILED. Do not ship the iPhone app until this is fixed:\n");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("");
  process.exit(1);
}
console.log("iOS subscription check passed.");
