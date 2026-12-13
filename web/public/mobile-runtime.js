// Cab Books – loaded first on every page (Matt, 13 Dec 2026; copied from Taxi Knowledge's mobile-runtime.js).
// On the website it does nothing. Inside the Cab Books phone apps (Capacitor) it sets window.cbNative:
//   iPhone:  subscriptions go through Apple (the AppleSubscription plugin in ios/App/App/NativePlugins.swift).
//            Stripe is never shown or opened there (Apple's rules): links to stripe.com are blocked.
//   Android: subscriptions go through Stripe, opened in the in-app browser; Stripe sends the driver back with
//            cabbooks://account?billing=… (MainActivity passes it on as a "nativeAppUrlOpen" event).
// The app itself (index.html) asks the server: netlify/functions/billing.mjs.
// check-ios-subscription.js makes sure this file keeps doing that. Don't remove the iPhone parts.
(function () {
  var cap = window.Capacitor;
  var platform = cap && cap.getPlatform ? cap.getPlatform() : 'web';
  var isCabBooksNativeIOS = platform === 'ios';
  var isCabBooksNativeAndroid = platform === 'android';
  if (!isCabBooksNativeIOS && !isCabBooksNativeAndroid) return;
  document.documentElement.classList.add('native-app', 'native-' + platform);
  var plugins = cap.Plugins || {};

  function openExternal(url) {
    if (isCabBooksNativeIOS && /^https?:\/\/([^/]*\.)?stripe\.com/i.test(url)) { showIOSPurchaseUnavailable(); return Promise.resolve(); }
    var browser = plugins.Browser;
    if (browser && browser.open) return browser.open({ url: url });
    window.location.href = url;
    return Promise.resolve();
  }
  function closeBrowser() {
    var browser = plugins.Browser;
    if (browser && browser.close) browser.close().catch(function () {});
  }
  function showIOSPurchaseUnavailable() {
    alert('On iPhone, subscribe with the App Store: Account settings → Membership & billing.');
  }

  // cabbooks://account?billing=checkout_success  →  back into the app with the message
  function handleAppUrlOpen(value) {
    var url; try { url = new URL(value || ''); } catch (e) { return; }
    if (url.protocol !== 'cabbooks:') return;
    closeBrowser();
    var notice = url.searchParams.get('billing');
    window.location.href = '/' + (notice ? '?billing=' + encodeURIComponent(notice) : '');
  }
  window.addEventListener('nativeAppUrlOpen', function (e) { handleAppUrlOpen(e.detail && e.detail.url); });

  // iPhone: never let a Stripe page open.
  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a || !isCabBooksNativeIOS) return;
    var external = a.matches('[data-external-purchase]');
    try { external = external || /(^|\.)stripe\.com$/i.test(new URL(a.href, location.href).hostname); } catch (e) {}
    if (external) { ev.preventDefault(); ev.stopImmediatePropagation(); showIOSPurchaseUnavailable(); }
  }, true);

  // iPhone: the App Store subscription. Each call gives what the server needs: signedTransaction (Apple's
  // signed proof of purchase) and transactionId; the app sends them to billing.mjs, then calls finish().
  var appleSubscription = isCabBooksNativeIOS ? window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppleSubscription : null;
  var apple = null, pendingApple = [];
  if (appleSubscription) {
    apple = {
      available: true,
      product: function () { return appleSubscription.getProduct(); },
      purchase: function () { return appleSubscription.purchase(); },
      restore: function () { return appleSubscription.restore(); },
      entitlement: function () { return appleSubscription.checkEntitlement(); },
      finish: function (transactionId) { return appleSubscription.finish({ transactionId: String(transactionId || '') }).catch(function () {}); },
      manage: function () { return appleSubscription.manage(); }
    };
    // Renewals and purchases finished outside the app (e.g. Ask to Buy): handed to the app as they arrive.
    appleSubscription.addListener('transactionUpdated', function (result) {
      pendingApple.push(result);
      window.dispatchEvent(new CustomEvent('cbAppleTransaction', { detail: result }));
    });
  }

  window.cbNative = {
    platform: platform,
    ios: isCabBooksNativeIOS,
    android: isCabBooksNativeAndroid,
    openExternal: openExternal,
    closeBrowser: closeBrowser,
    apple: apple,
    takeAppleUpdates: function () { var p = pendingApple; pendingApple = []; return p; }
  };
})();
