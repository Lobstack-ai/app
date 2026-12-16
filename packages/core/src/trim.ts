/**
 * Trim one character off the ends of a string, in linear time.
 *
 * `s.replace(/\/+$/, '')` reads well and is polynomial: on a long run of the
 * character not at the end, the engine retries the run from every position
 * (CodeQL js/polynomial-redos). URLs, slugs and ids from settings files and
 * vendor responses reach these, so the loops below are used instead.
 */

/** `s` without any `ch` at its end. `ch` is one character. */
export function trimTrailing(s: string, ch: string): string {
  const code = ch.charCodeAt(0);
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === code) end -= 1;
  return s.slice(0, end);
}

/** `s` without any `ch` at either end. `ch` is one character. */
export function trimEdges(s: string, ch: string): string {
  const code = ch.charCodeAt(0);
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) === code) start += 1;
  while (end > start && s.charCodeAt(end - 1) === code) end -= 1;
  return s.slice(start, end);
}
