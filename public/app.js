/* Yondr ad library (ads.overyondrdev.com). No dependencies.
 * Data: /api (src/index.ts, D1). Files: /files/<R2 key>. Sign-in: the Yondr Google sign-in (src/auth.ts).
 * Campaigns come first. Pages (one HTML file, routed here with the History API, back/forward work):
 *   /                      Campaigns: a card per campaign                     (GET /api/sets)
 *   /c/<campaign>[/<tab>]  one campaign: overview, ads, copy, files, edit, placements (GET /api/sets/<id>, one request)
 *   /people                People & permissions (admins)
 *   /review                The review queue across every campaign, oldest first (editors)    (GET /api/review)
 * Older links (/?set=…, #ad=…, #campaigns, #copy, #edit, #people) are sent to their new address (legacyTarget). */
(function () {
  'use strict';
  var CHANNELS = { 'google-display': 'Google Display', dv360: 'DV360', linkedin: 'LinkedIn', meta: 'Meta', programmatic: 'Programmatic', 'direct-buy': 'Direct buy', email: 'Email', website: 'Website', other: 'Other' };
  var CSTATUS = { planned: 'Planned', live: 'Live', paused: 'Paused', ended: 'Ended' };
  var ASTATUS = { in_review: 'In review', approved: 'Approved', needs_changes: 'Needs changes', archived: 'Archived' };
  var VARIANTS = { pouch: 'Pouch still', 'in-use': 'In-use still', motion: 'Motion', other: 'Other' };
  var STANDARD = { '300x250': 'Inline Rectangle', '336x280': 'Large Rectangle', '728x90': 'Leaderboard', '320x50': 'Mobile Leaderboard',
    '300x600': 'Half Page', '160x600': 'Wide Skyscraper', '970x250': 'Billboard', '970x90': 'Large Leaderboard', '320x100': 'Large Mobile Banner',
    '250x250': 'Square', '200x200': 'Small Square', '468x60': 'Banner', '120x600': 'Skyscraper', '300x1050': 'Portrait', '1200x628': 'Social landscape',
    '1080x1080': 'Social square', '1080x1920': 'Story' };
  var FB_TYPES = [['design', 'Design'], ['content', 'Copy'], ['bug', 'Problem'], ['idea', 'Idea'], ['question', 'Question'], ['praise', 'Love it']];
  var LIMIT = 150000;

  var sets = [];           // every campaign, light (the switcher): from GET /api/sets/<id> or the Campaigns page
  var HOME = null;         // the Campaigns page: { sets: cards, me }; .stale after a change, refreshed in the background
  var D = null;            // current campaign: { set, ads, files, campaigns (placements), activity, comments, me }
  var M = null;            // view model built from D
  var me = null;
  // Process settings (src/settings.ts), from /api/me: e.g. separate_reviewer = a different person must approve each ad.
  var settings = {};
  // Did I upload this ad or make its current file? (With separate_reviewer on, someone else must approve it.)
  function mine(c) { return !!me && (c.uploadedBy === me || !!(c.meta && c.meta.rerenderedBy === me)); }
  function mayApprove(c) { return !settings.separate_reviewer || !mine(c) || c.status === 'approved'; }
  var role = 'viewer';      // viewer | editor | admin (src/roles.ts); the API enforces it, the UI just hides what you can't do
  var ROLE_NAMES = { viewer: 'Viewer', editor: 'Editor', admin: 'Admin' };
  function isEditor() { return role === 'editor' || role === 'admin'; }
  function isAdmin() { return role === 'admin'; }
  // Editors change campaigns, except archived ones (read-only until restored; the API refuses too).
  function canChange() { return isEditor() && !!D && D.set.status !== 'archived'; }
  var picked = new Set();
  // Filters are remembered per browser and per campaign. Viewers see approved ads by default, editors everything but archived.
  var f = null;
  function defaults() { return { show: 'all', sizes: [], headline: 'all', status: isEditor() ? 'active' : 'approved', group: 'size', q: '', view: 'grid', matrix: 'in-use' }; }
  var view = null;          // home | campaign | people | missing
  var tab = 'overview';
  var TABS = ['overview', 'ads', 'copy', 'files', 'edit', 'placements'];   // Placements last: optional, low-key
  var TAB_NAMES = { overview: 'Overview', ads: 'Ads', copy: 'Copy & specs', files: 'Files', edit: 'Edit copy', placements: 'Placements' };
  var SSTATUS = { active: 'Active', planned: 'Planned', ended: 'Ended', archived: 'Archived' };
  var openPlacement = null;
  var detailId = null;
  var adsDirty = true;      // the Ads tab is drawn when it's shown (the Overview opens faster)

  // ---------------------------------------------------------------- helpers
  function load(k, d) { try { var v = JSON.parse(localStorage.getItem('yads:' + k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('yads:' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function $(s, r) { return (r || document).querySelector(s); }
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    [].concat(kids || []).forEach(function (c) { if (c != null && c !== false) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  var ICON = {
    pen: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.6"><path d="M12 5v14M5 12h14"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.4"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    chat: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    star: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
    dl: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.4"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    replay: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke-width="2.2"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6"/><path d="M4 4v4.6h4.6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
    chev: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V8M7 13l5-5 5 5M4 4h16"/></svg>',
    file: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h5"/></svg>',
    link: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>',
    archive: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>',
  };
  // An icon as a node, for buttons built with children: [svg('pen'), 'Edit text'].
  function svg(n) { var t = document.createElement('template'); t.innerHTML = ICON[n]; return t.content.firstChild; }
  function kb(n) { return Math.round(n / 1000) + ' KB'; }
  function person(email) { if (!email) return 'Someone'; var n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); }
  // A person's full name from their address when the directory hasn't named them: sam.rivers@… -> Sam Rivers.
  function fullName(email) {
    if (!email) return 'Someone';
    return email.split('@')[0].split(/[._-]+/).filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }
  // Every person shown gets their Google photo, else their first and last initials (UI kit yondr-avatar.js).
  function avatar(email, size) {
    if (!email || !window.YondrAvatar) return null;
    return window.YondrAvatar.el(email, { name: fullName(email), size: size || 'sm' });
  }
  // Avatar + name, e.g. in the campaign's About panel and the comments. extra: text after the name.
  function personEl(email, extra, size) {
    return h('span', { class: 'y-person' }, [avatar(email, size || 'xs'), h('span', { text: (email ? person(email) : 'Someone') + (extra || '') })]);
  }
  // ---------------------------------------------------------------- the sidebar (UI kit shell, handbook 13 "UI kit")
  // All campaigns, Review (editors) and People (admins), the active campaigns, Notifications; Help, Sign out and you at
  // the bottom; Find a campaign and New campaign (editors) at the top. The sidebar only hides; the API enforces roles.
  var shell = null, shellItems = {};
  // A count and its spoken label ("3 to review"): the shell keeps our item objects, so the label is updated with it.
  function shellCount(id, n, words) {
    if (!shell || !shellItems[id]) return;
    shellItems[id].countLabel = n + ' ' + words;
    shell.setCount(id, n);
  }
  // Sidebar buttons run after the phone's drawer has closed (it hands focus back to the menu button when it closes).
  function later(fn) { return function () { setTimeout(fn, 0); }; }
  var SIGN_OUT = 'https://auth.overyondrdev.com/logout?return=https%3A%2F%2Fads.overyondrdev.com%2F';
  function mountShell(roleLabel) {
    if (shell || !window.YondrShell || !me) return;
    var live = sets.filter(function (x) { return x.status === 'active' || x.status === 'planned'; }).slice(0, 6);
    var main = [{ id: 'home', label: 'All campaigns', icon: 'grid', href: '/' }];
    if (isEditor()) main.push(shellItems.review = { id: 'review', label: 'Review', icon: 'approve', href: '/review', count: reviewN, countLabel: reviewN + ' to review' });
    if (isAdmin()) main.push({ id: 'people', label: 'People', icon: 'users', href: '/people' });
    main.push(shellItems.inbox = { id: 'inbox', label: 'Notifications', icon: 'bell', count: inboxN, countLabel: inboxN + ' unread', onClick: later(function () { togglePop('inbox', 'inbox'); }) });
    var groups = [{ items: main }];
    if (live.length) groups.push({ label: 'Campaigns', items: live.map(function (x) { return { id: 'c:' + x.id, label: x.name, color: x.status === 'active' ? 'moss' : 'sage', href: campUrl(x.id) }; }) });
    shell = window.YondrShell.mount({
      tool: 'Ad library', toolIcon: 'ads', home: '/', user: me,
      logo: { light: '/brand/yondr-dark-green.svg', dark: '/brand/yondr-off-white.svg' },
      search: { label: 'Find a campaign', onClick: later(function () { openSwitcher('search'); }) },
      action: isEditor() ? { label: 'New campaign', icon: 'plus', onClick: later(function () { campaignSetForm(null); }) } : null,
      groups: groups,
      foot: [{ id: 'help', label: 'Help', icon: 'help', onClick: later(function () { togglePop('help-menu', 'help'); }) },
        { id: 'email', label: 'Email settings', icon: 'gear', href: '/me' },
        { id: 'signout', label: 'Sign out', icon: 'signout', href: SIGN_OUT }],
      me: { email: me, name: fullName(me), role: roleLabel, href: '/me' },
    });
    shell.roleLabel = roleLabel;
    // The tool name goes home like All campaigns; on phones it closes the drawer too.
    var toolLink = $('.y-sb .y-sb-tool');
    if (toolLink) toolLink.addEventListener('click', function () { if (shell) shell.closeDrawer(); });
    ['inbox', 'help'].forEach(function (id) { var it = $('.y-sb [data-y-id="' + id + '"]'); if (it) it.setAttribute('aria-haspopup', id === 'help' ? 'menu' : 'dialog'); });
    markShell();
    // Sticky rows sit under the phone's menu bar (no top bar on wider screens).
    var bar = $('.y-mbar');
    var setTop = function () { document.documentElement.style.setProperty('--top-h', (bar && bar.offsetHeight ? Math.ceil(bar.getBoundingClientRect().height) : 0) + 'px'); };
    setTop();
    if (bar && window.ResizeObserver) new ResizeObserver(setTop).observe(bar);
    if (window.YondrAvatar) window.YondrAvatar.load().catch(function () {});
  }
  function markShell() {
    if (!shell) return;
    var r = parse();
    shell.setActive(r.view === 'campaign' ? 'c:' + r.id : r.view === 'home' ? 'home' : r.view === 'me' ? 'email' : r.view);
  }

  function ago(iso) {
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 604800) return Math.floor(s / 86400) + ' d ago'; return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fmtDate(d) { return d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; }
  function dates(a, b) { return [fmtDate(a), fmtDate(b)].filter(Boolean).join(' – '); }
  function toast(msg) { var t = $('[data-toast]'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2800); }
  function copy(text, what) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast((what || 'Text') + ' copied'); }, function () { window.prompt('Copy this:', text); });
  }
  function wait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function api(path, opts) {
    opts = opts || {};
    var isForm = opts.body instanceof FormData;
    var method = opts.method || 'GET';
    // Reads are tried again twice on a network error or a 5xx, so a passing hiccup doesn't show an error.
    // Changes are sent once: the person sees the result and decides.
    var tries = method === 'GET' || method === 'HEAD' ? 3 : 1;
    function attempt(i) {
      return fetch('/api/' + path, {
        method: method, credentials: 'same-origin', keepalive: !!opts.keepalive,
        // X-Yondr-Ads: the Worker refuses changes without it (CSRF protection, src/index.ts csrfOk).
        headers: opts.body && !isForm ? { 'content-type': 'application/json', 'x-yondr-ads': '1' } : { 'x-yondr-ads': '1' },
        body: opts.body ? (isForm ? opts.body : JSON.stringify(opts.body)) : undefined,
      }).then(function (r) {
        if (r.status >= 500 && i < tries) return wait(400 * i).then(function () { return attempt(i + 1); });
        return r;
      }, function () {
        if (i < tries) return wait(400 * i).then(function () { return attempt(i + 1); });
        throw new Error('Can’t reach the ad library. Check your connection and try again.');
      });
    }
    return attempt(1).then(function (r) {
      // Session expired: reload, which goes through the Yondr sign-in and comes back.
      if (r.status === 401) { location.reload(); throw new Error('Signing you in again…'); }
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong (' + r.status + ').'); return j; });
    });
  }
  // ?v= changes when a file is replaced (same key, new bytes), so browsers never show a stale copy.
  var scripts = {};
  function loadScript(src) {
    return scripts[src] || (scripts[src] = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { delete scripts[src]; no(new Error('Couldn’t load ' + src + '. Check your connection.')); };
      document.head.appendChild(s);
    }));
  }
  // The editor and renderer (~60 KB) load only for editors, when first needed (and in idle time after the page loads).
  function needEditor() { return Promise.all([loadScript('/render.js'), loadScript('/editor.js')]); }
  function canEditText(c) { return !!(c.meta && c.meta.generated && c.meta.headlineId && c.meta.headlineId !== 'other'); }
  function updating(c) { return !!(window.YondrEditor && window.YondrEditor.updating(c.id)); }
  // Motion ads play in every preview and keep looping while they're on screen. The GIF itself plays twice and stops
  // on its end card (the ad-network rule), so a preview restarts it from a fresh object URL of the same downloaded
  // file: no refetch. Off screen they show their poster so the page doesn't decode GIFs nobody sees. They play on
  // phones too, and even with reduced motion on: seeing the animation is what these previews are for.
  var gifs = {};
  function posterUrl(c) { return c.posterKey ? '/files/' + c.posterKey + '?v=' + encodeURIComponent(c.updated || c.bytes) : fileUrl(c); }
  function gifBlob(c) {
    var u = fileUrl(c);
    return gifs[u] || (gifs[u] = fetch(u).then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .catch(function (e) { delete gifs[u]; throw e; }));
  }
  function freeUrl(u) { if (u) setTimeout(function () { URL.revokeObjectURL(u); }, 2000); }
  function play(img) {
    var c = img._ad;
    clearTimeout(img._t);
    gifBlob(c).then(function (b) {
      if (!img._playing) return;
      var old = img._url; img._url = URL.createObjectURL(b); img.src = img._url; freeUrl(old);
      // Both plays, a moment on the end card, then again.
      img._t = setTimeout(function () { if (img._playing) play(img); }, ((c.duration || 13.6) * 2 + 2.5) * 1000);
    }).catch(function () { if (img._playing) img.src = fileUrl(c); });
  }
  function startMotion(img) { if (img._playing) return; img._playing = true; play(img); }
  function stopMotion(img) {
    img._playing = false; clearTimeout(img._t);
    if (img.dataset.poster) img.src = img.dataset.poster;
    freeUrl(img._url); img._url = null;
  }
  var inView = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var img = e.target;
      if (!img.isConnected) { stopMotion(img); inView.unobserve(img); return; }
      if (e.isIntersecting) startMotion(img); else stopMotion(img);
    });
  }, { rootMargin: '150px' }) : null;
  function adImg(c, attrs) {
    var motion = c.kind === 'motion';
    var img = h('img', Object.assign({ src: motion ? posterUrl(c) : fileUrl(c), loading: 'lazy', decoding: 'async', alt: (motion ? 'Animated ad: ' : 'Ad: ') + c.headlineText }, attrs || {}));
    if (motion) {
      img._ad = c;
      if (c.posterKey) img.dataset.poster = posterUrl(c);
      if (inView) inView.observe(img); else startMotion(img);
    }
    return img;
  }
  function fileUrl(c) { return '/files/' + c.key + '?v=' + encodeURIComponent(c.updated || c.bytes); }
  function byId(id) { for (var i = 0; i < M.ads.length; i++) if (M.ads[i].id === id) return M.ads[i]; return null; }
  function campaign(id) { for (var i = 0; i < D.campaigns.length; i++) if (D.campaigns[i].id === id) return D.campaigns[i]; return null; }
  function label(c) { return c.sizeName + ' ' + c.w + '×' + c.h + ' · ' + (VARIANTS[c.variant] || 'Other'); }
  function fileName(c) { return c.key.split('/').pop(); }
  function statusPill(s) { return h('span', { class: 'pill status-' + s, text: ASTATUS[s] || s }); }
  function campPill(s) { return h('span', { class: 'pill cs-' + (s || 'active'), text: SSTATUS[s] || 'Active' }); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function campUrl(id, t) { return '/c/' + encodeURIComponent(id) + (t && t !== 'overview' ? '/' + t : ''); }
  // Which campaign an ad belongs to: ad ids start with their campaign's id (the longest match wins).
  function setForAd(adId) {
    var best = null;
    sets.forEach(function (x) { if (adId.indexOf(x.id + '-') === 0 && (!best || x.id.length > best.length)) best = x.id; });
    return best;
  }
  function placementsUsed() { return D && D.campaigns.length > 0; }

  // Turn the API's set into what the views use.
  function model(d) {
    var copyData = d.set.copy || {};
    var heads = (copyData.headlines || []).map(function (x) { return { id: x.id, text: x.text, desc: x.desc }; });
    var ads = d.ads.map(function (a) {
      var size = a.width + 'x' + a.height;
      var m = a.meta || {};
      return {
        id: a.id, key: a.r2_key, title: a.title, status: a.status, variant: a.variant, kind: a.kind, format: a.format,
        w: a.width, h: a.height, size: size, sizeName: STANDARD[size] || 'Custom size', bytes: a.bytes,
        headline: m.headlineId || 'other', headlineText: a.headline || a.title, desc: m.desc || '', duration: m.duration,
        start: a.campaign_start, end: a.campaign_end, uploadedBy: a.uploaded_by, created: a.created_at, updated: a.updated_at, stats: a.stats, meta: m, posterKey: a.poster_key,
      };
    });
    var order = (copyData.sizes || []).map(function (s) { return s.id; });
    var sizes = [];
    order.concat(ads.map(function (a) { return a.size; })).forEach(function (s) { if (sizes.indexOf(s) < 0 && ads.some(function (a) { return a.size === s; })) sizes.push(s); });
    sizes = sizes.map(function (s) { var p = s.split('x'); return { id: s, w: +p[0], h: +p[1], name: STANDARD[s] || 'Custom size' }; });
    if (ads.some(function (a) { return a.headline === 'other'; })) heads.push({ id: 'other', text: 'Other ads' });
    var variants = Object.keys(VARIANTS).filter(function (v) { return ads.some(function (a) { return a.variant === v; }); });
    return { set: d.set, copy: copyData, ads: ads, sizes: sizes, headlines: heads, variants: variants, files: d.files };
  }

  // ---------------------------------------------------------------- zip (store only: JPEG/GIF are already compressed)
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0;
    var d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(10, time, true); lh.setUint16(12, day, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true);
      parts.push(new Uint8Array(lh.buffer), name, f.data);
      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(12, time, true); ch.setUint16(14, day, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    });
    var cdSize = central.reduce(function (n, p) { return n + p.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }
  function saveBlob(blob, name) {
    var a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function logDownloads(list) {
    if (!list.length) return;
    api('downloads', { method: 'POST', body: { ids: list.map(function (c) { return c.id; }) }, keepalive: true }).then(function () {
      list.forEach(function (c) { c.stats.downloads = (c.stats.downloads || 0) + 1; });
    }).catch(function () {});
  }
  function downloadZip(list, name) {
    if (!list.length) return;
    if (list.length === 1) return downloadOne(list[0]);
    toast('Preparing ' + list.length + ' files…');
    Promise.all(list.map(function (c) {
      return fetch(fileUrl(c)).then(function (r) { if (!r.ok) throw new Error(); return r.arrayBuffer(); }).then(function (b) {
        return { name: (c.kind === 'motion' ? 'motion/' : 'still/') + c.size + '/' + fileName(c), data: new Uint8Array(b) };
      });
    })).then(function (files) { saveBlob(zip(files), name); toast('Downloaded ' + files.length + ' ads'); logDownloads(list); })
      .catch(function () { toast('Download failed. Please try again.'); });
  }
  function downloadOne(c) {
    var a = h('a', { href: fileUrl(c) + '&download', download: fileName(c) });
    document.body.appendChild(a); a.click(); a.remove();
    logDownloads([c]);
  }

  // ---------------------------------------------------------------- campaign overview (tab)
  function heroAd(live) {
    var cover = D.set.cover_ad_id && live.find(function (a) { return a.id === D.set.cover_ad_id; });
    return cover || live.find(function (a) { return a.kind === 'motion' && a.size === '300x600'; }) || live.find(function (a) { return a.h > a.w; }) || live[0];
  }
  function renderOverview() {
    var s = M.set, live = M.ads.filter(function (a) { return a.status !== 'archived'; });
    var stills = live.filter(function (a) { return a.kind === 'still'; }).length;
    var largest = live.reduce(function (n, a) { return Math.max(n, a.bytes); }, 0);
    var count = function (st) { return live.filter(function (a) { return a.status === st; }).length; };
    var approved = count('approved'), inReview = count('in_review'), changes = count('needs_changes');
    var hero = heroAd(live);
    var p = $('[data-panel="overview"]');
    p.innerHTML = '';
    var harvard = s.id === 'harvard-study-2026';
    p.appendChild(h('section', { class: 'hero dark', 'aria-labelledby': 'ov-title' }, [
      h('div', { class: 'hero-copy' }, [
        h('p', { class: 'eyebrow', text: 'Campaign overview' }),
        h('h2', { id: 'ov-title', html: harvard ? 'Harvard study ads, <em>ready to run.</em>' : '' }, harvard ? null : [s.name + ' ', h('em', { text: live.length ? 'ads.' : 'is ready for its ads.' })]),
        h('p', { class: 'lede', text: (s.summary ? s.summary + ' ' : '') + (live.length ? 'Preview the ads, download what you need and review them.' : 'Upload the campaign’s ads to get started.') }),
        live.length ? h('ul', { class: 'facts', 'aria-label': 'About these ads' }, [
          h('li', {}, [h('b', { text: String(live.length) }), ' ads']),
          h('li', {}, [h('b', { text: String(M.sizes.length) }), ' sizes']),
          h('li', {}, [h('b', { text: String(stills) }), ' stills · ', h('b', { text: String(live.length - stills) }), ' motion']),
          h('li', {}, [largest <= LIMIT ? 'All under ' : 'Largest ', h('b', { text: largest <= LIMIT ? '150 KB' : kb(largest) })]),
        ]) : null,
        h('div', { class: 'actions' }, [
          live.length ? h('button', { type: 'button', class: 'btn lime', onclick: function () { setTab('ads'); } }, ['See the ads', svg('arrow')]) : null,
          live.length ? h('button', { type: 'button', class: 'btn ghost', html: ICON.dl + ' Download all (' + live.length + ')', onclick: function () { downloadZip(live, s.id + '-all-ads.zip'); } }) : null,
          canChange() ? h('button', { type: 'button', class: 'btn ' + (live.length ? 'ghost' : 'lime'), onclick: uploadForm }, [svg('up'), 'Upload ads']) : null,
        ]),
      ]),
      hero ? h('figure', { class: 'hero-ad' }, [adImg(hero, { width: hero.w, height: hero.h, loading: 'eager' }),
        h('figcaption', { text: hero.sizeName + ' · ' + (hero.kind === 'motion' ? 'motion' : 'still') })]) : null,
    ]));

    var panels = h('div', { class: 'ov-grid' });
    // Review progress: where the ads stand. Each part opens the Ads tab filtered to it.
    var total = approved + inReview + changes;
    var part = function (n, cls, name, status) {
      return h('li', {}, [h('button', { type: 'button', class: 'ov-legend', disabled: !n, onclick: function () { showStatus(status); } },
        [h('span', { class: 'dot status-' + cls, 'aria-hidden': 'true' }), h('b', { text: String(n) }), ' ' + name])]);
    };
    panels.appendChild(h('section', { class: 'panel ov-progress', 'aria-labelledby': 'ov-progress-h' }, [
      h('h3', { id: 'ov-progress-h', text: 'Review progress' }),
      total ? h('p', { class: 'ov-big' }, [h('b', { text: String(approved) }), ' of ' + plural(total, 'ad') + ' approved']) : h('p', { class: 'ov-big', text: 'No ads yet' }),
      total ? h('div', { class: 'bar', role: 'img', 'aria-label': approved + ' approved, ' + inReview + ' in review, ' + changes + ' need changes' }, [
        h('span', { class: 'status-approved', style: 'flex-grow:' + approved }), h('span', { class: 'status-in_review', style: 'flex-grow:' + inReview }), h('span', { class: 'status-needs_changes', style: 'flex-grow:' + changes })]) : null,
      total ? h('ul', { class: 'ov-legends' }, [part(approved, 'approved', 'approved', 'approved'), part(inReview, 'in_review', 'in review', 'in_review'), part(changes, 'needs_changes', 'need changes', 'needs_changes')]) : null,
      isEditor() && inReview ? h('button', { type: 'button', class: 'btn forest sm', onclick: reviewQueue }, ['Review ' + plural(inReview, 'ad'), svg('arrow')]) : null,
      !isEditor() && !approved ? h('p', { class: 'hint', text: 'Nothing is approved yet. Ads appear here once an editor approves them.' }) : null,
    ]));
    // About: dates, owner, links.
    var links = [[s.study_url, 'Reference'], [s.release_url, 'Second reference']].filter(function (l) { return l[0]; });
    var host = function (u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
    panels.appendChild(h('section', { class: 'panel ov-about', 'aria-labelledby': 'ov-about-h' }, [
      h('h3', { id: 'ov-about-h', text: 'About this campaign' }),
      h('dl', { class: 'specs' }, [
        h('dt', { text: 'Status' }), h('dd', {}, [campPill(s.status)]),
        h('dt', { text: 'Dates' }), h('dd', { text: dates(s.start_date, s.end_date) || 'Not set' }),
        h('dt', { text: 'Owner' }), h('dd', s.owner_email ? {} : { text: 'Not set' }, s.owner_email ? [personEl(s.owner_email, ' (' + s.owner_email + ')')] : null),
        h('dt', { text: 'Reviewer' }), h('dd', s.reviewer_email ? {} : { text: 'Every editor' }, s.reviewer_email ? [personEl(s.reviewer_email, ' (' + s.reviewer_email + ')')] : null),
        h('dt', { text: 'Created' }), h('dd', {}, [personEl(s.created_by, ', ' + fmtDate(String(s.created_at).slice(0, 10)))]),
      ]),
      links.length ? h('ul', { class: 'ov-links' }, links.map(function (l) {
        return h('li', {}, [h('a', { href: l[0], target: '_blank', rel: 'noopener' }, [h('span', { text: host(l[0]) }), svg('link')])]);
      })) : null,
      isEditor() ? h('div', { class: 'ov-foot' }, [
        h('button', { type: 'button', class: 'linkbtn', onclick: function () { campaignSetForm(D.set); } }, [svg('pen'), 'Edit details']),
        canChange() && !placementsUsed() ? h('button', { type: 'button', class: 'linkbtn quiet', text: 'Add where these ads run (optional)', onclick: function () { setTab('placements'); } }) : null,
      ]) : null,
    ]));
    // Placements, only when some are logged: they're optional.
    if (placementsUsed()) {
      panels.appendChild(h('section', { class: 'panel ov-places', 'aria-labelledby': 'ov-places-h' }, [
        h('h3', { id: 'ov-places-h', text: 'Where these ads run' }),
        h('ul', { class: 'uses' }, D.campaigns.slice(0, 4).map(function (k) {
          return h('li', {}, [h('span', { class: 'pill ' + k.status, text: CSTATUS[k.status] }), h('span', { class: 'name', text: k.name }),
            h('span', { class: 'muted-ink', text: [CHANNELS[k.channel] || k.channel, dates(k.start_date, k.end_date)].filter(Boolean).join(' · ') })]);
        })),
        h('button', { type: 'button', class: 'linkbtn', onclick: function () { setTab('placements'); } }, [D.campaigns.length > 4 ? 'All ' + D.campaigns.length + ' placements' : 'Open placements', svg('arrow')]),
      ]));
    }
    panels.appendChild(activityPanel());
    p.appendChild(panels);
  }
  // Ads tab, filtered to one status (from the Overview's progress).
  function showStatus(st) { f.status = st; saveF(); setTab('ads'); renderToolbar(); renderGrid(); }

  // Recent activity: the activity log for this campaign plus the latest comments on its ads.
  function sayActivity(a) {
    var d = a.detail || {}, who = person(a.actor);
    switch (a.action) {
      case 'copy_updated': return who + ' edited the copy (' + plural((d.changed || []).length, 'change') + ')';
      case 'ads_rerendered': return who + ' updated ' + plural(d.count || 0, 'ad') + (d.failed ? ' (' + d.failed + ' failed)' : '');
      case 'ads_uploaded': return who + ' uploaded ' + plural(d.count || 0, 'ad');
      case 'campaign_created': return who + ' created the campaign';
      case 'campaign_updated': return who + ' edited the campaign details';
      case 'campaign_archived': return who + ' archived the campaign';
      case 'campaign_restored': return who + ' restored the campaign';
      case 'placement_created': return who + ' added the placement “' + (d.name || '') + '”';
      case 'placement_deleted': return who + ' removed the placement “' + (d.name || '') + '”';
      case 'file_uploaded': return who + ' added the file “' + (d.name || '') + '”';
      case 'file_deleted': return who + ' removed the file “' + (d.name || '') + '”';
      case 'ad_deleted': return who + ' deleted the ad “' + (d.title || '') + '”';
      case 'ad_restored': return who + ' restored the ad “' + (d.name || '') + '”';
      case 'file_restored': return who + ' restored the file “' + (d.name || '') + '”';
      case 'placement_restored': return who + ' restored the placement “' + (d.name || '') + '”';
      case 'setting_changed': return who + ' turned ' + (d.value ? 'on' : 'off') + ' “' + (d.setting === 'separate_reviewer' ? 'A different person must approve each ad' : d.setting) + '”';
      default: return who + ' ' + String(a.action).replace(/_/g, ' ');
    }
  }
  function activityPanel() {
    var items = (D.activity || []).map(function (a) { return { at: a.created_at, text: sayActivity(a), by: a.actor }; })
      .concat((D.comments || []).map(function (c) {
        return { at: c.created_at, text: person(c.author_email) + (c.type === 'content' ? ' suggested a change on ' : ' commented on ') + (c.ad_title || 'an ad'), quote: c.body, ad: c.ad_id, by: c.author_email };
      }))
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 8);
    return h('section', { class: 'panel ov-activity', 'aria-labelledby': 'ov-act-h' }, [
      h('h3', { id: 'ov-act-h', text: 'Recent activity' }),
      items.length ? h('ul', { class: 'fb-list' }, items.map(function (i) {
        return h('li', {}, [h('div', { class: 'by' }, [avatar(i.by, 'xs'), h('b', { text: i.text }), '· ' + ago(i.at),
          i.ad && byId(i.ad) ? h('button', { type: 'button', class: 'linkbtn', style: 'margin-left:auto', text: 'Open ad', onclick: function () { openDetail(i.ad); } }) : null]),
          i.quote ? h('p', { text: '“' + i.quote + '”' }) : null]);
      })) : h('p', { class: 'hint', text: 'Nothing yet. Uploads, copy edits and comments show up here.' }),
    ]);
  }

  // ---------------------------------------------------------------- filtering
  function visible() {
    return M.ads.filter(function (c) {
      if (f.status === 'active' ? c.status === 'archived' : f.status !== 'all' && c.status !== f.status) return false;
      if (f.show !== 'all' && c.variant !== f.show) return false;
      if (f.sizes.length && f.sizes.indexOf(c.size) < 0) return false;
      if (f.headline !== 'all' && c.headline !== f.headline) return false;
      if (!matches(c, f.q)) return false;
      return true;
    });
  }
  function saveF() { if (D) save('filters:' + D.set.id, f); }
  function setF(k, v) { f[k] = v; saveF(); renderToolbar(); renderGrid(); }
  function words(s) { return String(s || '').toLowerCase(); }
  function matches(c, q) {
    if (!q) return true;
    var hay = words([c.headlineText, c.title, c.desc, c.size, c.w + '×' + c.h, c.sizeName, VARIANTS[c.variant], ASTATUS[c.status], c.format].join(' '));
    return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (t) { return hay.indexOf(t) >= 0; });
  }

  function renderToolbar() {
    var bar = $('[data-toolbar]');
    bar.innerHTML = '';
    var show = h('div', { class: 'fgroup', role: 'group', 'aria-label': 'Show' }, [h('span', { class: 'lbl', 'aria-hidden': 'true', text: 'Show' })]);
    [['all', 'All']].concat(M.variants.map(function (v) { return [v, VARIANTS[v]]; })).forEach(function (s) {
      show.appendChild(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(f.show === s[0]), text: s[1], onclick: function () { setF('show', s[0]); } }));
    });
    var sizes = h('div', { class: 'fgroup', role: 'group', 'aria-label': 'Sizes' }, [h('span', { class: 'lbl', 'aria-hidden': 'true', text: 'Size' })]);
    M.sizes.forEach(function (s) {
      var on = f.sizes.indexOf(s.id) >= 0, k = 14 / Math.max(s.w, s.h);
      sizes.appendChild(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), title: s.name, 'aria-label': s.w + '×' + s.h + ' ' + s.name,
        onclick: function () { var a = f.sizes.slice(), i = a.indexOf(s.id); if (i < 0) a.push(s.id); else a.splice(i, 1); setF('sizes', a); } },
        [h('span', { class: 'shape', 'aria-hidden': 'true', style: 'width:' + Math.max(3, Math.round(s.w * k)) + 'px;height:' + Math.max(3, Math.round(s.h * k)) + 'px' }), s.w + '×' + s.h]));
    });
    var hs = h('select', { class: 'input', 'aria-label': 'Headline', onchange: function (e) { setF('headline', e.target.value); } },
      [h('option', { value: 'all', text: 'All headlines' })].concat(M.headlines.map(function (x) { return h('option', { value: x.id, selected: f.headline === x.id, text: x.text }); })));
    var st = h('select', { class: 'input', 'aria-label': 'Status', onchange: function (e) { setF('status', e.target.value); } },
      [['active', 'All but archived'], ['all', 'Every status']].concat(Object.keys(ASTATUS).map(function (k) { return [k, ASTATUS[k]]; }))
        .map(function (o) { return h('option', { value: o[0], selected: f.status === o[0], text: o[1] }); }));
    var grp = h('select', { class: 'input', 'aria-label': 'Group by', onchange: function (e) { setF('group', e.target.value); } }, [
      h('option', { value: 'size', selected: f.group === 'size', text: 'Group by size' }),
      h('option', { value: 'headline', selected: f.group === 'headline', text: 'Group by headline' })]);
    var d0 = defaults();
    var any = f.show !== 'all' || f.sizes.length || f.headline !== 'all' || f.status !== d0.status || f.q;
    var search = h('input', { class: 'input tb-search', type: 'search', placeholder: 'Search ads…', value: f.q || '', 'aria-label': 'Search ads' });
    search.addEventListener('input', function () { clearTimeout(search._t); search._t = setTimeout(function () { f.q = search.value.trim(); saveF(); renderGrid(); }, 150); });
    var views = h('div', { class: 'seg', role: 'group', 'aria-label': 'View' }, [['grid', 'Grid'], ['matrix', 'Matrix']].map(function (v) {
      return h('button', { type: 'button', 'aria-pressed': String(f.view === v[0]), text: v[1], onclick: function () { setF('view', v[0]); } });
    }));
    var inReview = M.ads.filter(function (a) { return a.status === 'in_review'; }).length;
    bar.appendChild(h('div', { class: 'tb-top' }, [search, views,
      h('button', { type: 'button', class: 'btn line sm', html: ICON.dl + ' Download kit', onclick: kitForm }),
      isEditor() && inReview ? h('button', { type: 'button', class: 'btn forest sm', text: 'Review (' + inReview + ')', title: 'Step through ads waiting for review', onclick: reviewQueue }) : null,
      canChange() ? h('button', { type: 'button', class: 'btn line sm', 'data-upload': '', onclick: uploadForm }, [svg('up'), 'Upload ads']) : null]));
    if (f.view !== 'matrix') bar.appendChild(show);
    bar.appendChild(sizes);
    bar.appendChild(h('div', { class: 'fgroup' }, [hs, st, f.view !== 'matrix' ? grp : null, any ? h('button', { type: 'button', class: 'linkbtn', text: 'Clear filters', onclick: function () {
      var keep = { group: f.group, view: f.view, matrix: f.matrix }; f = Object.assign(defaults(), keep); saveF(); renderToolbar(); renderGrid(); } }) : null]));
  }

  // ---------------------------------------------------------------- grid
  function card(c) {
    var x = c.stats, on = picked.has(c.id), badges = [statusPill(c.status)];
    if (x.up) badges.push(h('span', { class: 'pill up', title: 'Approved by ' + x.up, }, [svg('check'), String(x.up)]));
    if (x.down) badges.push(h('span', { class: 'pill down', title: x.down + ' asked for changes', }, [svg('pen'), String(x.down)]));
    if (x.comments) badges.push(h('span', { class: 'pill', title: x.comments + ' comments', }, [svg('chat'), String(x.comments)]));
    if (x.campaigns.length) badges.push(h('span', { class: 'pill live', text: 'In ' + plural(x.campaigns.length, 'placement') }));
    if (c.meta && c.meta.overrides) badges.push(h('span', { class: 'pill', title: 'This ad has its own text, different from the rest of the campaign', text: 'Own copy' }));
    if (updating(c)) badges.unshift(h('span', { class: 'pill updating', text: 'Updating…' }));
    var w = Math.min(c.w, 728), scale = w / c.w;
    var frame = h('button', { type: 'button', class: 'frame' + (c.kind === 'motion' ? ' is-motion' : ''), 'aria-label': 'Open ' + label(c), onclick: function () { openDetail(c.id); } },
      [adImg(c, { width: w, height: Math.round(c.h * scale) })]);
    return h('article', { class: 'card' + (on ? ' picked' : ''), style: 'width:' + (w + 28) + 'px', 'data-id': c.id }, [
      h('button', { type: 'button', class: 'pick', role: 'checkbox', 'aria-checked': String(on), 'aria-label': 'Select ' + label(c), html: on ? ICON.check : '', onclick: function () { togglePick(c.id); } }),
      frame,
      h('div', { class: 'meta' }, [
        h('p', { class: 'title', text: c.headlineText }),
        h('div', { class: 'sub' }, [h('span', { class: 'pill' + (c.kind === 'motion' ? ' motion' : ''), text: VARIANTS[c.variant] || 'Other' }),
          h('span', { class: c.bytes > LIMIT ? 'danger' : null, text: c.format + ' · ' + kb(c.bytes) })]),
        h('div', { class: 'sub' }, badges),
        c.start || c.end ? h('div', { class: 'sub', text: 'Runs ' + dates(c.start, c.end) }) : null,
        h('div', { class: 'row' }, [
          h('button', { type: 'button', class: 'btn line sm', text: 'Details', onclick: function () { openDetail(c.id); } }),
          isEditor() ? h('button', { type: 'button', class: 'btn forest sm', text: 'Edit', 'aria-label': 'Edit ' + label(c), onclick: function () { openDetail(c.id, false, true); } }) : null,
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'iconbtn', title: 'Download ' + fileName(c), 'aria-label': 'Download ' + fileName(c), html: ICON.dl, onclick: function () { downloadOne(c); } }),
        ]),
      ]),
    ]);
  }
  function renderGrid() {
    var grid = $('[data-grid]');
    grid.innerHTML = '';
    if (!M.ads.length) {
      grid.appendChild(h('div', { class: 'empty' }, [h('h3', { text: 'No ads in this campaign yet' }),
        h('p', { text: canChange() ? 'Upload JPEG, GIF, PNG or WebP files to start.' : 'Editors upload a campaign’s ads. They’ll appear here.' }),
        canChange() ? h('button', { type: 'button', class: 'btn forest', style: 'margin-top:14px', onclick: uploadForm }, [svg('up'), 'Upload ads']) : null]));
      return;
    }
    var list = visible();
    if (!list.length) {
      var waiting = f.status === 'approved' && M.ads.some(function (a) { return a.status === 'in_review'; }) && !M.ads.some(function (a) { return a.status === 'approved'; });
      if (!isEditor() && !M.ads.length) {
        grid.appendChild(h('div', { class: 'empty' }, [h('h3', { text: 'No approved ads yet' }), h('p', { text: 'Ads appear here once an editor approves them.' })]));
        return;
      }
      grid.appendChild(h('div', { class: 'empty' }, waiting
        ? [h('h3', { text: 'No approved ads yet' }), h('p', { text: 'These ads are still being reviewed and may change. You can look at them, but check with an editor before using one.' }),
          h('button', { type: 'button', class: 'btn line', style: 'margin-top:14px', text: 'Show ads in review', onclick: function () { setF('status', 'active'); } })]
        : [h('h3', { text: 'No ads match these filters' }), h('p', { text: 'Try another size, headline or status, or clear the filters.' })]));
      return;
    }
    if (f.view === 'matrix') { renderMatrix(grid, list); return; }
    var groups = f.group === 'headline'
      ? M.headlines.map(function (x) { return { title: x.text, dim: '', items: list.filter(function (c) { return c.headline === x.id; }) }; })
      : M.sizes.map(function (s) { return { title: s.name, dim: s.w + ' × ' + s.h, items: list.filter(function (c) { return c.size === s.id; }) }; });
    groups.forEach(function (g) {
      if (!g.items.length) return;
      var all = g.items.every(function (c) { return picked.has(c.id); });
      grid.appendChild(h('section', { class: 'group', 'aria-label': g.title }, [
        h('div', { class: 'group-head' }, [h('h2', { text: g.title }), g.dim ? h('span', { class: 'dim', text: g.dim }) : null, h('span', { class: 'dim', text: g.items.length + ' ads' }),
          h('button', { type: 'button', class: 'linkbtn', text: all ? 'Clear selection' : 'Select all ' + g.items.length, onclick: function () {
            g.items.forEach(function (c) { if (all) picked.delete(c.id); else picked.add(c.id); }); renderGrid(); renderSelbar(); } })]),
        h('div', { class: 'cards' }, g.items.map(card)),
      ]));
    });
    grid.classList.toggle('selecting', picked.size > 0);
  }
  // Matrix: headlines down, sizes across, one version at a time. The whole set on one screen.
  function renderMatrix(grid, list) {
    var vs = M.variants.length ? M.variants : ['other'];
    if (vs.indexOf(f.matrix) < 0) f.matrix = vs[0];
    grid.appendChild(h('div', { class: 'seg', role: 'group', 'aria-label': 'Version', style: 'margin-bottom:14px' }, vs.map(function (v) {
      return h('button', { type: 'button', 'aria-pressed': String(f.matrix === v), text: VARIANTS[v], onclick: function () { setF('matrix', v); } });
    })));
    var inView = list.filter(function (c) { return c.variant === f.matrix; });
    var sizes = M.sizes.filter(function (s) { return inView.some(function (c) { return c.size === s.id; }); });
    var heads = M.headlines.filter(function (x) { return inView.some(function (c) { return c.headline === x.id; }); });
    var cell = function (x, s) {
      var c = list.find(function (a) { return a.headline === x.id && a.size === s.id && a.variant === f.matrix; });
      if (!c) return h('td', { class: 'mx-empty', text: '—' });
      var k = Math.min(1, 150 / c.w, 110 / c.h);
      var b = h('button', { type: 'button', class: 'mx-cell', 'aria-label': 'Open ' + label(c) + ': ' + c.headlineText, onclick: function () { openDetail(c.id); } },
        [adImg(c, { width: Math.round(c.w * k), height: Math.round(c.h * k) }), h('span', { class: 'dot status-' + c.status, title: ASTATUS[c.status] })]);
      return h('td', {}, [b]);
    };
    grid.appendChild(h('div', { class: 'mx-wrap' }, [h('table', { class: 'matrix' }, [
      h('thead', {}, [h('tr', {}, [h('th', { scope: 'col', text: 'Headline' })].concat(sizes.map(function (s) { return h('th', { scope: 'col' }, [s.w + '×' + s.h, h('small', { text: s.name })]); })))]),
      h('tbody', {}, heads.map(function (x) { return h('tr', {}, [h('th', { scope: 'row', text: x.text })].concat(sizes.map(function (s) { return cell(x, s); }))); })),
    ])]));
  }
  function togglePick(id) {
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    var el = document.querySelector('.card[data-id="' + id + '"]');
    if (el) { var on = picked.has(id); el.classList.toggle('picked', on); var b = $('.pick', el); b.setAttribute('aria-checked', String(on)); b.innerHTML = on ? ICON.check : ''; }
    $('[data-grid]').classList.toggle('selecting', picked.size > 0);
    renderSelbar();
  }

  function renderSelbar() {
    var bar = $('[data-selbar]');
    bar.innerHTML = '';
    bar.hidden = picked.size === 0 || tab !== 'ads';
    if (!picked.size) return;
    var list = M.ads.filter(function (c) { return picked.has(c.id); });
    // Placements are optional: the menu only shows once a campaign has some.
    var sel = canChange() && placementsUsed() ? h('select', { class: 'input', 'aria-label': 'Add selected ads to a placement' },
      [h('option', { value: '', text: 'Add to placement…' })].concat(D.campaigns.map(function (c) { return h('option', { value: c.id, text: c.name }); }), [h('option', { value: 'new', text: '+ New placement' })])) : null;
    if (sel) sel.addEventListener('change', function () {
      if (sel.value === 'new') return campaignForm(null, Array.from(picked));
      if (sel.value) addToCampaign(parseInt(sel.value, 10), Array.from(picked)).then(function () { picked.clear(); renderGrid(); renderSelbar(); });
    });
    var st = h('select', { class: 'input', 'aria-label': 'Set status of selected ads' },
      [h('option', { value: '', text: 'Set status…' })].concat(Object.keys(ASTATUS).map(function (k) { return h('option', { value: k, text: ASTATUS[k] }); })));
    st.addEventListener('change', function () {
      if (!st.value) return;
      var v = st.value;
      bulkStatus(list, v);
    });
    [h('span', {}, [h('b', { text: String(picked.size) }), ' selected']),
      h('button', { type: 'button', class: 'btn lime sm', html: ICON.dl + ' Download .zip', onclick: function () { downloadZip(list, M.set.id + '-' + list.length + '-ads.zip'); } }),
      isEditor() ? h('button', { type: 'button', class: 'btn forest sm', onclick: function () { bulkStatus(list, 'approved'); } }, [svg('check'), 'Approve']) : null,
      sel, isEditor() ? st : null,
      h('button', { type: 'button', class: 'linkbtn', text: 'Clear', onclick: function () { picked.clear(); renderGrid(); renderSelbar(); } }),
    ].forEach(function (k) { if (k) bar.appendChild(k); });
  }

  function bulkStatus(list, v) {
    return api('ads', { method: 'PATCH', body: { ids: list.map(function (c) { return c.id; }), status: v, set_id: M.set.id } })
      .then(function () { toast(list.length + ' ad' + (list.length > 1 ? 's' : '') + ' marked ' + ASTATUS[v].toLowerCase()); picked.clear(); return refresh(); })
      .catch(function (e) { toast(e.message); });
  }

  // ---------------------------------------------------------------- review queue (editors): step through ads in review
  function reviewQueue() {
    // Oldest first, like the review queue page: what has waited longest gets looked at first.
    var queue = M.ads.filter(function (a) { return a.status === 'in_review'; }).sort(function (a, b) { return a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0; }), i = 0, approved = 0, changes = 0;
    if (!queue.length) return toast('Nothing waiting for review.');
    var body = h('div', { class: 'rq' });
    var dlg = $('[data-form]');
    dlg.classList.add('wide');
    // One decision at a time: a second click (or key) while the first is still saving would decide the same ad twice
    // and skip the next one, so the buttons wait until it's saved.
    var busy = false;
    var act = function (status) {
      if (busy) return;
      var c = queue[i], note = body.querySelector('.rq-note');
      if (status === 'approved' && !mayApprove(c)) return toast('You uploaded or last edited this ad, so another editor needs to approve it.');
      busy = true;
      body.querySelectorAll('.rq-actions button').forEach(function (b) { b.disabled = true; });
      var reqs = [api('ads/' + c.id, { method: 'PATCH', body: { status: status } }), api('ads/' + c.id + '/review', { method: 'POST', body: { value: status === 'approved' ? 1 : -1 } })];
      if (status === 'needs_changes' && note && note.value.trim()) reqs.push(api('ads/' + c.id + '/comments', { method: 'POST', body: { type: 'design', body: note.value.trim() } }));
      Promise.all(reqs).then(function () { busy = false; c.status = status; if (status === 'approved') approved++; else changes++; i++; paint(); })
        .catch(function (e) { busy = false; toast(e.message); paint(); });
    };
    function paint() {
      body.innerHTML = '';
      if (i >= queue.length) {
        body.appendChild(h('div', { class: 'empty' }, [h('h3', { text: 'All done' }), h('p', { text: approved + ' approved, ' + changes + ' sent back for changes.' }),
          h('button', { type: 'button', class: 'btn forest', style: 'margin-top:14px', text: 'Close', onclick: function () { dlg.close(); } })]));
        return;
      }
      var c = queue[i];
      body.appendChild(h('p', { class: 'rq-count', text: (i + 1) + ' of ' + queue.length + ' · ' + label(c) }));
      body.appendChild(h('div', { class: 'rq-stage' }, [adImg(c, { width: c.w, height: c.h, loading: 'eager' })]));
      body.appendChild(h('p', { class: 'rq-head', text: c.headlineText }));
      body.appendChild(h('label', { class: 'rq-field' }, [h('input', { class: 'input rq-note', placeholder: 'What should change? (optional)', 'aria-label': 'Note for needs changes', 'aria-describedby': 'rq-note-hint' }),
        h('span', { class: 'hint', id: 'rq-note-hint', text: 'Sent as a comment with “Needs changes”.' })]));
      body.appendChild(h('div', { class: 'rq-actions' }, [
        h('button', { type: 'button', class: 'btn line', disabled: i === 0, onclick: function () { if (!busy) { i--; paint(); } } }, [svg('back'), 'Back']),
        h('button', { type: 'button', class: 'btn line', onclick: function () { if (!busy) { i++; paint(); } } }, ['Skip', svg('arrow')]),
        h('span', { style: 'flex:1' }),
        h('button', { type: 'button', class: 'btn line', html: ICON.pen + ' Needs changes <kbd>N</kbd>', onclick: function () { act('needs_changes'); } }),
        h('button', { type: 'button', class: 'btn forest', html: ICON.check + ' Approve <kbd>A</kbd>', disabled: !mayApprove(c), title: mayApprove(c) ? '' : 'Another editor needs to approve your own uploads and edits', onclick: function () { act('approved'); } }),
      ]));
      if (!mayApprove(c)) body.appendChild(h('p', { class: 'hint', text: 'You uploaded or last edited this ad, so another editor needs to approve it.' }));
    }
    var key = function (e) {
      if (!dlg.open || /input|textarea/i.test(e.target.tagName) || i >= queue.length) return;
      if (e.key === 'a' || e.key === 'A') { e.preventDefault(); act('approved'); }
      else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); act('needs_changes'); }
      else if (busy) return;
      else if (e.key === 'ArrowRight') { i++; paint(); } else if (e.key === 'ArrowLeft' && i > 0) { i--; paint(); }
    };
    document.addEventListener('keydown', key);
    dlg.addEventListener('close', function done() { document.removeEventListener('keydown', key); dlg.classList.remove('wide'); dlg.removeEventListener('close', done); refresh(); });
    paint();
    sheet('Review ads', body).querySelector('.sheet-head h2').after(helpLink('review-queue', 'The review queue'));
  }

  // ---------------------------------------------------------------- download kits
  var KITS = [['every', 'Every size', null], ['mobile', 'Mobile', ['320x50', '300x250', '336x280']], ['desktop', 'Desktop', ['728x90', '300x600', '160x600', '300x250', '336x280']]];
  function kitForm() {
    var kit = 'every', head = 'all', vs = {}, approvedOnly = !isEditor() || M.ads.some(function (a) { return a.status === 'approved'; });
    M.variants.forEach(function (v) { vs[v] = true; });
    var out = h('div', { class: 'kit' });
    var pick = function () {
      var sizes = KITS.find(function (k) { return k[0] === kit; })[2];
      return M.ads.filter(function (a) {
        return a.status !== 'archived' && (!approvedOnly || a.status === 'approved') && vs[a.variant] && (head === 'all' || a.headline === head) && (!sizes || sizes.indexOf(a.size) >= 0);
      });
    };
    function paint() {
      var list = pick(), bytes = list.reduce(function (n, a) { return n + a.bytes; }, 0);
      out.innerHTML = '';
      out.appendChild(h('fieldset', { class: 'kit-set' }, [h('legend', { text: 'Sizes' }), h('div', { class: 'seg' }, KITS.map(function (k) {
        return h('button', { type: 'button', 'aria-pressed': String(kit === k[0]), text: k[1] + (k[2] ? ' (' + k[2].length + ')' : ''), onclick: function () { kit = k[0]; paint(); } });
      }))]));
      out.appendChild(h('label', { class: 'ef' }, ['Headline', h('select', { class: 'input', onchange: function (e) { head = e.target.value; paint(); } },
        [h('option', { value: 'all', text: 'All headlines' })].concat(M.headlines.map(function (x) { return h('option', { value: x.id, selected: head === x.id, text: x.text }); })))]));
      out.appendChild(h('fieldset', { class: 'kit-set' }, [h('legend', { text: 'Versions' })].concat(M.variants.map(function (v) {
        var cb = h('input', { type: 'checkbox', checked: vs[v] }); cb.addEventListener('change', function () { vs[v] = cb.checked; paint(); });
        return h('label', { class: 'kit-check' }, [cb, VARIANTS[v]]);
      }))));
      var ap = h('input', { type: 'checkbox', checked: approvedOnly }); ap.addEventListener('change', function () { approvedOnly = ap.checked; paint(); });
      out.appendChild(h('label', { class: 'kit-check' }, [ap, 'Approved ads only (recommended)']));
      out.appendChild(h('div', { class: 'foot' }, [h('span', { class: 'ed-sum', style: 'color:var(--yondr-moss)', text: list.length ? list.length + ' ads · ' + (bytes / 1e6).toFixed(1) + ' MB' : 'No ads match. ' + (approvedOnly ? 'None are approved yet; untick “Approved only” to include ads in review.' : '') }),
        h('button', { type: 'button', class: 'btn lime', disabled: !list.length, html: ICON.dl + ' Download zip', onclick: function () {
          var name = M.set.id + '-' + kit + (head !== 'all' ? '-' + head : '') + '.zip';
          downloadZip(list, name); $('[data-form]').close();
        } })]));
    }
    paint();
    var dlg = sheet('Download a kit', h('div', { style: 'padding:20px' }, [h('p', { class: 'hint', style: 'margin:0 0 14px;font-size:14px;color:var(--yondr-moss)', text: 'Pick what the campaign needs and get it as one zip, sorted into still/ and motion/ folders by size.' }), out]));
    dlg.querySelector('.sheet-head h2').after(helpLink('kits', 'Download kits'));
  }

  // ---------------------------------------------------------------- detail
  // edit: open straight into edit mode (editors). Deep link: #ad=<id>/edit
  function openDetail(id, keepHash, edit) {
    var c = byId(id);
    if (!c) return;
    var dlg = $('[data-detail]');
    if (dlg._busy) return;
    detailId = id;
    dlg._edit = !!edit && isEditor();
    if (!keepHash) history.replaceState(null, '', '#ad=' + id + (dlg._edit ? '/edit' : ''));
    renderDetail(c);
    if (!dlg.open) dlg.showModal();
    if (!dlg._edit) loadComments(c);
  }
  function editHere(c) { openDetail(c.id, false, true); }
  function renderEdit(c) {
    var dlg = $('[data-detail]');
    var body = h('div', { class: 'sheet-body' });
    var done = function () { dlg._edit = false; history.replaceState(null, '', '#ad=' + c.id); };
    dlg.innerHTML = '';
    dlg.appendChild(h('div', { class: 'sheet-head' }, [
      h('h2', { id: 'detail-title', text: 'Editing · ' + label(c) }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', html: ICON.x, onclick: function () { if (!dlg._busy) dlg.close(); } }),
    ]));
    dlg.appendChild(body);
    var cb = {
      cancel: function () { done(); renderDetail(c); loadComments(c); },
      busy: function (b) { dlg._busy = b; dlg.classList.toggle('is-busy', b); },
      saved: function () { done(); refresh().then(function () { var n = byId(c.id); if (n && dlg.open) { renderDetail(n); loadComments(n); } }); },
    };
    body.appendChild(h('p', { class: 'loading', style: 'padding:24px', text: 'Loading the editor…' }));
    needEditor().then(function () {
      if (!dlg.open || !dlg._edit) return;
      if (canEditText(c)) window.YondrEditor.editAd(editorApi(), c, body, cb);
      else window.YondrEditor.replaceFile(editorApi(), c, body, cb);
    }).catch(function (e) { body.innerHTML = ''; body.appendChild(h('p', { class: 'notice', text: e.message })); });
  }
  function step(d) {
    var list = visible(), i = list.findIndex(function (c) { return c.id === detailId; });
    if (i < 0) { list = M.ads; i = list.findIndex(function (c) { return c.id === detailId; }); }
    openDetail(list[(i + d + list.length) % list.length].id);
  }
  function renderDetail(c) {
    var dlg = $('[data-detail]'), x = c.stats, zoom = dlg._zoom || 1;
    if (dlg._edit) return renderEdit(c);
    var img = adImg(c, { width: c.w * zoom, height: c.h * zoom, loading: 'eager' });
    var tools = [h('button', { type: 'button', class: 'btn line sm', 'aria-pressed': String(zoom === 2), text: zoom === 2 ? 'Actual size' : 'Zoom 2×', onclick: function () { dlg._zoom = zoom === 2 ? 1 : 2; renderDetail(c); } })];
    if (c.kind === 'motion') tools.unshift(h('button', { type: 'button', class: 'btn line sm', onclick: function () { img._playing = true; play(img); } }, [svg('replay'), 'Replay']));
    var specs = [['File', fileName(c)], ['Size', c.sizeName + ', ' + c.w + ' × ' + c.h + ' px'], ['Format', c.format + (c.kind === 'motion' ? ' (animated)' : '')],
      ['File size', kb(c.bytes) + (c.bytes > LIMIT ? ' — over the 150 KB limit most ad networks set' : ' (limit 150 KB)')]];
    if (c.duration) specs.push(['Animation', c.duration + ' s, plays twice (' + Math.round(c.duration * 2) + ' s), ends on the call to action']);
    specs.push(['Headline', c.headlineText]);
    if (c.desc && (c.size === '300x600' || c.size === '160x600' || c.headline === 'other')) specs.push(['Description', c.desc]);
    specs.push(['Added', person(c.uploadedBy) + ', ' + ago(c.created)]);

    // Status, title and campaign dates (editable).
    var title = h('input', { class: 'input', value: c.title, maxlength: 200 });
    var status = h('select', { class: 'input' }, Object.keys(ASTATUS).map(function (k) {
      return h('option', { value: k, selected: k === c.status, disabled: k === 'approved' && !mayApprove(c), text: ASTATUS[k] + (k === 'approved' && !mayApprove(c) ? ' (another editor approves your own ads)' : '') });
    }));
    var start = h('input', { class: 'input', type: 'date', value: c.start || '' });
    var end = h('input', { class: 'input', type: 'date', value: c.end || '' });
    var saveBtn = h('button', { type: 'submit', class: 'btn forest sm', text: 'Save' });
    var edit = h('form', { class: 'inline-form', onsubmit: function (e) {
      e.preventDefault(); saveBtn.disabled = true;
      api('ads/' + c.id, { method: 'PATCH', body: { title: title.value, status: status.value, campaign_start: start.value, campaign_end: end.value } })
        .then(function () { toast('Saved'); return refresh(); }).catch(function (er) { toast(er.message); }).then(function () { saveBtn.disabled = false; });
    } }, [
      h('label', {}, ['Status', status]),
      h('label', {}, ['Title', title]),
      h('label', {}, ['Runs from', start]),
      h('label', {}, ['Until', end]),
      h('div', { class: 'full', style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, [saveBtn,
        h('span', { style: 'font-size:12.5px;color:var(--yondr-moss)', text: 'Archived ads are hidden from the library but kept.' }),
        canChange() ? (D.set.cover_ad_id === c.id ? h('span', { class: 'pill', text: 'Campaign cover' })
          : h('button', { type: 'button', class: 'linkbtn', text: 'Use as the campaign’s cover', title: 'Show this ad on the campaign’s card and overview', onclick: function () {
            api('sets/' + encodeURIComponent(M.set.id), { method: 'PATCH', body: { cover_ad_id: c.id } }).then(function () { toast('This ad is now the campaign’s cover'); return refresh(); }).catch(function (er) { toast(er.message); });
          } })) : null,
        me && (c.uploadedBy === me || isAdmin()) ? h('button', { type: 'button', class: 'linkbtn danger', style: 'margin-left:auto', text: 'Delete ad', onclick: function () {
          if (!confirm('Delete this ad? It disappears from the library for everyone. Nothing is erased: an admin can restore it, with its file, reviews and comments, from People → Deleted items.')) return;
          api('ads/' + c.id, { method: 'DELETE' }).then(function () { dlg.close(); toast('Ad deleted. An admin can restore it.'); return refresh(); }).catch(function (er) { toast(er.message); });
        } }) : null]),
    ]);

    var canText = canEditText(c);
    var side = h('div', { class: 'side' }, [
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px' }, [
        h('button', { type: 'button', class: 'btn lime', html: ICON.dl + ' Download ' + c.format, onclick: function () { downloadOne(c); } }),
        isEditor() ? h('button', { type: 'button', class: 'btn forest', onclick: function () { editHere(c); } }, [svg('pen'), canText ? 'Edit text' : 'Replace file'])
          : h('button', { type: 'button', class: 'btn line', onclick: function () { suggest(c); } }, [svg('chat'), 'Suggest a change']),
        h('button', { type: 'button', class: 'btn line', text: 'Copy file name', onclick: function () { copy(fileName(c), 'File name'); } }),
      ]),
      !isEditor() && c.status !== 'approved' ? h('p', { class: 'notice', style: 'margin:0', text: 'Not approved yet. It may still change, so check with an editor before using it in a campaign.' }) : null,
      updating(c) ? h('p', { class: 'notice', style: 'margin:0', text: 'This ad is being updated. The new version appears when the update finishes.' }) : null,
      c.meta && c.meta.overrides ? h('p', { class: 'notice', style: 'margin:0', text: 'This ad has its own text, different from the rest of the campaign' + (isEditor() ? '. Edit text to change it or go back to the shared copy.' : '.') }) : null,
      h('section', {}, [h('h3', { text: 'Details' }), h('dl', { class: 'specs' }, specs.reduce(function (a, s) { return a.concat([h('dt', { text: s[0] }), h('dd', { text: s[1] })]); }, []))]),
      isEditor() ? h('section', {}, [h('h3', { text: 'Status & dates' }), edit])
        : h('section', {}, [h('h3', { text: 'Status' }), h('div', { class: 'sub' }, [statusPill(c.status), c.start || c.end ? ' Runs ' + dates(c.start, c.end) : null])]),
      h('section', {}, [h('h3', { text: 'Review' }), isEditor() ? h('div', { class: 'react' }, [
        h('button', { type: 'button', class: 'btn line sm up', 'aria-pressed': String(x.mine === 1), html: ICON.check + ' Approve' + (x.up ? ' · ' + x.up : ''), onclick: function () { review(c, x.mine === 1 ? 0 : 1); } }),
        h('button', { type: 'button', class: 'btn line sm down', 'aria-pressed': String(x.mine === -1), html: ICON.pen + ' Needs changes' + (x.down ? ' · ' + x.down : ''), onclick: function () { review(c, x.mine === -1 ? 0 : -1); } }),
      ]) : null, h('p', { 'data-reviewers': '', style: 'margin:8px 0 0;font-size:12.5px;color:var(--yondr-moss)' })]),
      usesSection(c),
      commentsSection(c),
    ]);
    dlg.innerHTML = '';
    dlg.appendChild(h('div', { class: 'sheet-head' }, [
      h('h2', { id: 'detail-title', text: label(c) }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Previous ad', html: ICON.prev, onclick: function () { step(-1); } }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Next ad', html: ICON.next, onclick: function () { step(1); } }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', html: ICON.x, onclick: function () { dlg.close(); } }),
    ]));
    dlg.appendChild(h('div', { class: 'sheet-body' }, [h('div', { class: 'detail' }, [
      h('div', { class: 'stagebox' }, [h('div', { class: 'canvas' }, [img]), h('div', { class: 'tools' }, tools)]), side])]));
  }
  // Placements this ad is in. Optional: only shown once the campaign logs placements (or the ad is in one).
  function usesSection(c) {
    if (!placementsUsed() && !c.stats.campaigns.length) return null;
    var used = c.stats.campaigns.map(campaign).filter(Boolean);
    var avail = D.campaigns.filter(function (k) { return c.stats.campaigns.indexOf(k.id) < 0; });
    var sel = h('select', { class: 'input', 'aria-label': 'Placement to add this ad to' },
      [h('option', { value: '', text: avail.length ? 'Choose a placement…' : 'No other placements' })].concat(avail.map(function (k) { return h('option', { value: k.id, text: k.name }); })));
    return h('section', {}, [
      h('h3', { text: 'Placements' }),
      used.length ? h('ul', { class: 'uses' }, used.map(function (k) {
        return h('li', {}, [h('span', { class: 'pill ' + k.status, text: CSTATUS[k.status] }), h('span', { class: 'name', text: k.name }),
          !canChange() ? null : h('button', { type: 'button', class: 'iconbtn', title: 'Remove from placement', 'aria-label': 'Remove from ' + k.name, html: ICON.x, onclick: function () { removeFromCampaign(k.id, [c.id]); } })]);
      })) : h('p', { style: 'margin:0;font-size:14px;color:var(--yondr-moss)', text: 'Not in a placement yet.' }),
      !canChange() || !avail.length ? null : h('div', { class: 'addrow', style: 'margin-top:10px' }, [sel,
        h('button', { type: 'button', class: 'btn forest sm', text: 'Add', onclick: function () { if (sel.value) addToCampaign(parseInt(sel.value, 10), [c.id]); } })]),
    ]);
  }
  // Viewers can't edit, so "Suggest a change" jumps to a copy comment on this ad.
  function suggest(c) {
    var chip = Array.prototype.find.call(document.querySelectorAll('[data-detail] .fgroup .chip'), function (b) { return b.textContent === 'Copy'; });
    if (chip) chip.click();
    var ta = $('[data-detail] textarea');
    if (ta) { ta.placeholder = 'What should this ad say or look like instead? Editors will see it on the ad.'; ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); ta.focus(); }
  }
  function commentsSection(c) {
    var type = 'design';
    var ta = h('textarea', { class: 'input', rows: 3, maxlength: 5000, placeholder: 'What works, what should change? Be specific: copy, colour, image, legibility…', 'aria-label': 'Your comment on this ad', 'aria-describedby': 'cm-mention-hint' });
    var chips = h('div', { class: 'fgroup', role: 'group', 'aria-label': 'Kind of comment' });
    FB_TYPES.forEach(function (t) {
      chips.appendChild(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(t[0] === type), text: t[1], onclick: function (e) {
        type = t[0]; chips.querySelectorAll('.chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
      } }));
    });
    var errEl = h('p', { class: 'err', role: 'alert' });
    var send = h('button', { type: 'submit', class: 'btn forest sm', text: 'Post comment' });
    var form = h('form', { class: 'form', onsubmit: function (e) {
      e.preventDefault();
      if (!ta.value.trim()) { errEl.textContent = 'Write a comment first.'; ta.focus(); return; }
      send.disabled = true; errEl.textContent = '';
      api('ads/' + c.id + '/comments', { method: 'POST', body: { type: type, body: ta.value } })
        .then(function (r) { ta.value = ''; c.stats.comments = r.items.length; paintComments(r); toast('Comment posted'); renderGrid(); })
        .catch(function (er) { errEl.textContent = er.message; })
        .then(function () { send.disabled = false; });
    } }, [chips, ta, h('span', { class: 'hint', id: 'cm-mention-hint', text: 'Type @ and someone’s name as in their email (e.g. @dana.lee) to mention them: they’re told in the bell, and by email unless they turned mentions off.' }), errEl, h('div', { class: 'foot' }, [send])]);
    return h('section', {}, [h('h3', { text: 'Comments' }), h('ul', { class: 'fb-list', 'data-comments': '' }, [h('li', { text: 'Loading…' })]), h('div', { style: 'height:12px' }), form]);
  }
  function paintComments(r) {
    var ul = $('[data-comments]');
    if (!ul) return;
    ul.innerHTML = '';
    if (!r.items.length) ul.appendChild(h('li', { style: 'color:var(--yondr-moss)', text: 'No comments yet. Be the first.' }));
    r.items.forEach(function (i) {
      var t = FB_TYPES.find(function (x) { return x[0] === i.type; });
      var ad = byId(i.ad_id);
      ul.appendChild(h('li', {}, [h('div', { class: 'by' }, [avatar(i.author_email, 'xs'), h('b', { text: person(i.author_email) }), '· ' + ago(i.created_at), h('span', { class: 'pill', text: t ? t[1] : 'Other' }),
        isEditor() && ad && i.type === 'content' ? h('button', { type: 'button', class: 'linkbtn', style: 'margin-left:auto', onclick: function () { editHere(ad); } }, [svg('pen'), 'Edit text']) : null]),
        h('p', { text: i.body })]));
    });
    var who = $('[data-reviewers]');
    if (who) {
      var up = r.reviews.filter(function (x) { return x.value === 1; }).map(function (x) { return person(x.email); });
      var dn = r.reviews.filter(function (x) { return x.value === -1; }).map(function (x) { return person(x.email); });
      who.textContent = '';
      if (r.reviews.length) who.appendChild(h('span', { class: 'y-av-stack' }, r.reviews.slice(0, 5).map(function (x) { return avatar(x.email, 'xs'); })));
      who.appendChild(document.createTextNode([up.length ? 'Approved by ' + up.join(', ') : '', dn.length ? 'Changes asked by ' + dn.join(', ') : ''].filter(Boolean).join(' · ')));
    }
  }
  function loadComments(c) { api('ads/' + c.id + '/comments').then(function (r) { if (detailId === c.id) paintComments(r); }).catch(function () {}); }
  function review(c, v) {
    api('ads/' + c.id + '/review', { method: 'POST', body: { value: v } }).then(function (r) {
      c.stats.up = r.up; c.stats.down = r.down; c.stats.mine = r.mine;
      renderDetail(c); loadComments(c); renderGrid();
    }).catch(function (e) { toast(e.message); });
  }

  // ---------------------------------------------------------------- data
  function refresh() {
    if (!D) return Promise.resolve();
    return api('sets/' + encodeURIComponent(D.set.id)).then(function (r) {
      if (!D || r.set.id !== D.set.id) return;
      D = r; sets = r.sets; me = r.me.email; M = model(D);
      if (HOME) HOME.stale = true;   // the Campaigns page's counts changed
      rerender();
    });
  }
  function rerender() {
    renderCampHeader(); renderTabs();
    if (tab === 'overview') renderOverview();
    if (tab === 'ads') { renderToolbar(); renderGrid(); adsDirty = false; } else adsDirty = true;
    renderSelbar();
    if (tab === 'placements') renderPlacements();
    if (tab === 'copy') renderCopy();
    if (tab === 'files') renderFiles();
    if (tab === 'edit' && window.YondrEditor) window.YondrEditor.render($('[data-panel="edit"]'), editorApi());
    var dlg = $('[data-detail]');
    if (dlg.open && detailId && byId(detailId)) { renderDetail(byId(detailId)); loadComments(byId(detailId)); }
  }
  function placementPath(id) { return 'sets/' + encodeURIComponent(M.set.id) + '/placements/' + id; }
  function addToCampaign(id, ids) {
    return api(placementPath(id) + '/ads', { method: 'POST', body: { add: ids } }).then(function () {
      toast('Added ' + plural(ids.length, 'ad') + ' to ' + (campaign(id) || {}).name); return refresh();
    }).catch(function (e) { toast(e.message); });
  }
  function removeFromCampaign(id, ids) {
    return api(placementPath(id) + '/ads', { method: 'POST', body: { remove: ids } }).then(function () { toast('Removed'); return refresh(); }).catch(function (e) { toast(e.message); });
  }

  // ---------------------------------------------------------------- forms (placement, upload, campaign)
  function sheet(titleText, body) {
    var dlg = $('[data-form]');
    dlg.innerHTML = '';
    dlg.appendChild(h('div', { class: 'sheet-head' }, [h('h2', { id: 'form-title', text: titleText }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', html: ICON.x, onclick: function () { dlg.close(); } })]));
    dlg.appendChild(h('div', { class: 'sheet-body' }, [body]));
    var det = $('[data-detail]');
    if (det.open) det.close();
    dlg.showModal();
    return dlg;
  }
  function field(name, lbl, input, hint) { input.name = name; return h('label', {}, [lbl, input, hint ? h('span', { class: 'hint', text: hint }) : null]); }
  function options(map, cur) { return Object.keys(map).map(function (k) { return h('option', { value: k, selected: k === cur, text: map[k] }); }); }

  // A placement (table `campaigns`): where and when this campaign's ads run.
  function campaignForm(existing, ids) {
    var c = existing || { name: '', channel: 'google-display', status: 'planned', start_date: '', end_date: '', owner_email: me || '', notes: '' };
    var name = h('input', { class: 'input', required: true, maxlength: 120, value: c.name || '', placeholder: 'e.g. Google Display, school leaders, Dec 2026' });
    var errEl = h('p', { class: 'err', role: 'alert' });
    var withSel = ids && ids.length ? h('input', { type: 'checkbox', checked: true }) : null;
    var form = h('form', { class: 'form', style: 'padding:20px', onsubmit: function (e) {
      e.preventDefault();
      var fd = new FormData(form), body = {};
      ['name', 'channel', 'status', 'start_date', 'end_date', 'owner_email', 'notes'].forEach(function (k) { body[k] = fd.get(k) || ''; });
      if (!existing && withSel && withSel.checked) body.ads = ids;
      errEl.textContent = '';
      (existing ? api(placementPath(existing.id), { method: 'PATCH', body: body }) : api('sets/' + encodeURIComponent(M.set.id) + '/placements', { method: 'POST', body: body }))
        .then(function (r) { dlg.close(); toast(existing ? 'Placement saved' : 'Placement added'); if (!existing) { openPlacement = r.id; if (body.ads) picked.clear(); } return refresh(); })
        .catch(function (er) { errEl.textContent = er.message; });
    } }, [
      field('name', 'Placement name', name),
      h('div', { class: 'two' }, [field('channel', 'Channel', h('select', { class: 'input' }, options(CHANNELS, c.channel))), field('status', 'Status', h('select', { class: 'input' }, options(CSTATUS, c.status)))]),
      h('div', { class: 'two' }, [field('start_date', 'Starts', h('input', { class: 'input', type: 'date', value: c.start_date || '' })), field('end_date', 'Ends', h('input', { class: 'input', type: 'date', value: c.end_date || '' }))]),
      field('owner_email', 'Owner', h('input', { class: 'input', type: 'email', 'data-people': true, autocomplete: 'off', value: c.owner_email || '', placeholder: 'Type a name' })),
      field('notes', 'Notes', h('textarea', { class: 'input', rows: 3, maxlength: 4000, placeholder: 'Audience, budget, placements, results…', text: c.notes || '' })),
      withSel ? h('label', { style: 'flex-direction:row;align-items:center;gap:10px;font-weight:600' }, [withSel, 'Include the ' + ids.length + ' selected ad' + (ids.length > 1 ? 's' : '')]) : null,
      errEl,
      h('div', { class: 'foot' }, [h('button', { type: 'button', class: 'btn line', text: 'Cancel', onclick: function () { dlg.close(); } }), h('button', { type: 'submit', class: 'btn forest', text: existing ? 'Save placement' : 'Add placement' })]),
    ]);
    var dlg = sheet(existing ? 'Edit placement' : 'New placement', form);
    dlg.querySelector('.sheet-head h2').after(helpLink('placements', 'Placements'));
    name.focus();
  }

  function uploadForm() {
    var queue = [];
    var list = h('ul', { class: 'uplist' });
    var input = h('input', { type: 'file', accept: 'image/jpeg,image/gif,image/png,image/webp', multiple: true, class: 'visually-hidden', id: 'up-files' });
    var drop = h('label', { class: 'drop', for: 'up-files' }, [h('b', { text: 'Drop ad files here or choose files' }), h('span', { text: 'JPEG, GIF, PNG or WebP. Most ad networks need each file under 150 KB.' })]);
    function add(files) {
      Array.prototype.forEach.call(files, function (file) {
        if (!/^image\/(jpeg|gif|png|webp)$/.test(file.type)) { toast(file.name + ' isn’t a JPEG, GIF, PNG or WebP'); return; }
        var item = { file: file, title: h('input', { class: 'input', value: file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '), 'aria-label': 'Title for ' + file.name }) };
        var src = URL.createObjectURL(file), dim = h('span', { class: 'ok', text: '…' });
        var img = h('img', { src: src, alt: '' });
        img.onload = function () { var s = img.naturalWidth + 'x' + img.naturalHeight; dim.textContent = img.naturalWidth + '×' + img.naturalHeight + (STANDARD[s] ? ' · ' + STANDARD[s] : ' · custom size'); };
        item.row = h('li', {}, [img, h('div', {}, [item.title, h('div', { style: 'margin-top:4px;display:flex;gap:10px;flex-wrap:wrap' }, [dim,
          h('span', { class: file.size > LIMIT ? 'warn' : 'ok', text: kb(file.size) + (file.size > LIMIT ? ' · over 150 KB' : '') })])]),
          h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove ' + file.name, html: ICON.x, onclick: function () { queue.splice(queue.indexOf(item), 1); item.row.remove(); } })]);
        queue.push(item); list.appendChild(item.row);
      });
    }
    input.addEventListener('change', function () { add(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { add(e.dataTransfer.files); });
    var variant = h('select', { class: 'input' }, [h('option', { value: '', text: 'Work it out (GIFs that move = motion)' })].concat(options({ pouch: 'Pouch still', 'in-use': 'In-use still', motion: 'Motion', other: 'Other' })));
    var errEl = h('p', { class: 'err', role: 'alert' });
    var go = h('button', { type: 'submit', class: 'btn forest', text: 'Upload' });
    var form = h('form', { class: 'form', style: 'padding:20px', onsubmit: function (e) {
      e.preventDefault();
      if (!queue.length) { errEl.textContent = 'Add at least one file.'; return; }
      var fd0 = new FormData(form), done = 0;
      go.disabled = true; errEl.textContent = '';
      queue.reduce(function (p, item) {
        return p.then(function () {
          var fd = new FormData();
          fd.append('file', item.file);
          fd.append('title', item.title.value);
          ['headline', 'status', 'campaign_start', 'campaign_end'].forEach(function (k) { fd.append(k, fd0.get(k) || ''); });
          if (variant.value) fd.append('variant', variant.value);
          go.textContent = 'Uploading ' + (done + 1) + ' of ' + queue.length + '…';
          var poster = item.file.type === 'image/gif' ? needEditor().then(function () { return window.YondrRender.posterFromFile(item.file); }).catch(function () { return null; }) : Promise.resolve(null);
          return poster.then(function (pb) {
            if (pb) fd.append('poster', new File([pb], 'poster.jpg', { type: 'image/jpeg' }));
            return api('sets/' + encodeURIComponent(M.set.id) + '/ads', { method: 'POST', body: fd });
          }).then(function () { done++; item.row.style.opacity = '.45'; });
        });
      }, Promise.resolve()).then(function () {
        api('sets/' + encodeURIComponent(M.set.id) + '/rerendered', { method: 'POST', body: { kind: 'upload', count: done } }).catch(function () {});
        dlg.close(); toast('Uploaded ' + plural(done, 'ad') + ' to ' + M.set.name + '. Reviewers have been told.'); f.status = 'active'; saveF();
        return refresh().then(function () { if (tab !== 'ads') setTab('ads'); });
      })
        .catch(function (er) { errEl.textContent = er.message + (done ? ' (' + done + ' uploaded before this.)' : ''); go.disabled = false; go.textContent = 'Upload'; });
    } }, [
      input, drop, list,
      field('headline', 'Headline the ads show', h('input', { class: 'input', maxlength: 200, placeholder: 'Optional' })),
      h('div', { class: 'two' }, [h('label', {}, ['Type', variant]), field('status', 'Status', h('select', { class: 'input' }, options(settings.separate_reviewer
        ? Object.keys(ASTATUS).reduce(function (o, k) { if (k !== 'approved') o[k] = ASTATUS[k]; return o; }, {}) : ASTATUS, 'in_review')))]),
      h('div', { class: 'two' }, [field('campaign_start', 'Runs from', h('input', { class: 'input', type: 'date' })), field('campaign_end', 'Until', h('input', { class: 'input', type: 'date' }))]),
      h('p', { class: 'hint', style: 'margin:0;font-size:13px;color:var(--yondr-moss)', text: 'Ads go into the campaign “' + M.set.name + '”. Size and animation are read from each file.' }),
      errEl,
      h('div', { class: 'foot' }, [h('button', { type: 'button', class: 'btn line', text: 'Cancel', onclick: function () { dlg.close(); } }), go]),
    ]);
    var dlg = sheet('Upload ads', form);
    dlg.querySelector('.sheet-head h2').after(helpLink('upload', 'Uploading ads'));
  }

  // New campaign / Edit campaign (editors; the API checks). The address (slug) follows the name until you change it,
  // and is fixed once the campaign exists: its ads and files are stored under it.
  function slugify(t) { return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, ''); }
  function campaignSetForm(existing) {
    var c = existing || { name: '', summary: '', status: 'active', start_date: '', end_date: '', owner_email: me || '', reviewer_email: '', study_url: '', release_url: '' };
    var name = h('input', { class: 'input', required: true, maxlength: 120, value: c.name || '', placeholder: 'e.g. Back to school 2027', autocomplete: 'off' });
    var slugTouched = !!existing;
    var slugIn = h('input', { class: 'input', maxlength: 60, value: existing ? existing.id : '', 'aria-describedby': 'cf-slug-hint', autocomplete: 'off',
      spellcheck: 'false', disabled: !!existing, 'aria-label': 'Address' });
    name.addEventListener('input', function () { if (!slugTouched) slugIn.value = slugify(name.value); });
    slugIn.addEventListener('input', function () { slugTouched = true; var v = slugIn.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-'); if (slugIn.value !== v) slugIn.value = v; });
    var status = h('select', { class: 'input' }, ['planned', 'active', 'ended'].concat(existing && existing.status === 'archived' ? ['archived'] : []).map(function (k) {
      return h('option', { value: k, selected: k === (c.status || 'active'), text: SSTATUS[k] });
    }));
    var errEl = h('p', { class: 'err', role: 'alert' });
    var submit = h('button', { type: 'submit', class: 'btn forest', text: existing ? 'Save changes' : 'Create campaign' });
    var form = h('form', { class: 'form', style: 'padding:20px', novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      var fd = new FormData(form), body = {};
      ['name', 'summary', 'status', 'start_date', 'end_date', 'owner_email', 'reviewer_email', 'study_url', 'release_url'].forEach(function (k) { body[k] = String(fd.get(k) || '').trim(); });
      errEl.textContent = '';
      if (!body.name) { errEl.textContent = 'Give the campaign a name.'; name.focus(); return; }
      if (!existing) {
        body.id = slugIn.value.trim();
        if (body.id && !/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])$/.test(body.id)) { errEl.textContent = 'The address can use lowercase letters, numbers and hyphens (2 to 60), and can’t start or end with a hyphen.'; slugIn.focus(); return; }
      }
      if (body.start_date && body.end_date && body.end_date < body.start_date) { errEl.textContent = 'The end date is before the start date.'; return; }
      submit.disabled = true;
      (existing ? api('sets/' + encodeURIComponent(existing.id), { method: 'PATCH', body: body }) : api('sets', { method: 'POST', body: body }))
        .then(function (r) {
          dlg.close();
          if (HOME) HOME.stale = true;
          if (existing) { toast('Campaign saved'); return refresh(); }
          toast('Campaign created. Upload its ads next.');
          return navigate(campUrl(r.id, 'overview'));
        })
        .catch(function (er) { errEl.textContent = er.message; })
        .then(function () { submit.disabled = false; });
    } }, [
      field('name', 'Campaign name', name),
      h('label', {}, ['Address', h('span', { class: 'slug' }, [h('span', { class: 'slug-pre', 'aria-hidden': 'true', text: '/c/' }), slugIn]),
        h('span', { class: 'hint', id: 'cf-slug-hint', text: existing ? 'The address can’t change: the campaign’s ads and files are stored under it.' : 'Made from the name. You can change it now, but not later.' })]),
      field('summary', 'Summary', h('textarea', { class: 'input', rows: 2, maxlength: 1000, placeholder: 'One or two sentences: what the ads are for.', text: c.summary || '' }), 'Shown on the campaign’s card and overview.'),
      h('div', { class: 'two' }, [field('status', 'Status', status), field('owner_email', 'Owner', h('input', { class: 'input', type: 'email', 'data-people': true, autocomplete: 'off', value: c.owner_email || '', placeholder: 'Type a name' }))]),
      h('div', { class: 'two' }, [field('start_date', 'Starts', h('input', { class: 'input', type: 'date', value: c.start_date || '' })), field('end_date', 'Ends', h('input', { class: 'input', type: 'date', value: c.end_date || '' }))]),
      field('reviewer_email', 'Reviewer (optional)', h('input', { class: 'input', type: 'email', 'data-people': true, autocomplete: 'off', value: c.reviewer_email || '', placeholder: 'Type a name', 'aria-describedby': 'cf-reviewer-hint' })),
      h('p', { class: 'hint', id: 'cf-reviewer-hint', style: 'margin:-6px 0 4px', text: 'Gets the review requests for this campaign’s ads (bell and email) and at most two reminders per ad. Must be an editor. Empty: every editor is asked.' }),
      h('fieldset', { class: 'cf-links' }, [h('legend', { text: 'Reference links (optional)' }),
        field('study_url', 'Main reference, e.g. the study or brief', h('input', { class: 'input', type: 'url', inputmode: 'url', placeholder: 'https://', value: c.study_url || '' })),
        field('release_url', 'Second reference, e.g. the press release', h('input', { class: 'input', type: 'url', inputmode: 'url', placeholder: 'https://', value: c.release_url || '' }))]),
      errEl,
      h('div', { class: 'foot' }, [
        existing ? archiveButton(existing, function () { dlg.close(); }) : null,
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'btn line', text: 'Cancel', onclick: function () { dlg.close(); } }), submit]),
    ]);
    var dlg = sheet(existing ? 'Edit campaign' : 'New campaign', form);
    dlg.querySelector('.sheet-head h2').after(helpLink(existing ? 'campaign-edit' : 'campaign-new', existing ? 'Editing a campaign' : 'Creating a campaign'));
    name.focus();
  }
  // Archive (soft: hidden from the Campaigns page, read-only, nothing deleted) or restore.
  function archiveButton(s, after) {
    var archived = s.status === 'archived';
    return h('button', { type: 'button', class: 'linkbtn' + (archived ? '' : ' danger'), onclick: function () {
      if (!archived && !confirm('Archive “' + s.name + '”?\n\nIt moves to Archived on the Campaigns page and becomes read-only. Nothing is deleted, and you can restore it any time.')) return;
      var today = new Date().toISOString().slice(0, 10);
      var back = s.end_date && s.end_date < today ? 'ended' : 'active';
      api('sets/' + encodeURIComponent(s.id), { method: 'PATCH', body: { status: archived ? back : 'archived' } }).then(function () {
        if (after) after();
        if (HOME) HOME.stale = true;
        toast(archived ? 'Campaign restored' : 'Campaign archived. Find it under Archived on the Campaigns page.');
        return refresh();
      }).catch(function (e) { toast(e.message); });
    } }, [svg('archive'), archived ? 'Restore campaign' : 'Archive campaign']);
  }

  // ---------------------------------------------------------------- placements tab (optional: where and when the ads run)
  function renderPlacements() {
    var p = $('[data-panel="placements"]');
    p.innerHTML = '';
    p.appendChild(h('div', { class: 'camp-head' }, [
      h('h2', { text: 'Placements' }), helpLink('placements', 'Placements'),
      D.campaigns.length ? h('a', { class: 'btn line sm', href: '/api/sets/' + encodeURIComponent(M.set.id) + '/placements.csv', download: '', text: 'Export CSV' }) : null,
      canChange() && D.campaigns.length ? h('button', { type: 'button', class: 'btn forest sm', onclick: function () { campaignForm(null, Array.from(picked)); } }, [svg('plus'), 'New placement']) : null,
      h('p', { text: 'Optional. If it helps your team, log where and when this campaign’s ads run: channel, dates, owner and which ads each placement uses.' }),
    ]));
    if (!D.campaigns.length) {
      p.appendChild(h('div', { class: 'empty quiet' }, [h('h3', { text: 'No placements logged' }),
        h('p', { text: canChange() ? 'Nothing to do here unless you want to track where the ads run.' : 'Nobody has logged where these ads run.' }),
        canChange() ? h('button', { type: 'button', class: 'btn line', style: 'margin-top:14px', onclick: function () { campaignForm(null, Array.from(picked)); } }, [svg('plus'), 'Add a placement']) : null]));
      return;
    }
    var wrap = h('div', { class: 'camps' });
    D.campaigns.forEach(function (k) {
      var ads = M.ads.filter(function (c) { return c.stats.campaigns.indexOf(k.id) >= 0; });
      var det = h('details', { class: 'camp', open: openPlacement === k.id, ontoggle: function () { if (det.open) openPlacement = k.id; } }, [
        h('summary', {}, [
          h('div', {}, [h('p', { class: 'cname', text: k.name }), h('div', { class: 'cmeta' }, [h('span', { class: 'pill ' + k.status, text: CSTATUS[k.status] }),
            h('span', { text: CHANNELS[k.channel] || k.channel }), dates(k.start_date, k.end_date) ? h('span', { text: dates(k.start_date, k.end_date) }) : null,
            k.owner_email ? h('span', { class: 'y-person', title: 'Owner: ' + k.owner_email }, [avatar(k.owner_email, 'xs'), h('span', { text: person(k.owner_email) })]) : null])]),
          h('div', { class: 'nads' }, [String(ads.length), h('small', { text: ads.length === 1 ? 'ad' : 'ads' })]),
        ]),
        h('div', { class: 'camp-body' }, [
          h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center' }, [
            !canChange() ? null : h('button', { type: 'button', class: 'btn forest sm', onclick: function () { setTab('ads'); toast('Select ads, then choose “' + k.name + '” in the bar below'); } }, [svg('plus'), 'Add ads']),
            ads.length ? h('button', { type: 'button', class: 'btn lime sm', html: ICON.dl + ' Download ' + ads.length + ' ads (.zip)', onclick: function () { downloadZip(ads, k.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.zip'); } }) : null,
            !canChange() ? null : h('button', { type: 'button', class: 'btn line sm', text: 'Edit details', onclick: function () { campaignForm(k); } }),
            !canChange() ? null : h('select', { class: 'input', 'aria-label': 'Placement status', style: 'min-height:36px;padding:6px 46px 6px 12px', onchange: function (e) {
              api(placementPath(k.id), { method: 'PATCH', body: { status: e.target.value } }).then(function () { toast('Status updated'); return refresh(); }).catch(function (er) { toast(er.message); });
            } }, Object.keys(CSTATUS).map(function (s) { return h('option', { value: s, selected: s === k.status, text: 'Status: ' + CSTATUS[s] }); })),
            h('span', { style: 'flex:1' }),
            isEditor() && me && (k.created_by === me || isAdmin()) ? h('button', { type: 'button', class: 'linkbtn danger', text: 'Delete placement', onclick: function () {
              if (!confirm('Delete the placement “' + k.name + '”? The ads stay in the campaign, and an admin can restore the placement.')) return;
              api(placementPath(k.id), { method: 'DELETE' }).then(function () { toast('Placement deleted'); return refresh(); }).catch(function (er) { toast(er.message); });
            } }) : null,
          ]),
          h('dl', { class: 'specs' }, [h('dt', { text: 'Added' }), h('dd', { text: person(k.created_by) + ', ' + ago(k.created_at) }),
            k.notes ? h('dt', { text: 'Notes' }) : null, k.notes ? h('dd', { style: 'white-space:pre-wrap;font-weight:400', text: k.notes }) : null]),
          ads.length ? h('div', { class: 'thumbs' }, ads.map(function (c) {
            return h('div', { class: 'thumb' }, [
              h('button', { type: 'button', class: 'tframe', 'aria-label': 'Open ' + label(c), onclick: function () { openDetail(c.id); } }, [adImg(c, { alt: '' })]),
              h('span', { text: c.w + '×' + c.h + ' · ' + (VARIANTS[c.variant] || 'Other') }),
              h('div', { class: 'tools' }, [
                h('button', { type: 'button', class: 'btn line', html: ICON.dl + ' Download', onclick: function () { downloadOne(c); } }),
                !canChange() ? null : h('button', { type: 'button', class: 'btn line', text: 'Remove', 'aria-label': 'Remove ' + label(c) + ' from ' + k.name, onclick: function () { removeFromCampaign(k.id, [c.id]); } })]),
            ]);
          })) : h('p', { style: 'margin:0;color:var(--yondr-moss)', text: 'No ads in this placement yet.' + (canChange() ? ' Use “Add ads”.' : '') }),
        ]),
      ]);
      wrap.appendChild(det);
    });
    p.appendChild(wrap);
  }

  // ---------------------------------------------------------------- copy & specs tab
  function renderCopy() {
    var p = $('[data-panel="copy"]');
    p.innerHTML = '';
    var C = M.copy;
    var line = function (text, limit) {
      var n = text.length;
      return h('li', {}, [h('span', { class: 'txt', text: text }), limit ? h('span', { class: 'n' + (n > limit ? ' over' : ''), title: 'Google Ads limit: ' + limit, text: n + '/' + limit }) : null,
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Copy: ' + text, title: 'Copy', html: ICON.copy, onclick: function () { copy(text); } })]);
    };
    var sub = function (t) { return h('h3', { style: 'font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--yondr-moss);margin:18px 0 8px', text: t }); };
    var heads = (C.headlines || []);
    var copyPanel = heads.length ? h('section', { class: 'panel' }, [h('div', { style: 'display:flex;align-items:center;gap:10px' }, [h('h2', { text: 'Ad copy' }), helpLink('copy-specs', 'Ad copy and specs')]),
      h('p', { text: 'Text for responsive display, search and social ads. Counts show Google Ads limits.' }),
      sub('Headlines'), h('ul', { class: 'lines' }, heads.map(function (x) { return line(x.text, 30); })),
      C.longHeadline ? sub('Long headline') : null, C.longHeadline ? h('ul', { class: 'lines' }, [line(C.longHeadline, 90)]) : null,
      sub('Descriptions'), h('ul', { class: 'lines' }, heads.filter(function (x) { return x.desc; }).map(function (x) { return line(x.desc, 90); })),
      C.cta ? sub('Call to action') : null, C.cta ? h('ul', { class: 'lines' }, [line(C.cta, 0)]) : null,
      C.source ? sub('Source line') : null, C.source ? h('ul', { class: 'lines' }, [line(C.source, 0)]) : null,
      h('button', { type: 'button', class: 'btn forest sm', style: 'margin-top:16px', text: 'Copy all as text', onclick: function () {
        copy(['HEADLINES (30 characters max)'].concat(heads.map(function (x) { return x.text; }), ['', 'LONG HEADLINE (90 max)', C.longHeadline || '', '', 'DESCRIPTIONS (90 max)'],
          heads.map(function (x) { return x.desc || ''; }), ['', 'CALL TO ACTION', C.cta || '', '', 'SOURCE', C.source || '']).join('\n'), 'All ad copy');
      } }),
    ]) : h('section', { class: 'panel' }, [h('h2', { text: 'Ad copy' }), h('p', { text: 'No copy has been recorded for this campaign.' })]);
    var live = M.ads.filter(function (a) { return a.status !== 'archived'; });
    var motion = live.find(function (c) { return c.duration; });
    var rows = [
      ['Sizes', M.sizes.map(function (s) { return s.name + ' ' + s.w + '×' + s.h; }).join(' · ')],
      ['Stills', live.filter(function (a) { return a.kind === 'still'; }).length + ' (' + Array.from(new Set(live.filter(function (a) { return a.kind === 'still'; }).map(function (a) { return a.format; }))).join(', ') + ')'],
      ['Motion', motion ? 'Animated GIF, ' + motion.duration + ' s, plays twice (about ' + Math.round(motion.duration * 2) + ' s, under the 30 s limit) and stops on the end card' : live.filter(function (a) { return a.kind === 'motion'; }).length + ' animated'],
      ['File size', live.length ? (live.every(function (a) { return a.bytes <= LIMIT; }) ? 'Every file is under 150 KB' : 'Some files are over 150 KB') + ' (largest ' + kb(Math.max.apply(null, live.map(function (c) { return c.bytes; }))) + ')' : '—'],
      ['Click-through', 'Set by the ads team in each ad platform'],
    ];
    if (heads.length) rows.splice(4, 0, ['Headlines', heads.length + ' variants']);
    if (C.source) rows.push(['Claim source', C.source]);
    p.appendChild(h('div', { class: 'copy-grid' }, [copyPanel,
      h('div', { style: 'display:flex;flex-direction:column;gap:24px' }, [
        h('section', { class: 'panel' }, [h('h2', { text: 'Specs' }), h('table', { class: 'spec' }, [h('tbody', {}, rows.map(function (r) { return h('tr', {}, [h('th', { scope: 'row', text: r[0] }), h('td', { text: r[1] })]); }))])]),
        M.files.length ? h('section', { class: 'panel' }, [h('h2', { text: 'Source images and files' }),
          h('p', { text: 'The images used in these ads, and other supporting files, are on the Files tab.' }),
          h('button', { type: 'button', class: 'btn line sm', onclick: function () { setTab('files'); } }, ['Open Files (' + M.files.length + ')', svg('arrow')])]) : null,
      ]),
    ]));
  }

  // ---------------------------------------------------------------- files tab (supporting files: source images, logos, briefs)
  function renderFiles() {
    var p = $('[data-panel="files"]');
    p.innerHTML = '';
    p.appendChild(h('div', { class: 'camp-head' }, [h('h2', { text: 'Files' }), helpLink('source-images', 'Files'),
      canChange() ? h('button', { type: 'button', class: 'btn forest sm', onclick: fileUploadForm }, [svg('up'), 'Add files']) : null,
      h('p', { text: 'Source images and supporting files for this campaign, for making other formats.' })]));
    if (!M.files.length) {
      p.appendChild(h('div', { class: 'empty' }, [h('h3', { text: 'No files yet' }),
        h('p', { text: canChange() ? 'Add the source images, cut-outs, logos or briefs people need to make other formats (JPEG, PNG, GIF, WebP or PDF).' : 'Source images and briefs for this campaign will appear here.' }),
        canChange() ? h('button', { type: 'button', class: 'btn forest', style: 'margin-top:14px', onclick: fileUploadForm }, [svg('up'), 'Add files']) : null]));
      return;
    }
    p.appendChild(h('ul', { class: 'files' }, M.files.map(function (x) {
      var isImg = /^image\//.test(x.content_type), url = '/files/' + x.r2_key, fname = x.r2_key.split('/').pop();
      return h('li', { class: 'file' }, [
        h('a', { class: 'file-prev', href: url, target: '_blank', rel: 'noopener', 'aria-label': 'Open ' + x.name + ' in a new tab' },
          [isImg ? h('img', { src: url, alt: x.alt || '', loading: 'lazy', class: /png$/.test(x.content_type) ? 'contain' : null }) : svg('file')]),
        h('div', { class: 'file-meta' }, [h('b', { text: x.name }), h('span', { text: (x.content_type.split('/')[1] || '').toUpperCase() + ' · ' + kb(x.bytes) })]),
        h('div', { class: 'file-tools' }, [
          h('a', { class: 'btn line sm', href: url + '?download', download: fname, 'aria-label': 'Download ' + x.name }, [svg('dl'), 'Download']),
          canChange() && (x.uploaded_by === me || isAdmin()) ? h('button', { type: 'button', class: 'linkbtn danger', text: 'Delete', 'aria-label': 'Delete ' + x.name, onclick: function () {
            if (!confirm('Delete “' + x.name + '” for everyone? An admin can restore it.')) return;
            api('sets/' + encodeURIComponent(M.set.id) + '/files/' + encodeURIComponent(x.r2_key), { method: 'DELETE' }).then(function () { toast('File deleted'); return refresh(); }).catch(function (e) { toast(e.message); });
          } }) : null,
        ]),
      ]);
    })));
  }
  function fileUploadForm() {
    var input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/gif,image/webp,application/pdf', multiple: true, class: 'visually-hidden', id: 'sf-files' });
    var list = h('ul', { class: 'uplist' }), queue = [];
    var drop = h('label', { class: 'drop', for: 'sf-files' }, [h('b', { text: 'Drop files here or choose files' }), h('span', { text: 'JPEG, PNG, GIF, WebP or PDF, up to 20 MB each.' })]);
    function add(files) {
      Array.prototype.forEach.call(files, function (file) {
        if (!/^(image\/(jpeg|png|gif|webp)|application\/pdf)$/.test(file.type)) { toast(file.name + ' isn’t a JPEG, PNG, GIF, WebP or PDF'); return; }
        var item = { file: file, name: h('input', { class: 'input', value: file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '), 'aria-label': 'Name for ' + file.name }) };
        item.row = h('li', {}, [/^image\//.test(file.type) ? h('img', { src: URL.createObjectURL(file), alt: '' }) : h('span', { class: 'file-ico' }, [svg('file')]),
          h('div', {}, [item.name, h('span', { class: 'ok', text: kb(file.size) })]),
          h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove ' + file.name, html: ICON.x, onclick: function () { queue.splice(queue.indexOf(item), 1); item.row.remove(); } })]);
        queue.push(item); list.appendChild(item.row);
      });
    }
    input.addEventListener('change', function () { add(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { add(e.dataTransfer.files); });
    var errEl = h('p', { class: 'err', role: 'alert' }), go = h('button', { type: 'submit', class: 'btn forest', text: 'Add files' });
    var form = h('form', { class: 'form', style: 'padding:20px', onsubmit: function (e) {
      e.preventDefault();
      if (!queue.length) { errEl.textContent = 'Add at least one file.'; return; }
      var done = 0; go.disabled = true; errEl.textContent = '';
      queue.reduce(function (pr, item) {
        return pr.then(function () {
          var fd = new FormData(); fd.append('file', item.file); fd.append('name', item.name.value);
          go.textContent = 'Adding ' + (done + 1) + ' of ' + queue.length + '…';
          return api('sets/' + encodeURIComponent(M.set.id) + '/files', { method: 'POST', body: fd }).then(function () { done++; item.row.style.opacity = '.45'; });
        });
      }, Promise.resolve()).then(function () { dlg.close(); toast('Added ' + plural(done, 'file')); return refresh(); })
        .catch(function (er) { errEl.textContent = er.message + (done ? ' (' + done + ' added before this.)' : ''); go.disabled = false; go.textContent = 'Add files'; });
    } }, [input, drop, list,
      h('p', { class: 'hint', style: 'margin:0;font-size:13px;color:var(--yondr-moss)', text: 'Files go into the campaign “' + M.set.name + '”. Everyone who can open the library can download them.' }),
      errEl, h('div', { class: 'foot' }, [h('button', { type: 'button', class: 'btn line', text: 'Cancel', onclick: function () { dlg.close(); } }), go])]);
    var dlg = sheet('Add files', form);
  }

  var detailDlg = $('[data-detail]');
  detailDlg.addEventListener('close', function () { detailId = null; detailDlg._edit = false; if (/^#ad=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); });
  detailDlg.addEventListener('click', function (e) { if (e.target === detailDlg && !detailDlg._busy && !detailDlg._edit) detailDlg.close(); });
  detailDlg.addEventListener('cancel', function (e) {
    if (detailDlg._busy) { e.preventDefault(); toast('Still saving. Use Stop to cancel.'); return; }
    if (detailDlg._edit) { e.preventDefault(); detailDlg._edit = false; var c = byId(detailId); if (c) { renderDetail(c); loadComments(c); history.replaceState(null, '', '#ad=' + c.id); } }
  });
  $('[data-form]').addEventListener('click', function (e) { if (e.target === e.currentTarget) e.currentTarget.close(); });
  document.addEventListener('keydown', function (e) {
    if (!detailDlg.open || detailDlg._edit || /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1);
  });
  // Notifications and Help (sidebar items) open as menus next to the sidebar; on phones (drawer closed) under the menu bar.
  var popClosed = {};
  ['inbox', 'help-menu'].forEach(function (id) {
    var menu = document.getElementById(id);
    menu.addEventListener('toggle', function (e) {
      if (e.newState === 'closed') popClosed[id] = Date.now();
      var it = $('.y-sb [data-y-id="' + (id === 'inbox' ? 'inbox' : 'help') + '"]');
      if (it) it.setAttribute('aria-expanded', String(e.newState === 'open'));
    });
  });
  function togglePop(id, itemId) {
    var menu = document.getElementById(id);
    // A click on the item that just closed it (light dismiss) shouldn't open it again.
    if (Date.now() - (popClosed[id] || 0) < 250) return;
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    var it = $('.y-sb [data-y-id="' + itemId + '"]'), r = it && it.getBoundingClientRect();
    if (r && r.width && !matchMedia('(max-width: 720px)').matches) {
      menu.style.left = Math.round(r.right + 10) + 'px'; menu.style.right = 'auto';
      menu.style.top = Math.round(Math.max(12, Math.min(r.top, window.innerHeight - 380))) + 'px';
      menu.style.bottom = 'auto';
    } else { menu.style.left = ''; menu.style.right = ''; menu.style.top = Math.round(topH() + 8) + 'px'; menu.style.bottom = ''; }
    menu.showPopover();
    var first = menu.querySelector('a, button');
    if (first) first.focus({ preventScroll: true });
  }


  // ---------------------------------------------------------------- campaign tabs
  function tabAllowed(t) { return TABS.indexOf(t) >= 0 && (t !== 'edit' || canChange()); }
  function renderTabs() {
    $('[data-ad-count]').textContent = String(M.ads.filter(function (a) { return a.status !== 'archived'; }).length);
    $('[data-file-count]').textContent = String(M.files.length);
    $('[data-tab="edit"]').hidden = !canChange();
  }
  // fromRoute: the address already says this tab (page load, back/forward); otherwise it's added to the history.
  function setTab(t, fromRoute) {
    if (!D) return;
    if (!tabAllowed(t)) t = 'overview';
    tab = t;
    save('tab:' + D.set.id, t);
    document.querySelectorAll('[data-tab]').forEach(function (b) { var on = b.dataset.tab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    document.querySelectorAll('[data-view="campaign"] [data-panel]').forEach(function (p) { p.hidden = p.dataset.panel !== t; });
    // On narrow screens the tab row scrolls: keep the chosen tab fully in view.
    var tb = document.querySelector('[data-tab="' + t + '"]'), row = tb && tb.parentNode;
    if (row && row.scrollWidth > row.clientWidth) row.scrollTo({ left: Math.max(0, tb.offsetLeft - row.offsetLeft - 16), behavior: fromRoute || reduced() ? 'auto' : 'smooth' });
    renderSelbar();
    if (t === 'overview') renderOverview();
    if (t === 'ads' && adsDirty) { renderToolbar(); renderGrid(); adsDirty = false; }
    if (t === 'placements') renderPlacements();
    if (t === 'copy') renderCopy();
    if (t === 'files') renderFiles();
    if (t === 'edit') {
      var ep = $('[data-panel="edit"]');
      if (!window.YondrEditor) { ep.innerHTML = ''; ep.appendChild(h('p', { class: 'loading', text: 'Loading the editor…' })); }
      needEditor().then(function () { if (tab === 'edit') window.YondrEditor.render(ep, editorApi()); }).catch(function (e) { toast(e.message); });
    }
    document.title = TAB_NAMES[t] + ' · ' + D.set.name + ' · Ad library · Yondr';
    var u = campUrl(D.set.id, t);
    if (location.pathname !== u) {
      if (fromRoute) history.replaceState(null, '', u + location.search + location.hash);
      else history.pushState(null, '', u);
    }
    // Below the sticky tabs, the panel starts where the tabs are (not mid-page from the last tab).
    var bar = $('[data-ctabs-bar]');
    if (!fromRoute && bar && bar.classList.contains('stuck')) window.scrollTo({ top: bar.offsetTop - topH() + 1 });
  }
  function reduced() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function topH() { return parseInt(getComputedStyle(document.documentElement).getPropertyValue('--top-h'), 10) || 76; }
  document.querySelectorAll('[data-tab]').forEach(function (b, i, all) {
    b.addEventListener('click', function () { if (tab !== b.dataset.tab) setTab(b.dataset.tab); });
    // Arrow keys move between tabs (Home/End jump to the ends), as in the ARIA tabs pattern.
    b.addEventListener('keydown', function (e) {
      var vis = Array.prototype.filter.call(all, function (x) { return !x.hidden; }), j = vis.indexOf(b), n = null;
      if (e.key === 'ArrowRight') n = vis[(j + 1) % vis.length];
      else if (e.key === 'ArrowLeft') n = vis[(j - 1 + vis.length) % vis.length];
      else if (e.key === 'Home') n = vis[0];
      else if (e.key === 'End') n = vis[vis.length - 1];
      if (!n) return;
      e.preventDefault(); n.focus(); setTab(n.dataset.tab);
    });
  });
  // When the campaign's title scrolls away, the sticky tab row shows the campaign's name: you always know where you are.
  (function () {
    var bar = $('[data-ctabs-bar]'), head = $('[data-camp-header]');
    if (!('IntersectionObserver' in window)) return;
    new IntersectionObserver(function (e) { bar.classList.toggle('stuck', !e[0].isIntersecting && view === 'campaign'); }, { rootMargin: '-90px 0px 0px 0px' }).observe(head);
  })();

  // ---------------------------------------------------------------- campaign header: breadcrumb, switcher, title
  function renderCampHeader() {
    var s = D.set, el = $('[data-camp-header]');
    el.innerHTML = '';
    var sw = h('button', { type: 'button', class: 'crumb-switch', 'data-switch': '', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'switcher',
      'aria-current': 'page', title: 'Switch campaign', onclick: function () { openSwitcher(); } }, [h('span', { class: 'crumb-name', text: s.name }), h('span', { class: 'visually-hidden', text: ' (switch campaign)' }), svg('chev')]);
    el.appendChild(h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, [h('ol', {}, [
      h('li', {}, [h('a', { href: '/', text: 'All campaigns' })]), h('li', {}, [sw])])]));
    var meta = [campPill(s.status)];
    if (s.start_date || s.end_date) meta.push(h('span', { text: dates(s.start_date, s.end_date) }));
    if (s.owner_email) meta.push(h('span', { class: 'y-person', title: 'Owner: ' + s.owner_email }, [avatar(s.owner_email, 'xs'), h('span', { text: person(s.owner_email) })]));
    el.appendChild(h('div', { class: 'camp-title' }, [
      h('div', { class: 'camp-title-main' }, [h('h1', { id: 'camp-title', tabindex: '-1', text: s.name }), h('div', { class: 'camp-meta' }, meta)]),
      isEditor() ? h('div', { class: 'camp-actions' }, [h('button', { type: 'button', class: 'btn line sm', 'data-edit-campaign': '', onclick: function () { campaignSetForm(D.set); } }, [svg('pen'), 'Edit campaign'])]) : null,
    ]));
    if (s.status === 'archived') el.appendChild(h('div', { class: 'notice archived', role: 'status' }, [
      h('span', {}, [h('b', { text: 'Archived' + (s.archived_at ? ' ' + ago(s.archived_at) : '') + '. ' }), 'This campaign is read-only: you can look at and download its ads, but not change them.']),
      isEditor() ? archiveButton(s) : null]));
    $('[data-ctabs-name]').textContent = s.name;
  }

  // The switcher: a searchable list of every campaign (ARIA combobox + listbox). Type to filter, arrows to move,
  // Enter to open, Esc to close. Keeps you on the same tab in the next campaign.
  var switcher = document.getElementById('switcher');
  // from: 'search' when opened from the sidebar's Find a campaign (it then opens beside the sidebar).
  function openSwitcher(from) {
    var btn = from === 'search' ? ($('.y-sb [data-y-id="search"]') || $('[data-switch]')) : $('[data-switch]');
    if (switcher.matches(':popover-open')) { switcher.hidePopover(); return; }
    var input = h('input', { class: 'input sw-search', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'sw-list', 'aria-autocomplete': 'list',
      'aria-label': 'Find a campaign', placeholder: 'Find a campaign…', autocomplete: 'off', spellcheck: 'false' });
    var list = h('ul', { id: 'sw-list', role: 'listbox', 'aria-label': 'Campaigns', class: 'sw-list' });
    var items = [], active = 0;
    var order = { active: 0, planned: 1, ended: 2, archived: 3 };
    function paint() {
      var q = input.value.trim().toLowerCase();
      items = sets.slice().sort(function (a, b) { return (order[a.status] || 0) - (order[b.status] || 0); })
        .filter(function (x) { return !q || x.name.toLowerCase().indexOf(q) >= 0 || x.id.indexOf(q) >= 0; });
      if (active >= items.length) active = Math.max(0, items.length - 1);
      list.innerHTML = '';
      if (!items.length) list.appendChild(h('li', { class: 'sw-empty', role: 'presentation', text: 'No campaign matches “' + input.value.trim() + '”' }));
      items.forEach(function (x, i) {
        list.appendChild(h('li', { role: 'option', id: 'sw-' + x.id, 'aria-selected': String(D && x.id === D.set.id), 'data-i': i,
          onclick: function () { choose(x); }, onmousemove: function () { if (active !== i) { active = i; mark(); } } }, [
          h('span', { class: 'sw-name', text: x.name }),
          h('span', { class: 'sw-meta' }, [campPill(x.status), plural(x.ad_count || 0, 'ad')]),
          D && x.id === D.set.id ? h('span', { class: 'sw-tick', 'aria-hidden': 'true' }, [svg('check')]) : null]));
      });
      mark();
    }
    function mark() {
      Array.prototype.forEach.call(list.children, function (li, i) { li.classList.toggle('active', i === active); });
      var cur = items[active];
      if (cur) { input.setAttribute('aria-activedescendant', 'sw-' + cur.id); var li = document.getElementById('sw-' + cur.id); if (li) li.scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    }
    function choose(x) {
      switcher.hidePopover();
      if (!D || x.id !== D.set.id) navigate(campUrl(x.id, tab === 'edit' ? 'overview' : tab));
    }
    input.addEventListener('input', function () { active = 0; paint(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); mark(); }
      else if (e.key === 'Home' && !input.value) { e.preventDefault(); active = 0; mark(); }
      else if (e.key === 'End' && !input.value) { e.preventDefault(); active = items.length - 1; mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) choose(items[active]); }
      else if (e.key === 'Tab') switcher.hidePopover();
    });
    switcher.innerHTML = '';
    switcher.appendChild(h('p', { class: 'sw-title', text: 'Switch campaign' }));
    switcher.appendChild(input);
    switcher.appendChild(list);
    switcher.appendChild(h('div', { class: 'sw-foot' }, [h('a', { href: '/', class: 'linkbtn' }, [svg('back'), 'All campaigns']),
      isEditor() ? h('button', { type: 'button', class: 'linkbtn', onclick: function () { switcher.hidePopover(); campaignSetForm(null); } }, [svg('plus'), 'New campaign']) : null]));
    var r = btn && btn.getBoundingClientRect();
    if (!r || !r.width) r = { left: 12, right: 12, top: topH(), bottom: topH() };   // phones: the drawer has closed
    var beside = from === 'search' && r.width && !matchMedia('(max-width: 720px)').matches;
    switcher.style.left = (beside ? Math.round(r.right + 10) : Math.max(12, Math.min(r.left, window.innerWidth - Math.min(380, window.innerWidth - 24) - 12))) + 'px';
    switcher.style.top = Math.round(beside ? r.top : r.bottom + 8) + 'px';
    switcher._from = btn;
    active = Math.max(0, sets.findIndex(function (x) { return D && x.id === D.set.id; }));
    paint();
    switcher.showPopover();
    input.focus();
  }
  switcher.addEventListener('toggle', function (e) {
    var btn = switcher._from || $('[data-switch]');
    if (btn && btn.hasAttribute('aria-expanded')) btn.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'closed' && btn && btn.offsetParent && (switcher.contains(document.activeElement) || document.activeElement === document.body)) btn.focus();
  });

  // ---------------------------------------------------------------- Campaigns page (home)
  var hf = Object.assign({ status: 'current', q: '' }, load('home', {}));
  var CARD_ORDER = { active: 0, planned: 1, ended: 2, archived: 3 };
  function renderHome() {
    var root = $('[data-view="home"]'), all = HOME.sets;
    root.innerHTML = '';
    var archived = all.filter(function (x) { return x.status === 'archived'; }).length;
    var many = all.length - archived >= 4;
    if (!many && hf.status !== 'archived') hf.status = 'current';
    root.appendChild(h('div', { class: 'home-head' }, [
      h('div', {}, [h('p', { class: 'eyebrow', text: 'Yondr ad library' }), h('h1', { id: 'home-title', tabindex: '-1', text: 'Campaigns' })]),
    ]));
    // Editors: the review backlog, front and centre (viewers only see approved ads, so this is what holds them up).
    if (isEditor()) {
      var waitingN = 0, mineN = 0, oldest = null;
      all.forEach(function (x) {
        if (x.status === 'archived' || !x.in_review) return;
        waitingN += x.in_review;
        if (x.reviewer_email && x.reviewer_email === me) mineN += x.in_review;
        if (x.oldest_review && (!oldest || x.oldest_review < oldest)) oldest = x.oldest_review;
      });
      if (waitingN) root.appendChild(h('a', { class: 'rq-banner', href: '/review', 'data-review-banner': '' }, [
        h('span', { class: 'rq-banner-n', 'aria-hidden': 'true', text: String(waitingN) }),
        h('span', { class: 'rq-banner-text' }, [h('b', { text: plural(waitingN, 'ad') + ' waiting for review' }),
          h('span', { text: (mineN ? mineN + ' in campaigns you review · ' : '') + (oldest ? 'oldest from ' + ago(oldest) : '') + ' · Open the review queue' })]),
        h('span', { class: 'continue-go', 'aria-hidden': 'true' }, [svg('arrow')])]));
      setReviewCount(waitingN);
    }
    // Continue where you left off (the last campaign you opened, on the tab you were on).
    var lastId = load('set', null), last = all.find(function (x) { return x.id === lastId && x.status !== 'archived'; });
    if (last) {
      var lastTab = load('tab:' + last.id, 'overview');
      root.appendChild(h('a', { class: 'continue', href: campUrl(last.id, tabAllowedFor(lastTab)), onpointerenter: function () { prefetch(last.id); }, onfocus: function () { prefetch(last.id); } }, [
        h('span', { class: 'continue-lbl', text: 'Continue where you left off' }), h('b', { text: last.name }), h('span', { class: 'continue-go', 'aria-hidden': 'true' }, [svg('arrow')])]));
    }
    // Filters: search and status once there are several campaigns; archived ones are always one click away.
    if (all.length) {
      var bar = h('div', { class: 'home-tools' });
      if (many) {
        var search = h('input', { class: 'input tb-search', type: 'search', placeholder: 'Search campaigns…', value: hf.q || '', 'aria-label': 'Search campaigns' });
        search.addEventListener('input', function () { clearTimeout(search._t); search._t = setTimeout(function () { hf.q = search.value.trim(); save('home', hf); paintCards(); }, 120); });
        bar.appendChild(search);
        bar.appendChild(h('div', { class: 'seg', role: 'group', 'aria-label': 'Status' }, [['current', 'All'], ['active', 'Active'], ['planned', 'Planned'], ['ended', 'Ended']]
          .concat(archived ? [['archived', 'Archived (' + archived + ')']] : []).map(function (o) {
            return h('button', { type: 'button', 'aria-pressed': String(hf.status === o[0]), text: o[1], onclick: function () { hf.status = o[0]; save('home', hf); renderHome(); } });
          })));
      } else if (archived) {
        bar.appendChild(h('button', { type: 'button', class: 'linkbtn', 'aria-pressed': String(hf.status === 'archived'), onclick: function () { hf.status = hf.status === 'archived' ? 'current' : 'archived'; save('home', hf); renderHome(); } },
          [svg('archive'), hf.status === 'archived' ? 'Back to current campaigns' : 'Show archived (' + archived + ')']));
      }
      if (bar.children.length) root.appendChild(bar);
    }
    var grid = h('ul', { class: 'camp-grid', 'data-camp-grid': '', 'aria-label': 'Campaigns' });
    root.appendChild(grid);
    var live = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
    root.appendChild(live);
    function paintCards() {
      grid.innerHTML = '';
      if (!all.length) {
        grid.replaceWith(grid = h('div', { class: 'empty home-empty', 'data-camp-grid': '' }, [h('h3', { text: 'No campaigns yet' }),
          h('p', { text: 'A campaign groups the ads made for one push (like the Harvard study ads), with their copy, files and where they run.' }),
          isEditor() ? h('button', { type: 'button', class: 'btn forest', style: 'margin-top:14px', onclick: function () { campaignSetForm(null); } }, [svg('plus'), 'Create the first campaign'])
            : h('p', { text: 'Editors create campaigns. Ask one if you expected to see something here.' })]));
        return;
      }
      var q = (hf.q || '').toLowerCase();
      var list = all.filter(function (x) {
        if (hf.status === 'archived' ? x.status !== 'archived' : x.status === 'archived' || (hf.status !== 'current' && x.status !== hf.status)) return false;
        return !q || (x.name + ' ' + (x.summary || '') + ' ' + x.id).toLowerCase().indexOf(q) >= 0;
      }).sort(function (a, b) {
        if (a.sort_order != null || b.sort_order != null) return (a.sort_order == null ? 1e9 : a.sort_order) - (b.sort_order == null ? 1e9 : b.sort_order);
        return (CARD_ORDER[a.status] || 0) - (CARD_ORDER[b.status] || 0) || (a.last_activity < b.last_activity ? 1 : -1);
      });
      if (!list.length) grid.appendChild(h('li', { class: 'empty' }, [h('h3', { text: hf.status === 'archived' ? 'No archived campaigns' : 'No campaigns match' }),
        h('p', { text: q ? 'Try another word, or another status.' : 'Try another status.' })]));
      list.forEach(function (x, i) { grid.appendChild(campCard(x, i)); });
      live.textContent = plural(list.length, 'campaign') + ' shown';
    }
    paintCards();
  }
  function tabAllowedFor(t) { return TABS.indexOf(t) >= 0 && t !== 'edit' ? t : 'overview'; }
  function campCard(x, i) {
    var c = x.cover, total = (x.approved || 0) + (x.in_review || 0) + (x.needs_changes || 0);
    // Motion covers play while the card is on screen (adImg: the GIF loads only near the viewport, loops, and falls back
    // to its poster off screen). With reduced motion on, the poster (the end card) is shown instead.
    var cover = !c ? h('span', { class: 'ccard-mono', 'aria-hidden': 'true', text: (x.name || '?').trim().charAt(0).toUpperCase() })
      : c.kind === 'motion' && c.poster_key && !reduced()
        ? adImg({ id: c.id, key: c.r2_key, posterKey: c.poster_key, kind: 'motion', updated: c.updated_at, bytes: c.bytes, duration: c.duration, headlineText: c.headline || c.title },
          { alt: '', width: c.width, height: c.height, loading: i < 6 ? 'eager' : 'lazy' })
        : h('img', { src: '/files/' + (c.kind === 'motion' && c.poster_key ? c.poster_key : c.r2_key) + '?v=' + encodeURIComponent(c.updated_at || c.bytes), alt: '',
          width: c.width, height: c.height, loading: i < 6 ? 'eager' : 'lazy', decoding: 'async' });
    var url = campUrl(x.id, 'overview');
    return h('li', { class: 'ccard' + (x.status === 'archived' ? ' is-archived' : ''), onpointerenter: function () { prefetch(x.id); } }, [
      h('div', { class: 'ccard-cover' }, [cover]),
      h('div', { class: 'ccard-body' }, [
        h('div', { class: 'ccard-top' }, [campPill(x.status), x.start_date || x.end_date ? h('span', { class: 'ccard-dates', text: dates(x.start_date, x.end_date) }) : null]),
        h('h2', { class: 'ccard-name' }, [h('a', { href: url, class: 'ccard-link', onfocus: function () { prefetch(x.id); } }, [x.name])]),
        x.summary ? h('p', { class: 'ccard-sum', text: x.summary }) : h('p', { class: 'ccard-sum muted', text: 'No summary yet.' }),
        total ? h('div', { class: 'bar sm', role: 'img', 'aria-label': x.approved + ' of ' + total + ' ads approved, ' + x.in_review + ' in review, ' + x.needs_changes + ' need changes' }, [
          h('span', { class: 'status-approved', style: 'flex-grow:' + x.approved }), h('span', { class: 'status-in_review', style: 'flex-grow:' + x.in_review }),
          h('span', { class: 'status-needs_changes', style: 'flex-grow:' + x.needs_changes })]) : null,
        h('p', { class: 'ccard-stats' }, total ? [h('b', { text: String(x.ad_count) }), ' ads · ', h('b', { text: String(x.approved) }), ' approved' + (x.in_review ? ' · ' + x.in_review + ' in review' : '') + (x.needs_changes ? ' · ' + x.needs_changes + ' need changes' : '')]
          : ['No ads yet']),
        h('p', { class: 'ccard-foot', text: 'Updated ' + ago(x.last_activity || x.updated_at) }),
      ]),
    ]);
  }
  function renderHomeLoading() {
    var root = $('[data-view="home"]');
    root.innerHTML = '';
    root.appendChild(h('div', { class: 'home-head' }, [h('div', {}, [h('p', { class: 'eyebrow', text: 'Yondr ad library' }), h('h1', { id: 'home-title', tabindex: '-1', text: 'Campaigns' })])]));
    root.appendChild(h('ul', { class: 'camp-grid', 'aria-busy': 'true', 'aria-label': 'Loading campaigns' }, [0, 1, 2].map(function () { return h('li', { class: 'ccard skeleton' }, [h('div', { class: 'ccard-cover' }), h('div', { class: 'ccard-body' }, [h('i'), h('i'), h('i')])]); })));
  }
  function renderError(root, title, e, retry) {
    root.innerHTML = '';
    root.appendChild(h('div', { class: 'empty' }, [h('h3', { text: title }), h('p', { text: e.message }),
      h('button', { type: 'button', class: 'btn forest', style: 'margin-top:14px', text: 'Try again', onclick: retry })]));
  }

  // ---------------------------------------------------------------- pages and routing
  var APP = /^\/(?:c\/([a-z0-9-]{2,160})(?:\/(overview|ads|placements|copy|files|edit))?\/?|people\/?|review\/?|me\/?|index\.html)?$/;
  function parse() {
    var m = APP.exec(location.pathname);
    if (m && m[1]) return { view: 'campaign', id: m[1], tab: m[2] || 'overview' };
    if (/^\/people\/?$/.test(location.pathname)) return { view: 'people' };
    if (/^\/review\/?$/.test(location.pathname)) return { view: 'review' };
    if (/^\/me\/?$/.test(location.pathname)) return { view: 'me' };
    return { view: 'home' };
  }
  function navigate(url, replace) {
    history[replace ? 'replaceState' : 'pushState'](null, '', url);
    return route();
  }
  var booted = false;
  function showView(v) {
    var changed = view !== v;
    view = v;
    document.querySelectorAll('[data-view]').forEach(function (el) { el.hidden = el.dataset.view !== v; });
    markShell();
    if (v !== 'campaign') { picked.clear(); renderSelbar(); $('[data-ctabs-bar]').classList.remove('stuck'); }
    return changed;
  }
  // After moving to another page: start at the top and put focus on its title, so screen readers say where you are.
  function landed(sel) {
    if (!booted) return;
    window.scrollTo(0, 0);
    var t = $(sel);
    if (t) t.focus({ preventScroll: true });
  }
  function route() {
    var r = parse(), dlg = $('[data-detail]');
    if (dlg.open && !/^#ad=/.test(location.hash)) dlg.close();
    try { switcher.hidePopover(); } catch (e) { /* not open */ }
    if (r.view === 'people') return showPeople();
    if (r.view === 'review') return showReview();
    if (r.view === 'me') return (me ? Promise.resolve() : api('me').then(applyMe)).then(showMe);
    if (r.view === 'campaign') return showCampaign(r.id, r.tab);
    return showHome();
  }
  window.addEventListener('popstate', function () { route(); });
  // Links inside the app change the page without a reload (new tab, modified clicks and downloads work as usual).
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download')) return;
    var u = new URL(a.href, location.href);
    if (u.origin !== location.origin || !APP.test(u.pathname)) return;
    e.preventDefault();
    try { document.querySelectorAll(':popover-open').forEach(function (p) { p.hidePopover(); }); } catch (er) { /* older browser */ }
    if (u.pathname + u.search + u.hash !== location.pathname + location.search + location.hash) navigate(u.pathname + u.search + u.hash);
  });

  function loadHome() { return api('sets').then(function (r) { HOME = r; sets = r.sets; applyMe(r.me); return r; }); }
  function showHome() {
    var changed = showView('home');
    document.title = 'Campaigns · Ad library · Yondr';
    if (HOME) { renderHome(); if (changed) landed('#home-title'); if (!HOME.stale) return Promise.resolve(); }
    else renderHomeLoading();
    return loadHome().then(function () { if (view === 'home') { renderHome(); if (changed) landed('#home-title'); } })
      .catch(function (e) { if (view === 'home' && !HOME) renderError($('[data-view="home"]'), 'The campaigns couldn’t load', e, showHome); });
  }

  // Opening a campaign: one request (prefetched when you point at its card).
  var pre = {}, loadingReq = null;
  function prefetch(id) {
    if ((D && D.set.id === id) || (pre[id] && Date.now() - pre[id].t < 30000)) return;
    var req = api('sets/' + encodeURIComponent(id));
    req.catch(function () { delete pre[id]; });
    pre[id] = { t: Date.now(), req: req };
  }
  function fetchSet(id) {
    var p = pre[id];
    delete pre[id];
    return p && Date.now() - p.t < 30000 ? p.req : api('sets/' + encodeURIComponent(id));
  }
  function use(d) {
    picked.clear();
    D = d; sets = d.sets; M = model(d);
    applyMe(d.me);
    me = d.me.email;
    save('set', d.set.id);
    var old = d.set.id === 'harvard-study-2026' ? load('filters2', null) : null;   // filters saved before campaigns had their own
    f = Object.assign(defaults(), load('filters:' + d.set.id, old) || {});
    adsDirty = true;
    $('[data-detail]').open && $('[data-detail]').close();
  }
  function showCampaign(id, t) {
    var changed = showView('campaign');
    if (D && D.set.id === id) {
      setTab(t, true);
      openFromHash();
      if (changed) landed('#camp-title');
      return Promise.resolve();
    }
    // Loading: the header and tabs show right away (the breadcrumb says where you're going).
    var known = sets.find(function (x) { return x.id === id; });
    var head = $('[data-camp-header]');
    head.innerHTML = '';
    head.appendChild(h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, [h('ol', {}, [h('li', {}, [h('a', { href: '/', text: 'All campaigns' })]),
      h('li', {}, [h('span', { 'aria-current': 'page', text: known ? known.name : 'Loading…' })])])]));
    head.appendChild(h('div', { class: 'camp-title' }, [h('div', { class: 'camp-title-main' }, [h('h1', { id: 'camp-title', tabindex: '-1', text: known ? known.name : 'Loading campaign…' })])]));
    document.querySelectorAll('[data-view="campaign"] [data-panel]').forEach(function (p) { p.hidden = p.dataset.panel !== 'overview'; });
    var ov = $('[data-panel="overview"]');
    ov.innerHTML = '';
    ov.appendChild(h('div', { class: 'hero dark skeleton-hero', 'aria-busy': 'true' }, [h('p', { class: 'loading', style: 'color:var(--yondr-sage)', text: 'Loading the campaign…' })]));
    var req = loadingReq = fetchSet(id);
    return req.then(function (d) {
      if (loadingReq !== req || view !== 'campaign') return;
      use(d);
      rerender();
      tab = '';
      setTab(t, true);
      openFromHash();
      landed('#camp-title');
    }).catch(function (e) {
      if (loadingReq !== req) return;
      if (/not found/i.test(e.message)) return showMissing(id);
      renderError(ov, 'This campaign couldn’t load', e, function () { showCampaign(id, t); });
    });
  }
  // #ad=<id>[/edit] on a campaign page opens that ad (links from comments, notifications and Slack).
  function openFromHash() {
    var m = /^#ad=([a-z0-9-]+)(\/edit)?/.exec(location.hash);
    if (!m) return false;
    if (!byId(m[1])) {
      var other = setForAd(m[1]);
      if (other && other !== D.set.id) { navigate(campUrl(other, 'ads') + location.hash, true); return true; }
      toast('That ad isn’t in this campaign any more.');
      history.replaceState(null, '', location.pathname);
      return false;
    }
    if (tab !== 'ads') setTab('ads', true);
    openDetail(m[1], true, !!m[2]);
    return true;
  }
  window.addEventListener('hashchange', function () { if (view === 'campaign' && M) openFromHash(); else if (legacyish()) boot(); });
  function showMissing(id) {
    showView('missing');
    document.title = 'Campaign not found · Ad library · Yondr';
    var root = $('[data-view="missing"]');
    root.innerHTML = '';
    root.appendChild(h('div', { class: 'empty', style: 'margin-top:24px' }, [h('h1', { id: 'missing-title', tabindex: '-1', class: 'empty-title', text: 'Campaign not found' }),
      h('p', { text: 'There’s no campaign at “/c/' + id + '”. It may have a different address; find it on the Campaigns page.' }),
      h('a', { class: 'btn forest', style: 'margin-top:14px', href: '/' }, [svg('back'), 'All campaigns'])]));
    landed('#missing-title');
  }
  function showPeople() {
    var changed = showView('people');
    document.title = 'People · Ad library · Yondr';
    var p = $('[data-panel="people"]');
    return (me ? Promise.resolve() : api('me').then(applyMe)).then(function () {
      if (!isAdmin()) {
        p.innerHTML = '';
        p.appendChild(h('div', { class: 'empty' }, [h('h1', { id: 'people-title', tabindex: '-1', class: 'empty-title', text: 'People & permissions' }),
          h('p', { text: 'Only admins can give people roles. Ask an admin if you need more access.' }), h('a', { class: 'btn line', style: 'margin-top:14px', href: '/' }, [svg('back'), 'All campaigns'])]));
      } else renderPeople();
      if (changed) landed('#people-title');
    }).catch(function (e) { renderError(p, 'People couldn’t load', e, showPeople); });
  }

  // ---------------------------------------------------------------- the review queue (/review, editors)
  // Every ad in review across all campaigns, oldest first, with bulk approve. GET /api/review; changes go through the
  // same PATCH /api/ads(/<id>) as everywhere else, so the rules (e.g. a different person must approve) still apply.
  var rqOnly = load('rq-only', false), reviewN = 0;
  function setReviewCount(n) {
    reviewN = n || 0;
    shellCount('review', reviewN, 'to review');
  }
  function showReview() {
    var changed = showView('review');
    document.title = 'Review queue · Ad library · Yondr';
    var root = $('[data-view="review"]');
    return (me ? Promise.resolve() : api('me').then(applyMe)).then(function () {
      if (!isEditor()) {
        root.innerHTML = '';
        root.appendChild(h('div', { class: 'empty' }, [h('h1', { id: 'review-title', tabindex: '-1', class: 'empty-title', text: 'Review queue' }),
          h('p', { text: 'Editors and admins review ads. You see every ad once it’s approved.' }), h('a', { class: 'btn line', style: 'margin-top:14px', href: '/' }, [svg('back'), 'All campaigns'])]));
        if (changed) landed('#review-title');
        return;
      }
      if (changed || !root.children.length) { root.innerHTML = ''; root.appendChild(h('p', { class: 'loading', text: 'Loading the review queue…' })); }
      return api('review').then(function (r) { if (view === 'review') { paintReview(root, r); if (changed) landed('#review-title'); } });
    }).catch(function (e) { renderError(root, 'The review queue couldn’t load', e, showReview); });
  }
  function paintReview(root, r) {
    var only = new URLSearchParams(location.search).get('campaign');
    var sel = new Set();
    var rs = r.settings || settings;
    var all = r.ads.map(function (a) { return { id: a.id, key: a.r2_key, posterKey: a.poster_key, kind: a.kind, w: a.width, h: a.height, bytes: a.bytes, updated: a.updated_at,
      title: a.title, headlineText: a.headline || a.title, setId: a.set_id, setName: a.set_name || a.set_id, reviewer: a.reviewer_email, uploadedBy: a.uploaded_by, meta: a.meta || {},
      status: 'in_review', waiting: a.waiting_days, overdue: !!a.overdue }; });
    var ok = function (c) { return !rs.separate_reviewer || !mine(c); };
    var mineCount = all.filter(function (c) { return c.reviewer === me; }).length;
    if (!mineCount) rqOnly = false;
    var camps = [];
    all.forEach(function (c) { if (!camps.some(function (x) { return x.id === c.setId; })) camps.push({ id: c.setId, name: c.setName }); });
    function shown() { return all.filter(function (c) { return (!only || c.setId === only) && (!rqOnly || c.reviewer === me); }); }
    setReviewCount(all.length);
    if (HOME) HOME.stale = true;
    root.innerHTML = '';
    root.appendChild(h('div', { class: 'home-head' }, [h('div', {}, [h('p', { class: 'eyebrow', text: 'Oldest first' }),
      h('h1', { id: 'review-title', tabindex: '-1', text: 'Review queue' })]),
      helpLink('review-page', 'The review queue')]));
    var tools = h('div', { class: 'home-tools' });
    if (mineCount) tools.appendChild(h('div', { class: 'seg', role: 'group', 'aria-label': 'Whose reviews' }, [[false, 'Everything (' + all.length + ')'], [true, 'Campaigns I review (' + mineCount + ')']].map(function (o) {
      return h('button', { type: 'button', 'aria-pressed': String(rqOnly === o[0]), text: o[1], onclick: function () { rqOnly = o[0]; save('rq-only', rqOnly); paintReview(root, r); } });
    })));
    if (camps.length > 1 || only) {
      var cs = h('select', { class: 'input', 'aria-label': 'Campaign', onchange: function (e) { navigate('/review' + (e.target.value ? '?campaign=' + encodeURIComponent(e.target.value) : ''), true); } },
        [h('option', { value: '', text: 'All campaigns' })].concat(camps.map(function (x) { return h('option', { value: x.id, selected: x.id === only, text: x.name + ' (' + all.filter(function (c) { return c.setId === x.id; }).length + ')' }); })));
      tools.appendChild(cs);
    }
    if (tools.children.length) root.appendChild(tools);
    var list = shown();
    if (!list.length) {
      root.appendChild(h('div', { class: 'empty', style: 'margin-top:22px' }, [h('h3', { text: all.length ? 'Nothing waiting here' : 'Nothing is waiting for review' }),
        h('p', { text: all.length ? 'Other campaigns still have ads in review: choose “All campaigns”.' : 'Every ad has been reviewed. New uploads and edits show up here.' })]));
      return;
    }
    var oldest = list[0];
    var live = h('p', { class: 'rq-summary', 'aria-live': 'polite' });
    var selAll = h('input', { type: 'checkbox', id: 'rq-all' });
    var approveBtn = h('button', { type: 'button', class: 'btn forest sm', 'data-rq-approve': '', disabled: true });
    var changesBtn = h('button', { type: 'button', class: 'btn line sm', disabled: true });
    function paintBar() {
      var n = sel.size, approvable = list.filter(function (c) { return sel.has(c.id) && ok(c); }).length;
      live.textContent = plural(list.length, 'ad') + ' waiting · the oldest ' + (oldest.waiting ? 'for ' : '') + waitText(oldest.waiting) + (n ? ' · ' + n + ' selected' : '');
      approveBtn.innerHTML = ICON.check + ' Approve selected' + (approvable ? ' (' + approvable + ')' : '');
      approveBtn.disabled = !approvable;
      changesBtn.innerHTML = ICON.pen + ' Needs changes' + (n ? ' (' + n + ')' : '');
      changesBtn.disabled = !n;
      selAll.checked = n > 0 && n === list.filter(ok).length;
      selAll.indeterminate = n > 0 && !selAll.checked;
    }
    function act(ids, status) {
      if (!ids.length) return Promise.resolve();
      var chunks = [];
      for (var i = 0; i < ids.length; i += 500) chunks.push(ids.slice(i, i + 500));
      return chunks.reduce(function (p, c) { return p.then(function () { return api('ads', { method: 'PATCH', body: { ids: c, status: status } }); }); }, Promise.resolve())
        .then(function () {
          toast(plural(ids.length, 'ad') + ' ' + (status === 'approved' ? 'approved' : 'sent back for changes'));
          r.ads = r.ads.filter(function (a) { return ids.indexOf(a.id) < 0; });
          if (D) refresh();
          paintReview(root, r);
        })
        .catch(function (e) { toast(e.message); });
    }
    selAll.addEventListener('change', function () { sel.clear(); if (selAll.checked) list.forEach(function (c) { if (ok(c)) sel.add(c.id); }); paintRows(); paintBar(); });
    approveBtn.addEventListener('click', function () { act(list.filter(function (c) { return sel.has(c.id) && ok(c); }).map(function (c) { return c.id; }), 'approved'); });
    changesBtn.addEventListener('click', function () {
      if (!confirm('Send ' + plural(sel.size, 'ad') + ' back for changes? Whoever uploaded or last edited them is told. Add a note on an ad’s page if you want to say what should change.')) return;
      act(Array.from(sel), 'needs_changes');
    });
    root.appendChild(live);
    root.appendChild(h('div', { class: 'rq-bar' }, [h('label', { class: 'rq-all', for: 'rq-all' }, [selAll, 'Select all']), h('span', { style: 'flex:1' }), changesBtn, approveBtn]));
    if (rs.separate_reviewer && list.some(function (c) { return !ok(c); })) root.appendChild(h('p', { class: 'hint', text: 'Ads you uploaded or last edited can’t be selected: another editor needs to approve them (admin setting).' }));
    var ul = h('ul', { class: 'rq-list', 'aria-label': 'Ads waiting for review, oldest first' });
    root.appendChild(ul);
    function paintRows() {
      ul.innerHTML = '';
      list.forEach(function (c) {
        var cb = h('input', { type: 'checkbox', checked: sel.has(c.id), disabled: !ok(c), 'aria-label': 'Select ' + c.title });
        cb.addEventListener('change', function () { if (cb.checked) sel.add(c.id); else sel.delete(c.id); paintBar(); });
        var late = c.overdue;   // the second (last) reminder has gone: 5 working days (src/email-rules.js)
        ul.appendChild(h('li', { class: 'rq-row', 'data-id': c.id }, [cb,
          h('a', { class: 'rq-thumb', href: campUrl(c.setId, 'ads') + '#ad=' + encodeURIComponent(c.id), 'aria-label': 'Open ' + c.title }, [adImg(c, { alt: '' })]),
          h('div', { class: 'rq-info' }, [h('b', { text: c.title }),
            h('span', { class: 'muted-ink', text: c.setName + ' · ' + c.w + '×' + c.h + ' · ' + (mine(c) ? 'yours' : person(c.meta.rerenderedBy || c.uploadedBy)) }),
            h('span', { class: 'pill rq-wait' + (late ? ' late' : ''), text: (late ? 'Overdue · waiting ' : 'Waiting ') + waitText(c.waiting) })]),
          h('div', { class: 'rq-row-actions' }, [
            h('button', { type: 'button', class: 'btn line sm', 'aria-label': 'Needs changes: ' + c.title, html: ICON.pen + ' Needs changes', onclick: function () { act([c.id], 'needs_changes'); } }),
            h('button', { type: 'button', class: 'btn forest sm', 'aria-label': 'Approve ' + c.title, html: ICON.check + ' Approve', disabled: !ok(c),
              title: ok(c) ? '' : 'Another editor needs to approve your own uploads and edits', onclick: function () { act([c.id], 'approved'); } })]),
        ]));
      });
    }
    paintRows();
    paintBar();
  }
  function waitText(d) { return d === 0 ? 'since today' : d === 1 ? '1 day' : d + ' days'; }

  // Older links: /?set=<id>, #ad=<id>[/edit], #campaigns, #copy, #edit, #people. Sent to their new address.
  function legacyish() {
    if (!/^\/(index\.html)?$/.test(location.pathname)) return false;
    return new URLSearchParams(location.search).has('set') || /^#(ad=[a-z0-9-]+(\/edit)?|campaigns|copy|edit|people|ads)$/.test(location.hash);
  }
  function legacyTarget() {
    var q = new URLSearchParams(location.search), hash = location.hash, t = hash.slice(1);
    var m = /^#ad=([a-z0-9-]+)(\/edit)?$/.exec(hash);
    var id = q.get('set');
    q.delete('set');
    var rest = q.toString() ? '?' + q : '';
    if (t === 'people') return '/people' + rest;
    var has = function (x) { return x && sets.some(function (s) { return s.id === x; }); };
    if (!has(id)) id = (m && setForAd(m[1])) || (has(load('set', null)) && load('set', null)) || (has('harvard-study-2026') && 'harvard-study-2026') || (sets[0] && sets[0].id) || id;
    if (!id) return '/' + rest;
    var to = m ? 'ads' : ({ campaigns: 'placements', copy: 'copy', edit: 'edit' })[t] || 'ads';
    return campUrl(id, to) + rest + (m ? hash : '');
  }

  // Who you are: the role decides what's shown (the API decides what's allowed).
  var meReady = false;
  function applyMe(m) {
    if (!m) return;
    me = m.email; role = m.role || 'viewer'; settings = m.settings || settings;
    var label = m.owner ? 'Owner' : ROLE_NAMES[role];
    if (shell && shell.roleLabel !== label) { shell.destroy(); shell = null; shellItems = {}; }   // the role changed: redraw what it shows
    mountShell(label);
    if (meReady) return;
    meReady = true;
    startTour();
    startInbox();
    if (isEditor()) (window.requestIdleCallback || setTimeout)(function () { needEditor().catch(function () {}); });
  }

  function boot() {
    var start = legacyish()
      ? loadHome().then(function () { return navigate(legacyTarget(), true); })
      : route();
    return Promise.resolve(start).catch(function (e) {
      showView('home');
      renderError($('[data-view="home"]'), 'The ad library couldn’t load', e, function () { location.reload(); });
    }).then(function () { booted = true; openSettingsFromLink(); });
  }

  // ---------------------------------------------------------------- notifications (the bell)
  var inboxTimer = null, inboxN = 0;
  function startInbox() {
    if (inboxTimer) return;
    loadInbox();
    // Check every minute while the tab is visible, and when you come back to it.
    inboxTimer = setInterval(function () { if (document.visibilityState === 'visible') loadInbox(); }, 60000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') loadInbox(); });
  }
  function loadInbox() {
    return api('notifications').then(function (r) {
      inboxN = r.unread || 0;
      shellCount('inbox', inboxN, 'unread');
      paintInbox(r);
    }).catch(function () {});
  }
  function paintInbox(r) {
    var box = $('#inbox');
    box.innerHTML = '';
    box.appendChild(h('div', { class: 'inbox-head' }, [h('b', { text: 'Notifications' }), h('span', { style: 'display:flex;gap:12px' }, [
      h('button', { type: 'button', class: 'linkbtn', text: 'Email settings', 'data-email-settings-open': '', onclick: function () { if (box.hidePopover) box.hidePopover(); emailSettings(); } }),
      r.unread ? h('button', { type: 'button', class: 'linkbtn', text: 'Mark all read', onclick: function () { api('notifications/read', { method: 'POST', body: { all: true } }).then(loadInbox); } }) : null])]));
    if (!r.items.length) { box.appendChild(h('p', { class: 'inbox-empty', text: 'Nothing yet. Suggestions, comments, mentions, reviews and role changes show up here.' })); return; }
    var ICONS = { suggestion: 'pen', comment: 'chat', mention: 'chat', review_needed: 'eye', changes_requested: 'undo', role: 'star', approved: 'check', review_reminder: 'eye', review_overdue: 'eye' };
    box.appendChild(h('ul', { class: 'inbox-list' }, r.items.map(function (n) {
      return h('li', {}, [h('button', { type: 'button', class: n.read_at ? '' : 'unread', onclick: function () {
        if (!n.read_at) api('notifications/read', { method: 'POST', body: { id: n.id } }).then(loadInbox);
        if (box.hidePopover) box.hidePopover();
        if (n.kind === 'review_reminder' && isEditor()) { navigate('/review'); return; }
        var go = function () { if (n.ad_id && byId(n.ad_id)) openDetail(n.ad_id); else if (n.kind === 'review_needed' && isEditor()) showStatus('in_review'); };
        // Notifications about a campaign open it (on its Ads tab) first.
        if (n.set_id && (view !== 'campaign' || !D || n.set_id !== D.set.id)) navigate(campUrl(n.set_id, 'ads')).then(go); else if (n.set_id || view === 'campaign') { if (tab !== 'ads' && n.set_id) setTab('ads'); go(); }
      } }, [h('span', { class: 'inbox-ico', 'aria-hidden': 'true' }, [svg(ICONS[n.kind] || 'chat')]),
        h('span', {}, [n.set_name ? h('span', { class: 'inbox-camp', text: n.set_name }) : null, n.text, h('small', { text: ago(n.created_at) })])])]);
    })));
  }

  // ---------------------------------------------------------------- tour + help
  // The tour (UI kit yondr-tour.js, handbook 13 "Tours"): once on a person's first visit, tracked by login
  // (/api/tour); Help > Take the tour, Tour in the help center (/?tour=1) replay it. Steps move between pages first
  // (tourNav) and the tour comes back where it started. A new feature: a step with since: TOUR_VERSION + 1, then bump
  // TOUR_VERSION (people who saw the tour get a mini tour of the new steps, once); major: false keeps it out of the full
  // tour (its text then lives in help-content.js).
  var TOUR_VERSION = 1, tour = null, tourFrom = null;
  function tourStep(where) { return function () { return tourNav(where); }; }
  var TOUR_STEPS = [
    { id: 'campaigns', before: tourStep('home'), target: '.ccard', title: 'Start with a campaign', body: 'Each card shows a campaign’s status, dates and approved ads. Open one to see it all.', since: 1 },
    { id: 'ads', before: tourStep('campaign:ads'), target: '[data-toolbar]', title: 'Find and download ads', body: 'Filter by size or status, open an ad, or tick several to download a zip.', since: 1 },
    { id: 'review', target: '.y-sb [data-y-id="review"]', roles: ['editor', 'admin'], title: 'Review waiting ads', body: 'Review lists every ad waiting for approval, oldest first.', since: 1 },
    { id: 'edit', before: tourStep('campaign:ads'), target: '.card .btn.forest', roles: ['editor', 'admin'], title: 'Edit the copy', body: 'Click Edit to change an ad’s text with a live preview.', since: 1 },
    { id: 'people', target: '.y-sb [data-y-id="people"]', roles: ['admin'], title: 'Give people access', body: 'On People, make someone a viewer, editor or admin.', since: 1 },
    { id: 'help', target: '.y-sb [data-y-id="help"], .y-mbar-menu', roles: ['viewer'], title: 'Need anything else?', body: 'Help has answers to everything, and this tour.', since: 1 },
  ];
  function tourRoles() { return role === 'admin' ? ['admin', 'editor'] : [role]; }
  function startTour() {
    if (tour || !window.YondrTour) return;
    tour = window.YondrTour.create({
      id: 'ads', version: TOUR_VERSION, steps: TOUR_STEPS, user: me, roles: tourRoles(), api: '/api/tour', headers: { 'x-yondr-ads': '1' },
      onOpen: function () { tourFrom = location.pathname + location.search; },
      onClose: function () { if (tourFrom && location.pathname + location.search !== tourFrom) navigate(tourFrom); tourFrom = null; },
    });
    var q = new URLSearchParams(location.search);
    if (q.has('tour')) { // /?tour=1 (from the help center) replays the tour
      q.delete('tour'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
      setTimeout(replayTour, 500);
      return;
    }
    if (!location.hash || location.hash === '#') tour.auto();
  }
  function replayTour() { if (!tour) return; if (shell) shell.closeDrawer(); tour.start(); }
  // The tour moves between pages: 'home', 'campaign' (its overview) or 'campaign:ads'. Resolves false if there's
  // no campaign to show (the tour skips those steps).
  function tourNav(where) {
    var go = function (u) { return location.pathname === u ? Promise.resolve(true) : navigate(u).then(function () { return true; }); };
    if (where === 'home') return go('/');
    var list = (HOME && HOME.sets) || sets, id = D ? D.set.id : load('set', null);
    if (!list.some(function (x) { return x.id === id; })) { var c = list.find(function (x) { return x.status !== 'archived'; }) || list[0]; id = c && c.id; }
    if (!id) return Promise.resolve(false);
    return go(campUrl(id, where === 'campaign:ads' ? 'ads' : 'overview'));
  }
  document.querySelector('[data-tour-replay]').addEventListener('click', function () {
    var menu = document.getElementById('help-menu');
    if (menu.hidePopover) menu.hidePopover();
    if (detailDlg.open) detailDlg.close();
    window.scrollTo({ top: 0 });
    setTimeout(replayTour, 150);
  });
  // A small "?" that opens the matching help article in a new tab (so nothing in progress is lost).
  function helpLink(id, what) { return h('a', { class: 'helplink', href: '/help#' + id, target: '_blank', rel: 'noopener', title: 'Help: ' + what, 'aria-label': 'Help: ' + what, text: '?' }); }

  // Shared with editor.js (the Edit copy tab).
  function editorApi() {
    return { api: api, toast: toast, refresh: refresh, rerender: function () { if (tab === 'ads') renderGrid(); else adsDirty = true; }, h: h, helpLink: helpLink, model: function () { return M; }, data: function () { return D; }, me: function () { return me; }, setTab: setTab };
  }

  // ---------------------------------------------------------------- Process settings and deleted items (admins, People page)
  // How reviews work, changed here without a deploy (src/settings.ts; the API enforces it).
  function settingsPanel() {
    var box = h('div', { class: 'panel', style: 'margin-top:20px', 'data-settings': '' }, [h('h2', { id: 'settings-title', text: 'How reviews work' }), h('p', { class: 'loading', text: 'Loading…' })]);
    api('settings').then(function (r) {
      box.innerHTML = '';
      box.appendChild(h('h2', { id: 'settings-title', text: 'How reviews work' }));
      // Is email set up? (The Resend key is a Worker secret; it's never shown.)
      box.appendChild(h('p', { class: 'hint', 'data-email-status': '', style: 'margin:4px 0 8px', text: r.email && r.email.staging
        ? 'Staging: emails are kept in the Outbox and never sent.'
        : r.email && r.email.configured ? 'Email is set up: messages come from ads@overyondrdev.com.'
          : 'Email isn’t set up yet: nothing is emailed until an owner adds the Resend key (README “Email”). The bell works as usual.' }));
      var saveOne = function (k, value, undo, ctl) {
        var a = r.about[k], body = {}; body[k] = value; ctl.disabled = true;
        return api('settings', { method: 'PUT', body: body }).then(function (res) {
          settings = res.settings; r = res;
          toast(a.label + ': ' + (a.type === 'number' ? res.settings[k] + (a.unit ? ' ' + a.unit : '') : res.settings[k] ? 'on' : 'off'));
        }).catch(function (e) { undo(); toast(e.message); }).then(function () { ctl.disabled = false; });
      };
      Object.keys(r.about).forEach(function (k) {
        var a = r.about[k], id = 'setting-' + k, ctl;
        var meta = (a.type === 'number' ? ' Default: ' + r.defaults[k] + (a.unit ? ' ' + a.unit : '') + '.' : ' Default: ' + (r.defaults[k] ? 'on' : 'off') + '.') +
          (a.updated_by ? ' Last changed by ' + person(a.updated_by) + ', ' + ago(a.updated_at) + '.' : '');
        var help = h('p', { id: id + '-help', class: 'hint', style: 'margin:4px 0 0', text: a.help + meta });
        if (a.type === 'number') {
          var prev = r.settings[k];
          ctl = h('input', { type: 'number', class: 'input', id: id, min: a.min, max: a.max, step: 1, value: r.settings[k], style: 'width:90px', 'aria-describedby': id + '-help' });
          ctl.addEventListener('change', function () {
            var v = parseInt(ctl.value, 10);
            if (!(v >= a.min && v <= a.max)) { ctl.value = prev; toast(a.label + ': a whole number from ' + a.min + ' to ' + a.max + '.'); return; }
            saveOne(k, v, function () { ctl.value = prev; }, ctl).then(function () { prev = parseInt(ctl.value, 10); });
          });
          box.appendChild(h('div', { class: 'setting-row', style: 'margin-top:14px' }, [
            h('label', { for: id, style: 'font-weight:600;display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, [a.label, ctl, a.unit || '']), help]));
        } else {
          ctl = h('input', { type: 'checkbox', id: id, checked: !!r.settings[k], 'aria-describedby': id + '-help' });
          ctl.addEventListener('change', function () { saveOne(k, ctl.checked, function () { ctl.checked = !ctl.checked; }, ctl); });
          box.appendChild(h('div', { class: 'setting-row', style: 'display:flex;gap:12px;align-items:flex-start;margin-top:14px' }, [ctl,
            h('div', {}, [h('label', { for: id, style: 'font-weight:600', text: a.label }), help])]));
        }
      });
    }).catch(function (e) { box.innerHTML = ''; box.appendChild(h('p', { class: 'notice', text: e.message })); });
    return box;
  }
  // ---------------------------------------------------------------- Your profile and Email settings (everyone; src/mail-jobs.ts)
  // /me (the avatar in the sidebar, "Email settings", the bell, and every email's footer). The platform's Email settings
  // (handbook 06 "Email settings: each person chooses"): three rows, each one choice with a line explaining it; the
  // roundup time appears only when a roundup is picked. Each change is saved at once.
  function showMe() {
    var changed = showView('me');
    document.title = 'Your profile · Ad library · Yondr';
    var root = $('[data-view="me"]');
    root.innerHTML = '';
    root.appendChild(h('div', { class: 'home-head' }, [h('div', { class: 'me-id' }, [avatar(me, 'lg'), h('div', {}, [h('p', { class: 'eyebrow', text: 'Your profile' }),
      h('h1', { id: 'me-title', tabindex: '-1', text: me ? fullName(me) : 'Your profile' })])]), helpLink('email-settings', 'Email settings')]));
    if (me) root.appendChild(h('p', { class: 'muted-ink', style: 'margin:0 0 4px', text: me + ' · ' + (ROLE_NAMES[role] || role) }));
    var panel = h('div', { class: 'panel', style: 'margin-top:16px;max-width:640px', 'data-email-settings': '' }, [h('h2', { id: 'email-title', text: 'Email settings' }), h('p', { class: 'loading', text: 'Loading…' })]);
    root.appendChild(panel);
    if (changed) landed('#me-title');
    return api('me/email').then(function (r) { if (view === 'me') paintEmailSettings(panel, r); })
      .catch(function (e) { panel.innerHTML = ''; panel.appendChild(h('p', { class: 'notice', text: e.message })); });
  }
  function paintEmailSettings(box, r) {
    box.innerHTML = '';
    box.appendChild(h('h2', { id: 'email-title', text: 'Email settings' }));
    box.appendChild(h('p', { class: 'hint', style: 'margin:4px 0 4px', 'data-email-status': '', text: r.email.staging ? 'Staging: emails are kept in the Outbox and never sent.'
      : r.email.configured ? 'Emails come from ads@overyondrdev.com. Choose how and how often; everything is in the bell either way.'
        : 'Email isn’t set up yet, so nothing is emailed. Your choices are kept for when it is.' }));
    var helpFor = function (kind, v) { var c = r.choices[kind].filter(function (x) { return x.value === v; })[0]; return c ? c.help : ''; };
    var fields = {};
    function save(change, ctl) {
      ctl.disabled = true;
      return api('me/email', { method: 'PUT', body: change }).then(function (res) { r = res; toast('Email settings saved'); paintRoundup(); paintHelp(); })
        .catch(function (e) { toast(e.message); paintEmailSettings(box, r); }).then(function () { ctl.disabled = false; });
    }
    function row(kind, label, extra) {
      var id = 'em-' + kind;
      var sel = h('select', { class: 'input', id: id, style: 'width:auto;max-width:100%', 'aria-describedby': id + '-help' }, r.choices[kind].map(function (c) {
        return h('option', { value: c.value, text: c.label, selected: r[kind] === c.value });
      }));
      sel.addEventListener('change', function () { var b = {}; b[kind] = sel.value; save(b, sel); });
      fields[kind] = sel;
      return h('div', { class: 'setting-row', style: 'margin-top:16px' }, [h('label', { for: id, style: 'font-weight:600;display:block;margin-bottom:6px', text: label }), sel,
        h('p', { id: id + '-help', class: 'hint', style: 'margin:4px 0 0', 'data-help': kind }), extra || null]);
    }
    function paintHelp() {
      ['asks', 'mentions', 'other'].forEach(function (k) {
        var p = box.querySelector('[data-help="' + k + '"]');
        if (p) p.textContent = helpFor(k, r[k]) + (k === 'asks' ? ' Never off: work would wait without them. Reminders: at most two, after 2 and 5 working days.' : '');
      });
    }
    box.appendChild(row('asks', 'Asked to act'));
    box.appendChild(row('mentions', 'Mentioned'));
    box.appendChild(row('other', 'Everything else'));
    // The roundup time: only when a daily or weekly roundup is picked.
    var hour = h('select', { class: 'input', id: 'em-hour', style: 'width:auto' }, r.roundup_hours.map(function (x) { return h('option', { value: String(x), text: x + ':00', selected: r.roundup_hour === x }); }));
    hour.addEventListener('change', function () { save({ roundup_hour: parseInt(hour.value, 10) }, hour); });
    var day = h('select', { class: 'input', id: 'em-day', style: 'width:auto' }, r.days.map(function (d, i) { return h('option', { value: String(i), text: d, selected: r.roundup_day === i }); }));
    day.addEventListener('change', function () { save({ roundup_day: parseInt(day.value, 10) }, day); });
    var work = h('input', { type: 'checkbox', id: 'em-workdays', checked: !!r.workdays_only });
    work.addEventListener('change', function () { save({ workdays_only: work.checked }, work); });
    var dayWrap = h('label', { for: 'em-day', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, ['Weekly on', day]);
    var workWrap = h('label', { for: 'em-workdays', style: 'display:flex;gap:8px;align-items:center' }, [work, 'Daily roundups only on working days']);
    var roundup = h('fieldset', { class: 'setting-row', 'data-roundup': '', style: 'margin:18px 0 0;padding:12px 14px;border:1px solid var(--y-rule, #E7ECDF);border-radius:12px;display:grid;gap:10px' }, [
      h('legend', { style: 'font-weight:600;padding:0 4px', text: 'Roundup time' }),
      h('label', { for: 'em-hour', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, ['At', hour, r.timezone]), dayWrap, workWrap,
      h('p', { class: 'hint', style: 'margin:0', text: 'A roundup is one email listing everything since the last one. Nothing is sent when there’s nothing new.' })]);
    box.appendChild(roundup);
    function paintRoundup() {
      var modes = [r.mentions, r.other];
      var weekly = modes.indexOf('weekly') >= 0, daily = modes.indexOf('daily') >= 0;
      roundup.hidden = !weekly && !daily;
      dayWrap.hidden = !weekly;
      workWrap.hidden = !daily;
    }
    paintRoundup();
    paintHelp();
    box.appendChild(h('p', { class: 'hint', style: 'margin:18px 0 0', text: 'You’re never emailed about your own actions. Every email has an Email settings link, and your mail app’s Unsubscribe turns mentions or roundups off in one click.' }));
  }
  // Older links (/?settings=email) and the sidebar open the profile page.
  function emailSettings() { navigate('/me'); }
  function openSettingsFromLink() {
    if (new URLSearchParams(location.search).get('settings') === 'email') navigate('/me', true);
  }

  // Deleted ads, files and placements are never erased: admins see them here and can restore them.
  function deletedPanel() {
    var box = h('div', { class: 'panel', style: 'margin-top:20px', 'data-deleted': '' }, [h('h2', { id: 'deleted-title', text: 'Deleted items' }), h('p', { class: 'loading', text: 'Loading…' })]);
    function paint(r) {
      box.innerHTML = '';
      box.appendChild(h('h2', { id: 'deleted-title', text: 'Deleted items' }));
      box.appendChild(h('p', { class: 'hint', style: 'margin:0 0 10px', text: 'Deleting an ad, a file or a placement hides it from everyone but admins. Nothing is erased: its file, comments, reviews and downloads are kept. Restore puts it back where it was.' }));
      var restoreBtn = function (kind, id, name) {
        return h('button', { type: 'button', class: 'btn line sm', 'aria-label': 'Restore ' + name, text: 'Restore', onclick: function (e) {
          e.currentTarget.disabled = true;
          api('archive/restore', { method: 'POST', body: { kind: kind, id: id } }).then(function (res) { toast('Restored “' + name + '”'); paint(res); if (D) refresh(); })
            .catch(function (er) { toast(er.message); renderPeople(); });
        } });
      };
      var row = function (label, sub, btn) { return h('li', { style: 'display:flex;gap:12px;align-items:center;flex-wrap:wrap' }, [h('div', { style: 'flex:1;min-width:200px' }, [h('b', { text: label }), h('br'), h('span', { class: 'muted-ink', text: sub })]), btn]); };
      var by = function (x) { return 'deleted by ' + person(x.removed_by) + ', ' + ago(x.removed_at) + ' · ' + (x.set_name || x.set_id || ''); };
      var items = [].concat(
        r.ads.map(function (x) { return row('Ad: ' + x.title, x.width + '×' + x.height + ' · ' + by(x), restoreBtn('ad', x.id, x.title)); }),
        r.files.map(function (x) { return row('File: ' + x.name, by(x), restoreBtn('file', x.r2_key, x.name)); }),
        r.placements.map(function (x) { return row('Placement: ' + x.name, by(x), restoreBtn('placement', x.id, x.name)); }));
      box.appendChild(items.length ? h('ul', { class: 'fb-list' }, items) : h('p', { style: 'margin:0;color:var(--yondr-moss)', text: 'Nothing has been deleted.' }));
      if (r.campaigns.length) {
        box.appendChild(h('h3', { text: 'Archived campaigns' }));
        box.appendChild(h('ul', { class: 'fb-list' }, r.campaigns.map(function (x) {
          return row(x.name, 'archived ' + (x.archived_at ? ago(x.archived_at) : '') + ' · open it to restore', h('a', { class: 'btn line sm', href: campUrl(x.id, 'overview'), text: 'Open' }));
        })));
      }
    }
    api('archive').then(paint).catch(function (e) { box.innerHTML = ''; box.appendChild(h('p', { class: 'notice', text: e.message })); });
    return box;
  }

  // ---------------------------------------------------------------- People tab (admins)
  function renderPeople() {
    var p = $('[data-panel="people"]');
    p.innerHTML = '';
    p.appendChild(h('p', { class: 'loading', text: 'Loading people…' }));
    api('users').then(function (r) { paintPeople(p, r); }).catch(function (e) { p.innerHTML = ''; p.appendChild(h('p', { class: 'notice', text: e.message })); });
  }
  function paintPeople(p, r) {
    p.innerHTML = '';
    var setRole = function (email, value) {
      return (value === r.defaultRole ? api('users/' + encodeURIComponent(email), { method: 'DELETE' }) : api('users/' + encodeURIComponent(email), { method: 'PUT', body: { role: value } }))
        .then(function (res) { toast(person(email) + ' is now ' + ROLE_NAMES[value].toLowerCase()); paintPeople(p, res); }).catch(function (e) { toast(e.message); renderPeople(); });
    };
    var email = h('input', { class: 'input', type: 'email', 'data-people': true, autocomplete: 'off', placeholder: 'Type a name', 'aria-label': 'Person (name or email)', required: true });
    var roleSel = h('select', { class: 'input', 'aria-label': 'Role' }, ['editor', 'admin', 'viewer'].map(function (k) { return h('option', { value: k, text: ROLE_NAMES[k] }); }));
    var errEl = h('p', { class: 'err', role: 'alert' });
    var ROLE_HELP = [
      ['viewer', 'Viewer', 'Browse approved ads, download them (one or a zip) and comment. Everyone who signs in starts here.'],
      ['editor', 'Editor', 'Everything viewers can do, plus create, edit and archive campaigns, edit taglines, headlines, descriptions and the CTA (the ads re-render), upload ads and files, set status and run dates, and approve.'],
      ['admin', 'Admin', 'Everything editors can do, plus give people roles, set how reviews work, delete any ad, file or placement, and restore deleted ones.'],
    ];
    p.appendChild(h('div', { class: 'home-head' }, [h('div', {}, [h('p', { class: 'eyebrow', text: 'Everyone starts as a viewer' }), h('h1', { id: 'people-title', tabindex: '-1', text: 'People & permissions' })]), helpLink('people', 'People & permissions')]));
    p.appendChild(h('div', { class: 'roles' }, ROLE_HELP.map(function (x) { return h('div', { class: 'panel role-card' }, [h('span', { class: 'pill role-' + x[0], text: x[1] }), h('p', { text: x[2] })]); })));
    p.appendChild(h('form', { class: 'panel people-add', onsubmit: function (e) {
      e.preventDefault(); errEl.textContent = '';
      var v = email.value.trim().toLowerCase();
      if (!/^[^@\s]+@overyondr\.com$/.test(v)) { errEl.textContent = 'Use an @overyondr.com email address.'; return; }
      setRole(v, roleSel.value).then(function () { email.value = ''; });
    } }, [h('h3', { text: 'Give someone access' }), h('div', { class: 'addrow' }, [email, roleSel, h('button', { type: 'submit', class: 'btn forest sm', text: 'Save' })]), errEl]));
    var rows = r.users.map(function (u) {
      var sel = h('select', { class: 'input', 'aria-label': 'Role for ' + u.email, disabled: u.owner || u.email === me, onchange: function (e) { setRole(u.email, e.target.value); } },
        r.roles.map(function (k) { return h('option', { value: k, selected: k === u.role, text: ROLE_NAMES[k] }); }));
      return h('tr', {}, [
        h('td', {}, [h('span', { class: 'person-cell' }, [avatar(u.email, 'md'), h('span', {}, [h('span', { class: 'person-name', text: person(u.email) }), h('br'), h('span', { class: 'muted-ink', text: u.email })])])]),
        h('td', {}, [u.owner ? h('span', { class: 'pill role-admin', text: 'Owner' }) : sel, u.email === me && !u.owner ? h('span', { class: 'muted-ink', text: ' (you)' }) : null]),
        h('td', { text: u.last_seen_at ? ago(u.last_seen_at) : 'Not yet' }),
        h('td', {}, [u.owner ? 'Set in configuration' : u.added_by ? personEl(u.added_by) : 'Signed in']),
      ]);
    });
    p.appendChild(h('div', { class: 'panel', style: 'margin-top:20px;overflow-x:auto', tabindex: '0', role: 'region', 'aria-label': 'People and roles' }, [h('table', { class: 'spec people' }, [
      h('thead', {}, [h('tr', {}, ['Person', 'Role', 'Last visit', 'Role set by'].map(function (t) { return h('th', { scope: 'col', text: t }); }))]),
      h('tbody', {}, rows)])]));
    p.appendChild(settingsPanel());
    p.appendChild(deletedPanel());
    var say = function (a) {
      var d = a.detail || {};
      if (a.action === 'role_set') return person(a.actor) + ' made ' + person(a.target) + ' ' + (ROLE_NAMES[d.role] || d.role).toLowerCase();
      if (a.action === 'role_removed') return person(a.actor) + ' set ' + person(a.target) + ' back to viewer';
      // Everything else happened in a campaign (the target): say which.
      var camp = sets.find(function (x) { return x.id === a.target; });
      return sayActivity(a) + (camp ? ' · ' + camp.name : a.target ? ' · ' + a.target : '');
    };
    if (r.help && r.help.length) p.appendChild(h('div', { class: 'panel', style: 'margin-top:20px' }, [h('h3', { text: 'Help center feedback' }),
      h('p', { class: 'hint', style: 'margin:0 0 10px', text: 'What people said under “Was this helpful?” and “Still stuck?”. Use it to fix confusing articles or features.' }),
      h('ul', { class: 'fb-list' }, r.help.map(function (f) {
        return h('li', {}, [h('div', { class: 'by' }, [avatar(f.email, 'xs'), h('b', { text: person(f.email) }), '· ' + ago(f.created_at), h('span', { class: 'pill' + (f.helpful === 0 ? ' down' : f.helpful === 1 ? ' up' : ''), text: f.helpful === 1 ? 'Helpful' : f.helpful === 0 ? 'Not helpful' : 'Suggestion' }),
          h('a', { href: '/help#' + f.article, target: '_blank', rel: 'noopener', text: f.article === 'general' ? 'Help center' : f.article })]), f.comment ? h('p', { text: f.comment }) : null]);
      }))]));
    p.appendChild(h('div', { class: 'panel', style: 'margin-top:20px' }, [h('h3', { text: 'Recent changes' }),
      r.activity.length ? h('ul', { class: 'fb-list' }, r.activity.map(function (a) { return h('li', {}, [h('div', { class: 'by' }, [avatar(a.actor, 'xs'), h('b', { text: say(a) }), '· ' + ago(a.created_at)])]); }))
        : h('p', { style: 'margin:0;color:var(--yondr-moss)', text: 'Nothing yet.' })]));
  }

  boot();
})();
