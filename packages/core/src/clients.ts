/**
 * Clients — who a run was for.
 *
 * Somebody who bills their own clients for the work their bots do needs every
 * run to say which client it was for, so the month can be invoiced from the
 * record rather than reconstructed from memory. A workspace names one client
 * ("Bill to"), and a bot can name its own instead.
 *
 * THE NAME AND THE TAG
 *
 * A person types a name, "Acme Corp". The Lobstack Gateway takes a TAG: 1 to
 * 64 characters of a–z, 0–9, '.', '_' or '-', starting with a letter or digit,
 * sent as the `x-lobstack-client-tag` header, and it refuses a malformed tag
 * with a 400 rather than dropping it (lobstack.ai src/lib/clients.ts). So the
 * name is what is shown and stored, and the tag is derived from it by one
 * function, here, that can only produce what the Gateway accepts.
 *
 * A name that yields no tag at all ("!!!") is refused when it is set, never at
 * the first model call: a run that cannot be tagged is money that cannot be
 * invoiced, and the time to say so is while the person is looking at the box.
 */

/** The Gateway's own header name. Also echoed back on every tagged response. */
export const CLIENT_TAG_HEADER = 'x-lobstack-client-tag';

/** The longest client name the app accepts. The tag is capped separately, at 64. */
export const CLIENT_NAME_MAX = 60;

const TAG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * The Gateway tag for a client name, or null for no client.
 *
 * Lower case, runs of anything the Gateway does not accept become one '-',
 * and the ends are trimmed of separators. "Acme Corp" is `acme-corp`,
 * "O'Brien & Sons" is `o-brien-sons`. The result always passes the Gateway's
 * own pattern, or is null.
 */
export function clientTagFor(name: string | null | undefined): string | null {
  if (!name) return null;
  const tag = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+/, '')
    .slice(0, 64)
    .replace(/[._-]+$/, '');
  return TAG_RE.test(tag) ? tag : null;
}

/**
 * Tidy a client name as typed, or say why it cannot be one.
 *
 * Empty means "no client" and is null, not an error. Whitespace is collapsed
 * so "Acme  " and "Acme" are one client in every total.
 */
export function cleanClientName(raw: unknown): { ok: true; name: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, name: null };
  if (typeof raw !== 'string') return { ok: false, error: 'A client name is text.' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { ok: true, name: null };
  if (name.length > CLIENT_NAME_MAX) {
    return { ok: false, error: `Keep a client name under ${CLIENT_NAME_MAX} characters.` };
  }
  if (!clientTagFor(name)) {
    return { ok: false, error: 'A client name needs at least one letter or number.' };
  }
  return { ok: true, name };
}

/**
 * Who a bot's runs are billed to: its own client when it has one, otherwise
 * the workspace's. Null when neither is set.
 */
export function billToFor(
  bot: { billTo?: string | null },
  workspace: { billTo?: string | null } | null | undefined,
): string | null {
  return bot.billTo || workspace?.billTo || null;
}
