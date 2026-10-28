/**
 * `list_connectors`: what this bot is connected to, what is in the workspace
 * but not given to it, and -- for a service nobody has added -- exactly what
 * the person does to connect it.
 *
 * A bot asked to "check my Stripe payouts" without Stripe used to say it had
 * no access and stop. The person then had to work out, alone, whether Stripe
 * existed here, whether it was added but not given to this bot, or whether it
 * needed adding from scratch -- three different fixes in three different
 * places. This answers which one, in the words on their screen.
 *
 * READ-ONLY, AND ONLY THAT. A bot can never connect a service or give itself
 * one: that would be a bot widening its own access, which no tool does. The
 * result carries no settings, addresses, tokens or credential pointers -- only
 * names, the catalogue's own one-line description, a status word, and the
 * next step.
 *
 * THE NEXT STEP IS A CARD (2026-10-27). With somebody watching, the next step
 * for anything missing is `request_connector` (setupTools.ts): the bot asks,
 * the person connects or gives it in the card, and the run carries on. The
 * steps-for-the-person text is kept only for a run nobody is watching, which
 * can report what is missing and nothing more.
 */

import type { Bot, Connector, ConnectorCatalogEntry, LocalToolSpec } from '@harness/core';
import type { Store } from '@harness/store';
import { catalogEntry, offeredCatalog } from './connectors/catalog.js';
import { redact } from './vault.js';

export interface ConnectorToolContext {
  store: Store;
  bot: Bot;
  /** request_connector can put a card to the person in the run making the call. Read per call. */
  canRequest?: () => boolean;
}

export const CONNECTOR_TOOLS = ['list_connectors'] as const;

/** Catalogue entries returned for one search, at most. */
const SEARCH_MAX = 8;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The step that connects a service, by how it connects. */
function connectWords(entry: ConnectorCatalogEntry): string {
  switch (entry.auth) {
    case 'signin':
      return `presses "Sign in with ${entry.label}" and signs in on ${entry.label}'s own page`;
    case 'token': {
      const needed = entry.fields.filter((f) => f.required);
      const where = needed.map((f) => f.link?.label).filter(Boolean);
      return (
        `pastes ${needed.map((f) => f.label.toLowerCase()).join(' and ') || 'its key'}` +
        `${where.length ? ` (${where.join('; ')})` : ''} and presses Add`
      );
    }
    case 'local':
      return 'chooses what on this computer it uses and presses Add';
    default:
      return 'gives its address and presses Add';
  }
}

export function buildConnectorTools(ctx: ConnectorToolContext): LocalToolSpec[] {
  const { store } = ctx;
  return [
    {
      name: 'list_connectors',
      description:
        'What you are connected to (apps such as GitHub, Gmail, Stripe), what is in this workspace but not given to ' +
        'you, and -- with search -- whether an app can be connected. When a job needs one you do not have, call ' +
        'request_connector: the person connects or gives it in one card and your run carries on. Never tell the person ' +
        'steps to follow instead. Searching and reading the web is built in and needs no connector.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'A service to look up, e.g. "stripe", "calendar", "crm".' },
        },
      },
      handler: async (args) => {
        /* Read at call time: a person may tick a connector for this bot mid-conversation. */
        const bot = store.bots.get(ctx.bot.id) ?? ctx.bot;
        const all = store.connectors.list();
        const mine = new Set(bot.connectorIds);
        const service = (c: Connector): string => catalogEntry(c.kind)?.label ?? c.kind;
        const ask = ctx.canRequest?.() === true;
        const requestIt = (label: string): string => `Call request_connector with service "${label}": one card, and your run carries on.`;

        const yours = all
          .filter((c) => mine.has(c.id))
          .map((c) => ({
            name: c.label,
            service: service(c),
            ...(catalogEntry(c.kind)?.blurb ? { whatFor: catalogEntry(c.kind)!.blurb } : {}),
            status:
              c.status === 'ready'
                ? 'connected'
                : c.status === 'unconfigured'
                  ? `added but not finished: the person completes it in Connectors → ${c.label}`
                  : `not working${c.statusMessage ? ` (${redact(c.statusMessage).slice(0, 200)})` : ''}: the person can check it in Connectors → ${c.label}`,
          }));

        const notGiven = all
          .filter((c) => !mine.has(c.id))
          .map((c) => ({
            name: c.label,
            service: service(c),
            howToGetIt: ask ? requestIt(service(c)) : `The person ticks ${c.label} in ${bot.name}'s profile → Connectors.`,
          }));

        const q = str((args as { search?: unknown } | null)?.search).trim().toLowerCase();
        let search: Array<Record<string, unknown>> | undefined;
        if (q) {
          const words = q.split(/\s+/).filter(Boolean);
          search = offeredCatalog()
            .filter((e) => {
              const hay = `${e.kind} ${e.label} ${e.blurb} ${e.category} ${e.examples.join(' ')}`.toLowerCase();
              return words.every((w) => hay.includes(w));
            })
            .slice(0, SEARCH_MAX)
            .map((e) => {
              const added = all.filter((c) => c.kind === e.kind);
              if (added.some((c) => mine.has(c.id))) return { service: e.label, state: 'you have it' };
              if (added.length > 0) {
                return {
                  service: e.label,
                  state: 'in this workspace, not given to you',
                  howToGetIt: ask ? requestIt(e.label) : `The person ticks ${added[0]!.label} in ${bot.name}'s profile → Connectors.`,
                };
              }
              if (e.status === 'requested') {
                return {
                  service: e.label,
                  whatFor: e.blurb,
                  state: `not available yet${e.pendingNote ? `: ${e.pendingNote}` : ''}`,
                  ...(ask ? { howToGetIt: 'Not yet: suggest the way that works now instead.' } : {}),
                };
              }
              return {
                service: e.label,
                whatFor: e.blurb,
                state: 'not connected',
                howToGetIt: ask
                  ? requestIt(e.label)
                  : `The person opens Connectors, chooses ${e.label}, ${connectWords(e)}; then ticks it in ${bot.name}'s profile → Connectors.`,
              };
            });
        }

        return {
          yours,
          notGivenToYou: notGiven,
          ...(search !== undefined
            ? search.length
              ? { search }
              : {
                  search: [],
                  note:
                    `Nothing in the connector library matches "${q}". If the service has an MCP server, the person can add ` +
                    'it in Connectors as "Custom tool (web address)". Otherwise you may be able to do it in your browser.',
                }
            : {
                note: ask
                  ? 'Pass search to look up an app that is not here. To get one, call request_connector.'
                  : 'Pass search to look up a service that is not here, and get the steps to connect it.',
              }),
        };
      },
    },
  ];
}
