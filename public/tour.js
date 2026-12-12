/* First-visit tour of the ad library, by role. Spotlights the real parts of the page, one short card per step.
 *   First visit: the tour for your role (viewer, editor or admin).
 *   Role went up since your last tour (e.g. viewer -> editor): a short "new for you" tour of just the added features.
 * What you've seen is stored per person on the server (users.tour_role), so it follows you across browsers.
 * Replay any time from Help > Take the tour.
 * Steps can move between pages first: go: 'home' (the Campaigns page), 'campaign' (a campaign's overview) or
 * 'campaign:ads'. The app passes nav(go), which resolves when that page is drawn (false: nothing to show, skip). */
(function () {
  'use strict';
  var RANK = { viewer: 0, editor: 1, admin: 2 };
  // Kept short on purpose: one step per main idea. Everything else is in the help center.
  var STEPS = {
    viewer: [
      { title: 'Welcome to the Yondr ad library', text: 'Everything is organised by campaign: each one holds its ads, their copy and specs, and supporting files. A few quick tips.', wide: true },
      { go: 'home', sel: '.ccard', title: 'Start with a campaign', text: 'Each card shows a campaign’s status, dates and how many of its ads are approved. Open one to see everything in it.' },
      { go: 'campaign', sel: '[data-camp-header]', title: 'You always know where you are', text: 'The breadcrumb shows the campaign you’re in. Click its name to jump to another campaign; All campaigns takes you back.' },
      { go: 'campaign', sel: '[data-camp-tabs]', title: 'Everything for this campaign', text: 'Overview shows progress and links. Ads, Copy & specs and Files have the rest. Placements (optional) logs where the ads run.' },
      { go: 'campaign:ads', sel: '[data-toolbar]', title: 'Find ads fast', text: 'Search, or filter by version, size, headline and status. Matrix shows the whole campaign on one screen.' },
      { go: 'campaign:ads', sel: '.card', title: 'Open, download, select', text: 'Click an ad for details and comments, the download button to download it, or tick several (or use Download kit) to get a zip.' },
      { sel: '.y-sb [data-y-id="help"], .y-mbar-menu', title: 'Need anything else?', text: 'Help, in the sidebar, has answers to everything, and this tour.' },
    ],
    editor: [
      { go: 'campaign:ads', sel: '.card .btn.forest', title: 'Edit any ad', text: 'Click Edit to change an ad’s text with a live preview; it updates in the background. Review, in the sidebar, lists every ad waiting for approval across campaigns, oldest first.', pad: 6 },
      { go: 'home', sel: '.y-sb-action, .y-mbar-menu', title: 'Start a new campaign', text: 'Give it a name, dates, an owner and links, then upload its ads. When it’s over, archive it: nothing is deleted.' },
    ],
    admin: [
      { sel: '.y-sb [data-y-id="people"], .y-mbar-menu', title: 'Give people access', text: 'On People, type a name to find someone and make them a viewer, editor or admin. There you also set how reviews work and restore anything that was deleted.' },
    ],
  };
  var NEW_TITLE = { editor: 'You’re now an editor', admin: 'You’re now an admin' };

  var root, hole, card, steps = [], at = 0, onEnd = null, lastFocus = null, nav = null, busy = false;

  function stepsFor(role) {
    var list = STEPS.viewer.slice(0, -1);
    if (RANK[role] >= 1) list = list.concat(STEPS.editor);
    if (RANK[role] >= 2) list = list.concat(STEPS.admin);
    return list.concat(STEPS.viewer.slice(-1));
  }
  // Promoted since the last tour: just the new feature(s), titled "You're now an editor/admin".
  function newSteps(from, to) {
    var list = [];
    if (RANK[from] < 1 && RANK[to] >= 1) list = list.concat(STEPS.editor);
    if (RANK[to] >= 2) list = list.concat(STEPS.admin);
    return list.map(function (s, i) { return i === 0 ? Object.assign({}, s, { title: NEW_TITLE[to] }) : s; });
  }

  function visible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('[hidden]');
  }
  function build() {
    root = document.createElement('div');
    root.className = 'tour';
    root.innerHTML = '<div class="tour-hole" aria-hidden="true"></div><div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" tabindex="-1"></div>';
    document.body.appendChild(root);
    document.body.classList.add('tour-active');
    hole = root.firstChild; card = root.lastChild;
    root.addEventListener('click', function (e) { if (e.target === root && !busy) next(); });
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
  }
  function key(e) {
    if (!root) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (!busy) next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (!busy) go(at - 1, -1); }
    else if (e.key === 'Tab') { // keep focus in the card
      var f = card.querySelectorAll('button'); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  // The first visible match of a step's selector (e.g. the sidebar item, or the phone's menu button when the sidebar is a drawer).
  function find(sel) {
    var all = sel ? document.querySelectorAll(sel) : [];
    for (var k = 0; k < all.length; k++) if (visible(all[k])) return all[k];
    return all[0] || null;
  }
  function target() { var s = steps[at]; return s.sel ? find(s.sel) : null; }
  function place() {
    if (!root) return;
    var s = steps[at], el = target(), vw = window.innerWidth, vh = window.innerHeight;
    if (!el || s.wide) {
      hole.style.cssText = 'left:50%;top:50%;width:0;height:0';
      card.classList.add('center');
      card.style.left = ''; card.style.top = '';
      return;
    }
    card.classList.remove('center');
    var r = el.getBoundingClientRect(), pad = s.pad != null ? s.pad : 8;
    hole.style.cssText = 'left:' + (r.left - pad) + 'px;top:' + (r.top - pad) + 'px;width:' + (r.width + pad * 2) + 'px;height:' + (r.height + pad * 2) + 'px';
    var cw = Math.min(360, vw - 24), ch = card.offsetHeight;
    var below = r.bottom + pad + 14, above = r.top - pad - 14 - ch;
    var top = below + ch < vh ? below : above > 8 ? above : Math.max(8, vh - ch - 12);
    var left = Math.min(Math.max(12, r.left + r.width / 2 - cw / 2), vw - cw - 12);
    card.style.left = left + 'px'; card.style.top = top + 'px'; card.style.width = cw + 'px';
  }
  // dir: 1 forward, -1 back. Moves to the step's page first, then skips it if its target isn't there for this person.
  function go(i, dir) {
    dir = dir || 1;
    if (i < 0) return;
    if (i >= steps.length) return end(true);
    var s = steps[i];
    var ready = s.go && nav ? Promise.resolve(nav(s.go)) : Promise.resolve(true);
    busy = true;
    ready.then(function (ok) { return new Promise(function (r) { setTimeout(function () { r(ok); }, s.go ? 120 : 0); }); }).then(function (ok) {
      busy = false;
      if (!root) return;
      if (ok === false || (s.sel && !s.wide && !visible(find(s.sel)))) return go(i + dir, dir);
      show(i);
    }, function () { busy = false; if (root) go(i + dir, dir); });
  }
  function show(i) {
    at = i;
    var s = steps[i], el = target(), n = steps.length;
    card.innerHTML = '';
    var dots = n < 2 ? '' : '<div class="tour-dots" aria-hidden="true">' + steps.map(function (_, k) { return '<i' + (k === i ? ' class="on"' : '') + '></i>'; }).join('') + '</div>';
    card.insertAdjacentHTML('beforeend', (n > 1 ? '<p class="tour-step">' + (i + 1) + ' of ' + n + '</p>' : '') + '<h2 id="tour-title"></h2><p class="tour-text"></p>' + dots +
      '<div class="tour-actions"><button type="button" class="tour-skip"></button><span></span>' + (i > 0 ? '<button type="button" class="tour-back">Back</button>' : '') +
      '<button type="button" class="tour-next"></button></div>');
    card.querySelector('#tour-title').textContent = s.title;
    card.querySelector('.tour-text').textContent = s.text;
    card.querySelector('.tour-skip').textContent = i === n - 1 ? '' : 'Skip tour';
    card.querySelector('.tour-next').textContent = i === n - 1 ? (n === 1 ? 'Got it' : 'Done') : i === 0 && s.wide ? 'Show me' : 'Next';
    card.querySelector('.tour-skip').onclick = function () { end(false); };
    card.querySelector('.tour-next').onclick = next;
    var back = card.querySelector('.tour-back'); if (back) back.onclick = function () { if (!busy) go(at - 1, -1); };
    if (el && !s.wide) reveal(el);
    setTimeout(place, 30); setTimeout(place, 400);
    place();
    card.querySelector('.tour-next').focus({ preventScroll: true });
  }
  // Scroll so the spotlight and its card both fit on screen (target above, card below). On a phone a centred
  // ad card left no room, and the tour card covered the very buttons the step is about.
  function reveal(el) {
    var smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    card.classList.remove('center'); card.style.width = Math.min(360, window.innerWidth - 24) + 'px';
    var r = el.getBoundingClientRect(), vh = window.innerHeight, need = r.height + card.offsetHeight + 40;
    if (need > vh) { el.scrollIntoView({ block: 'center', behavior: smooth }); return; }
    window.scrollTo({ top: Math.max(0, window.scrollY + r.top - Math.max(16, (vh - need) / 2)), behavior: smooth });
  }
  function next() { if (!busy) go(at + 1, 1); }
  function end(done) {
    if (!root) return;
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place);
    root.remove(); root = null;
    document.body.classList.remove('tour-active');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    if (onEnd) onEnd(done);
  }
  function start(list, cb, navFn) {
    if (root || !list.length) return;
    nav = navFn || null;
    lastFocus = document.activeElement;
    steps = list; onEnd = cb || null;
    build();
    go(0);
  }

  window.YondrTour = {
    // Full tour for a role.
    start: function (role, cb, navFn) { start(stepsFor(role), cb, navFn); },
    // Decide on page load: nothing, the full tour, or what's new since the last tour.
    maybe: function (me, save, navFn) {
      if (!me || !me.role) return;
      var seen = me.tourRole, role = me.role;
      if (seen && RANK[seen] >= RANK[role]) return;
      var list = seen ? newSteps(seen, role) : stepsFor(role);
      setTimeout(function () { start(list, function () { save(role); }, navFn); }, 600);
    },
  };
})();
