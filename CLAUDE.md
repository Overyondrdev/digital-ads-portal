# digital-ads-portal — instructions for Claude

**Start with the [overyondrdev.com Handbook](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/handbook/README.md)**:
the single source of truth for the whole platform (what runs where, sign-in without Cloudflare seats, portals, people
directory, operations, auto-fix, how we work, runbooks, decisions). If your change alters what it says, update it in
the same work (a PR in overyondr-website-v1).

The Yondr ad library at **https://ads.overyondrdev.com**: one Cloudflare Worker (`yondr-ad-portal`) with a D1 database
(`yondr-ad-portal-db`) and a private R2 bucket (`yondr-ad-portal-assets`). Staff browse, download, review and edit
display ads; editors' copy changes re-render the ads in the browser. README.md describes every feature.

## Where things deploy
- Every merge to `main` is built and deployed by **Cloudflare Workers Builds** (about a minute): D1 migrations are applied,
  then the Worker is deployed. No Cloudflare secrets in GitHub; CI (`.github/workflows/ci.yml`) needs none.
- `workers_dev` and `preview_urls` stay `false` in `wrangler.toml`: they would expose the portal without sign-in.
- Sign-in is the shared Yondr Google sign-in (auth.overyondrdev.com), checked by `src/yondr-session.js`.
  That file is a **copy** of `overyondr-website-v1/auth/src/session.js` and must stay identical: never edit it here.
- Brand type (README "Sign-in" → Brand type): `src/yondr-fonts.js` and `public/yondr-type.css` are unchanged copies of
  overyondr-website-v1 `scripts/shared/` (CI compares). The licensed font files are never in this repository; `/fonts/*`
  comes from the read-only R2 binding `YONDR_FONTS`, signed in only. The app UI only: never the ads (`generator/ad.html`).
- Sign-in on everything except the token-only `GET /api/ops/health` (Yondr Ops' deep check: `X-Ops-Token` equal to the
  `OPS_HEALTH_TOKEN` secret, one read of `ads`, `{ ok, db_ms }` only; otherwise 401). Keep it free of personal data.
  And the one-click unsubscribe `POST /email/unsubscribe?t=…` (README "Sign-in"): a signed token that can only turn
  one person's mention emails or roundups of other updates to Off; `GET` redirects to Email settings.
- Email follows the platform's email rule (handbook 06 "Emails to people"; README "The email rule"): asks right away
  and locked on, mentions after 10 minutes, everything else bell + optional daily summary. New emails go through
  `sendEmail` with a `why`, an `item` and the `actor`, and are classified in `src/email-rules.js`.

## How to ship a change
1. Branch from `main`. `npm ci` (first time), make the change, `npm run check` (types, script syntax, staging guard
   rails, ad sizes) and `npm test` (unit tests through the real Worker).
2. **Staging first:** `npm run deploy:staging`, then `npm run e2e:staging` (README "Staging"); the owner tries it on
   https://staging-ads.overyondrdev.com before it goes live.
3. Push, open a PR with `.github/pull_request_template.md`, wait for **CI**, squash-merge.
4. Check ads.overyondrdev.com once Workers Builds has deployed, then deploy `main` to staging again.
Never force-push `main`. Never commit `node_modules/`, `dist/`, `.wrangler/`, `.dev.vars` or secrets.

## Auto-fix
`.github/workflows/autofix.yml`, `autofix-guard.yml` and `autofix-report.yml` let Yondr Ops fix objective bugs from the
feedback tool, and build an owner's **Implement** requests, automatically (rules: overyondr-website-v1
docs/OPERATIONS.md §6.3; flow, setup and security: `Overyondrdev/yondr-ops` README "Auto-fix"). Only issues labelled
`autofix` by the ops account (variable `AUTOFIX_ACTORS`) start them, and nothing runs until the `OPS_INGEST_TOKEN`,
`ANTHROPIC_API_KEY` and `AUTOFIX_PR_TOKEN` secrets reach this repository. The builder runs `npm run check`, `npm test`
and the dry-run bundle; it may never change sign-in (`src/auth.ts`, the session copy), roles (`src/roles.ts`,
`src/ops-roles.ts`), staging and its fictional people, `migrations/`, `seed/`, `scripts/`, `e2e/`, Wrangler/CI config,
dependencies, `tsconfig.json` and the tests of those areas (`FORBIDDEN`, checked twice). Its pull requests go live only
after an owner's **Approve and publish** in Ops, which asks the owner to try the branch on staging first (`npm run
deploy:staging`). Workers Builds deploys the merge; Ops watches that build and the site, and reverts automatically if
anything breaks. Keep `FORBIDDEN` identical in `autofix.yml` and `autofix-guard.yml`; changes to these workflows go
through the owner (CODEOWNERS `.github/`).

## Rules
- The API enforces roles (`src/roles.ts`); the UI only hides. Every write goes through the `editor()` guard.
- Viewers only ever receive approved ads: any new query on `ads` uses `visibleAds(who)` (`src/index.ts`), and files go
  through `fileAllowed()`. Nothing is hard-deleted: "delete" sets `removed_at` (admins restore). Never `DELETE FROM`
  ads, set_files or campaigns, and never delete R2 objects in production code.
- Process rules that the owner may want to change are settings (`src/settings.ts`: a default plus an admin choice in
  D1), not constants.
- **Staging** (`src/staging.ts`): everything staging-only is behind `STAGING = "1"`, which only `[env.staging]` in
  `wrangler.toml` may set; `npm run check:staging` fails if `STAGING`/`STAGING_TEST_JWK` reach the production config.
  Staging never posts to Slack (Outbox) and holds fictional people only (`src/test-people.js`). Never copy production
  data to staging.
- Person fields use the shared directory picker (overyondr-website-v1 docs/PLATFORM.md §8): `data-people` on the input.
- D1 schema changes are new files in `migrations/` (never edit an applied one) and must be safe to apply before the new
  code is live, because Workers Builds applies them first.
- A new file in `public/` must be added to `src/static.ts` (app files are bundled into the Worker).
- When a feature changes, update its help article in `public/help-content.js` and the tour step if it moved.
- Every ad file must stay under 150 KB (CI checks `seed/`; the in-browser renderer enforces it on save).
- The ad template is `generator/ad.html`, shared by the offline generator and the portal's re-renderer. After changing
  which text it shows, run `npm run fields` and paste the output into `FIELDS` in `public/editor.js`.
- Ad copy lives in D1 once seeded: run `npm run pull-copy` before an offline re-render, and seed with `--copy` after.
- Never invent statistics, quotes or study findings in ad copy; attribute claims to the Harvard CEPR study.
- Ask before adding a dependency. Keep it accessible and working at 375px wide.

## Commands
- `npm run dev` — local Worker on :8787 (`.dev.vars` with `DEV_EMAIL` signs you in)
- `npm run check` — what CI runs
- `npm run migrate:local` / `npm run seed:local -- --by you@overyondr.com` — local data
- `npm run render` — regenerate the ads (Playwright, Python + Pillow, ffmpeg)
