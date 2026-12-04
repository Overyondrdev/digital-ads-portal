// Staying up through brief hiccups (4 Dec 2026: a passing D1 "internal error" on the Asset Library failed sign-ins).
//   - retry():   essential READS are tried again briefly (3 tries, short backoff). Never wrap a write in it.
//   - quietly(): side effects that aren't the point of the request (last-seen, the activity log, the bell, Slack, email)
//                never fail it: errors are logged and the request carries on.
// Plain JS (with ./resilience.d.ts) so the unit tests import it directly.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run fn() up to `tries` times, waiting base·n² ms between tries. Only for reads (or anything safe to repeat). */
export async function retry(fn, { tries = 3, base = 100, wait = sleep, label = 'read' } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      console.warn(`${label} failed (try ${i} of ${tries}); retrying`, String((e && e.message) || e));
      await wait(base * i * i);
    }
  }
}

/** Run a side effect that must never fail the request: log and carry on. Resolves to fn()'s value, or `fallback`. */
export async function quietly(label, fn, fallback = undefined) {
  try {
    return await fn();
  } catch (e) {
    console.error(`${label} failed; carrying on`, String((e && e.message) || e));
    return fallback;
  }
}
