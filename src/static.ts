// The app's files, bundled into the Worker script (wrangler.toml [[rules]] import them as text / binary).
// Served by the Worker rather than Workers static assets so a deploy is one script upload.
import indexHtml from '../public/index.html';
import appCss from '../public/app.css';
import yondrTypeCss from '../public/yondr-type.css';
import appJs from '../public/app.js';
import yondrUiCss from '../public/yondr-ui.css';
import yondrShellJs from '../public/yondr-shell.js';
import yondrAvatarJs from '../public/yondr-avatar.js';
import yondrIconsJs from '../public/yondr-icons.js';
import yondrIconsCss from '../public/yondr-icons.css';
import logoGreen from '../public/brand/yondr-dark-green.svg';
import logoWhite from '../public/brand/yondr-off-white.svg';
import fraunces400 from '../public/brand/fonts/fraunces-latin-400-normal.woff2';
import fraunces500 from '../public/brand/fonts/fraunces-latin-500-normal.woff2';
import inter400 from '../public/brand/fonts/inter-tight-latin-400-normal.woff2';
import inter600 from '../public/brand/fonts/inter-tight-latin-600-normal.woff2';
import inter700 from '../public/brand/fonts/inter-tight-latin-700-normal.woff2';
import oflFraunces from '../public/brand/fonts/OFL-Fraunces.txt';
import oflInter from '../public/brand/fonts/OFL-InterTight.txt';
import renderJs from '../public/render.js';
import editorJs from '../public/editor.js';
import yondrTourJs from '../public/yondr-tour.js';
import yondrTourCss from '../public/yondr-tour.css';
import helpHtml from '../public/help.html';
import helpCss from '../public/help.css';
import helpJs from '../public/help.js';
import helpContentJs from '../public/help-content.js';
import adTemplate from '../generator/ad.html';
import tplFraunces from '../generator/fonts/fraunces-soft.woff2';
import tplInstrument from '../generator/fonts/instrument-sans.woff2';

type File = { body: string | ArrayBuffer; type: string; cache: string };
const page = 'no-cache';           // HTML, CSS and JS change with each deploy
const year = 'private, max-age=31536000, immutable';
const day = 'private, max-age=86400';

export const STATIC: Record<string, File> = {
  '/': { body: indexHtml, type: 'text/html; charset=utf-8', cache: page },
  '/app.css': { body: appCss, type: 'text/css; charset=utf-8', cache: page },
  // The brand type (overyondr-website-v1 scripts/shared/yondr-type.css, unchanged); its fonts: /fonts/* (src/yondr-fonts.js).
  '/yondr-type.css': { body: yondrTypeCss, type: 'text/css; charset=utf-8', cache: page },
  // The UI kit (overyondr-website-v1 scripts/shared/, unchanged copies; handbook 13 "UI kit"): the warm look, the
  // collapsible sidebar and Google avatars. CI compares them byte for byte.
  '/yondr-ui.css': { body: yondrUiCss, type: 'text/css; charset=utf-8', cache: page },
  '/yondr-shell.js': { body: yondrShellJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/yondr-avatar.js': { body: yondrAvatarJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/yondr-icons.js': { body: yondrIconsJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/yondr-icons.css': { body: yondrIconsCss, type: 'text/css; charset=utf-8', cache: page },
  // The tour (handbook 13 "Tours"), unchanged copies too.
  '/yondr-tour.js': { body: yondrTourJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/yondr-tour.css': { body: yondrTourCss, type: 'text/css; charset=utf-8', cache: page },
  '/app.js': { body: appJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/render.js': { body: renderJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/editor.js': { body: editorJs, type: 'text/javascript; charset=utf-8', cache: page },
  // Help center: /help (articles in help-content.js).
  '/help': { body: helpHtml, type: 'text/html; charset=utf-8', cache: page },
  '/help.css': { body: helpCss, type: 'text/css; charset=utf-8', cache: page },
  '/help.js': { body: helpJs, type: 'text/javascript; charset=utf-8', cache: page },
  '/help-content.js': { body: helpContentJs, type: 'text/javascript; charset=utf-8', cache: page },
  // The ad template (same file as the offline generator) and its fonts, for re-rendering ads in the browser.
  '/render/ad.html': { body: adTemplate, type: 'text/html; charset=utf-8', cache: page },
  '/render/fonts/fraunces-soft.woff2': { body: tplFraunces, type: 'font/woff2', cache: year },
  '/render/fonts/instrument-sans.woff2': { body: tplInstrument, type: 'font/woff2', cache: year },
  '/brand/yondr-dark-green.svg': { body: logoGreen, type: 'image/svg+xml', cache: day },
  '/brand/yondr-off-white.svg': { body: logoWhite, type: 'image/svg+xml', cache: day },
  '/brand/fonts/fraunces-latin-400-normal.woff2': { body: fraunces400, type: 'font/woff2', cache: year },
  '/brand/fonts/fraunces-latin-500-normal.woff2': { body: fraunces500, type: 'font/woff2', cache: year },
  '/brand/fonts/inter-tight-latin-400-normal.woff2': { body: inter400, type: 'font/woff2', cache: year },
  '/brand/fonts/inter-tight-latin-600-normal.woff2': { body: inter600, type: 'font/woff2', cache: year },
  '/brand/fonts/inter-tight-latin-700-normal.woff2': { body: inter700, type: 'font/woff2', cache: year },
  '/brand/fonts/OFL-Fraunces.txt': { body: oflFraunces, type: 'text/plain; charset=utf-8', cache: day },
  '/brand/fonts/OFL-InterTight.txt': { body: oflInter, type: 'text/plain; charset=utf-8', cache: day },
};

// The app's own pages (one HTML file; app.js routes them): / (Campaigns), /c/<campaign>[/<tab>], /people, /review, /me.
const APP_PAGE = /^\/(?:index\.html|people|review|me|c\/[a-z0-9-]{2,160}(?:\/(?:overview|ads|placements|copy|files|edit))?)\/?$/;

/**
 * Does the browser's If-None-Match name this ETag? Cloudflare turns a strong ETag into a weak one (W/"…") when it
 * compresses a response, and the browser sends that back, so compare without the W/ (RFC 9110 weak comparison).
 */
export function etagMatches(header: string | null, etag: string | null | undefined): boolean {
  if (!header || !etag) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return header.split(',').some((t) => t.trim() === '*' || bare(t) === bare(etag));
}

// A content hash per file, worked out once per isolate: lets the browser revalidate "no-cache" files (304, nothing
// downloaded) instead of fetching the whole app on every visit (platform sweep, 2 Jan 2027).
const ETAGS = new Map<File, string>();
async function etagOf(f: File): Promise<string> {
  let tag = ETAGS.get(f);
  if (!tag) {
    const bytes = typeof f.body === 'string' ? new TextEncoder().encode(f.body) : new Uint8Array(f.body);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    tag = '"' + [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('') + '"';
    ETAGS.set(f, tag);
  }
  return tag;
}

export async function serveStatic(path: string, request?: Request): Promise<Response> {
  const f = STATIC[APP_PAGE.test(path) ? '/' : path === '/help/' || path === '/help.html' ? '/help' : path];
  const headers = { 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };
  if (!f) return new Response('Not found', { status: 404, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
  const etag = await etagOf(f);
  const all = { ...headers, 'content-type': f.type, 'cache-control': f.cache, etag };
  if (request && etagMatches(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers: all });
  return new Response(f.body, { headers: all });
}
