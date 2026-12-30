/**
 * A site that says no to this browser, as opposed to one that asks for a
 * person (challenge.ts) or a page that has an error on it.
 *
 * Measured from a cloud computer (Fly, 2026-12-29): Reddit and the New York
 * Times answered 403, and X closed the page with an error status and no body.
 * Many sites turn away browsers at a data centre's address. Without this, an
 * agent read "You've been blocked by network security" as the article.
 *
 * WE DO NOT GO ROUND IT. No other address, no disguise, no copy of the page
 * from a cache. The site has said no to this browser, and the ways on are the
 * ones it offers: the person signs in, a connector its owner runs, its own
 * feed -- or the same facts from somewhere else.
 */

import { visibleTextLength } from './challenge.js';

/** Said on a page that is only a refusal, whatever its status. */
const REFUSED_WORDS = /blocked by network security|access (?:to this (?:page|site|resource) )?(?:is |has been )?denied|you (?:have been|are|were) blocked|you've been blocked|request (?:was )?blocked/i;

/** A refusal is short. A long page with one of these statuses is a page with something to say. */
const THIN_PAGE_CHARS = 1_200;

export function isRefusal(input: { status?: number | undefined; html: string }): boolean {
  const thin = visibleTextLength(input.html) < THIN_PAGE_CHARS;
  if (!thin) return false;
  if (input.status === 403 || input.status === 429 || input.status === 451) return true;
  return (input.status ?? 200) >= 400 && REFUSED_WORDS.test(input.html);
}

/** Chromium's error for an error status that came with nothing to show. */
export function isEmptyErrorResponse(message: string): boolean {
  return /ERR_HTTP_RESPONSE_CODE_FAILURE/.test(message);
}

export function refusalSentence(host: string, status?: number): string {
  if (status === 429) {
    return `${host} is limiting how often this browser may ask, so the page was not read. Do not retry it now: use another source, or come back to it later.`;
  }
  return (
    `${host} refused this browser${status ? ` (${status})` : ''}, so the page was not read. Sites often do this to browsers on cloud computers. ` +
    `Do not retry it, and do not look for a way round it such as a proxy, a mirror or a cached copy. What can work:\n` +
    `- web_search for the same thing, which shows what the page says without opening it here\n` +
    `- a connector for ${host}, if you have one\n` +
    `- the site's own feed, if it offers one\n` +
    `- if the person has an account there and the task needs it, browser_signin_required so they can sign in\n` +
    `- another source for the same facts\n` +
    `If none does, say plainly that ${host} could not be read.`
  );
}
