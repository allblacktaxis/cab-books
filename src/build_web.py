#!/usr/bin/env python3
"""Turn the Claude-hosted Cab Books page into the standalone website version.

Input : index.html            (Cab Books page, with per-driver + mode logic)
Output: web/public/index.html (Firebase sign-in, Firestore per driver, normal downloads)
        web/public/icon-*.png  (home-screen icons from the app logo)
        web/public/offline-map/ (fare calculator map style, fonts, MapLibre + PMTiles,
                                 unpacked from map_assets_part*.txt when they sit beside this script)
The fare calculator also needs web/public/cab-config.js (Geoapify key), kept beside firebase-config.js.
"""
import base64, glob, io, re, os, sys, tarfile

SRC = sys.argv[1] if len(sys.argv) > 1 else 'index.html'
OUT = 'web/public'
os.makedirs(OUT, exist_ok=True)
s = open(SRC, encoding='utf-8').read()


def rep(a, b, count=1):
    global s
    n = s.count(a)
    if n != count:
        raise SystemExit(f'anchor found {n} times (expected {count}): {a[:80]!r}')
    s = s.replace(a, b)


# ---------------------------------------------------------------- head
head_end = s.index('</style>', s.index('<style>\n/* Layout')) + len('</style>')
body_start = s.index('<div class="wrap">')
app_style = s[s.index('<style>\n/* Layout'):head_end]
FB = 'https://www.gstatic.com/firebasejs/10.12.2/'
new_head = (
    '<!doctype html>\n<html lang="en-GB">\n<head>\n'
    '<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
    '<title>Cab Books</title>\n'
    '<meta name="description" content="Income, expenses and VAT tracking for London taxi drivers.">\n'
    '<meta name="theme-color" content="#000000">\n'
    '<meta name="apple-mobile-web-app-capable" content="yes">\n'
    '<meta name="apple-mobile-web-app-status-bar-style" content="black">\n'
    '<meta name="apple-mobile-web-app-title" content="Cab Books">\n'
    '<link rel="manifest" href="/manifest.webmanifest">\n'
    '<link rel="icon" type="image/png" href="/icon-192.png">\n'
    '<link rel="apple-touch-icon" href="/icon-180.png">\n'
    '<style>:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'
    'html{scroll-padding-top:env(safe-area-inset-top,0px);background:#000}body{margin:0;padding:0}img{max-width:100%}'
    '[hidden]:not([hidden=until-found i]){display:none!important}</style>\n'
    # Phone apps: iPhone pays through Apple, Android through Stripe. Must load before every other script (check-ios-subscription.js).
    '<script src="/mobile-runtime.js"></script>\n'
    '<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>\n'
    f'<script src="{FB}firebase-app-compat.js"></script>\n'
    f'<script src="{FB}firebase-auth-compat.js"></script>\n'
    f'<script src="{FB}firebase-firestore-compat.js"></script>\n'
    '<script src="/firebase-config.js"></script>\n'
    '<script src="/cab-config.js"></script>\n'
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap">\n'
    + app_style + '\n</head>\n<body>\n'
)
s = new_head + s[body_start:]
rep('</script>\n\n</body></html>', '</script>\n</body>\n</html>\n')

# ---------------------------------------------------------------- login screen
LOGIN_CSS = """
#signin{position:fixed;inset:0;z-index:60;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:24px 16px;overflow:auto}
#signin .box{width:min(100%,400px);display:flex;flex-direction:column;gap:14px}
#signin .lg{display:flex;align-items:center;gap:12px;margin-bottom:6px}
#signin .lg img{width:56px;height:56px;border-radius:14px}
#signin .lg b{display:block;font-size:22px}
#signin .lg span{display:block;font-size:13px;color:var(--muted)}
#signin input[type=email],#signin input[type=password],#signin input[type=text]{width:100%;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px;min-height:48px;font-size:16px;color:var(--ink)}
#signin .err{color:var(--bad);font-size:13px;min-height:18px;margin:0}
#signin .alt{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
#signin .alt button{background:none;border:0;color:var(--accent);font:inherit;font-size:14px;cursor:pointer;padding:8px 0;min-height:40px}
#signin .fine{font-size:12px;color:var(--muted);margin:0}
#signin .fine a{color:var(--muted)}
#pw-box .price{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px;font-size:14px;line-height:1.5}
#pw-box .price b{display:block;font-size:16px}
#si-price,#wl-price{background:var(--surface);border:2px solid var(--accent);border-radius:12px;padding:12px;font-size:14px;line-height:1.5}
#wl-price{margin:10px 0}
#si-price b,#wl-price b{display:block;font-size:19px;line-height:1.3;margin-bottom:4px}
#trial-banner{position:sticky;top:0;z-index:40;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0;border-radius:0;padding:8px 16px;font-size:14px}
.billrow{display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:3px 0}
.billrow b{font-weight:600}
.acct{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.acct .em{font-size:14px;word-break:break-all}
"""
rep('#set-body{display:flex;flex-direction:column;gap:14px}\n',
    '#set-body{display:flex;flex-direction:column;gap:14px}\n' + LOGIN_CSS)

LOGIN_HTML = """<div id="signin" hidden role="dialog" aria-modal="true" aria-labelledby="si-t">
  <form class="box" id="si-form" novalidate>
    <div class="lg"><img id="si-logo" alt="" width="56" height="56"><div><b id="si-t">Cab Books</b><span>Income, expenses and VAT for taxi drivers</span></div></div>
    <p class="privnote">Each driver's books are private. Only you can see what you put in.</p>
    <div id="si-price" hidden></div>
    <div class="field" style="margin:0"><label for="si-email">Email</label><input type="email" id="si-email" autocomplete="email" required></div>
    <div class="field" style="margin:0"><label for="si-pass">Password</label><input type="password" id="si-pass" autocomplete="current-password" minlength="8" required></div>
    <p class="err" id="si-err" role="alert"></p>
    <button class="btn" type="submit" id="si-go">Sign in</button>
    <p class="fine">You can be signed in on one phone or computer at a time. Signing in here signs you out everywhere else.</p>
    <div class="alt"><button type="button" id="si-switch">New here? Create an account</button><button type="button" id="si-forgot">Forgot password?</button></div>
    <p class="fine">New to Cab Books? <a href="/help.html" style="color:var(--accent)">Read the getting-started guide</a>.</p>
    <p class="fine">By using Cab Books you agree to how we look after your data: <a href="/privacy.html">privacy notice</a>.</p>
  </form>
  <div class="box" id="vf-box" hidden>
    <div class="lg"><div><b>Confirm your email</b><span>One last step before your books open</span></div></div>
    <p style="margin:0">We've sent an email to <b id="vf-em"></b>. Open it and tap the link to confirm this is your address. Check junk or spam if it isn't there in a minute.</p>
    <p class="err" id="vf-err" role="alert"></p>
    <button class="btn" type="button" id="vf-done">I've tapped the link</button>
    <div class="alt"><button type="button" id="vf-again">Send the email again</button><button type="button" id="vf-out">Use a different email</button></div>
  </div>
  <div class="box" id="pw-box" hidden role="alert"></div>
</div>
"""
rep('<div class="toast" id="toast" hidden></div>', LOGIN_HTML + '<div class="toast" id="toast" hidden></div>')

# ---------------------------------------------------------------- downloads: normal browser save
rep("(window.claude&&window.claude.use?window.claude.use('downloads'):Promise.resolve(null))",
    "Promise.resolve(WEBDL)")

# ---------------------------------------------------------------- wording
rep("Your numbers are saved to your Claude account. Open this page while signed in.", "Sign in to Cab Books to see your own figures.")
rep("Add a job on the Today tab, import a statement, or ask Claude in your chat to load your monthly figures.",
    "Add a job on the Today tab or import a statement to get started.")
rep("Claude goes through these next time you work on the app.", "We read these and use them to improve the app.")
rep("Your numbers are saved to your Claude account.</div>", "Sign in to Cab Books to see your figures.</div>")
rep("Receipts are saved to your Claude account.</div>", "Sign in to Cab Books to keep receipts.</div>")

# ---------------------------------------------------------------- per-driver: no owner special case on the web
rep("S.mode=md||(S.isOwner?'full':null);", "S.mode=md||null;")
rep("var needWelcome=!S.isOwner&&S.loaded.settings&&!S.mode;", "var needWelcome=S.loaded.settings&&!S.mode;")
# 7 Dec 2026: the separate Account button is gone – one 'Account settings' button (Account details is the first group in Settings).

# ---------------------------------------------------------------- boot: Firebase instead of Claude
b0 = s.index("  /* ---------- who is using the app: private books per person ----------")
b1 = s.index("  } else { $('sync').textContent='Open in Claude to save'; }") + len("  } else { $('sync').textContent='Open in Claude to save'; }")
BOOT = r"""  /* ---------- website plumbing: Firebase sign-in + each driver's private books ----------
     Every driver's records live under users/<their uid>/<collection>/<id>.
     The security rules (firestore.rules) let a signed-in driver read and write
     only their own users/<uid> branch. Suggestions are one shared box. */
  var SHARED_COLS={suggestions:1};
  var WEBDL={save:function(o){
    try{
      var blob=o.data instanceof Blob?o.data:new Blob([o.data],{type:o.type||'application/pdf'});
      var url=URL.createObjectURL(blob), a=document.createElement('a');
      a.href=url; a.download=o.filename||'download'; document.body.appendChild(a); a.click();
      setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); },4000);
      return Promise.resolve();
    }catch(e){ return Promise.reject(e); }
  }};
  function driverDb(fs,uid){
    var home=fs.collection('users').doc(uid);
    return { collection:function(n){ return SHARED_COLS[n]?fs.collection(n):home.collection(n); } };
  }
  var unsubs=[];
  function stopAll(){ unsubs.forEach(function(f){ try{f()}catch(e){} }); unsubs=[]; SYNCW={}; GONE={}; }
  /* ---------- Fewer database reads (Marcin, 13 Dec 2026) ----------
     Firebase counts every record it sends. Before, each time Cab Books opened after a break of 30 minutes or more,
     Firebase sent the driver's whole books again (thousands of records) and the free plan's 50,000 reads a day ran out.
     Now the phone or computer keeps its copy (Firestore's offline store) and only asks for what has changed:
       - every save stamps the record with _u, the time (by the server's clock, see S.clockSkew);
       - every delete leaves a small note, gone/<collection>~<id>, so the driver's other phones and computers drop it too;
       - on opening, the app shows its own copy straight away and asks only for records stamped since it last looked
         (less SYNC_MARGIN, in case a phone's clock is a little out), plus new delete notes;
       - the first time on each phone or computer, once a week, or if its copy looks incomplete, it reads everything once.
     The rest of the app never sees _u: data() leaves it out. Records saved before this change have no stamp: they come from
     the copy, and from the weekly full read. Server functions that write into a driver's books stamp _u too (admin.mjs). */
  var SYNC_SKIP={meta:1,gone:1,push:1}, SYNC_MARGIN=2*3600e3, SYNC_FULL_EVERY=7*864e5, SYNCW={}, GONE={};
  S.clockSkew=0;
  function cbNow(){ return Date.now()+(S.clockSkew||0); }
  function cbTracked(ref){ var p=String(ref&&ref.path||'').split('/'); return p.length===4&&p[0]==='users'&&!SYNC_SKIP[p[2]]?p:null; }
  function cbStamp(d){ var v=d&&d.get?d.get('_u'):0; return +v||0; }
  function cbPatchFirestore(){
    var F=firebase.firestore, DR=F.DocumentReference&&F.DocumentReference.prototype, CR=F.CollectionReference&&F.CollectionReference.prototype, WB=F.WriteBatch&&F.WriteBatch.prototype;
    if(!DR||!WB||DR._cbSync) return; DR._cbSync=1;
    function stamp(d){ return d&&typeof d==='object'&&!Array.isArray(d)?Object.assign({},d,{_u:cbNow()}):d; }
    function goneRef(r,p){ return r.firestore.collection('users').doc(p[1]).collection('gone').doc(p[2]+'~'+p[3]); }
    var set=DR.set, upd=DR.update, del=DR['delete'], bset=WB.set, bupd=WB.update, bdel=WB['delete'], add=CR&&CR.add;
    DR.set=function(d,o){ return cbTracked(this)?set.call(this,stamp(d),o||{}):set.apply(this,arguments); };
    DR.update=function(d){ return cbTracked(this)&&arguments.length===1?upd.call(this,stamp(d)):upd.apply(this,arguments); };
    DR['delete']=function(){ var p=cbTracked(this); if(!p) return del.apply(this,arguments);
      var b=this.firestore.batch(); bdel.call(b,this); bset.call(b,goneRef(this,p),{c:p[2],i:p[3],_u:cbNow()}); return b.commit(); };
    WB.set=function(r,d,o){ return cbTracked(r)?bset.call(this,r,stamp(d),o||{}):bset.apply(this,arguments); };
    WB.update=function(r,d){ return cbTracked(r)&&arguments.length===2?bupd.call(this,r,stamp(d)):bupd.apply(this,arguments); };
    WB['delete']=function(r){ var p=cbTracked(r); bdel.call(this,r); if(p) bset.call(this,goneRef(r,p),{c:p[2],i:p[3],_u:cbNow()}); return this; };
    if(add) CR.add=function(d){ var p=String(this.path||'').split('/'); return p.length===3&&p[0]==='users'&&!SYNC_SKIP[p[2]]?add.call(this,stamp(d)):add.apply(this,arguments); };
    [F.DocumentSnapshot,F.QueryDocumentSnapshot].forEach(function(C){ var P=C&&C.prototype; if(!P||!P.data||Object.prototype.hasOwnProperty.call(P,'_cbData')) return;
      var dt=P.data; P._cbData=dt; P.data=function(){ var o=dt.apply(this,arguments); if(o&&typeof o==='object'&&'_u' in o) delete o._u; return o; }; });
  }
  function cbMeta(){ var m=null; try{ m=JSON.parse(lsGet('cb-sync-'+S.uid)||'null'); }catch(e){} return m&&m.c?m:{c:{}}; }
  function cbMark(name,n,full){ var m=cbMeta(), o=m.c[name]||{}; m.c[name]={at:cbNow(),n:n,full:full?cbNow():(o.full||0)}; lsSet('cb-sync-'+S.uid,JSON.stringify(m)); }
  /* Delete notes from the driver's other phones and computers */
  function cbGoneWatch(db,since){
    if(SYNCW._gone) return; SYNCW._gone=1; var uid=S.uid;
    unsubs.push(db.collection('gone').where('_u','>',since).onSnapshot({includeMetadataChanges:true},function(snap){
      snap.docChanges().forEach(function(x){ if(x.type==='removed') return; var g=x.doc.data()||{}, k=g.c+'~'+g.i, at=cbStamp(x.doc)||cbNow(); if((GONE[k]||0)>=at) return; GONE[k]=at;
        var w=SYNCW[g.c]; if(w&&w.map[g.i]) w.drop(g.i); });
      if(!snap.metadata.fromCache&&S.uid===uid){ var m=cbMeta(); m.goneAt=cbNow(); lsSet('cb-sync-'+uid,JSON.stringify(m)); }
    },function(){}));
  }
  function cbWatch(db,name,onNext,onErr){
    var ref=db.collection(name), uid=S.uid, stop=false, un=null;
    if(SHARED_COLS[name]||!S.fs||!uid||!(firebase.firestore.DocumentReference||{}).prototype||!firebase.firestore.DocumentReference.prototype._cbSync) return ref.onSnapshot(onNext,onErr);
    var M=cbMeta(), c=M.c[name], now=cbNow();
    function full(){ var first=true;
      un=ref.onSnapshot({includeMetadataChanges:true},function(snap){
        if(first||snap.docChanges().length){ first=false; onNext(snap); }
        if(!snap.metadata.fromCache&&S.uid===uid) cbMark(name,snap.size,true);
      },onErr); }
    function delta(){
      ref.get({source:'cache'}).then(function(cs){
        if(stop) return;
        if(cs.size<c.n){ full(); return; }   /* the copy on this device looks incomplete (cleared by the phone?): read everything */
        var map={}; cs.docs.forEach(function(d){ map[d.id]=d; });
        function live(d){ var g=GONE[name+'~'+d.id]; return !(g&&g>=cbStamp(d)); }
        function emit(){ var L=Object.keys(map).map(function(k){ return map[k]; }).filter(live); onNext({docs:L,size:L.length,empty:!L.length}); return L.length; }
        SYNCW[name]={map:map,drop:function(id){ /* deleted elsewhere: ask Firebase for that one record, which also clears it from this device's copy */
          ref.doc(id).get().then(function(d){ if(d.exists&&live(d)) map[id]=d; else delete map[id]; emit(); }).catch(function(){ emit(); }); }};
        emit();
        un=ref.where('_u','>',c.at-SYNC_MARGIN).onSnapshot({includeMetadataChanges:true},function(snap){
          var ch=snap.docChanges(); ch.forEach(function(x){ if(x.type==='removed') delete map[x.doc.id]; else map[x.doc.id]=x.doc; });
          var n=ch.length?emit():Object.keys(map).length;
          if(!snap.metadata.fromCache&&S.uid===uid) cbMark(name,n,false);
        },function(e){ if(stop) return; if(un) try{un()}catch(x){} full(); });
        cbGoneWatch(db,Math.min(M.goneAt||c.at,c.at)-SYNC_MARGIN);
      }).catch(function(){ if(!stop) full(); });
    }
    if(!c||!c.at||!c.full||now-c.full>SYNC_FULL_EVERY||now<c.at-SYNC_MARGIN) full(); else delta();
    return function(){ stop=true; if(un) try{un()}catch(e){} };
  }
  function resetState(){
    stopAll();
    S.db=null; S.mode=null; S.loaded={}; S.months={}; S.plans={}; S.entries=[]; S.entriesRaw=[]; S.events={}; S.rules={}; S.closes={}; S.hist={};
    S.bills={}; S.ownBills={}; if(typeof shReset==='function') shReset(); S.receipts={}; S.sugg={}; S.bankRules={}; S.biz={}; S.shown=null; S.settings=Object.assign({},DEF); S.drivers=['Me'];
  }
  /* ---------- One device at a time (Matt, 21 Dec 2026; admins too) ----------
     An account can be open on only one phone or computer at once. Each device has its own id (cb-dev, the same id phone alerts use).
     Signing in writes users/<uid>/meta/device {id, at, kind}: the newest sign-in wins. Every open copy of the app listens to that one
     record. There is no polling: Firebase sends it only when it changes, so it costs one read on opening and one per new sign-in.
     When it names another device, this one first uploads any changes not yet saved to Firebase, removes its phone alerts, then signs out.
     The new device removes the other devices' phone alerts (a phone left in a drawer stops getting them) and, if it had alerts on
     before it was signed out, puts its own back. Devices already signed in when this went live: the first one opened claims the account.
     Only acts on what Firebase itself says (not this device's own copy), so a phone with no signal carries on until it is back online. */
  var DEV={out:false,msg:''};
  function devWait(p,ms){ return Promise.race([Promise.resolve(p),new Promise(function(r){ setTimeout(r,ms); })]).catch(function(){}); }
  function devPushBack(){
    var P=S.push; if(!P||!P.reg||lsGet('cb-push')!=='1'||!S.db) return;
    var db=S.db;
    P.reg.pushManager.getSubscription().then(function(sub){ if(!sub||S.db!==db) return;
      var ref=db.collection('push').doc(pushDev());
      return ref.get().then(function(d){ if(!d.exists||!d.get('sub')) return ref.set({sub:JSON.stringify(sub),rules:alRules(),remind:remRules(),sent:{},device:navigator.userAgent.slice(0,120),ts:Date.now()},{merge:true}); });
    }).catch(function(){});
  }
  function devClaim(db){
    var me=pushDev();
    return db.collection('meta').doc('device').set({id:me,at:cbNow(),kind:typeof admDevice==='function'?admDevice():''})
      .then(function(){ return db.collection('push').get(); })
      .then(function(sn){ sn.docs.forEach(function(d){ if(d.id!==me) d.ref.delete().catch(function(){}); }); devPushBack(); setTimeout(devPushBack,5000); })
      .catch(function(){});
  }
  function devOut(db,v){
    DEV.out=true; var uid=S.uid, fs=S.fs;
    devWait(fs&&fs.waitForPendingWrites?fs.waitForPendingWrites():null,20000)
      .then(function(){ return devWait(db.collection('push').doc(pushDev()).delete(),5000); })
      .then(function(){ if(S.uid!==uid||!S.auth) return;
        DEV.msg='You were signed out because your account was signed in on another device'+(v.kind&&v.kind!=='Other'?' ('+v.kind+')':'')+'. You can use Cab Books on one phone or computer at a time.';
        return S.auth.signOut(); });
  }
  function devStart(db,fresh){
    var me=pushDev(), uid=S.uid, claimed=!!fresh; DEV.out=false;
    if(fresh) devClaim(db);
    unsubs.push(db.collection('meta').doc('device').onSnapshot({includeMetadataChanges:true},function(d){
      if(S.uid!==uid||DEV.out||d.metadata.fromCache||d.metadata.hasPendingWrites) return;
      var v=d.exists?d.data():null;
      if(!v||!v.id){ if(!claimed){ claimed=true; devClaim(db); } return; }
      if(v.id!==me) devOut(db,v);
    },function(){}));
  }
  /* sign-in screen */
  var SI={mode:'in'};
  function siMode(m){
    SI.mode=m; $('si-err').textContent='';
    $('si-go').textContent=m==='up'?'Create account':'Sign in';
    $('si-switch').textContent=m==='up'?'Already have an account? Sign in':'New here? Create an account';
    $('si-pass').setAttribute('autocomplete',m==='up'?'new-password':'current-password');
    $('si-price').hidden=m!=='up'; if(m==='up') offerLoad();
  }
  function siMsg(e){
    var c=(e&&e.code)||'';
    if(c==='auth/invalid-email') return 'That email address doesn\'t look right.';
    if(c==='auth/missing-password'||c==='auth/weak-password') return 'Use a password of at least 8 characters.';
    if(c==='auth/email-already-in-use') return 'There is already an account for this email. Sign in instead.';
    if(c==='auth/invalid-credential'||c==='auth/wrong-password'||c==='auth/user-not-found'||c==='auth/invalid-login-credentials') return 'Email or password not recognised.';
    if(c==='auth/too-many-requests') return 'Too many tries. Wait a few minutes, or reset your password.';
    if(c==='auth/network-request-failed') return 'No connection. Check your signal and try again.';
    return 'Something went wrong. Please try again.';
  }
  function wireSignin(auth){
    var lg=$('si-logo'); if(lg&&typeof LOGO160==='string') lg.src=LOGO160;
    $('si-switch').addEventListener('click',function(){ siMode(SI.mode==='up'?'in':'up'); });
    $('si-forgot').addEventListener('click',function(){
      var em=$('si-email').value.trim(); if(!em){ $('si-err').textContent='Type your email above first, then tap Forgot password.'; return; }
      auth.sendPasswordResetEmail(em).then(function(){ $('si-err').textContent=''; toast('If there is an account for '+em+', a reset link is on its way.'); })
        .catch(function(e){ $('si-err').textContent=siMsg(e); });
    });
    $('si-form').addEventListener('submit',function(ev){
      ev.preventDefault();
      var em=$('si-email').value.trim(), pw=$('si-pass').value, go=$('si-go');
      if(SI.mode==='up'&&pw.length<8){ $('si-err').textContent='Use a password of at least 8 characters.'; return; }
      go.disabled=true; $('si-err').textContent=''; SI.fresh=true;
      var p=SI.mode==='up'?auth.createUserWithEmailAndPassword(em,pw):auth.signInWithEmailAndPassword(em,pw);
      p.then(function(c){ if(SI.mode==='up'&&c&&c.user&&c.user.sendEmailVerification) c.user.sendEmailVerification().catch(function(){}); $('si-pass').value=''; })
       .catch(function(e){ SI.fresh=false; $('si-err').textContent=siMsg(e); })
       .then(function(){ go.disabled=false; });
    });
  }
  /* bring in a backup from the old (Claude) Cab Books */
  function importBackup(file){
    if(!file||!S.db||!S.fs) return;
    var rd=new FileReader();
    rd.onload=function(){
      var data; try{ data=JSON.parse(rd.result); }catch(e){ toast('That file is not a Cab Books backup.'); return; }
      var cols=data&&data.collections; if(!cols||typeof cols!=='object'){ toast('That file is not a Cab Books backup.'); return; }
      var ops=[]; Object.keys(cols).forEach(function(c){ if(SHARED_COLS[c]||!/^[A-Za-z0-9_-]+$/.test(c)) return; var docs=cols[c]||{};
        Object.keys(docs).forEach(function(id){ if(id&&docs[id]&&typeof docs[id]==='object') ops.push([c,id,docs[id]]); }); });
      if(!ops.length){ toast('Nothing to bring in from that file.'); return; }
      var fresh=!!($('acct-rep')&&$('acct-rep').checked);
      if(!confirm(fresh?'Start fresh: everything already here (jobs, expenses, receipts, months, settings) is cleared, then '+ops.length+' records are brought in from the backup. Carry on?':'Bring in '+ops.length+' records from the backup? Records with the same number already here will be replaced.')) return;
      var i=0, done=0, home=S.fs.collection('users').doc(S.uid);
      function clearAll(){
        var cs=Object.keys(cols).filter(function(c){ return !SHARED_COLS[c]&&/^[A-Za-z0-9_-]+$/.test(c); });
        toast('Clearing what was here…');
        return Promise.all(cs.map(function(c){ return home.collection(c).get(); })).then(function(snaps){
          var refs=[]; snaps.forEach(function(sn){ sn.docs.forEach(function(d){ refs.push(d.ref); }); });
          var k=0;
          return (function del(){ if(k>=refs.length) return Promise.resolve(); var b=S.fs.batch(), n=0; while(k<refs.length&&n<200){ b.delete(refs[k++]); n++; } return b.commit().then(del); })();
        });
      }
      (fresh?clearAll():Promise.resolve()).then(function(){ next(); }).catch(function(e){ toast('Could not clear: '+((e&&e.message)||'try again')); });
      function next(){
        if(i>=ops.length){ toast('Brought in '+done+' records.'); return; }
        var b=S.fs.batch(), n=0, sz=0;
        /* receipt photos are large: keep each write well under Firestore's 10 MB request limit */
        while(i<ops.length&&n<400&&sz<6000000){ var o=ops[i++]; sz+=JSON.stringify(o[2]).length; b.set(home.collection(o[0]).doc(String(o[1])),o[2]); n++; }
        toast('Bringing in '+Math.min(i,ops.length)+' of '+ops.length+'…');
        b.commit().then(function(){ done+=n; next(); }).catch(function(e){ toast('Stopped after '+done+' records: '+((e&&e.message)||'try again')); });
      }
    };
    rd.readAsText(file);
  }
  document.addEventListener('click',function(ev){ if(ev.target&&ev.target.id==='acct-out'&&S.auth){ S.auth.signOut(); $('setovl').hidden=true; } });
  /* ---------- Your account: email, password, sign out, copy of my data, delete ---------- */
  var ACCT_ALL=['settings','months','plans','events','bankrules','rules','closes','history','bills','receipts','entries','rphotos','rphotoimg','stmts','tosort','push','meta']; /* every collection a driver has: delete must leave nothing (UK GDPR) */
  var ACCT_COPY=['settings','months','plans','events','bankrules','rules','closes','history','bills','receipts','entries','rphotos','rphotoimg','stmts','tosort'];
  S.acctOpen=S.acctOpen||{};
  function acctSec(id,title,body){ return '<details class="rulex" data-acct="'+id+'"'+(S.acctOpen[id]?' open':'')+'><summary>'+title+'</summary><div style="padding:0 0 12px">'+body+'</div></details>'; }
  function acctField(id,label,type,ac){ return '<div class="field" style="margin:0 0 8px"><label for="'+id+'">'+label+'</label><input type="'+type+'" id="'+id+'" autocomplete="'+ac+'"'+(type==='email'?' inputmode="email" autocapitalize="off"':'')+'></div>'; }
  function renderAccountCard(){
    var u=S.authUser; if(!u) return '';
    var ver=!!u.emailVerified;
    return '<div class="card" id="acct-card"><h2>Your account</h2>'
      +'<div class="acct"><span class="em">'+esc(u.email||'')+' '+(ver?'<span class="badge rec">confirmed</span>':'<span class="badge ind">not confirmed yet</span>')+'</span>'
      +'<button class="btn ghost small" type="button" id="acct-out">Sign out</button></div>'
      +(ver?'':'<p class="help" style="margin:8px 0 0">We emailed you a link when you signed up. Tap it to confirm your email (check junk too). <button class="btn ghost small" type="button" id="acct-ver">Send the link again</button></p>')
      +'<div id="bill-box" style="margin:12px 0 6px">'+billHTML()+'</div>'
      +acctSec('pw','Change password',
          acctField('acct-pw-cur','Current password','password','current-password')
         +acctField('acct-pw-new','New password (at least 8 characters)','password','new-password')
         +acctField('acct-pw-new2','New password again','password','new-password')
         +'<button class="btn" type="button" id="acct-pw-go">Change password</button>')
      +acctSec('em','Change email',
          '<p class="help" style="margin:0 0 8px">We send a link to the new address. Your sign-in email changes when you tap it.</p>'
         +acctField('acct-em-new','New email','email','email')
         +acctField('acct-em-cur','Current password','password','current-password')
         +'<button class="btn" type="button" id="acct-em-go">Send the link</button>')
      +acctSec('dl','Download a copy of my data',
          '<p class="help" style="margin:0 0 8px">Everything in your books (jobs, expenses, months, receipts, photos, settings) as one file. Keep it as a backup; it can be brought back in below.</p>'
         +'<button class="btn ghost" type="button" id="acct-dl">Download my data</button>')
      +acctSec('imp','Bring in data from a backup',
          '<p class="help" style="margin:0 0 8px">Choose a backup file (.json) from the old Cab Books or from Download my data. Records already here with the same number are replaced, nothing else is touched.</p>'
         +'<label style="display:flex;gap:8px;align-items:center;margin:0 0 8px;font-weight:400"><input type="checkbox" id="acct-rep"> Start fresh: clear what is already here first (use this on switch-over day)</label>'
         +'<input type="file" id="acct-imp" accept=".json,application/json">')
      +acctSec('del','Delete my account',
          billDelNote()+'<p class="warnbox" style="margin:0 0 8px"><b>All of your data will be deleted 7 days after you confirm</b>: your account and all your books (jobs, expenses, receipts, photos and settings). Until then you can sign back in and keep your account. After 7 days it cannot be undone.</p><p class="help" style="margin:0 0 8px">Download a copy of your data first if you might need it (HMRC expects records to be kept for 5 years after the tax return deadline).</p>'
         +acctField('acct-del-word','Type DELETE to confirm','text','off')
         +acctField('acct-del-pw','Your password','password','current-password')
         +'<button class="btn ghost" type="button" id="acct-del-go" style="color:var(--bad,#E5484D);border-color:var(--bad,#E5484D)!important">Delete my account and data in 7 days</button>')
      +'<p class="help" style="margin:12px 0 0"><a href="/help.html" style="color:var(--accent)">Getting-started guide</a> &middot; <a href="/privacy.html" style="color:var(--accent)">Privacy notice</a></p></div>';
  }
  function acctMsg(e){
    var c=(e&&e.code)||'';
    if(c==='auth/wrong-password'||c==='auth/invalid-credential'||c==='auth/invalid-login-credentials') return 'That password isn’t right.';
    if(c==='auth/email-already-in-use') return 'There is already a Cab Books account with that email.';
    if(c==='auth/requires-recent-login') return 'For safety, sign out and back in, then try again.';
    return siMsg(e);
  }
  function acctReauth(pw){
    var u=S.auth&&S.auth.currentUser; if(!u) return Promise.reject({code:'none'});
    return u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email,pw)).then(function(){ return u; });
  }
  function acctBusy(id,on,txt){ var b=$(id); if(!b) return; if(on){ b.dataset.t=b.textContent; b.textContent=txt||'Working…'; b.disabled=true; } else { b.textContent=b.dataset.t||b.textContent; b.disabled=false; } }
  function acctPassword(){
    var cur=$('acct-pw-cur').value, nw=$('acct-pw-new').value, nw2=$('acct-pw-new2').value;
    if(!cur){ toast('Type your current password.'); return; }
    if(nw.length<8){ toast('Use a new password of at least 8 characters.'); return; }
    if(nw!==nw2){ toast('The two new passwords don’t match.'); return; }
    acctBusy('acct-pw-go',true);
    acctReauth(cur).then(function(u){ return u.updatePassword(nw); })
      .then(function(){ ['acct-pw-cur','acct-pw-new','acct-pw-new2'].forEach(function(i){ if($(i)) $(i).value=''; }); S.acctOpen.pw=false; toast('Password changed.'); renderSettings(); })
      .catch(function(e){ toast(acctMsg(e)); }).then(function(){ acctBusy('acct-pw-go',false); });
  }
  function acctEmail(){
    var nem=$('acct-em-new').value.trim(), cur=$('acct-em-cur').value;
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nem)){ toast('That email address doesn’t look right.'); return; }
    if(!cur){ toast('Type your current password.'); return; }
    acctBusy('acct-em-go',true);
    acctReauth(cur).then(function(u){ return u.verifyBeforeUpdateEmail(nem); })
      .then(function(){ $('acct-em-new').value=''; $('acct-em-cur').value=''; toast('Link sent to '+nem+'. Tap it to change your sign-in email.'); })
      .catch(function(e){ toast(acctMsg(e)); }).then(function(){ acctBusy('acct-em-go',false); });
  }
  function acctDownload(){
    if(!S.db) return;
    acctBusy('acct-dl',true,'Collecting…');
    var out={app:'Cab Books',version:1,saved:new Date().toISOString(),email:(S.authUser&&S.authUser.email)||'',collections:{}}, n=0;
    Promise.all(ACCT_COPY.map(function(c){ return S.db.collection(c).get().then(function(sn){ var o={}; sn.docs.forEach(function(d){ o[d.id]=d.data(); n++; }); out.collections[c]=o; }); }))
      .then(function(){ return WEBDL.save({filename:'Cab Books my data '+todayISO()+'.json',data:JSON.stringify(out),type:'application/json'}); })
      .then(function(){ toast('Downloaded: '+n+' records.'); })
      .catch(function(){ toast('Could not collect your data. Check your connection and try again.'); })
      .then(function(){ acctBusy('acct-dl',false); });
  }
  /* Delete my account: a 7-day grace period (Matt, 10 Nov 2026). Confirming records users/<uid>/meta/deletion with the
     date; the daily job netlify/functions/deletions.mjs then deletes the books and the sign-in account. Signing in
     before then shows a warning with "Keep my account", which removes the record. */
  var DEL_DAYS=7;
  function delDate(ms){ return new Date(ms).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'}); }
  function acctDelete(){
    if(($('acct-del-word').value||'').trim().toUpperCase()!=='DELETE'){ toast('Type DELETE in the box to confirm.'); return; }
    var pw=$('acct-del-pw').value; if(!pw){ toast('Type your password.'); return; }
    var when=Date.now()+DEL_DAYS*864e5;
    if(!confirm('All of your data will be deleted in 7 days, on '+delDate(when)+': your account and all your books. Until then you can sign back in and keep your account. Carry on?')) return;
    acctBusy('acct-del-go',true,'Working…');
    var uid=S.uid;
    acctReauth(pw).then(function(){
      return S.fs.collection('users').doc(uid).collection('meta').doc('deletion').set({requested:true,at:Date.now(),deleteAfter:when});
    }).then(function(){ $('setovl').hidden=true; toast('Your account and data will be deleted on '+delDate(when)+'. Sign in before then to keep it.'); setTimeout(function(){ if(S.auth) S.auth.signOut(); },1500); })
      .catch(function(e){ acctBusy('acct-del-go',false); toast(e&&e.code?acctMsg(e):'Could not do that. Try again, or email marcin@allblacktaxis.co.uk.'); });
  }
  function delBanner(at){
    var b=$('del-banner'); if(b) b.remove(); if(!at) return;
    document.body.insertAdjacentHTML('afterbegin','<div id="del-banner" class="warnbox" role="alert" style="position:sticky;top:0;z-index:50;margin:0;border-radius:0;padding:12px 16px"><b>Your account and all of your data will be deleted on '+esc(delDate(at))+'.</b> You asked for this. To keep your account, tap Keep my account. <div style="display:flex;gap:8px;margin-top:8px"><button class="btn small" type="button" id="del-keep">Keep my account</button><button class="btn ghost small" type="button" id="del-out">Sign out</button></div></div>');
  }
  function delCheck(uid){
    S.fs.collection('users').doc(uid).collection('meta').doc('deletion').get().then(function(d){ var v=d.exists&&d.data(); delBanner(v&&v.requested?v.deleteAfter:0); }).catch(function(){});
  }
  document.addEventListener('click',function(ev){ var id=ev.target&&ev.target.id; if(id==='del-keep'&&S.uid){ var b=ev.target; b.disabled=true;
      S.fs.collection('users').doc(S.uid).collection('meta').doc('deletion').delete().then(function(){ delBanner(0); toast('Your account will be kept.'); }).catch(function(){ b.disabled=false; toast('Could not do that. Check your connection and try again.'); }); }
    else if(id==='del-out'&&S.auth){ S.auth.signOut(); } });
  function openAccount(){ S.acctOpen={}; S.sgOpen.acct=true; openSettings(); setTimeout(function(){ var c=$('acct-card'); if(c) c.scrollIntoView({block:'start'}); },30); }
  document.addEventListener('toggle',function(ev){ var d=ev.target; if(d&&d.getAttribute&&d.getAttribute('data-acct')) S.acctOpen[d.getAttribute('data-acct')]=d.open; },true);
  document.addEventListener('click',function(ev){
    var t=ev.target&&ev.target.closest?ev.target.closest('button'):null, id=t&&t.id; if(!id) return;
    if(id==='acctbtn') openAccount();
    else if(id==='acct-ver'&&S.auth&&S.auth.currentUser) S.auth.currentUser.sendEmailVerification().then(function(){ toast('Link sent to '+S.auth.currentUser.email+'.'); },function(e){ toast(acctMsg(e)); });
    else if(id==='acct-pw-go') acctPassword();
    else if(id==='acct-em-go') acctEmail();
    else if(id==='acct-dl') acctDownload();
    else if(id==='acct-del-go') acctDelete();
  });

  document.addEventListener('change',function(ev){ if(ev.target&&ev.target.id==='acct-imp'){ importBackup(ev.target.files&&ev.target.files[0]); ev.target.value=''; } });

  /* ---------- Membership & billing (Matt, 13 Dec 2026; copied from Taxi Knowledge) ----------
     The server (netlify/functions/billing.mjs) says whether this account is Free or Paid, on its 14-day free trial,
     or needs to subscribe. Website and Android app: Stripe. iPhone app: Apple (App Store) only – never Stripe there.
     When a trial ends without a subscription, the paywall covers the app; the books are kept and can still be downloaded. */
  var BILL={data:null,busy:'',err:'',msg:'',product:null,banner:true,polls:0,appleChecked:false};
  var BILL_MSG={checkout_success:'Thank you. Your subscription is starting; it can take a minute to show here.',checkout_cancelled:'Checkout was cancelled. Nothing was charged.',portal_return:'',apple_purchase_success:'Your App Store subscription is active.'};
  var APPLE_EULA='https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
  function cbIOS(){ return !!(window.cbNative&&window.cbNative.ios); }
  function cbAndroid(){ return !!(window.cbNative&&window.cbNative.android); }
  function cbApple(){ return cbIOS()&&window.cbNative.apple&&window.cbNative.apple.available?window.cbNative.apple:null; }
  (function(){ var m=/[?&]billing=([a-z_]+)/.exec(location.search); if(!m) return; BILL.msg=m[1];
    try{ history.replaceState(null,'',location.pathname+location.search.replace(/([?&])billing=[a-z_]+&?/,'$1').replace(/[?&]$/,'')+location.hash); }catch(e){} })();
  function billCall(method,body){ var u=S.auth&&S.auth.currentUser; if(!u) return Promise.reject(new Error('Sign in first.'));
    return u.getIdToken().then(function(tk){ var h={Authorization:'Bearer '+tk}; if(body) h['content-type']='application/json';
        return fetch('/.netlify/functions/billing',{method:method,headers:h,body:body?JSON.stringify(body):undefined,cache:'no-store'}); })
      .then(function(r){ return r.json().catch(function(){return {}}).then(function(j){ if(!r.ok||j.ok===false){ var e=new Error(j.error||('Could not reach Cab Books (HTTP '+r.status+').')); e.status=r.status; throw e; } return j; }); }); }
  function billLoad(){ var uid=S.uid; if(!uid) return Promise.resolve();
    return billCall('GET').then(function(j){ if(S.uid!==uid) return; BILL.data=j; billClaim(j); lsSet('cb-bill-'+uid,j.requires_subscription?'1':''); billApply(); billAppleCheck(); billPoll(); })
      .catch(function(){ if(S.uid!==uid) return; /* offline: keep the last answer */ if(!BILL.data&&lsGet('cb-bill-'+uid)==='1'){ BILL.data={requires_subscription:true,offline:true,billing_policy:'paid',subscription_status:'inactive'}; billApply(); } });
  }
  /* The database checks a "paid until" stamp on the sign-in before every save (firestore.rules). When the server has
     changed it (trial started, subscribed, renewed), get a fresh sign-in so saving works straight away. */
  function billClaim(j){ var u=S.auth&&S.auth.currentUser; if(!u||!j||!('access_until' in j)) return;
    try{ u.getIdTokenResult().then(function(r){ var have=r&&r.claims&&('cbUntil' in r.claims)?r.claims.cbUntil:null; if(have!==j.access_until) return u.getIdToken(true); }).catch(function(){}); }catch(e){} }
  /* Stripe tells the server a moment after checkout: look again a few times */
  function billPoll(){ var d=BILL.data; if(BILL.msg!=='checkout_success'||!d||d.subscription_status==='active'||BILL.polls>=6) return; BILL.polls++; setTimeout(billLoad,3000); }
  function billPrice(){ var d=BILL.data||{}; if(cbIOS()) return BILL.product&&BILL.product.price?BILL.product.price+' a month':'price shown in the App Store'; return d.price||'price shown at checkout'; }
  /* What it costs, shown before anyone signs up (Matt, 31 Dec 2026). Website and Android: the Stripe price, from
     netlify/functions/price.mjs. iPhone app: Apple's own price. If neither can be read, it says so rather than guess. */
  function offerPrice(){ return cbIOS()?(BILL.product&&BILL.product.price?BILL.product.price+' a month':''):((BILL.data&&BILL.data.price)||BILL.price||''); }
  function offerHTML(){ var p=offerPrice();
    return '<b>14 days free, then '+(p?esc(p):'a monthly subscription')+'</b>'
      +(p?'':'You’ll see the price before you pay. ')+'No card needed to start, and you pay nothing unless you choose to subscribe. If you do, it renews monthly until you cancel, and you can cancel at any time.'; }
  function offerShow(){ var a=$('si-price'), w=$('wl-price'), d=BILL.data||{};
    if(a) a.innerHTML=offerHTML();
    if(w){ w.hidden=!(d.trial_active&&d.billing_policy==='paid'&&d.subscription_status!=='active'); w.innerHTML=offerHTML()+' Lite and Pro cost the same.'; } }
  window.cbOfferShow=offerShow;
  function offerLoad(){ offerShow();
    if(cbIOS()){ if(!BILL.product) billLoadProduct(); return; }
    if(BILL.price) return;
    fetch('/.netlify/functions/price').then(function(r){ return r.ok?r.json():{}; }).then(function(j){ if(j&&j.price){ BILL.price=String(j.price); offerShow(); } }).catch(function(){}); }
  function billWhen(ms){ return ms?new Date(ms).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'}):''; }
  function billActions(where){
    var d=BILL.data||{}, ap=cbApple(), busy=BILL.busy, h='';
    var btn=function(id,txt,ghost){ return '<button class="btn'+(ghost?' ghost':'')+(where==='acct'?' small':'')+'" type="button" id="'+where+'-'+id+'"'+(busy?' disabled':'')+'>'+(busy===id?'Working…':txt)+'</button>'; };
    var active=d.subscription_status==='active';
    if(d.is_admin||d.billing_policy!=='paid') return '';
    if(cbIOS()){
      if(active&&d.billing_source==='apple') return ap?btn('apple-manage','Manage App Store subscription',true):'';
      if(active&&d.billing_source==='stripe') return '<p class="help" style="margin:0">This subscription was bought on the Cab Books website.</p>';
      if(!ap) return '<p class="help" style="margin:0">App Store subscriptions are not available right now. Please try again later.</p>';
      return btn('apple-buy','Subscribe with App Store')+' '+btn('apple-restore','Restore Purchases',true);
    }
    if(active&&d.billing_source==='apple') return '<p class="help" style="margin:0">Bought through the App Store. To change or cancel it, open Settings on your iPhone → your name → Subscriptions.</p>';
    if(active&&d.billing_source==='stripe') return d.stripe_ready?btn('stripe-portal','Manage subscription',true):'';
    if(!d.stripe_ready) return '<p class="help" style="margin:0">Subscriptions open soon. Questions: marcin@allblacktaxis.co.uk.</p>';
    return btn('stripe-buy','Subscribe')+(d.has_stripe_customer?' '+btn('stripe-portal','Update card',true):'');
  }
  function billTerms(){ return '<span style="display:flex;gap:12px;flex-wrap:wrap;margin-top:4px">'+(cbIOS()?'<a href="'+APPLE_EULA+'" target="_blank" rel="noopener" style="color:var(--accent)">Terms of Use</a>':'')+'<a href="/privacy.html" style="color:var(--accent)">Privacy notice</a></span>'; }
  function billHTML(){
    var d=BILL.data;
    if(!d) return '<p class="help" style="margin:0"><b>Membership:</b> checking…</p>';
    var h='<b>Membership &amp; billing</b>';
    if(BILL.msg&&BILL_MSG[BILL.msg]) h+='<p class="note" style="margin:6px 0;color:var(--ok)">'+esc(BILL_MSG[BILL.msg])+'</p>';
    if(d.is_admin) return h+'<p class="help" style="margin:4px 0 0">Admin account: no subscription needed.</p>';
    if(d.billing_policy!=='paid') return h+'<p class="help" style="margin:4px 0 0">'+(d.subscription_status==='inactive'?'This account is switched off. Please contact us.':d.subscriptions_on?'Free: no subscription needed.':'Free while Cab Books launches.')+'</p>';
    var active=d.subscription_status==='active';
    h+='<div class="billrow"><span>Access</span><b>Paid</b></div><div class="billrow"><span>Status</span><b>'+(active?'Active':d.trial_active?'Free trial':'Not subscribed')+'</b></div>';
    if(d.trial_active) h+='<p class="help" style="margin:2px 0">Free trial: '+d.trial_days_remaining+' day'+(d.trial_days_remaining===1?'':'s')+' left (ends '+esc(billWhen(d.trial_ends_at))+').</p>';
    if(active&&d.paid_until) h+='<p class="help" style="margin:2px 0">'+(d.billing_source==='apple'?'App Store':'Card')+' subscription, renews or ends '+esc(billWhen(d.paid_until))+'.</p>';
    if(!active) h+='<p class="help" style="margin:2px 0"><b>Monthly subscription – '+esc(billPrice())+'.</b> Renews monthly until cancelled.'+billTerms()+'</p>';
    if(BILL.err) h+='<p class="warnbox" style="margin:6px 0">'+esc(BILL.err)+'</p>';
    var a=billActions('acct'); if(a) h+='<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">'+a+'</div>';
    return h;
  }
  function billDelNote(){ var d=BILL.data||{}; if(d.subscription_status!=='active'||!d.billing_source) return '';
    return '<p class="warnbox" style="margin:0 0 8px"><b>Cancel your subscription first</b> ('+(d.billing_source==='apple'?'iPhone Settings → your name → Subscriptions':'Membership &amp; billing → Manage subscription')+'). Deleting your account doesn’t stop the payments.</p>'; }
  function billPaywallHTML(){
    var d=BILL.data||{}, lg=typeof LOGO160==='string'?LOGO160:'';
    return '<div class="lg"><img src="'+lg+'" alt="" width="56" height="56"><div><b>Cab Books</b><span>Membership</span></div></div>'
      +'<p style="margin:0">'+(d.trial_expired?'Your 14-day free trial has ended.':'This account needs a subscription.')+' Subscribe to carry on using Cab Books. <b>Your books are safe</b>: nothing has been deleted.</p>'
      +(d.billing_policy==='paid'?'<div class="price"><b>Monthly subscription – '+esc(billPrice())+'</b>Renews monthly until cancelled. Cancel at any time.'+billTerms()+'</div>':'<p style="margin:0">This account is switched off. Please contact marcin@allblacktaxis.co.uk.</p>')
      +'<div style="display:flex;flex-direction:column;gap:10px">'+billActions('pw')+'</div>'
      +'<p class="err" role="alert" style="color:var(--bad);font-size:13px;margin:0">'+esc(BILL.err||'')+'</p>'
      +'<div class="alt"><button type="button" id="pw-check">I’ve paid – check again</button><button type="button" id="pw-dl">Download my data</button><button type="button" id="pw-out">Sign out</button></div>';
  }
  function billApply(){
    offerShow();
    var d=BILL.data||{}, box=$('pw-box'); if(!box||!S.authUser) return;
    if(d.requires_subscription){
      box.innerHTML=billPaywallHTML(); box.hidden=false; $('si-form').hidden=true; $('vf-box').hidden=true; $('signin').hidden=false;
      if(cbApple()&&!BILL.product) billLoadProduct();
    } else if(!box.hidden){ box.hidden=true; $('si-form').hidden=false; $('signin').hidden=true; }
    if(d.trial_active&&cbApple()&&!BILL.product&&!BILL.asked){ BILL.asked=true; billLoadProduct(); }
    var bb=$('trial-banner'); if(bb) bb.remove();
    if(d.trial_active&&BILL.banner&&!d.requires_subscription&&d.trial_days_remaining<=7)
      document.body.insertAdjacentHTML('afterbegin','<div id="trial-banner" class="warnbox" role="status"><span style="flex:1">Free trial: <b>'+d.trial_days_remaining+' day'+(d.trial_days_remaining===1?'':'s')+' left</b>'+(offerPrice()?', then '+esc(offerPrice())+' if you subscribe':'')+'.</span><button class="btn small" type="button" id="trial-sub">Subscribe</button><button class="iconbtn" type="button" id="trial-x" aria-label="Hide">✕</button></div>');
    var bx=$('bill-box'); if(bx) bx.innerHTML=billHTML();
  }
  function billLoadProduct(){ var ap=cbApple(); if(!ap) return; ap.product().then(function(p){ BILL.product=p; billApply(); }).catch(function(){}); }
  function billBusy(id){ BILL.busy=id; BILL.err=''; billApply(); }
  function billDone(err){ BILL.busy=''; if(err) BILL.err=err; billApply(); }
  /* Stripe: the website goes to Stripe's page; the Android app opens it in the in-app browser and comes back by cabbooks:// */
  function billStripe(kind){
    if(cbIOS()){ BILL.err='On iPhone, subscribe with the App Store.'; billApply(); return; }
    billBusy(kind==='checkout'?'stripe-buy':'stripe-portal');
    billCall('POST',{action:kind,native:cbAndroid()}).then(function(j){
      if(cbAndroid()) return window.cbNative.openExternal(j.url).then(function(){ billDone(); });
      location.href=j.url;
    }).catch(function(e){ billDone(e.message||'Stripe could not open. Please try again.'); });
  }
  /* Apple: purchase/restore/refresh, then the server checks Apple's signed transaction */
  function billAppleSend(r){
    if(!r||!r.active||!r.signedTransaction) return Promise.reject(new Error('No active App Store subscription was found.'));
    return billCall('POST',{action:'apple',signed_transaction:r.signedTransaction,transaction_id:String(r.transactionId||'')}).then(function(j){
      window.cbNative.apple.finish(r.transactionId); return j; });
  }
  function billApple(kind){
    var ap=cbApple(); if(!ap) return;
    billBusy('apple-'+kind);
    var p=kind==='buy'?ap.purchase():kind==='restore'?ap.restore():ap.manage();
    p.then(function(r){ if(kind==='manage') return billLoad();
        return billAppleSend(r).then(function(){ BILL.msg='apple_purchase_success'; return billLoad(); }); })
      .then(function(){ billDone(); })
      .catch(function(e){ billDone(e&&e.code==='PURCHASE_CANCELLED'?'':(e&&e.message)||'The App Store request could not be completed.'); });
  }
  /* iPhone app: once per launch, re-send the App Store subscription so renewals are picked up (as Taxi Knowledge) */
  function billAppleCheck(){
    var ap=cbApple(), d=BILL.data||{}; if(!ap||BILL.appleChecked||d.billing_policy!=='paid'||d.billing_source==='stripe') return; BILL.appleChecked=true;
    var queued=window.cbNative.takeAppleUpdates?window.cbNative.takeAppleUpdates():[];
    ap.entitlement().then(function(r){ if(r&&r.active) return billAppleSend(r).then(billLoad); })
      .catch(function(){}).then(function(){ queued.forEach(function(r){ billAppleSend(r).then(billLoad).catch(function(){}); }); });
  }
  window.addEventListener('cbAppleTransaction',function(ev){ if(S.uid) billAppleSend(ev.detail).then(billLoad).catch(function(){}); });
  document.addEventListener('click',function(ev){
    var t=ev.target&&ev.target.closest?ev.target.closest('button'):null, id=t&&t.id; if(!id) return;
    var k=id.replace(/^(acct|pw)-/,'');
    if(k==='stripe-buy') billStripe('checkout');
    else if(k==='stripe-portal') billStripe('portal');
    else if(k==='apple-buy') billApple('buy');
    else if(k==='apple-restore') billApple('restore');
    else if(k==='apple-manage') billApple('manage');
    else if(id==='pw-check'){ BILL.err=''; billBusy('check'); billLoad().then(function(){ billDone(BILL.data&&BILL.data.requires_subscription?'No subscription found yet. If you’ve just paid, wait a minute and try again.':''); }); }
    else if(id==='pw-dl') acctDownload();
    else if(id==='pw-out'&&S.auth){ $('pw-box').hidden=true; S.auth.signOut(); }
    else if(id==='trial-x'){ BILL.banner=false; billApply(); }
    else if(id==='trial-sub') openAccount();
  });

  if(typeof firebase!=='undefined' && window.CB_FIREBASE && window.CB_FIREBASE.apiKey && window.CB_FIREBASE.apiKey.indexOf('PASTE')<0){
    firebase.initializeApp(window.CB_FIREBASE);
    var auth=firebase.auth(), fs=firebase.firestore();
    /* keep the whole copy of the books on this device: the app reads from it instead of asking Firebase again (13 Dec 2026) */
    try{ fs.settings({cacheSizeBytes:firebase.firestore.CACHE_SIZE_UNLIMITED,merge:true}); }catch(e){}
    try{ cbPatchFirestore(); }catch(e){}
    try{ fs.enablePersistence({synchronizeTabs:true}).catch(function(){}); }catch(e){}
    S.auth=auth; S.fs=fs; wireSignin(auth);
    var VERIFY_FROM=Date.parse('2026-11-02T00:00:00Z');
    function showVerify(u){
      S.authUser=null; $('signin').hidden=false; $('si-form').hidden=true; $('vf-box').hidden=false; $('vf-em').textContent=u.email||''; $('vf-err').textContent=''; $('sync').textContent='Confirm your email';
    }
    $('vf-done').addEventListener('click',function(){ var u=auth.currentUser, b=$('vf-done'); if(!u) return; b.disabled=true; $('vf-err').textContent='';
      u.reload().then(function(){ var v=auth.currentUser; if(v&&v.emailVerified){ return v.getIdToken(true).then(function(){ location.reload(); }); } $('vf-err').textContent='Not confirmed yet. Tap the link in the email, then try again.'; })
       .catch(function(){ $('vf-err').textContent='Could not check. Try again in a moment.'; }).then(function(){ b.disabled=false; }); });
    $('vf-again').addEventListener('click',function(){ var u=auth.currentUser; if(!u) return; u.sendEmailVerification().then(function(){ $('vf-err').textContent=''; toast('Email sent again to '+u.email+'.'); },function(e){ $('vf-err').textContent=(e&&e.code==='auth/too-many-requests')?'Too many tries. Wait a few minutes, then send again.':'Could not send. Try again in a moment.'; }); });
    $('vf-out').addEventListener('click',function(){ auth.signOut(); });
    auth.onAuthStateChanged(function(u){
      resetState();
      BILL.data=null; BILL.err=''; BILL.busy=''; BILL.appleChecked=false; $('pw-box').hidden=true; if($('trial-banner')) $('trial-banner').remove();
      if($('acctbtn')) $('acctbtn').hidden=!u;
      if(!u){ if(typeof delBanner==='function') delBanner(0); S.authUser=null; $('signin').hidden=false; siMode('in'); if(DEV.msg){ $('si-err').textContent=DEV.msg; DEV.msg=''; } $('sync').textContent='Signed out'; renderAll(); return; }
      /* New accounts must confirm their email before the books open (Matt 2 Nov). Accounts made before this went live are not blocked. */
      if(!u.emailVerified && Date.parse((u.metadata&&u.metadata.creationTime)||0)>=VERIFY_FROM){ showVerify(u); return; }
      $('vf-box').hidden=true; $('si-form').hidden=false;
      S.authUser=u; S.uid=u.uid; $('signin').hidden=true;
      S.syncLabel='Private to you'; $('sync').textContent='Loading…';
      S.db=driverDb(fs,u.uid); subscribe(S.db); devStart(S.db,SI.fresh); SI.fresh=false; delCheck(u.uid); billLoad();
    });
  } else {
    $('sync').textContent='Not set up';
    document.body.insertAdjacentHTML('afterbegin','<div class="banner" style="margin:12px auto;max-width:560px">Cab Books is not connected to its database yet. Fill in firebase-config.js (see SETUP.md).</div>');
  }"""
s = s[:b0] + BOOT + s[b1:]

# subscribe(): keep each listener's unsubscribe so signing out stops them
sub0 = s.index('  function subscribe(db){')
sub1 = s.index('\n  }\n', sub0) + 4
sub = s[sub0:sub1]
sub = re.sub(r"(\n    )(db\.collection\('[a-z]+'\)\.onSnapshot\()", r"\1unsubs.push(\2", sub)
# Fewer database reads (13 Dec 2026): each listener goes through cbWatch (only what changed since last time)
sub, nw = re.subn(r"unsubs\.push\(db\.collection\('([a-z]+)'\)\.onSnapshot\(", r"unsubs.push(cbWatch(db,'\1',", sub)
assert nw >= 15, nw
# close the push( ... ) at the end of each listener statement: each ends with "});" or ",function(){});" or ",onErr('x'));"
sub = re.sub(r"(onErr\('[a-z]+'\)\));", r"\1);", sub)
sub = re.sub(r"(\},function\(\)\{\}\));", r"\1);", sub)
s = s[:sub0] + sub + s[sub1:]

# ---------------------------------------------------------------- sanity
assert 'window.claude' not in s, 'window.claude still referenced'
open(f'{OUT}/index.html', 'w', encoding='utf-8').write(s)

# icons from the embedded logo
m = re.search(r"LOGO160='data:image/png;base64,([A-Za-z0-9+/=]+)'", s)
if m:
    png = base64.b64decode(m.group(1))
    open(f'{OUT}/logo-160.png', 'wb').write(png)

# fare calculator map files (style, sprites, fonts, MapLibre, PMTiles)
here = os.path.dirname(os.path.abspath(__file__))
parts = sorted(glob.glob(os.path.join(here, 'map_assets_part*.txt')), key=lambda p: int(re.search(r'part(\d+)', p).group(1)))
if parts:
    b64 = ''.join(''.join(l for l in open(p, encoding='utf-8').read().splitlines() if not l.startswith('#')) for p in parts)
    with tarfile.open(fileobj=io.BytesIO(base64.b64decode(b64)), mode='r:gz') as t:
        for mem in t.getmembers():
            if mem.name.startswith('/') or '..' in mem.name.split('/'):
                raise SystemExit('unsafe path in map assets: ' + mem.name)
        t.extractall(OUT, filter='data')
    print('map files unpacked into', OUT + '/offline-map')
else:
    print('WARNING: map_assets_part*.txt not found; the fare calculator map will not load')
if not os.path.exists(f'{OUT}/cab-config.js'):
    open(f'{OUT}/cab-config.js', 'w').write(open(os.path.join(here, 'cab-config.js')).read() if os.path.exists(os.path.join(here, 'cab-config.js')) else
        "window.CB_CONFIG={geoapifyApiKey:'PASTE_GEOAPIFY_KEY_HERE'};\n")
print('built', f'{OUT}/index.html', len(s), 'bytes')
