/**
 * The channel's shared brief, from the daemon's side (tasks/2026-10-29-agent-channels.md,
 * step 3): `update_brief`, the tool agents keep it with, and `markDecisionInBrief`,
 * what "Mark as Decision" on a channel message adds to it. The rules (caps,
 * repeats, what never drops) are core's channelBrief.ts; this file reads the
 * channel fresh, writes it back and tells every window (`channel.updated`).
 *
 * WHY update_brief NEVER ASKS. It is `readOnly`, the class the approval policy
 * lets through without a card on every setting but "always ask" -- like
 * `propose_plan`. The brief is the team's own notes inside this channel: it
 * reaches no app, nothing outside the workspace, and the person sees and edits
 * every line. A card per note would make agents stop taking notes, which is
 * the one thing the brief needs them to do. What they cannot do is hidden
 * damage: they only add, or resolve an open question; a fact or decision is
 * removed by the person (or by unmarking the decision it came from).
 *
 * A dry run does not write it: read-only tools run for real in a dry run, so
 * the handler says what it would have noted instead (`isDryRun`).
 */

import { addBriefItem, briefKindOf, briefText, newId, nowIso, removeBriefItems, type BriefKind, type Bot, type Channel, type Id, type LocalToolSpec, type Message } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { redact } from './vault.js';

export interface BriefToolContext {
  store: Store;
  bus: EventBus;
  bot: Bot;
  /** The channel the conversation is in. The tool is only built for a `channel`. */
  channelId: Id;
  isDryRun?: () => boolean;
}

const KINDS: readonly BriefKind[] = ['fact', 'decision', 'question'];

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Write a channel's brief and tell every window. */
function saveBrief(store: Store, bus: EventBus, channelId: Id, brief: Channel['brief']): Channel {
  const channel = store.channels.update(channelId, { brief });
  bus.emit('channel.updated', { channel });
  return channel;
}

export function buildBriefTool(ctx: BriefToolContext): LocalToolSpec {
  return {
    name: 'update_brief',
    description:
      "Keep this channel's brief: the team's shared notes that every agent here sees before it answers. " +
      'Note a decision when one is made, a fact you learned that the others will need, or a question the team ' +
      'is waiting on; resolve a question (by its id from "## This channel") once it is answered. Check the ' +
      'brief first and do not note what is already there. One line each, at most 280 characters. It needs no ' +
      'approval; the person sees every note and can change it.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        add: {
          type: 'object',
          description: 'A note to add.',
          properties: {
            kind: { type: 'string', enum: [...KINDS], description: 'decision: what was decided. fact: something true the team needs. question: an open question.' },
            text: { type: 'string', description: 'One line, phrased so it still makes sense next week.' },
          },
          required: ['kind', 'text'],
        },
        resolve: { type: 'string', description: 'The id of an open question that is now answered.' },
      },
    },
    handler: async (args) => {
      const a = obj(args);
      const add = a.add === undefined ? null : obj(a.add);
      const resolve = typeof a.resolve === 'string' ? a.resolve.trim() : '';
      if (!add && !resolve) return { ok: false, error: 'Give add (a note) or resolve (an open question\'s id).' };
      const kind = add ? (KINDS.includes(add.kind as BriefKind) ? (add.kind as BriefKind) : null) : null;
      if (add && !kind) return { ok: false, error: 'add.kind is fact, decision or question.' };
      const text = add ? briefText(redact(typeof add.text === 'string' ? add.text : '')) : '';
      if (add && !text) return { ok: false, error: 'add.text was empty.' };

      const channel = ctx.store.channels.get(ctx.channelId);
      if (!channel || channel.kind !== 'channel') return { ok: false, error: 'This conversation is not in a channel, so there is no brief.' };
      let brief = channel.brief;
      const at = nowIso();

      if (resolve) {
        const found = briefKindOf(brief, resolve);
        if (!found) return { ok: false, error: `There is no note "${resolve}" in the brief. The ids are in "## This channel".` };
        if (found !== 'question') return { ok: false, error: 'Only an open question can be resolved. The person changes facts and decisions.' };
      }
      if (ctx.isDryRun?.()) {
        return { ok: true, note: `Dry run: not done. Would have ${add ? `noted a ${kind}: ${text}` : ''}${add && resolve ? ' and ' : ''}${resolve ? `resolved ${resolve}` : ''}.` };
      }

      const out: Record<string, unknown> = { ok: true };
      if (resolve) {
        brief = removeBriefItems(brief, (i) => i.id === resolve, at);
        out.resolved = resolve;
      }
      if (add && kind) {
        const r = addBriefItem(brief, { kind, text, by: ctx.bot.id, at, id: newId('brf') });
        if (r.ok) {
          brief = r.brief;
          out.added = { id: r.item.id, kind, text: r.item.text };
        } else if (r.reason === 'duplicate') {
          out.already = { id: r.item.id, text: r.item.text };
          out.note = 'That is already in the brief; nothing was added.';
        } else {
          /* Full of the person's own notes: say so rather than drop one of theirs. */
          if (!resolve) {
            return { ok: false, error: `The ${kind}s in the brief are full of notes the person pinned, so this one did not fit. Say it in your reply instead.` };
          }
          out.note = `The ${kind}s are full of the person's pinned notes; the question was resolved but the note was not added.`;
        }
      }
      if (brief !== channel.brief) saveBrief(ctx.store, ctx.bus, channel.id, brief);
      return out;
    },
  };
}

/**
 * "Mark as Decision" on a message in a channel also notes it in the brief (the
 * first 280 characters, `messageId` set, `by: 'person'` -- the person marked
 * it); unmarking takes that note out. A message outside a channel, or one
 * already noted, changes nothing.
 */
export function markDecisionInBrief(store: Store, bus: EventBus, message: Message, decided: boolean): void {
  const thread = store.threads.get(message.threadId);
  const channel = thread ? store.channels.get(thread.channelId) : undefined;
  if (!channel || channel.kind !== 'channel') return;
  const at = nowIso();
  if (!decided) {
    const brief = removeBriefItems(channel.brief, (i, kind) => kind === 'decision' && i.messageId === message.id, at);
    if (brief !== channel.brief) saveBrief(store, bus, channel.id, brief);
    return;
  }
  if (channel.brief?.decisions.some((d) => d.messageId === message.id)) return;
  const text = briefText(redact(message.bodyMd.replace(/[*_`#>]+/g, ' ')));
  const r = addBriefItem(channel.brief, { kind: 'decision', text, by: 'person', at, id: newId('brf'), messageId: message.id });
  if (r.ok) saveBrief(store, bus, channel.id, r.brief);
}
