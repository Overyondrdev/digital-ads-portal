/* Help center articles (ads.overyondrdev.com/help). Keep these in step with the portal: when a feature changes,
 * change its article here. roles: who it's for ('all', 'editor' = editors and admins, 'admin'). Body is trusted HTML. */
window.YONDR_HELP = {
  sections: [
    { id: 'start', title: 'Getting started', icon: 'compass', blurb: 'What the ad library is, signing in, and what your role lets you do.' },
    { id: 'campaigns', title: 'Campaigns', icon: 'flag', blurb: 'The Campaigns page, moving between campaigns, creating, editing and archiving one.' },
    { id: 'find', title: 'Finding ads', icon: 'search', blurb: 'Filters, an ad’s details, statuses and badges, motion ads.' },
    { id: 'download', title: 'Downloading & using ads', icon: 'download', blurb: 'Files, zips, sizes, the 150 KB limit, ad copy for platforms, supporting files.' },
    { id: 'feedback', title: 'Comments & reviews', icon: 'chat', blurb: 'Comment, suggest a change, approve or ask for changes.' },
    { id: 'edit', title: 'Editing ads', icon: 'pen', blurb: 'Change headlines, taglines and the CTA, upload and replace ads.', roles: 'editor' },
    { id: 'placements', title: 'Placements (optional)', icon: 'flag', blurb: 'If you want to: log where a campaign’s ads run, add ads, export to CSV.' },
    { id: 'admin', title: 'People & permissions', icon: 'people', blurb: 'Give people roles and follow what changed.', roles: 'admin' },
    { id: 'trouble', title: 'Troubleshooting', icon: 'wrench', blurb: 'Sign-in problems, missing buttons, saves that stopped.' },
    { id: 'privacy', title: 'Privacy & sharing', icon: 'lock', blurb: 'Who can see the ads, and sharing them safely.' },
  ],
  popular: ['campaigns', 'download-zip', 'kits', 'edit-ad', 'formats', 'notifications'],
  articles: [
    // ------------------------------------------------------------------ Getting started
    { id: 'what-is', section: 'start', roles: 'all', title: 'What the ad library is', keys: 'about overview portal purpose',
      body: `<p>The ad library is where Yondr’s display ads live: every ad in every size, ready to preview, download and use, with the copy and specs that go with them.</p>
<p>It’s organised by <b>campaign</b>, like <i>Harvard Study 2026</i>. The <a href="#campaigns-page">Campaigns page</a> (the home page) shows them all; open one and everything in it is on its tabs:</p>
<ul><li><b>Overview</b>: review progress, dates, owner, links and recent activity.</li><li><b>Ads</b>: the ads themselves, grouped by size or headline.</li><li><b>Copy &amp; specs</b>: the ad text for each platform and the specs.</li><li><b>Files</b>: source images and supporting files.</li><li><b>Placements</b> (optional): where the ads run.</li><li>Editors also see <b>Edit copy</b>.</li></ul>
<p>The <b>sidebar</b> on the left has All campaigns, Review (editors), People (admins), Notifications, the active campaigns, <b>Find a campaign</b> and Help. <kbd>[</kbd> folds it to icons and back; on a phone it opens from the menu button.</p>` },
    { id: 'sign-in', section: 'start', roles: 'all', title: 'Signing in', keys: 'login log in google account sign out session',
      body: `<ol><li>Go to <b>ads.overyondrdev.com</b>.</li><li>Choose your <b>Yondr Google account</b> (your @overyondr.com address) when Google asks.</li><li>You come straight back to the library.</li></ol>
<p>You stay signed in for 12 hours, across all of Yondr’s preview sites. To sign out, use <b>Sign out</b> at the bottom of the sidebar (it signs you out of those sites too).</p>
<p class="tip">Only @overyondr.com addresses can sign in. If yours doesn’t work, see <a href="#cant-sign-in">I can’t sign in</a>.</p>` },
    { id: 'roles', section: 'start', roles: 'all', title: 'Viewer, editor and admin: what you can do', keys: 'permissions role access rights what can i do',
      body: `<p>Your role is shown under your name at the bottom of the sidebar.</p>
<table><thead><tr><th>Role</th><th>Can</th></tr></thead><tbody>
<tr><td><span class="badge">Viewer</span></td><td>Browse <b>approved</b> ads, download them (one, a selection or all), copy the ad text, comment and suggest changes. Everyone starts as a viewer. Ads still in review or needing changes only appear once an editor approves them.</td></tr>
<tr><td><span class="badge editor">Editor</span></td><td>Everything viewers can do, plus create, edit and archive campaigns, edit every piece of text on the ads: headlines, taglines, descriptions, the stat, the button and the source line (the ads re-render), upload ads and files, replace files, set status and run dates, approve, and log placements.</td></tr>
<tr><td><span class="badge admin">Admin</span></td><td>Everything editors can do, plus give people roles on the People page, set how reviews work, delete any ad, file or placement, and restore deleted ones.</td></tr></tbody></table>
<p>Need more access? Ask an admin (listed at the bottom of every help page).</p>` },
    { id: 'tour', section: 'start', roles: 'all', title: 'Taking the tour again', keys: 'tutorial walkthrough onboarding intro guide',
      body: `<p>The tour runs once, on your first visit. When we add something new, a short tour of just the new part shows once.</p>
<p>Replay it any time: <b>Help → Take the tour</b> in the sidebar, or <a href="/?tour=1">start it now</a>.</p>` },

    // ------------------------------------------------------------------ Campaigns
    { id: 'campaigns', section: 'campaigns', roles: 'all', title: 'What a campaign is', keys: 'campaign ad set group project harvard what is',
      body: `<p>A <b>campaign</b> is everything made for one push, like <i>Harvard Study 2026</i>: its ads in every size, their copy and specs, supporting files (source images, briefs) and, if your team logs them, where the ads run.</p>
<p>Campaigns are the top of the library: pick one first, then everything you do happens inside it. The campaign’s name is always at the top of the page, so you know where you are.</p>
<p class="tip">Campaigns used to be called “ad sets”. Nothing about them changed but the name, and old links still work.</p>` },
    { id: 'campaigns-page', section: 'campaigns', roles: 'all', title: 'The Campaigns page', keys: 'home page cards grid list all campaigns filter search status archived continue',
      body: `<p>The library opens on <b>Campaigns</b>: a card for each one with one of its ads (animated, if it has motion ads), its status (Active, Planned, Ended), dates, a one-line summary and how many of its ads are approved, in review or need changes. Click a card to open the campaign.</p>
<ul><li><b>Continue where you left off</b> takes you straight back to the last campaign you opened, on the tab you were on.</li><li>With several campaigns, <b>search</b> and the <b>status</b> filter narrow the list.</li><li>Archived campaigns are hidden: choose <b>Show archived</b> (or <b>Archived</b>) to see them.</li></ul>
<p><b>All campaigns</b> in the sidebar always brings you back here.</p>` },
    { id: 'ad-sets', section: 'campaigns', roles: 'all', title: 'Moving between campaigns', keys: 'switch campaign change campaign breadcrumb menu jump ad set back all campaigns',
      body: `<p>At the top of every campaign is a breadcrumb: <b>All campaigns › <i>campaign name</i></b>.</p>
<ul><li><b>All campaigns</b> goes back to the Campaigns page.</li><li><b>Find a campaign</b>, at the top of the sidebar, opens the same switcher from anywhere; active campaigns are also listed in the sidebar.</li><li>Click the <b>campaign name</b> to switch: type a few letters, use <kbd>↑</kbd> <kbd>↓</kbd> and <kbd>Enter</kbd> (or click). You land on the same tab in the other campaign. <kbd>Esc</kbd> closes it.</li></ul>
<p>The browser’s back and forward buttons work too, and every campaign and tab has its own address (like <code>/c/harvard-study-2026/ads</code>) you can bookmark or share.</p>` },
    { id: 'campaign-overview', section: 'campaigns', roles: 'all', title: 'A campaign’s overview', keys: 'overview progress approved in review summary links activity owner dates',
      body: `<p>A campaign opens on its <b>Overview</b>:</p>
<ul><li>The ads at a glance, with <b>See the ads</b>, <b>Download all</b> and (editors) <b>Upload ads</b>.</li><li><b>Review progress</b>: how many ads are approved, in review or need changes. Click a number to see those ads.</li><li><b>About this campaign</b>: status, dates, owner and reference links (the study, a brief, a press release).</li><li><b>Recent activity</b>: uploads, copy edits, comments and changes to the campaign.</li><li><b>Where these ads run</b>, if anyone has logged <a href="#placements">placements</a>.</li></ul>` },
    { id: 'campaign-new', section: 'campaigns', roles: 'editor', title: 'Creating a campaign', keys: 'new campaign create add start set up',
      body: `<ol><li>On the Campaigns page, choose <b>+ New campaign</b> (or <b>New campaign</b> in the campaign switcher).</li><li>Give it a <b>name</b>. Its <b>address</b> is made from the name; change it now if you like, because it can’t change later (the campaign’s ads and files are stored under it).</li><li>Add a short <b>summary</b> (shown on its card), the <b>status</b> (Planned, Active or Ended), <b>dates</b> and an <b>owner</b>: type the first letters of a colleague’s name and pick them from the list (it shows up to 6 people from the Yondr directory).</li><li>Add <b>reference links</b> if there are any, then <b>Create campaign</b>.</li></ol>
<p>You land on the new campaign. Next, <a href="#upload">upload its ads</a> and <a href="#source-images">add its files</a>.</p>` },
    { id: 'campaign-edit', section: 'campaigns', roles: 'editor', title: 'Editing a campaign', keys: 'edit campaign rename change dates owner status summary links cover image card',
      body: `<p>Open the campaign and choose <b>Edit campaign</b> (top right) or <b>Edit details</b> on its overview. Change the name, summary, status, dates, owner or links, then <b>Save changes</b>.</p>
<p>To choose the ad shown on the campaign’s card and overview, open that ad and choose <b>Use as the campaign’s cover</b> under Status &amp; dates.</p>` },
    { id: 'campaign-reviewer', section: 'campaigns', roles: 'editor', title: 'A campaign’s reviewer', keys: 'reviewer review owner approver who reviews assign campaign email reminder',
      body: `<p>Each campaign can have a <b>reviewer</b>: choose <b>Edit campaign</b> and pick them under <b>Reviewer (optional)</b> (type a name). They must be an editor or admin.</p>
<ul><li>With a reviewer: new uploads and edited ads in that campaign ask only them (bell and email), and they get at most two reminders per ad, after 2 and 5 working days. If the reviewer made the ads themselves, every editor is asked instead.</li><li>Without one (the default): every editor and admin is asked, as before.</li></ul>
<p>The reviewer is shown on the campaign’s Overview. Anyone with editor access can still approve.</p>` },
    { id: 'campaign-archive', section: 'campaigns', roles: 'editor', title: 'Archiving and restoring a campaign', keys: 'archive restore finished done hide delete campaign remove read only',
      body: `<p>When a campaign is over, choose <b>Edit campaign → Archive campaign</b>. It moves to <b>Archived</b> on the Campaigns page and becomes <b>read-only</b>: everyone can still open it and download its ads, but nobody can upload, edit copy or change its placements.</p>
<p>Nothing is ever deleted. To bring it back, open it and choose <b>Restore campaign</b> in the banner at the top.</p>` },

    // ------------------------------------------------------------------ Finding ads
    { id: 'filters', section: 'find', roles: 'all', title: 'Searching and filtering ads', keys: 'filter search find size headline status group sort',
      body: `<p>The bar above the ads narrows the library:</p>
<ul><li><b>Search</b>: type words from the headline, a size (“728”), a version (“motion”) or a status. Every word must match.</li><li><b>Show</b>: all, pouch stills, in-use stills or motion.</li><li><b>Size</b>: pick one or more sizes; the small shapes show each size’s proportions.</li><li><b>Headline</b>, <b>Status</b> and <b>Group by</b> (size or headline).</li></ul>
<p>Viewers see <b>approved</b> ads only; editors see everything but archived by default. Your filters are remembered next time. <b>Clear filters</b> resets them.</p>` },
    { id: 'matrix', section: 'find', roles: 'all', title: 'The matrix view', keys: 'matrix table overview grid view all at once compare',
      body: `<p>Choose <b>Matrix</b> next to the search box to see the whole campaign on one screen: headlines down the side, sizes across the top, one version at a time (pick pouch, in use or motion above the table). The dot on each ad shows its status. Click any ad to open it; motion ads play in place.</p>` },
    { id: 'ad-details', section: 'find', roles: 'all', title: 'An ad’s details', keys: 'open ad preview zoom full size details page next previous',
      body: `<p>Click any ad (or <b>Details</b>) to open it. You’ll see it at actual size (or <b>Zoom 2×</b>), its file, size, format and file size, status, placements and comments.</p>
<p>Use <kbd>←</kbd> <kbd>→</kbd> to move to the previous or next ad, and <kbd>Esc</kbd> to close.</p>` },
    { id: 'statuses', section: 'find', roles: 'all', title: 'What the statuses mean', keys: 'status in review approved needs changes archived',
      body: `<ul><li><b>In review</b>: new or just changed, waiting for a check. Edited ads go back to this automatically.</li><li><b>Approved</b>: ready to run.</li><li><b>Needs changes</b>: someone asked for a fix.</li><li><b>Archived</b>: kept but hidden from the library.</li></ul>
<p>Use approved ads in campaigns. Viewers only see approved ads. <span class="badge editor">Editors</span> set statuses in an ad’s details, with the <a href="#review-queue">review queue</a>, or for several ads at once from the selection bar.</p>` },
    { id: 'badges', section: 'find', roles: 'all', title: 'Badges on ad cards', keys: 'icons pills tick pencil comment own copy campaign red size',
      body: `<ul><li><b>Status</b> (In review, Approved…).</li><li><b>✓ 2</b>: two people approved it. <b>✎ 1</b>: one asked for changes.</li><li><b>💬 3</b>: three comments.</li><li><b>In 2 placements</b>: it’s logged in two placements.</li><li><b>Own copy</b>: this ad’s text differs from the rest of its campaign (see <a href="#own-copy">Own copy</a>).</li><li>A <b>red file size</b> means the file is over 150 KB.</li></ul>` },
    { id: 'motion', section: 'find', roles: 'all', title: 'Motion ads', keys: 'animated gif animation length loop replay plays twice 30 seconds',
      body: `<p>Motion ads are animated GIFs, about 13.6 seconds long. They play twice (about 27 seconds, under the 30-second limit most ad networks set) and stop on the end card with the logo and button.</p>
<p>Motion ads play in every preview (the library, the matrix, placements, an ad’s details and the review queue) and keep looping while they’re on screen. The files themselves play twice and stop on the end card, as ad networks require. <b>↻ Replay</b> in an ad’s details starts it from the beginning. A few of the larger motion ads use fewer than 256 colours to stay under 150 KB.</p>` },
    { id: 'links', section: 'find', roles: 'all', title: 'Sharing a link to an ad', keys: 'link url share send colleague address',
      body: `<p>When an ad is open, the address bar holds a direct link to it, in its campaign (like <code>/c/harvard-study-2026/ads#ad=…</code>). Copy it and send it to a colleague: it opens straight to that ad. Every campaign and tab has its own link too. Links only work for people with an @overyondr.com email.</p>
<p>Older links (from before campaigns came first) still work: they open the right campaign.</p>` },

    // ------------------------------------------------------------------ Downloading & using
    { id: 'download-one', section: 'download', roles: 'all', title: 'Downloading an ad', keys: 'download save file one single',
      body: `<p>Click the <b>↓</b> button on an ad card, or <b>Download</b> in its details. The file name says the campaign, headline, version and size, for example <code>harvard-study-2026-h1-pouch-300x250.jpg</code>.</p>` },
    { id: 'download-zip', section: 'download', roles: 'all', title: 'Downloading several ads, or all of them', keys: 'zip bulk all everything whole set multiple select batch',
      body: `<ol><li>Hover an ad and tick the box in its corner (or use <b>Select all</b> next to a size or headline).</li><li>In the bar at the bottom, choose <b>Download .zip</b>.</li></ol>
<p><b>Download all</b> on the campaign’s Overview gets every ad in the campaign. In the zip, ads are in <code>still/</code> and <code>motion/</code> folders by size. Placements have their own <b>Download … ads (.zip)</b> button.</p>` },
    { id: 'kits', section: 'download', roles: 'all', title: 'Download kits', keys: 'kit bundle package mobile desktop every size campaign download preset',
      body: `<p><b>Download kit</b> (next to the search box on the Ads tab) builds a zip from the campaign’s ads in one go:</p>
<ul><li><b>Sizes</b>: every size, mobile (320×50, 300×250, 336×280) or desktop (728×90, 300×600, 160×600, 300×250, 336×280).</li><li><b>Headline</b>: all or one.</li><li><b>Versions</b>: pouch, in use, motion.</li><li><b>Approved ads only</b> (on by default).</li></ul>
<p>It shows how many ads and megabytes before you download.</p>` },
    { id: 'formats', section: 'download', roles: 'all', title: 'File formats, sizes and the 150 KB limit', keys: 'jpeg jpg gif size dimensions kb limit spec iab',
      body: `<p>Stills are <b>JPEG</b> and motion ads are animated <b>GIF</b>. Every Harvard study ad is under <b>150 KB</b>, the limit most ad networks set.</p>
<table><thead><tr><th>Size</th><th>Name</th></tr></thead><tbody>
<tr><td>300×250</td><td>Inline Rectangle</td></tr><tr><td>336×280</td><td>Large Rectangle</td></tr><tr><td>728×90</td><td>Leaderboard</td></tr>
<tr><td>320×50</td><td>Mobile Leaderboard</td></tr><tr><td>300×600</td><td>Half Page</td></tr><tr><td>160×600</td><td>Wide Skyscraper</td></tr></tbody></table>` },
    { id: 'which-size', section: 'download', roles: 'all', title: 'Which size goes where', keys: 'placement mobile desktop banner sidebar choose',
      body: `<ul><li><b>300×250</b> and <b>336×280</b>: in articles and feeds, desktop and mobile. The most widely available.</li><li><b>728×90</b>: across the top of desktop pages.</li><li><b>320×50</b>: mobile banners.</li><li><b>300×600</b> and <b>160×600</b>: desktop sidebars.</li></ul>
<p>Upload every size you have: ad networks pick the one that fits each placement.</p>` },
    { id: 'copy-specs', section: 'download', roles: 'all', title: 'Ad copy for platforms', keys: 'headline description text responsive display google character count copy paste',
      body: `<p>The <b>Copy &amp; specs</b> tab has the headlines, long headline, descriptions and call to action, each with a copy button and its Google Ads character count (30 for headlines, 90 for descriptions). <b>Copy all as text</b> copies the lot. It also lists the specs.</p>` },
    { id: 'source-images', section: 'download', roles: 'all', title: 'Files: source images and supporting files', keys: 'files photo pouch cut out png pdf brief original image assets source upload add',
      body: `<p>Each campaign’s <b>Files</b> tab has its source images (for the Harvard ads: the pouch cut-out and the photos) and any other supporting files, such as a brief or logos, for making other formats. Click one to open it, or <b>Download</b>.</p>
<p><span class="badge editor">Editors</span> choose <b>Add files</b> to add JPEG, PNG, GIF, WebP or PDF files (up to 20 MB each). Whoever added a file, or an admin, can delete it; an admin can restore it.</p>` },
    { id: 'click-through', section: 'download', roles: 'all', title: 'Where do clicks go?', keys: 'click through landing page url link destination utm tracking',
      body: `<p>The ads themselves don’t contain a link. The ads team sets the click-through URL (and any tracking) in each ad platform when they set up the campaign.</p>` },
    { id: 'platforms', section: 'download', roles: 'all', title: 'Using the ads in ad platforms', keys: 'google ads dv360 linkedin meta upload platform image ads',
      body: `<ol><li>Download approved ads in the sizes the campaign needs.</li><li>In the platform, create image (display) ads and upload the files.</li><li>Set the click-through URL there.</li><li>If your team tracks it, log it on the campaign’s <b>Placements</b> tab (optional).</li></ol>
<p class="tip">Each platform has its own specs and some don’t animate GIFs. Check the platform’s current specs before launch.</p>` },

    // ------------------------------------------------------------------ Comments & reviews
    { id: 'comment', section: 'feedback', roles: 'all', title: 'Commenting on an ad', keys: 'comment feedback note design copy problem idea question',
      body: `<p>Open an ad, scroll to <b>Comments</b>, pick a kind (Design, Copy, Problem, Idea, Question, Love it), write your comment and choose <b>Post comment</b>. Everyone can see comments.</p>
<p><b>Mention someone</b> with @ and their name as in their email, like <code>@dana.lee</code>. They get a note in the bell and an email as they chose in <a href="#email-settings">Email settings</a> (by default 10 minutes later). Only people who can see the ad are told (ads that aren’t approved yet: editors and admins).</p>` },
    { id: 'notifications', section: 'feedback', roles: 'all', title: 'Notifications', keys: 'notifications bell alerts slack email inbox notified told unread',
      body: `<p><b>Notifications</b> in the sidebar shows what needs you (a count when there’s something new):</p>
<ul><li><span class="badge editor">Editors</span>: suggestions and comments, and “needs changes”. Ads that need review go to the campaign’s <a href="#campaign-reviewer">reviewer</a>, or to every editor if it has none.</li><li>If you uploaded or last edited an ad: comments on it, when it’s approved or sent back for changes, and once if it’s overdue for review.</li><li>Reviewers: at most two reminders per ad, after 2 and 5 working days.</li><li>Everyone: when someone @mentions you, and when your role changes.</li></ul>
<p>Each one shows which campaign it’s about; click it to open the ad in its campaign (a reminder opens the <a href="#review-page">review queue</a>). <b>Mark all read</b> clears the count. It checks for news every minute.</p>
<p><b>Email</b> comes from <b>ads@overyondrdev.com</b> (“Yondr Ad Library”) only when it needs you; see <a href="#email-settings">Email settings</a>. Your admins can also send notifications to a Slack channel.</p>` },
    { id: 'email-settings', section: 'feedback', roles: 'all', title: 'Email settings: how and how often you get email', keys: 'email settings unsubscribe subscribe too many emails mention summary roundup digest daily weekly hourly twice reminder turn off mute profile',
      body: `<p>Open your profile (your name at the bottom of the sidebar, or <b>Email settings</b>; every email links there too). Everything is in the bell either way; you choose what also comes by email, and how often:</p>
<ul><li><b>Asked to act</b>: an ad needs your review, or changes were requested on your ad. <b>Email right away</b> (default) or <b>Email twice a day</b> (9:00 and 14:00 Eastern on working days, together in one email). Never off, because work would wait. If an ad still waits you get at most two reminders, after 2 and 5 working days; after that it shows as overdue in the review queue and whoever uploaded it is told once in the bell.</li>
<li><b>Mentioned</b>: someone @mentions you in a comment. <b>Email right away</b> (default: 10 minutes later, three or more become one email, at most 10 a day), an <b>hourly</b>, <b>daily</b> or <b>weekly roundup</b>, or <b>Off</b> (bell only).</li>
<li><b>Everything else</b>: approvals, comments, role changes. <b>Off</b> (default, bell only), or a <b>daily</b> or <b>weekly roundup</b>.</li></ul>
<p>When you pick a roundup, choose its <b>time</b> (8:00–18:00 Eastern, default 9:00), the <b>day</b> for weekly ones (default Monday), and whether daily ones come <b>only on working days</b> (default on). A roundup lists everything since the last one, and nothing is sent when there’s nothing new. On a roundup you get no separate emails for that kind.</p>
<p>You’re never emailed about your own actions, and “right away” mentions about the same ad come at most once an hour (asks always come right away). Your mail app’s <b>Unsubscribe</b> turns mentions or roundups off in one click.</p>` },
    { id: 'suggest-change', section: 'feedback', roles: 'all', title: 'Suggesting a change to an ad', keys: 'suggest change request edit wording viewer',
      body: `<p>Open the ad and choose <b>Suggest a change</b>. It opens a <b>Copy</b> comment on that ad: say what it should say instead. Editors see an <b>Edit text</b> link right on your comment.</p>` },
    { id: 'review-page', section: 'feedback', roles: 'editor', title: 'The review queue: every ad waiting, oldest first', keys: 'review queue waiting backlog approve all bulk oldest reminder count campaigns i review',
      body: `<p>The Campaigns page shows how many ads are waiting (“82 ads waiting for review”); click it, or <b>Review</b> in the sidebar, to open the <b>review queue</b>. It lists every ad in review in every campaign, <b>oldest first</b>, with how long each has waited (red and marked <b>Overdue</b> after 5 working days, when the last reminder has gone).</p>
<ul><li><b>Approve</b> or <b>Needs changes</b> on a row decides that ad.</li><li><b>Select all</b> (or tick some) and <b>Approve selected</b> approves them in one go. <b>Needs changes</b> sends the selected ones back.</li><li><b>Campaigns I review</b> shows only campaigns where you’re the <a href="#campaign-reviewer">reviewer</a>; the campaign menu narrows it to one campaign.</li><li>Click an ad’s picture to open it in its campaign (to comment or look closer).</li></ul>
<p>Whoever uploaded or last edited each ad hears the outcome in the bell; “needs changes” also comes by email, because it asks them to act. Viewers only see approved ads, so each approval puts an ad in their hands.</p>` },
    { id: 'review-queue', section: 'feedback', roles: 'editor', title: 'The review queue and approving in bulk', keys: 'review queue approve all bulk keyboard shortcuts needs changes',
      body: `<p><b>Review (n)</b> next to the search box steps through the campaign’s ads in review, oldest first, one at a time, at full size. Press <kbd>A</kbd> to approve, <kbd>N</kbd> for needs changes (add a note and it’s posted as a comment), <kbd>→</kbd> to skip and <kbd>←</kbd> to go back.</p>
<p>To approve several at once, select them and choose <b>✓ Approve</b> in the bar at the bottom (or <b>Set status…</b> for any other status). For every campaign at once, use the <a href="#review-page">review queue</a>.</p>` },
    { id: 'review', section: 'feedback', roles: 'editor', title: 'Approving an ad or asking for changes', keys: 'approve review needs changes sign off',
      body: `<p>In an ad’s details, under <b>Review</b>, choose <b>✓ Approve</b> or <b>✎ Needs changes</b>. Click again to take it back. The card shows how many people chose each. To make it official, set the ad’s <a href="#status-dates">status</a> too.</p>
<p>If an admin has turned on <b>A different person must approve each ad</b>, you can’t approve an ad you uploaded or last edited (copy edits, re-renders and replaced files count): another editor approves it, and uploads can’t start as Approved.</p>` },

    // ------------------------------------------------------------------ Editing (editors)
    { id: 'edit-ad', section: 'edit', roles: 'editor', title: 'Editing an ad’s text', keys: 'edit change headline tagline button cta description wording text',
      body: `<ol><li>Click <b>Edit</b> on the ad’s card, or <b>Edit text</b> in its details.</li><li>Change the text. The preview shows exactly that ad as you type (motion ads jump to the scene you’re editing; <b>▶ Play</b> runs it).</li><li>Choose <a href="#edit-scope">every ad with this text or only this ad</a>.</li><li>Choose <b>Save</b>.</li></ol>
<p>You see every piece of text that ad shows, and nothing it doesn’t: a 320×50 still has a headline and button; a Half Page also has the tagline, stat line, description and source line; motion ads add the stat scene (lead-in, big number, words and note). Every word on an ad can be changed here.</p>` },
    { id: 'edit-scope', section: 'edit', roles: 'editor', title: 'Every ad with this text, or only this ad?', keys: 'scope shared only this ad all ads consistent override',
      body: `<ul><li><b>Every ad with this text</b> (recommended) changes the shared copy, so every ad that shows it updates. The button tells you how many. A headline is shared by its 18 ads; the tagline and button by most of the campaign.</li><li><b>Only this ad</b> changes just this one, for example to shorten a line that’s cramped at one size. The ad gets the <b>Own copy</b> badge.</li></ul>` },
    { id: 'own-copy', section: 'edit', roles: 'all', title: 'Own copy', keys: 'own copy custom override different text one ad',
      body: `<p>An ad marked <b>Own copy</b> has text that differs from the rest of its campaign. Later campaign-wide edits leave that text alone on that ad.</p>
<p><span class="badge editor">Editors</span>: to undo it, open the ad, choose <b>Edit text</b>, then <b>Go back to the shared copy</b>.</p>` },
    { id: 'edit-copy-tab', section: 'edit', roles: 'editor', title: 'The Edit copy tab (campaign-wide changes)', keys: 'edit copy tab all at once bulk global set wide',
      body: `<p>A campaign’s <b>Edit copy</b> tab shows every shared text in one place: tagline, buttons, the five headlines and descriptions, the stat and the source lines. Pick a headline, size and version to preview. The bar at the bottom shows how many ads your changes update. Changed fields are highlighted until you save or <b>Discard</b>.</p>` },
    { id: 'saving', section: 'edit', roles: 'editor', title: 'What happens when you save', keys: 'save render upload time minutes keep tab open in review progress stop',
      body: `<ol><li>Your browser re-renders each affected ad from the template, as sharp, small files (each under 150 KB).</li><li>The copy is saved and the new files replace the old ones.</li><li>Those ads go back to <b>In review</b>.</li></ol>
<p>It runs <b>in the background</b>: a progress card appears bottom-left and the ads being updated show “Updating…”, so you can keep browsing. A headline change (18 ads) takes about half a minute, the main button (about 75 ads) a couple of minutes, faster on newer computers. <b>Keep the tab open</b> until it finishes; <b>Stop</b> cancels before anything is saved. Reviewers are notified when it’s done.</p>` },
    { id: 'history', section: 'edit', roles: 'editor', title: 'Copy history and undo', keys: 'history undo restore version previous rollback revert',
      body: `<p>Every save on the <b>Edit copy</b> tab is kept. Choose <b>↺ History</b> to see who changed what and when. <b>Load</b> puts that version in the form: check the preview, then save to restore it (the ads re-render as usual). <b>Cancel</b> on the note goes back to the current copy.</p>` },
    { id: 'long-text', section: 'edit', roles: 'editor', title: 'When text is too long', keys: 'too long shrink fit characters limit counter red',
      body: `<p>Text that doesn’t fit its space shrinks to fit, so watch the preview: very long lines get small. The counter turns red past the suggested length (30 characters for headlines, the Google Ads limit). Shorter is almost always better in a display ad.</p>` },
    { id: 'browsers', section: 'edit', roles: 'editor', title: 'Which browsers can edit ads', keys: 'safari chrome edge firefox browser support',
      body: `<p>Editing re-renders ads in your browser, which works in <b>Chrome</b>, <b>Edge</b> and <b>Firefox</b>. Safari can’t render them; everything else in the library works in Safari.</p>` },
    { id: 'replace-file', section: 'edit', roles: 'editor', title: 'Replacing an uploaded ad’s file', keys: 'replace file update image upload new version',
      body: `<p>Ads uploaded as finished files can’t be re-rendered, so <b>Edit</b> offers <b>Replace file</b>. Choose the corrected file: it must be the same size and format. The ad keeps its comments, placements and history, and goes back to In review.</p>` },
    { id: 'upload', section: 'edit', roles: 'editor', title: 'Uploading new ads', keys: 'upload add new files drag drop jpeg gif png webp',
      body: `<ol><li>Open the campaign and choose <b>Upload ads</b> (on its Overview or Ads tab).</li><li>Drop files in or choose them (JPEG, GIF, PNG or WebP). Each shows its size and a warning if it’s over 150 KB.</li><li>Adjust titles; set the headline, type, status and run dates for the batch.</li><li>Choose <b>Upload</b>.</li></ol>
<p>Size and animation are read from each file. Uploads go into the campaign you’re in (its name is in the form). Archived campaigns can’t take uploads until they’re restored.</p>` },
    { id: 'status-dates', section: 'edit', roles: 'editor', title: 'Setting status and run dates', keys: 'status dates run from until approved archive schedule',
      body: `<p>In an ad’s details, under <b>Status &amp; dates</b>, set the status, title and the dates it runs, then <b>Save</b>. To set the status of several ads, select them and use <b>Set status…</b> in the bar at the bottom.</p>` },
    { id: 'archive-delete', section: 'edit', roles: 'editor', title: 'Archiving or deleting an ad', keys: 'archive delete remove hide',
      body: `<p><b>Archive</b> (set the status to Archived) hides an ad but keeps it, with its comments and history. Prefer this.</p>
<p><b>Delete ad</b> hides it from everyone. Nothing is erased: its file, comments, reviews and downloads are kept, and an admin can restore it from <b>People → Deleted items</b>. Only the person who uploaded it, or an admin, can delete.</p>` },

    // ------------------------------------------------------------------ Placements (optional)
    { id: 'placements', section: 'placements', roles: 'all', title: 'What placements are', keys: 'placement track where running channel google linkedin flight media plan',
      body: `<p>A <b>placement</b> records where and when a campaign’s ads run: name, channel (Google Display, LinkedIn…), status, dates, owner, notes and the ads it uses. It’s the campaign’s last tab.</p>
<p>Placements are <b>optional</b>: log them if it helps your team, or ignore the tab. When a campaign has some, its Overview lists them and each ad shows which ones it’s in. Everyone can see placements; <span class="badge editor">editors</span> add and change them.</p>
<p class="tip">Placements used to be called “campaigns”. Old links to the Campaigns tab open Placements.</p>` },
    { id: 'placement-create', section: 'placements', roles: 'editor', title: 'Adding a placement', keys: 'new placement create add campaign log',
      body: `<p>On the campaign’s <b>Placements</b> tab choose <b>Add a placement</b> (or <b>+ New placement</b>). Or select ads first and pick <b>+ New placement</b> in the bar at the bottom to include them. Fill in the name, channel, status, dates, owner and notes. For the owner, type the first letters of a colleague’s name and pick them from the list.</p>` },
    { id: 'placement-ads', section: 'placements', roles: 'editor', title: 'Adding and removing a placement’s ads', keys: 'add ads remove ads placement assign',
      body: `<ul><li>Select ads, then choose the placement in <b>Add to placement…</b> in the bar at the bottom.</li><li>Or open an ad and use <b>Placements</b> in its details.</li><li>To remove one, use <b>Remove</b> under it on the placement, or the ✕ in the ad’s details.</li></ul>
<p>A placement only uses its own campaign’s ads.</p>` },
    { id: 'placement-export', section: 'placements', roles: 'all', title: 'Exporting placements to CSV', keys: 'export csv spreadsheet report excel',
      body: `<p><b>Export CSV</b> on the Placements tab downloads the campaign’s placements with their ads, one row per ad, for spreadsheets and reports.</p>` },
    { id: 'placement-delete', section: 'placements', roles: 'editor', title: 'Changing or deleting a placement', keys: 'edit placement status delete placement',
      body: `<p>Open the placement to change its status from the menu, or choose <b>Edit details</b>. <b>Delete placement</b> (for whoever added it, or an admin) hides the placement but keeps the ads; an admin can restore it from <b>People → Deleted items</b>.</p>` },

    // ------------------------------------------------------------------ Admin
    { id: 'people', section: 'admin', roles: 'admin', title: 'Giving people roles', keys: 'people permissions access add user promote editor admin viewer remove name search directory',
      body: `<ol><li>Choose <b>People</b> in the sidebar.</li><li>Under <b>Give someone access</b>, start typing their name (or @overyondr.com email), pick them from the list, pick a role and choose <b>Save</b>. Or change anyone’s role from the list.</li></ol>
<p>They don’t need to have visited first. The tour (<b>Help → Take the tour</b>) shows each person the steps for their role. Setting someone back to viewer removes their extra access.</p>` },
    { id: 'review-setting', section: 'admin', roles: 'admin', title: 'How reviews work (settings: approvers, email)', keys: 'setting separate reviewer four eyes approve own self approval process email reminder days digest',
      body: `<p>On the People page, <b>How reviews work</b> has these settings (each change is logged under Recent changes):</p>
<ul><li><b>A different person must approve each ad</b>. Off (the default), any editor can approve any ad. On, nobody can approve an ad they uploaded or last edited, and uploads can’t start as Approved: another editor approves them.</li>
<li><b>Send email from the ad library</b> (default on): the switch for all email from ads@overyondrdev.com. What each person gets follows the Yondr email rule and their own <a href="#email-settings">Email settings</a>: review requests, “changes requested” and at most two reminders per ad (after 2 and 5 working days) always; mentions and roundups as each person chooses (twice a day for asks, if they prefer). “Approved” stays in the bell. The line above the settings says whether email is set up; until the owners add the email key, nothing is emailed and the bell works as usual.</li></ul>
<p>The reminder timing is the same for every Yondr tool (2 and 5 working days, never more than two), so it isn’t a setting here any more.</p>` },
    { id: 'deleted-items', section: 'admin', roles: 'admin', title: 'Deleted items and restoring them', keys: 'deleted restore undo bring back archive trash bin recover',
      body: `<p>Deleting an ad, a supporting file or a placement hides it from everyone but admins; nothing is erased. <b>People → Deleted items</b> lists them (who deleted what, when, in which campaign) with <b>Restore</b>, which puts the item back exactly as it was, with its file, comments, reviews and placement links. Archived campaigns are listed there too: open one to restore it.</p>` },
    { id: 'owners', section: 'admin', roles: 'admin', title: 'Owners', keys: 'owner configuration cannot change',
      body: `<p>Owners are set in the portal’s configuration, are always admins, and can’t be changed from the People page. Admins can’t change their own role either, so there’s always someone who can.</p>` },
    { id: 'activity', section: 'admin', roles: 'admin', title: 'Recent changes and help feedback', keys: 'activity log history audit feedback helpful',
      body: `<p>The bottom of the People page lists recent changes (roles, campaigns, copy edits, uploads, re-renders, each with its campaign) and what people said in the help center’s <b>Was this helpful?</b>, so you can spot what’s confusing.</p>` },

    // ------------------------------------------------------------------ Troubleshooting
    { id: 'cant-sign-in', section: 'trouble', roles: 'all', title: 'I can’t sign in', keys: 'login problem google account wrong account access denied',
      body: `<ul><li>Sign in with your <b>Yondr Google account</b> (@overyondr.com); personal Gmail and other accounts can’t sign in.</li><li>Signed in to Google with another account? Choose <b>Use another account</b> on Google’s page, or sign out of the other one first.</li><li>Sent back to sign in again? Your 12-hour session ended: sign in once more and you’ll return to where you were.</li><li>Still stuck? Ask an admin (below).</li></ul>` },
    { id: 'no-ads', section: 'trouble', roles: 'all', title: 'I don’t see any ads', keys: 'empty no ads nothing shows missing blank approved',
      body: `<p>Viewers see approved ads by default. If nothing has been approved yet, you’ll see “No approved ads yet”: choose <b>Show ads in review</b> (or the Status filter) to look at them, and check with an editor before using one. Otherwise, <b>Clear filters</b> or the search box may be hiding them.</p>` },
    { id: 'no-edit', section: 'trouble', roles: 'all', title: 'I don’t see Edit, Upload or People', keys: 'missing button edit upload cant edit permission viewer archived read only',
      body: `<p>Those depend on your role (shown next to your email). Viewers don’t see Edit or Upload; only admins see People. Use <b>Suggest a change</b> on an ad, or ask an admin for editor access.</p>
<p>Editors: in an <b>archived</b> campaign, Upload and Edit copy are hidden on purpose. <a href="#campaign-archive">Restore the campaign</a> to change it.</p>` },
    { id: 'save-stopped', section: 'trouble', roles: 'editor', title: 'A save stopped, or some ads didn’t upload', keys: 'failed error retry save stopped closed tab upload failed',
      body: `<p>If you chose <b>Stop</b> or closed the tab while rendering, nothing was saved. If some uploads failed, the message lists them: open the Edit view again and save once more. Ads that already updated aren’t affected.</p>` },
    { id: 'old-version', section: 'trouble', roles: 'all', title: 'I still see the old version of an ad', keys: 'old cached stale refresh not updated',
      body: `<p>Reload the page. If an older copy still shows, do a hard refresh (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd>, or <kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> on a Mac). Files you downloaded before the change don’t update: download again.</p>` },
    { id: 'safari', section: 'trouble', roles: 'editor', title: 'Saving edits doesn’t work in Safari', keys: 'safari error could not draw',
      body: `<p>Safari can’t re-render the ads. Use Chrome, Edge or Firefox to save copy edits; everything else works in Safari.</p>` },
    { id: 'over-limit', section: 'trouble', roles: 'all', title: 'A file is over 150 KB', keys: 'too big large file size kb limit rejected',
      body: `<p>Most ad networks reject files over 150 KB. Ads made in the library stay under it. For an uploaded file, ask whoever made it for a smaller export, then <a href="#replace-file">replace the file</a>.</p>` },
    { id: 'blurry', section: 'trouble', roles: 'all', title: 'An ad looks blurry or soft', keys: 'blurry soft pixelated sharp quality fuzzy out of focus resolution retina',
      body: `<p>Display ads are made at their exact size in pixels (a 300×250 is 300 by 250 pixels), because that’s what ad networks show. On high-resolution screens, and with <b>Zoom 2×</b>, any ad at that size looks a little soft up close. That’s expected, and it’s how it will look on websites too.</p>
<p>The ads are drawn at twice the size and then sharpened down, so photos stay as crisp as the size allows. Motion ads can look slightly grainier than stills because GIFs use at most 256 colours.</p>` },
    { id: 'zip', section: 'trouble', roles: 'all', title: 'The zip won’t download or open', keys: 'zip error download failed open archive',
      body: `<p>Large selections take a few seconds to prepare. If it fails, try again or download fewer ads. The zip opens with your computer’s built-in tools.</p>` },

    // ------------------------------------------------------------------ Privacy
    { id: 'privacy', section: 'privacy', roles: 'all', title: 'Who can see the ads', keys: 'private public share confidential secure access',
      body: `<p>Only people who sign in with an @overyondr.com email can open the library, its files or its links. The files aren’t public anywhere.</p>
<p class="tip">Please don’t share ads outside Yondr before they’re approved, and only use approved ads in campaigns.</p>` },
  ],
};
