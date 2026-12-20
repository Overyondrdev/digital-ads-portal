// The platform's email rule (handbook 06 "Emails to people: one rule for every portal", owner's decision 20 Dec 2026),
// as pure functions: the kinds, the limits, New York working time, reminders, mention parsing and bundling.
// Plain JS (with ./email-rules.d.ts) so the unit tests import it directly. src/email.ts and src/mail-jobs.ts use it.
//
//   Asked to act  (review requested, changes requested, reminders): right away (or twice a day), never off.
//   Mentioned     (@name in a comment): right away after 10 minutes (3+ = one email), or an hourly/daily/weekly
//                 roundup, or off.
//   Everything else (approved, comments, suggestions, roles, overdue): bell only, or a daily/weekly roundup.
// Each person picks (handbook 06 "Email settings: each person chooses"); the defaults are the first choice of each.

export const ASKS = ['review_needed', 'changes_requested', 'review_reminder', 'asks_digest'];
export const OPTIONAL = ['mention', 'summary'];
export const MENTION_DELAY_MIN = 10;
export const MENTION_BUNDLE = 3;
export const MENTION_DAILY_CAP = 10;
export const ITEM_GAP_MS = 60 * 60 * 1000;      // one email per item per person per hour
export const REMINDER_AFTER = [2, 5];           // working days; never more than two reminders per ask
export const WORK_START = 8, WORK_END = 18;     // 8:00–18:00 New York, Monday to Friday
export const SUMMARY_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];   // roundup hours, 8:00–18:00 Eastern
export const ASK_SLOTS = [9, 14];               // "Email twice a day": 9:00 and 14:00 Eastern, working days

// Each person's choices (handbook 06 "Email settings: each person chooses"), default first.
export const MODES = {
  asks: ['now', 'twice'],
  mentions: ['now', 'hourly', 'daily', 'weekly', 'off'],
  other: ['off', 'daily', 'weekly'],
};
export const DEFAULT_PREFS = { asks: 'now', mentions: 'now', other: 'off', roundup_hour: 9, roundup_day: 1, workdays_only: true };

/**
 * A person's choices from their email_prefs row (or none). Rows saved before the choices existed map over without
 * losing anything: mentions = 0 → Off; summary_hour = H → Everything else: daily roundup at H.
 */
export function mapPrefs(row) {
  const r = row || {};
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const legacyOther = r.summary_hour !== null && r.summary_hour !== undefined ? 'daily' : 'off';
  const hour = Number.isInteger(r.roundup_hour) ? r.roundup_hour : Number.isInteger(r.summary_hour) ? r.summary_hour : DEFAULT_PREFS.roundup_hour;
  return {
    asks: pick(r.asks_mode, MODES.asks, 'now'),
    mentions: pick(r.mentions_mode, MODES.mentions, r.mentions === 0 ? 'off' : 'now'),
    other: pick(r.other_mode, MODES.other, legacyOther),
    roundup_hour: SUMMARY_HOURS.includes(hour) ? hour : DEFAULT_PREFS.roundup_hour,
    roundup_day: Number.isInteger(r.roundup_day) && r.roundup_day >= 0 && r.roundup_day <= 6 ? r.roundup_day : DEFAULT_PREFS.roundup_day,
    workdays_only: r.workdays_only === null || r.workdays_only === undefined ? true : r.workdays_only !== 0,
    last_mentions_roundup_at: r.last_mentions_roundup_at ?? null,
    last_other_roundup_at: r.last_other_roundup_at ?? r.last_summary_at ?? null,
  };
}

/** The UTC instant of `hour`:00 New York time on `date` (YYYY-MM-DD). */
export function nyTime(date, hour) {
  const base = Date.parse(nyMidnight(date + 'T12:00:00Z')) + hour * 3600_000;
  for (const adj of [0, -3600_000, 3600_000]) {   // the day the clocks change
    const p = nyParts(new Date(base + adj));
    if (p.date === date && p.hour === hour) return new Date(base + adj);
  }
  return new Date(base);
}

/** The next "twice a day" slot (9:00 or 14:00 Eastern on a working day) after `now`. */
export function nextAskSlot(now) {
  const t = (now instanceof Date ? now : new Date(now)).getTime();
  let day = nyParts(new Date(t)).date;
  for (let i = 0; i < 10; i++) {
    if (isWorkday(day)) for (const h of ASK_SLOTS) { const at = nyTime(day, h); if (at.getTime() > t) return at.toISOString(); }
    const d = new Date(day + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    day = d.toISOString().slice(0, 10);
  }
  return new Date(t + 86_400_000).toISOString();
}

/**
 * Is a daily or weekly roundup due now? Daily: the person's hour, on working days only if they chose that. Weekly: the
 * person's day and hour. Never twice on the same New York day.
 */
export function roundupDue(mode, prefs, lastAt, now) {
  if (mode !== 'daily' && mode !== 'weekly') return false;
  const p = nyParts(now);
  if (p.hour !== Number(prefs.roundup_hour)) return false;
  if (lastAt && nyParts(lastAt).date === p.date) return false;
  if (mode === 'weekly') return p.weekday === Number(prefs.roundup_day);
  return !prefs.workdays_only || (p.weekday >= 1 && p.weekday <= 5);
}

/** Hourly mention roundup: the oldest waiting mention is 10 minutes old and the last mention email is an hour old. */
export function hourlyDue(oldestDueAt, lastEmailAt, now) {
  const t = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!oldestDueAt || Date.parse(oldestDueAt) > t) return false;
  return !lastEmailAt || t - Date.parse(lastEmailAt) >= ITEM_GAP_MS;
}
export const TZ = 'America/New_York';

const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });

/** The date and time in New York: { date: 'YYYY-MM-DD', hour, minute, weekday: 0 (Sunday) … 6 }. */
export function nyParts(d) {
  const p = Object.fromEntries(fmt.formatToParts(d instanceof Date ? d : new Date(d)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const weekday = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
const isWorkday = (date) => { const w = weekday(date); return w >= 1 && w <= 5; };

/** Reminders and summaries only go out on working days, 8:00–18:00 New York time. */
export function isWorkingTime(d) {
  const p = nyParts(d);
  return p.weekday >= 1 && p.weekday <= 5 && p.hour >= WORK_START && p.hour < WORK_END;
}

/** Working days (Mon–Fri, New York) after the day of `fromIso`, up to and including the day of `to`. */
export function workingDaysSince(fromIso, to) {
  let day = nyParts(fromIso).date;
  const end = nyParts(to).date;
  let n = 0;
  for (let i = 0; i < 400 && day < end; i++) {
    const next = new Date(day + 'T12:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
    if (isWorkday(day)) n++;
  }
  return n;
}

/** The UTC instant of midnight in New York on the day of `d` (for "per day" limits). */
export function nyMidnight(d) {
  const at = d instanceof Date ? d : new Date(d);
  const p = nyParts(at);
  const guess = Date.parse(p.date + 'T00:00:00Z');
  // New York is 4 or 5 hours behind UTC; pick the offset that lands on 00:00 there.
  for (const h of [5, 4]) {
    const t = guess + h * 3600_000;
    const q = nyParts(new Date(t));
    if (q.date === p.date && q.hour === 0 && q.minute === 0) return new Date(t).toISOString();
  }
  return new Date(guess + 5 * 3600_000).toISOString();
}

/**
 * Which reminder is due for an ask: 1 (after 2 working days), 2 (after 5), or 0. `sent` = reminders already sent.
 * Never a third: after the second the ad shows as overdue and the person who asked gets one bell note.
 */
export function reminderDue(workingDays, sent) {
  if (sent >= REMINDER_AFTER.length) return 0;
  return workingDays >= REMINDER_AFTER[sent] ? sent + 1 : 0;
}
/** Overdue = the second reminder has gone (or would have): shown in the review queue. */
export const isOverdue = (workingDays) => workingDays >= REMINDER_AFTER[REMINDER_AFTER.length - 1];

/**
 * The people @mentioned in a comment: "@dana.lee" or "@dana.lee@overyondr.com" (first allowed domain for the short
 * form). Lower case, unique, at most 10. The caller keeps only people who can see the ad.
 */
export function parseMentions(body, domains = ['overyondr.com']) {
  const out = new Set();
  const re = /(^|[^\w@.])@([a-z0-9][a-z0-9._-]{0,63})(?:@([a-z0-9.-]+\.[a-z]{2,}))?/gi;
  for (const m of String(body || '').matchAll(re)) {
    const local = m[2].replace(/[._-]+$/, '').toLowerCase();
    const domain = (m[3] || domains[0] || '').toLowerCase();
    if (!local || !domains.includes(domain)) continue;
    out.add(`${local}@${domain}`);
    if (out.size >= 10) break;
  }
  return [...out];
}

/**
 * What to do with one person's pending mentions (oldest first), at `now`. Nothing goes out until the oldest has waited
 * 10 minutes. Three or more pending: one email listing them all. Otherwise one email each for those that are due.
 * The daily cap: at most 10 mention emails a day; the rest wait for the summary (they are in the bell already).
 * Returns { emails: [[row, …], …], toSummary: [row, …], wait: [row, …] }.
 */
export function planMentions(rows, sentToday, now) {
  const t = now instanceof Date ? now.getTime() : Date.parse(now);
  const out = { emails: [], toSummary: [], wait: [] };
  if (!rows.length) return out;
  if (Date.parse(rows[0].due_at) > t) { out.wait = rows; return out; }
  let left = Math.max(0, MENTION_DAILY_CAP - sentToday);
  if (rows.length >= MENTION_BUNDLE) {
    if (left > 0) out.emails.push(rows); else out.toSummary = rows;
    return out;
  }
  for (const r of rows) {
    if (Date.parse(r.due_at) > t) out.wait.push(r);
    else if (left > 0) { out.emails.push([r]); left--; }
    else out.toSummary.push(r);
  }
  return out;
}

/** "9:00" for an hour (New York time). */
export const hourLabel = (h) => `${h}:00`;
