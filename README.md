# digital-ads-portal

[![CI](https://github.com/Overyondrdev/digital-ads-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/Overyondrdev/digital-ads-portal/actions/workflows/ci.yml)

The Yondr ad library at **https://ads.overyondrdev.com**, organised by **campaign**: open a campaign, then find its ads
(search, filters, grid or matrix), download them (one, a selection or a kit), review and approve them, comment and
suggest changes, edit their copy (the ads re-render), upload new ones, keep its supporting files and, optionally, log
where its ads run (placements). Notifications in the sidebar keep people posted.

It is its own Cloudflare Worker (`yondr-ad-portal`), separate from the website (`overyondr-website-v1`: overyondrdev.com,
`www`, `v1`, `v2`). It moved here from that repository's `ad-portal/` folder with its full history (November 2026).

| What | Where |
| --- | --- |
| Worker: API, files, uploads | `src/index.ts`; roles `src/roles.ts`; process settings `src/settings.ts`; review flow (reviewer, outcomes, reminder, queue) `src/review.ts`; notifications `src/notify.ts`; email `src/email.ts`; sign-in check `src/auth.ts`; app files `src/static.ts` |
| Staging twin | `src/staging.ts` (test sign-in, reset, sample data, Outbox, ribbon), `src/test-people.js`, `scripts/seed-staging.mjs`, `scripts/check-staging.mjs` |
| Tests | `test/` (unit: the real Worker in local workerd, `npm test`), `e2e/` (Playwright against staging, `npm run e2e:staging`) |
| App (no framework, no runtime dependencies) | `public/index.html`, `app.js` (pages, routing, every view), `app.css`, `tour.js`, `brand/` |
| Editing (loaded only for editors) | `public/editor.js` (edit an ad, Edit copy tab, history), `public/render.js` (renderer + GIF encoder) |
| Help center (`/help`) | `public/help.html`, `help.js`, `help.css`; **articles in `public/help-content.js`** |
| D1 schema (`yondr-ad-portal-db`) | `migrations/0001`–`0007` |
| Ad files (`yondr-ad-portal-assets`, private R2) | served at `/files/<key>`; keys `sets/<set>/…`; motion posters at `<key>.poster.jpg` |
| Harvard study ads (generated) | `seed/` (90 ads, 30 posters, source images, `manifest.json`) |
| Ad generator / loader / copy sync | `generator/` (see its README), `scripts/seed.mjs`, `scripts/pull-copy.mjs` |
| Demo campaigns for local testing (dev only) | `scripts/seed-demo.mjs` (refuses `--remote`) |

## Sign-in

People sign in with their Yondr Google account through the shared Yondr sign-in at **auth.overyondrdev.com** (Worker
`yondr-auth`, in `overyondr-website-v1/auth/`). It sets a signed session cookie for `.overyondrdev.com`;
`src/yondr-session.js` verifies it with the public key in `wrangler.toml` (`YONDR_AUTH_PUBLIC_JWK`) and only accepts
`@overyondr.com` (`ALLOWED_EMAIL_DOMAINS`). Signed-out pages redirect to the sign-in and come back; API calls and files
get a 401 (the app reloads, which signs in again). Only this session counts (`src/auth.ts`): Cloudflare Access is set to
Bypass for ads.overyondrdev.com and its tokens are not accepted.

**CSRF.** Every change through the API (`POST`/`PUT`/`PATCH`/`DELETE` under `/api/`) needs the header
`X-Yondr-Ads: 1` and an `Origin` equal to the site's own (`csrfOk()` in `src/index.ts`; localhost too, only with
`DEV_EMAIL`). Otherwise it's a 403 before anything is read or written. The app's `api()` helper (`public/app.js`) and
`public/help.js` send the header; browsers send the Origin. Same rule as the other portals (`X-Yondr-Feedback`,
`X-Yondr-Assets`, `X-Yondr-Ops`). Signed-out requests still get the 401 first. The only other Origin accepted is
`https://ops.overyondrdev.com`, on `PUT /api/ops/roles` only ("Roles from Yondr Ops").

**One exception: `GET /api/ops/health`** (Yondr Ops' deep health check, its README "Deep health checks"). It needs no
session but the header `X-Ops-Token` equal to the Worker secret **`OPS_HEALTH_TOKEN`** (compared in constant time; the
same random value is `ADS_OPS_HEALTH_TOKEN` on `yondr-ops`). It reads one row of `ads` and answers `{ ok, db_ms }`,
nothing else. A missing or wrong token, or no secret set, is a 401 JSON whoever is signed in. Staging has no token
(always 401). Rotating: a new `openssl rand -hex 32`, set on both Workers (`npx wrangler -c wrangler.toml secret put
OPS_HEALTH_TOKEN`); until both match, Ops shows the check failing.

**Second exception: `/email/unsubscribe?t=…`** (one-click unsubscribe from an email, RFC 8058; see "Email"). No
session, because mail apps post it without cookies: the token is the authority. It is an HMAC-SHA256 signature over
`<person>|<kind>`, keyed from the `RESEND_API_KEY` secret (staging: from its test-sign-in key), checked in constant time,
and it can only do one thing: set **mention emails** or **roundups of other updates** to Off for that one person. It reads and
returns nothing else. `GET` only redirects to Email settings (behind the sign-in); a bad or old token is a 400 page.
Asks have no such token. Rotating the Resend key makes old links stop working (they then just open Email settings).

**`src/yondr-session.js` is a copy**: the source of truth is `overyondr-website-v1/auth/src/session.js`, and every
overyondrdev.com site must use an identical copy. If the sign-in changes there, copy the file here unchanged (the
website's README lists every copy). `workers_dev` and `preview_urls` are off, and the R2 bucket is private: files are
only served through the Worker.

**UI kit** (overyondr-website-v1 handbook 13 "UI kit"; owner's decision, 12 Dec 2026). The app and the help center use
the warm "A" look and the light collapsible sidebar: `public/yondr-ui.css`, `public/yondr-shell.js` and
`public/yondr-avatar.js`, with the portal icon map `public/yondr-icons.js` and `.css`, are unchanged copies of
overyondr-website-v1 `scripts/shared/` (CI compares them byte for byte; bundled through `src/static.ts`). The sidebar
header shows the Ad Library tile (`toolIcon`; handbook 13 "Portal icons"). The sidebar (`mountShell()` in `public/app.js`, `mountShell()` in `public/help.js`)
holds All campaigns, Review (editors, with the count), People (admins), Notifications (count), the active campaigns,
**Find a campaign** (the switcher), **New campaign** (editors), Help (the help menu: help center, tour, roles) and Sign
out; `[` folds it to a 64 px rail (remembered per person), and on phones it is a drawer behind the menu button. Every
person shown (owners, reviewers, comment authors, activity, People & permissions) gets their Google photo, else first
and last initials (`YondrAvatar`; photos come from auth.overyondrdev.com, so staging shows initials). Light only for now
(`<html data-theme="light">`). The ads themselves are never styled by the kit. There is no Content-Security-Policy
header on this Worker yet (a separate hardening task); when one is added it needs `img-src https://lh3.googleusercontent.com`
and `connect-src https://auth.overyondrdev.com` for the avatars.

**Brand type** (Exposure and Milling from 205TF; overyondr-website-v1 handbook 13 "Brand type"). The app and the help
center load `/yondr-type.css`, then `/yondr-ui.css`: soft type, Milling 1mm regular with Exposure [-20] for H1, at most
two weights. The font files are licensed, so they are never in this repository
(`npm run check` fails on any 205TF font file); the Worker serves them at `/fonts/*` from the private R2 bucket
`yondr-v1-licensed-fonts` (binding `YONDR_FONTS`, read only, production and staging: the one bucket staging may share,
`scripts/staging-rules.mjs`) **after the sign-in**, same-origin only (no CORS, `Cross-Origin-Resource-Policy:
same-origin`, `private` caching). `src/yondr-fonts.js` and `public/yondr-type.css` are unchanged copies of
`scripts/shared/fonts.js` and `yondr-type.css` in overyondr-website-v1 (CI compares). **The ads are not set in them**:
`generator/ad.html` and `/render/*` keep their own open-licence fonts, because ad files are public deliverables.

## Roles

| Role | Can |
| --- | --- |
| Viewer | Browse, search, download (one, a zip, a kit), comment and suggest changes. Everyone starts here (`DEFAULT_ROLE`). Receives **approved ads only** (enforced by the API, see below). |
| Editor | + Create, edit and archive campaigns, edit copy and CTA (ads re-render), upload ads and supporting files, replace files, set status and run dates, review queue and bulk approve, placements, copy history. |
| Admin | + People page (roles, **How reviews work**, **Deleted items** with Restore, recent changes, help feedback), delete any ad, supporting file or placement. |

Owners (the `OWNER_EMAILS` Worker secret: comma-separated emails, set with
`npx wrangler -c wrangler.toml secret put OWNER_EMAILS`) are always admins and can't be changed from the portal. Roles live in
`users`; the API enforces every check (`src/roles.ts`), the UI only hides what you can't do.

Person fields (a campaign's and a placement's **Owner**, and **Give someone access** on the People page) use the shared Yondr people
picker (`https://auth.overyondrdev.com/people-picker.js`, loaded in `public/index.html`; inputs marked `data-people`):
type a letter or two and pick from up to 6 people in the Yondr directory. The server-side checks are unchanged.

### Roles from Yondr Ops

Owners can also manage these roles in **Ops → People & roles** (owner's decision, 4 Dec 2026: one place for every
portal's roles). Ops never writes this database: it calls the library's own endpoint over its service binding, with the
person's own `yondr_session` (nothing else of theirs), `X-Yondr-Ads: 1` and `Origin: https://ops.overyondrdev.com`
(`src/ops-roles.ts`; `csrfOk()` accepts that origin on this path only, and no CORS is sent, so only the Ops Worker can
make the call):

| Method + path | What |
| --- | --- |
| `GET /api/ops/roles` | `{ portal: 'ads', roles: [{ id, label, admin }], none_label: 'Viewer (no role)', hint, people: [{ email, name, role, locked, granted_by, granted_at }] }`: editors and admins; owners from `OWNER_EMAILS` with `locked: 'secret'` |
| `PUT /api/ops/roles` | `{ email, role }` (`'editor'`, `'admin'` or `null` = Viewer) → `{ ok, changed, people }` |

Only **admins** here may use it (owners are always admins; editors and viewers get 403). Owners from `OWNER_EMAILS`
can't be changed (409), nobody changes their own role (403), and the last admin stays (409; with the self rule it is a
backstop). Each change is in the activity log (`role_set` / `role_removed`) with `"via": "ops"` and who made it, and the
person is notified as when an admin changes it here.

## Review rules (enforced by the Worker)

- **Viewers only receive approved ads.** For a viewer the API filters on the server (`visibleAds()` in `src/index.ts`):
  campaign lists and counts (in review / needs changes are 0), covers, a campaign's ads, comments, reviews, download
  counts, placement links and the placements CSV. An ad that isn't approved is a **404** for a viewer everywhere:
  `/api/ads/<id>/comments` (read and write) and its file and poster under `/files/` (`fileAllowed()`). Supporting files
  stay visible to everyone. Editors and admins receive every status.
- **A different person must approve** (process setting `separate_reviewer`, `src/settings.ts`). **Default off** =
  the behaviour before December 2026 (any editor can approve any ad, uploads may start as Approved). An admin turns it on
  under **People → How reviews work** (stored in D1 `settings`, logged as `setting_changed`; a Worker var
  `SEPARATE_REVIEWER = "on"` changes the default). When on, nobody can approve an ad they **uploaded** or **last
  re-rendered or replaced** (`meta.rerenderedBy`): `PATCH /api/ads/<id>`, bulk `PATCH /api/ads` and the review queue
  answer 403; uploads can't start as Approved. Setting other statuses is unaffected. `GET /api/settings` (anyone
  signed in; also in `me`), `PUT /api/settings` (admins).
- **Delete = archive, nothing is erased.** Deleting an ad, a supporting file or a placement sets `removed_at` /
  `removed_by` (migration `0006`); the row, its comments, reviews, downloads, placement links and its file in R2 are
  kept. Deleted items are hidden from everyone but admins (their files are a 404 for editors and viewers). Admins see
  them under **People → Deleted items** (`GET /api/archive`, with archived campaigns) and restore them
  (`POST /api/archive/restore` `{kind: ad|file|placement, id}`), logged as `*_restored`. Who may delete is unchanged
  (uploader/creator or an admin). Campaigns were already archive-only (status `archived`, restorable by editors).

## Campaigns first

The library's hierarchy is **Campaign → everything else**. In the code and database a campaign is still an `ad_sets`
row (API `/api/sets`), and what the app calls a **placement** is a `campaigns` row (where and when a campaign's ads
run). Only the names people see changed; the tables keep theirs so no data moves.

| Page | What |
| --- | --- |
| `/` **Campaigns** | A card per campaign: cover ad (a card-shaped motion ad plays while on screen; its poster with reduced motion; editors can pick another), status, dates, summary, approved / in review / needs changes, last update. **Continue where you left off**; search and status filter once there are 4+; archived hidden behind **Show archived**. **New campaign** (editors). |
| `/c/<campaign>` **Overview** | Hero with the ads at a glance, review progress (click a part to filter the Ads tab), about (status, dates, owner, links), recent activity (activity log + comments), placements only if any exist. |
| `/c/<campaign>/ads`, `/copy`, `/files`, `/edit`, `/placements` | The tabs. Placements is last and optional (owner's decision: no counts on cards, no nagging empty states). `edit` is editors only. |
| `/people` | People & permissions (admins), outside any campaign. |

- Every campaign page has a breadcrumb **All campaigns › <campaign ▾>**; the name opens the **switcher** (ARIA combobox:
  type, ↑ ↓, Enter, Esc) and keeps you on the same tab. The tab row is sticky and shows the campaign's name once the
  title has scrolled away. Tabs are ARIA tabs (←/→, Home/End); every page and tab has its own URL and back/forward
  work (History API; the Worker serves `index.html` for these paths, `src/static.ts`).
- **Campaign fields** (migration `0005`): `status` (active / planned / ended / archived), `start_date`, `end_date`,
  `owner_email`, `cover_ad_id` (**Use as the campaign's cover** on an ad), `sort_order`, `archived_at`. The address
  (slug, the id) is chosen at creation and never changes: ad ids and R2 keys start with it.
- **Archive, never delete**: an archived campaign is read-only (the API returns 409 for uploads, copy edits, new
  files and placement changes) until restored.
- **Scoping**: placements only take their own campaign's ads (all paths); `PATCH /api/ads` with `set_id` refuses ads
  from another campaign; `/api/sets/<id>/placements/<n>` 404s for another campaign's placement; files are per campaign.
- **Old links** (`/?set=…`, `#ad=…`, `#campaigns`, `#copy`, `#edit`, `#people`) are rewritten in the browser to
  their new address; an ad without a campaign in the link finds its campaign from the ad id (ids start with it),
  otherwise the last campaign you opened, otherwise Harvard.
- Filters are remembered per campaign; notifications and Slack messages link to `/c/<campaign>/ads#ad=<id>`, and the
  bell shows each item's campaign.

**API** (all writes need editor; `src/roles.ts` + the `editor()` guard): `GET /api/sets` (Campaigns page, with `me`),
`POST /api/sets` (create), `GET|PATCH /api/sets/<id>` (one campaign / edit, archive, restore, cover),
`POST /api/sets/<id>/files`, `DELETE /api/sets/<id>/files/<key>` (supporting files), `POST /api/sets/<id>/placements`,
`PATCH|DELETE /api/sets/<id>/placements/<n>`, `POST /api/sets/<id>/placements/<n>/ads`, `GET /api/sets/<id>/placements.csv`.
The older `/api/sets/<id>/campaigns`, `/api/campaigns/<n>` and `campaigns.csv` paths still work.

## How things work

**Speed.** Motion ads play in every preview and loop while on screen: each GIF is downloaded once and restarted from a
fresh object URL (the file itself plays twice, then stops, as ad networks require). Off screen, previews fall back to
the poster (end card). They play on phones too, and with reduced motion on, since seeing the animation is their purpose.
Ad URLs carry `?v=<updated_at>` and are cached as `immutable`; replaced files get a new URL. The editor and renderer
load only for editors (in idle time). One request (`GET /api/sets/<id>`) opens a campaign: the campaign, its ads,
placements, files, recent activity, the campaigns list (for the switcher) and who you are; switching tabs needs no
request. Pointing at a campaign card prefetches it. Off-screen groups use `content-visibility: auto`.

**Editing copy.** Editors click **Edit** on an ad (or **Edit text** in its details, or a link ending `#ad=<id>/edit`):
only that ad's text, a live preview (motion ads jump to the scene being edited) and a choice: **Every ad with this
text** (the shared copy) or **Only this ad** (an override in the ad's `meta.overrides`, shown as “Own copy”; “Go back
to the shared copy” undoes it). **Edit copy** shows every shared field for campaign-wide changes, with **History**: every
save is kept in `copy_versions`; **Load** puts an old version in the form to preview and save. Ads uploaded as files
offer **Replace file**. Viewers get **Suggest a change** (a Copy comment); editors get an **Edit text** link on it.

**Saving.** The affected ads are re-rendered in the editor's browser from the same template as the offline generator
(`generator/ad.html`, served at `/render/ad.html`): drawn at 2× through an SVG snapshot, downsampled and sharpened,
JPEG or GIF under 150 KB, plus a poster for motion ads. Images are shrunk once to the size the ad shows; frames where
nothing moves reuse the previous snapshot; downsampling and GIF encoding run in a pool of Web Workers while the page
captures the next ad. Measured on a 4-core machine: a headline change (18 ads, 6 motion) takes about 25 seconds.
It runs **in the background** (a progress card bottom-left, “Updating…” badges) so people keep browsing; the tab must
stay open. Stopping before the end saves nothing. Works in Chrome, Edge and Firefox (not Safari).
Server-side rendering (Cloudflare Browser Rendering + Queues) would let people close the tab; it isn't used yet.

**Review.** New, edited and uploaded ads are **In review**. In a campaign, editors get a **Review (n)** sheet (oldest
first): A approves, N asks for changes (with an optional note sent as a comment), arrows step through. Selected ads can
be approved or set to any status in one request (`PATCH /api/ads`).

**Brief hiccups (`src/resilience.js`).** A passing D1 or R2 error doesn't show an error page: every read (`GET`/`HEAD`
on `/api/*` and `/files/*`, and the role lookup on every request) is tried up to 3 times, and the app retries reads twice
on a network error or a 5xx. Changes are never retried; they run once and the person sees the result. What follows a
saved change (the activity log, last seen, the bell, Slack, email, review requests and outcomes) never fails it: a
failure is logged and the change stands (`test/resilience.test.mjs`).

## The Yondr home (hub API)

The Yondr home on overyondrdev.com shows what needs each person across the portals (overyondr-website-v1 handbook 02
"Hub API", PLATFORM.md "Hub API"). The ad library answers two read-only calls for it (`src/hub.js`):

- `GET /api/hub/summary`: `{ portal, role, unread, counts, needs_you, recent }`. Editors and admins: the campaigns
  with ads waiting for their review (a campaign's reviewer, else every editor, as in `reviewersFor`), one item per
  campaign. Everyone: the unread notification count, and campaigns with ads approved in the last 21 days.
- `GET /api/hub/search?q=`: up to 8 campaigns and ads (name, title, headline) the person may see.

Both use `visibleAds` (viewers hear only about approved ads) and are served **only** by the named entrypoint `Hub`
(exported from `src/index.ts`), which the Dev Portal Worker reaches over a service binding with `entrypoint: "Hub"`,
forwarding the person's own `yondr_session` and nothing else. The public host answers 404 on `/api/hub/*`. Nothing is
written or marked read.

## Review flow (src/review.ts)

| What | Who | How |
| --- | --- | --- |
| Ads uploaded or re-rendered: **review requested** | The campaign's **reviewer** (`ad_sets.reviewer_email`, migration `0007`); none set, or the reviewer made the ads: every editor and admin (as before) | Bell + email (`review_needed`), Slack if set |
| **Needs changes** (status or thumbs-down) | Bell: every editor and admin, as before; the ad's **authors** (uploader and whoever last re-rendered or replaced it) get their own note | Bell; email to the authors (`changes_requested`, an ask) |
| **Approved** (single, bulk or queue; only when the status changes) | The ad's authors | **Bell only** (and their roundup, if they chose one); never Slack |
| **Reminders**: at most two per ask, after **2 and 5 working days** | The campaign's reviewer, else every editor, never the ad's own authors; one message per person per run, listing their ads | Bell + email (`review_reminder`); working days 8:00–18:00 New York |
| **Overdue** (after the second reminder) | The ad's authors, once | Bell (`review_overdue`); the review queue marks the ad **Overdue** |

- **Reviewer per campaign** (optional): campaign form → *Reviewer (optional)*, a `data-people` field (the shared
  directory picker). The API only accepts an editor or admin (400 otherwise). Shown on the campaign's Overview.
- **Review queue page** `/review` (editors; `GET /api/review`): every ad in review in campaigns that aren't
  archived, **oldest first** (`updated_at`, when it last changed), with how long it has waited, per-row Approve /
  Needs changes, **Select all** + **Approve selected** (`PATCH /api/ads`, 500 per request; the separate-reviewer rule
  still applies), *Campaigns I review* and a campaign filter (`/review?campaign=<id>`). The Campaigns page shows editors
  a banner “**N ads waiting for review**” (from `GET /api/sets`: `in_review`, `oldest_review`, `reviewer_email`) and
  the header a **Review** link.
- **Settings** (People → How reviews work, `src/settings.ts`): `separate_reviewer` (off) and `email_notifications`
  (on, but nothing is sent without the key; the master switch for all email). Worker var `EMAIL_NOTIFICATIONS` changes
  the default. **`reminder_days` was retired on 20 Dec 2026**: the platform's email rule fixes reminders at two per
  ask (2 and 5 working days), which a "remind every day after N days" number can't respect. A stored row is ignored.

## Email (src/email.ts)

All email from overyondrdev.com goes through **Resend** (website repo `docs/PLATFORM.md` "Email"). This Worker sends
from **`ads@overyondrdev.com`** ("Yondr Ad Library", vars `MAIL_FROM` / `MAIL_FROM_NAME`), one message per person,
replies going to the person who acted. Every attempt is logged in D1 `email_log` (who, kind, subject, sent/failed; no
bodies). It needs one Worker secret, **`RESEND_API_KEY`**: without it nothing is sent and the bell works as before
(People → How reviews work says whether email is set up). Set it once:

1. resend.com → **API Keys** → **Create API Key**: name `yondr-ad-portal`, permission **Sending access**, domain
   **overyondrdev.com** → copy the key (shown once).
2. Cloudflare dashboard → **Workers & Pages** → `yondr-ad-portal` → **Settings** → **Variables and Secrets** → **Add**:
   type **Secret**, name `RESEND_API_KEY`, paste the key → **Deploy**. (Or `npx wrangler -c wrangler.toml secret put RESEND_API_KEY`.)
3. Google Workspace (IT): add `ads@overyondrdev.com` to the Gmail approved-senders exception, like `alerts@` and
   `marketing@` (Admin console → Apps → Google Workspace → Gmail → Spam, phishing and malware).

Never on staging: there every email is kept in the **Outbox** (`/__staging/outbox`), with or without a key.

### The email rule (src/email-rules.js, src/mail-jobs.ts)

The platform's rule for every portal (website repo handbook 06 "Emails to people", owner's decision 20 Dec 2026):
**an email has to need the person**; everything else goes to the bell.

| Email | Trigger | To | Kind | When |
| --- | --- | --- | --- | --- |
| `review_needed` | ads uploaded or re-rendered | the campaign's reviewer, else every editor (not the uploader) | **Asked to act** | right away, every time (or twice a day) |
| `changes_requested` | needs changes / thumbs-down | the ad's authors (not the reviewer) | **Asked to act** | right away (or twice a day) |
| `review_reminder` | an ad still in review | reviewer(s), never its authors | **Asked to act** (reminder) | after 2, then 5 working days; never a third |
| `asks_digest` | asks held for a "twice a day" person | that person | **Asked to act** | 9:00 and 14:00 Eastern, working days |
| `mention` | `@dana.lee` in a comment, for people who can see the ad | the person mentioned | **Mentioned** | right away (after 10 minutes; 3+ = one email; ≤ 10 a day), or hourly / daily / weekly roundup, or off |
| `summary` | unread "everything else" bell notes since the last roundup | people who chose a roundup | **Everything else** | off by default; daily or weekly roundup; never empty |
| — | approved, comments, suggestions, role changes, overdue | — | **Everything else** | bell (and the roundup, if chosen) |

**Each person chooses** (handbook 06 "Email settings: each person chooses"; owner, 20 Dec 2026), on their profile
page **`/me`** (the avatar in the sidebar, *Email settings*, Notifications, and every email's footer; older
`/?settings=email` links open it too):

| Kind | Choices (default first) |
| --- | --- |
| Asked to act | Email right away · Email twice a day (9:00 and 14:00 Eastern, working days). Never off |
| Mentioned | Email right away · Hourly roundup · Daily roundup · Weekly roundup · Off (bell only) |
| Everything else | Off (bell only) · Daily roundup · Weekly roundup |

Roundups: at the person's hour (8:00–18:00 Eastern, default 9:00), weekly on their day (default Monday), daily ones
only on working days unless they turn that off. One email listing everything since the last one, never empty; a
person on a roundup gets no separate emails for that kind. D1 `email_prefs` columns from migration `0010`
(`asks_mode`, `mentions_mode`, `other_mode`, `roundup_hour`, `roundup_day`, `workdays_only`, last-roundup times);
rows saved before them map over (`mentions = 0` → Off; `summary_hour = H` → Everything else: daily at H).

- **Limits**: never an email about your own action; at most **one email per item per person per hour** for mentions
  and other optional mail (`email_log.item`, e.g. `ad:<id>`; a later one in that hour stays in the bell and the
  summary). **Asks are never held back** by that limit (handbook PR #148): every review request and "changes
  requested" goes right away; the same ask is never emailed twice (`review_reminders`, per ad, reviewer and version); at most 10 mention
  emails per person per day (the rest stay in the bell and the summary); reminders and summaries only on working days
  8:00–18:00 New York (weekdays; public holidays are not skipped).
- **Every email**: a subject naming the item and what is needed, one button, a plain-text part, "You're getting this
  because …", a footer link to **Email settings** (`/me`), `List-Unsubscribe` (asks: the settings page;
  mentions and roundups: the signed one-click link (sets that kind to Off) plus `List-Unsubscribe-Post: List-Unsubscribe=One-Click`), From
  `ads@overyondrdev.com`, Reply-To the person who acted.
- **Email settings API**: `GET/PUT /api/me/email` (`asks`, `mentions`, `other`, `roundup_hour`, `roundup_day`,
  `workdays_only`; the answer also lists each choice with its one-line help). Changes are logged in `activity`.
- **The cron** (`*/5 * * * *`, still the Worker's only one; `runMailJobs`): mentions (right away / hourly), held asks
  at their slot, roundups due; on working days 8:00–18:00 New York, review reminders. Mentions and held asks wait in
  `email_queue`.
- **Staging**: no crons. `POST /__staging/email-run` `{at}` (CI key) runs the same job as if it were `at`;
  `POST /__staging/reminders` `{days, at}` runs the reminders at any hour, pretending `days` more working days passed.

**Notifications** (`src/notify.ts`). The bell shows: suggestions and comments (to editors and the ad's uploader),
@mentions (to the person mentioned, instead of the comment note), review requests, outcomes, reminders and overdue
notes (table above) and role changes (to the person). It refreshes every minute
while the tab is visible. **Slack** (optional): create an incoming webhook for a channel, then
`npx wrangler -c wrangler.toml secret put SLACK_WEBHOOK_URL`; the same messages (not approvals or reminders) are posted
there with a link to the ad.

**Finding and downloading.** Search (headline, size, version, status…), filters, **Grid** or **Matrix**
(headlines × sizes, one version at a time) and **Download kit** (every size / mobile / desktop, one or all headlines,
versions, approved only), all as zips sorted into `still/` and `motion/` folders by size.

**Tour and help.** `public/tour.js`: viewer 7 steps, editor 9, admin 10, moving between the Campaigns page and a campaign as it goes (the app passes a `nav` function); one “You’re now an editor/admin” step after a
promotion; seen state in `users.tour_role`; replay from **Help → Take the tour** or `/?tour=1`. Help center at `/help`
with search, ⌘K / Ctrl K, role badges and “Was this helpful?” (saved in `help_feedback`, shown on the People page).
**When a feature changes, update its article in `public/help-content.js`** and the tour step if it moved.

**Feedback tab.** Every page loads the Yondr feedback tool (`https://feedback.overyondrdev.com/widget.js`,
`data-project="ads"`, in `public/index.html` and `public/help.html`): the ad library's own feedback types and a
"Which part?" list (Campaigns, Ad sets, Ads & copy editor, Review, Downloads, People, Other), defined in the
`Overyondrdev/yondr-feedback` repo. Feedback is reviewed at feedback.overyondrdev.com/admin; objective bugs can go to
Yondr Ops auto-fix for this repository. (This app sets no Content-Security-Policy, so nothing else is needed.)

There is no click-through URL in the portal: the ads team sets it in each ad platform.

## Data

- `ad_sets` = **campaigns** (copy as JSON; status, dates, owner, cover since `0005`), `ads` (one file each: title, headline, type, size, format, bytes, **R2 key**, poster key,
  status, run dates, `meta` incl. overrides), `set_files` (a campaign's supporting files), `campaigns` + `campaign_ads` = **placements**.
- `reviews`, `comments`, `downloads`; `users` (role, last visit, tour) and `activity` (roles, copy edits, re-renders,
  uploads, deletes and restores, setting changes); `notifications` (one row per recipient); `copy_versions`; `help_feedback`;
  `settings` (process settings, `0006`); `ad_sets.reviewer_email` and `email_log` (`0007`); `email_prefs`, `email_queue`, `review_reminders` and `email_log.item` (`0009`, the email rule). `ads`, `set_files` and `campaigns` have `removed_at` / `removed_by` (`0006`):
  set = deleted (hidden, restorable), never erased.

## Develop

```sh
npm ci
echo 'DEV_EMAIL="you@overyondr.com"' > .dev.vars      # stands in for the sign-in locally (git-ignored);
                                                       # send an X-Dev-Email header to act as someone else
npm run migrate:local
npm run seed:local -- --by you@overyondr.com           # uploads the ads, posters and source images to local R2
node scripts/seed-demo.mjs --by you@overyondr.com      # optional, dev only: two fictional "(demo)" campaigns
npm run dev                                            # http://localhost:8787
npm run check                                          # what CI runs: types, script syntax, staging guard rails, ad sizes
npm test                                               # unit tests: the real Worker in local workerd (CI runs them too)
```

**Tests** (`test/`, `node --test`, no extra dependencies): `test/helpers.mjs` starts the real Worker from
`wrangler.toml` with wrangler's own API (`unstable_startWorker`), a fresh local D1 with every migration applied and a
local R2, and calls it as different people (`X-Dev-Email`). `rules.test.mjs`: approved-only for viewers (lists, counts,
files, comments, CSV, downloads), the separate-reviewer setting, delete = archive and restore, signed-out answers and
no staging tools in production. `review.test.mjs`: CSRF (header and Origin), the campaign reviewer, who hears what,
the review queue, the settings, and review email on the staging twin (Outbox). `email.test.mjs`: the email rule (own action, one per item per hour, asks locked on, mention delay/bundle/daily cap, reminders capped at two in working hours, summary off by default and never empty, List-Unsubscribe headers, the one-click signature check). `staging.test.mjs`: the test sign-in only on staging, CI keys, reset and sample data,
the ribbon, the Outbox, production refusing test sessions, and the config guard rails.

## Staging

**https://staging-ads.overyondrdev.com** is the staging twin: Worker `yondr-ad-portal-staging` (`[env.staging]` in
`wrangler.toml`), its own D1 `yondr-ad-portal-db-staging` and R2 `yondr-ad-portal-assets-staging`, fictional people
(`src/test-people.js`: Vic Viewer, Eddie and Erin Editor, Ada Admin) and two sample campaigns with a few small ads from
`seed/`. Same code and sign-in check; everything extra is behind `STAGING = "1"`, which only `[env.staging]` sets
(`src/staging.ts`):

- a red **STAGING · test data** ribbon on every page;
- **the feedback tool's staging twin**: pages load `https://staging-feedback.overyondrdev.com/widget.js` instead of the
  live widget (rewritten in `withRibbon`), so feedback tried on staging never lands in live feedback; pages are sent with
  `Cache-Control: … no-transform`, so Cloudflare doesn't add the zone's Web Analytics beacon (console noise);
- **no Slack, no email**: messages and emails are kept in the **Outbox** (`/__staging/outbox`);
- **no crons**: `POST /__staging/reminders` (CI key; optional `{days, at}`) runs the review reminders now, and `POST /__staging/email-run` (`{at}`) the whole email run (README "The email rule");
- a **test sign-in** for the test people (below) and the **Staging tools** page (`/__staging/`);
- **reset**: `POST /__staging/reset` empties staging and recreates the test people; **sample data**:
  `POST /__staging/fixture` (both need a CI key).

Every change goes to staging first: deploy it there, run the end-to-end tests, let the approver try it, then merge.

```sh
npm run deploy:staging                              # staging migrations, the staging Worker, then starts the e2e run
STAGING_TEST_SESSION_KEY=... npm run e2e:staging   # Playwright: journeys, permission and layout checks (empties staging first)
STAGING_TEST_SESSION_KEY=... npm run seed:staging  # empty staging and load the sample campaigns
```

**Layout check** (`e2e/layout.mjs`, a byte-identical copy of the canonical helper overyondr-website-v1 `scripts/layout.mjs`, run by `e2e/layout.spec.mjs` for the viewer,
editor and admin at 375, 768 and 1280 px; `LAYOUT_WIDTHS=1024,1440` for others, `LAYOUT_SHOTS=<dir>` saves a screenshot
of each page): Campaigns, every campaign tab, the ads grid and matrix, an ad's details, the text editor, the review
queue, People, help and the tour's first steps. It fails on horizontal scroll; text on an ad preview, image or svg in the
same card (`.card`, `.ccard`, `.thumb`, `.rq-row`, `.file`…; the selection checkbox is an overlay on purpose); a heading,
label, button or link clipped without an ellipsis (text in a scroll box counts as reachable, line-clamped text only as far as it shows); and anything to press or
read in the strip at the right edge where the feedback tab sits. It measures boxes, not pixels. The rule behind it
(handbook 13): previews and text never overlap, and pages leave room for the feedback tab (`--tab-room` in
`public/app.css`: 52px, 40px on phones). `E2E_CHROME=/usr/bin/google-chrome` uses an installed Chrome (Claude cloud
sessions, with `NODE_USE_ENV_PROXY=1`).

**Test sign-in (staging only).** A test session is an ordinary Yondr session token in its own cookie,
`yondr_test_session`, signed with a staging-only key pair: the public key is `STAGING_TEST_JWK` in `[env.staging.vars]`,
the private key the staging Worker secret `STAGING_TEST_PRIVATE_JWK`. The unchanged `src/yondr-session.js` verifies it
with the staging key, only when `STAGING = "1"`, and only the test people are accepted. Production has neither the flag
nor the key (`npm run check:staging` fails the build if they appear in the production config), its `/__staging/` paths
are 404, and the end-to-end tests check every run that the live ad library refuses a test session.
Test sessions are handed out by `POST /__staging/test-login` to the tests (a **CI key** in `X-Staging-Key`; only its
SHA-256 is stored, in the staging database) or to an owner signed in with their own account (**Try it as someone
else** on the Staging tools page, 2 hours). Owners create and revoke CI keys there.

**GitHub Actions:** `.github/workflows/e2e-staging.yml` runs the tests after a staging deploy, nightly on weekdays and
on demand, then loads the sample data again. It needs one repository secret, `STAGING_TEST_SESSION_KEY`: an owner opens
https://staging-ads.overyondrdev.com/__staging/ → **Create a CI key** → GitHub → Settings → Secrets and variables →
Actions → New repository secret. Until then the run is skipped with a notice. Staging secrets (set once with
`npx wrangler -c wrangler.toml secret put NAME --env staging`): `STAGING_TEST_PRIVATE_JWK`, `OWNER_EMAILS`. Never
`SLACK_WEBHOOK_URL` or `RESEND_API_KEY` on staging (`npm run check:staging` also refuses staging crons).

The npm scripts call wrangler with `-c wrangler.toml` (a habit from when this lived inside the website repo; harmless).
App files are bundled into the Worker script (`[[rules]]` in `wrangler.toml`); a new file in `public/` must be added
to `src/static.ts`.

## Auto-fix

Yondr Ops can fix **objective bugs** reported with the feedback widget, and build what an **owner** asks for with
**Implement** in the feedback tool, automatically: Ops opens a GitHub issue labelled `autofix`, the `autofix.yml`
workflow lets Claude Code edit files and run `npm run check`, `npm test` and the dry-run bundle, and a separate step
checks the change mechanically (at most 10 files and 200 lines; no binaries) before it opens a pull request.
`autofix-guard.yml` checks it again and tells Ops; `autofix-report.yml` tells Ops when it merged or its CI failed.

- **Never changed automatically:** sign-in (`src/auth.ts`, the session copy), roles (`src/roles.ts`,
  `src/ops-roles.ts`), staging and its fictional people, `migrations/`, `seed/`, `scripts/`, `e2e/`, Wrangler/CI
  config, dependencies, `tsconfig.json` and the tests of those areas.
- **Nothing goes live without an owner:** each pull request waits for **Approve and publish** in Ops
  (ops.overyondrdev.com → Auto-fixes). Staging first: try the branch on staging (`npm run deploy:staging` on the
  `autofix/ops-<id>` branch) before approving; Ops asks the owner to confirm that.
- **After the merge:** Workers Builds deploys the merge; Ops watches that build and the site, and reverts
  automatically if anything breaks.
- **Set-up (owner):** the org secrets `OPS_INGEST_TOKEN`, `ANTHROPIC_API_KEY` and `AUTOFIX_PR_TOKEN` and the org
  variable `AUTOFIX_ACTORS` must include this repository; until then the workflow does nothing. Details, security and
  the full flow: `Overyondrdev/yondr-ops` README "Auto-fix"; the owner's rules: overyondr-website-v1
  docs/OPERATIONS.md §6.3 and handbook 07.

## CI and deploy

- **CI** (`.github/workflows/ci.yml`, every pull request and push to `main`): `npm ci`, `npm run check` (strict
  TypeScript, `node --check` on the app, generator, test and e2e scripts, staging guard rails, ad files under 150 KB),
  `npm test` and a dry-run bundle. No secrets.
- **Deploy: Cloudflare Workers Builds.** Every merge to `main` builds and deploys automatically; no Cloudflare secrets
  live in GitHub. The `yondr-ad-portal` Worker's build trigger is connected to this repository:
  - Root directory: `/`
  - Build command: `npm ci && npm run typecheck`
  - Deploy command: `npx wrangler -c wrangler.toml d1 migrations apply yondr-ad-portal-db --remote && npx wrangler -c wrangler.toml deploy`
  - Production branch: `main`
- **Ship a change**: branch from `main`, run `npm run check` and `npm test`, **deploy it to staging and run the
  end-to-end tests** (above), open a PR (template in `.github/`), wait for **CI**, squash-merge. It is live on ads.overyondrdev.com about a minute later. New D1 migrations are applied before the deploy.
- **Manual deploy** (with a Cloudflare API token in `CLOUDFLARE_API_TOKEN`):

```sh
npm run migrate:remote                                  # applies new migrations
npm run deploy                                          # also attaches ads.overyondrdev.com
npm run seed:remote -- --by you@overyondr.com           # first time, or after re-rendering ads offline
node scripts/seed.mjs --remote --posters-only           # just upload motion posters (after generating them)
```

Re-seeding is safe: files are replaced and records keep their status, title, dates, reviews and comments. The set's
copy is written only the first time or with `--copy`; the portal owns it after that (`npm run pull-copy` brings portal
edits into `generator/campaign.json` before an offline re-render).

## Tour

The ad library's tutorial (owner, 13 Dec 2026; handbook 13 "Tours"): the UI kit's `public/yondr-tour.js` and `yondr-tour.css` (unchanged copies, CI compares), replacing the earlier role tour (`public/tour.js`, `users.tour_role`, which stays in the database unused). Shown **once, on a person's first visit**, tracked by login in D1 (`tour_progress`, migration 0008; `GET`/`POST /api/tour`, `src/tour.ts`); Skip and Escape count as seen; **Help → Take the tour** and the help center's link (`/?tour=1`) replay it. Steps (`TOUR_STEPS` in `public/app.js`) open a campaign first; the tour returns to where it started.

| # | Who | Title | Text |
| --- | --- | --- | --- |
| 1 | everyone | Start with a campaign | Each card shows a campaign’s status, dates and approved ads. Open one to see it all. |
| 2 | everyone | Find and download ads | Filter by size or status, open an ad, or tick several to download a zip. |
| 3 | editors, admins | Review waiting ads | Review lists every ad waiting for approval, oldest first. |
| 4 | editors, admins | Edit the copy | Click Edit to change an ad’s text with a live preview. |
| 5 | admins | Give people access | On People, make someone a viewer, editor or admin. |
| 5 | viewers | Need anything else? | Help has answers to everything, and this tour. |

A new feature: a step with `since: TOUR_VERSION + 1` and a bumped `TOUR_VERSION` (people who saw the tour get a mini
tour of only the new steps, once); `major: false` keeps it out of the full tour (put its text in Help). Staging resets
empty `tour_progress`, so test people start fresh; the tour's end-to-end spec covers the first visit, Skip, replay, the
mini tour after a version bump, a role step and the phone bottom card; other specs switch it off
(`localStorage['yondr-tour.off'] = '1'`).
