/**
 * Channel names, decided here because the daemon does not decide them.
 *
 * `channel.create` trims the name, drops a leading `#`, and refuses only the
 * empty string. Everything else is accepted: "Design", "design", "Design " and
 * "#design" are four different channels as far as the database is concerned,
 * and a rail with all four in it is a rail nobody can read. So the client picks
 * the rule, Slack's: lower case, no spaces, letters and digits and hyphens.
 *
 * The rule is deliberately NARROWER than the daemon's. That direction is the
 * safe one -- everything `normalizeChannelName` produces is non-empty and has
 * no leading `#`, so nothing this file offers can come back rejected. A client
 * rule that were wider would mean a form that accepts a name and then shows a
 * server error, which is the failure this exists to prevent.
 *
 * Nothing here is enforced across clients: another client, or the CLI, can
 * still create "General Chat". Display therefore goes through
 * `displayChannelName`, which copes with whatever is already stored.
 */

/** Long enough for "incident-response-2026"; short enough to fit the rail. */
export const CHANNEL_NAME_MAX = 48;

/**
 * The name as it will be stored.
 *
 * Idempotent: normalizing a normalized name returns it unchanged, which is what
 * lets the form normalize on every keystroke without fighting the typist.
 */
export function normalizeChannelName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, CHANNEL_NAME_MAX)
    .replace(/-+$/, '');
}

/**
 * The name without its hash, from whatever is actually stored.
 *
 * The seeded channels carry the `#` in the name itself while anything made
 * through `channel.create` does not, so every place that draws a name has to
 * cope with both or the rail ends up with `##eng` in it.
 */
export function bareChannelName(name: string): string {
  return name.replace(/^#+/, '');
}

/** `#design`, for the places that draw the hash as part of the word. */
export function displayChannelName(name: string): string {
  return `#${bareChannelName(name)}`;
}

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/**
 * Is this a name we can create?
 *
 * `existing` is every channel name already in the workspace, in whatever form
 * it is stored; they are normalized before the comparison so `#eng` and `eng`
 * collide, because in the rail they are the same word.
 */
export function checkChannelName(input: string, existing: string[]): NameCheck {
  const name = normalizeChannelName(input);
  if (!name) {
    return {
      ok: false,
      message: 'A channel needs a name — letters or digits, and hyphens between words.',
    };
  }
  const taken = existing.some((other) => normalizeChannelName(other) === name);
  if (taken) {
    return { ok: false, message: `There is already a channel called ${displayChannelName(name)}.` };
  }
  return { ok: true, name };
}

/**
 * Why a channel needs at least one bot in it.
 *
 * Membership is not decoration: the daemon resolves an `@mention` only against
 * `memberBotIds`, and it fails closed. A channel with nobody in it is a channel
 * where every message reaches nothing at all -- and there is no way to delete
 * one, so an empty channel is a permanent dead row in the rail.
 */
export function membersError(memberBotIds: readonly string[]): string | null {
  if (memberBotIds.length > 0) return null;
  return 'Pick at least one agent. A channel with nobody in it cannot be addressed.';
}
