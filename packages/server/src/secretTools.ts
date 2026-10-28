/**
 * The agent's two tools for saved keys (credentials.ts):
 *
 *   list_secrets    the keys this agent may use: name and what each is for.
 *                   Read-only. Never a value.
 *   request_secret  ask the person for one, in a secure form in the
 *                   conversation; the call WAITS, like request_login.
 *                   Returns `$NAME` -- never the value, which went from the
 *                   form to the vault -- and the asking agent may use it from
 *                   then on.
 *
 * Using a key needs no tool: its value is in the environment of this agent's
 * `shell` commands and local connectors (orchestrator.ts), so the agent
 * writes `$STRIPE_KEY` and the command's own approval is the approval.
 *
 * NOBODY WATCHING. `request_secret` refuses at once: nobody could fill it.
 * ONE CARD PER NEED PER RUN. Asking again for the same name in the same run
 * is refused with a sentence, so "Not now" is an answer.
 */

import { normalizeSecretName, type Id, type LocalToolSpec, type RunStatus } from '@harness/core';
import type { EventBus } from './bus.js';
import type { CredentialVault } from './credentials.js';
import { redact } from './vault.js';

const GOING: readonly RunStatus[] = ['queued', 'running', 'awaiting_approval'];
const MAX_REASON = 300;

export const UNATTENDED_SECRET_REQUEST =
  'Nobody is watching this run, so nobody can paste a key. Use ask_human to say which key you need, what for and ' +
  'where to get it, then end your turn.';

interface Ctx {
  credentials: CredentialVault;
  bus: Pick<EventBus, 'onAny'>;
  botId: Id;
  threadId: Id;
  /** The run making the call, read at call time: one session serves many runs. */
  run: () => { runId: Id; startedBy: string | null; unattended: boolean };
}

const text = (v: unknown, max: number): string => redact(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max);

export function buildSecretTools(ctx: Ctx): LocalToolSpec[] {
  const listSecrets: LocalToolSpec = {
    name: 'list_secrets',
    description:
      'The API keys and other secret values the person saved for you: each one\'s NAME and what it is for. You never see a ' +
      'value. Each is in the environment of your shell commands and local connectors: write $NAME (or ${NAME}) in a command ' +
      'and the value is passed in when it runs. Never print, echo or log one. If the key you need is not listed, call request_secret.',
    readOnly: true,
    parameters: { type: 'object', properties: {} },
    handler: async () => {
      const run = ctx.run();
      const mine = ctx.credentials.secretsForRun({ botId: ctx.botId, startedBy: run.startedBy });
      const keys = mine.map((s) => ({ name: s.name, use: `$${s.name}`, for: s.description || null }));
      return {
        ok: true,
        keys,
        result: keys.length
          ? `${keys.length} saved key${keys.length === 1 ? '' : 's'}: ${keys.map((k) => k.use).join(', ')}.`
          : 'No keys are saved for you. Call request_secret when a job needs one.',
      };
    },
  };

  const requestSecret: LocalToolSpec = {
    name: 'request_secret',
    description:
      'Ask the person for an API key, token or other secret value, in a secure form in this conversation. Use it when a job ' +
      'needs one and list_secrets does not have it. Before calling, write ONE short line saying what you need it for. The ' +
      'person pastes the value into the form; it is stored encrypted on their computer and you NEVER see it -- you get back ' +
      'its name, and from then on $NAME is in your shell commands\' environment. This call WAITS until they save it, skip ' +
      'it, or nobody comes. Never ask for a key or password in the chat instead.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The environment variable name, like STRIPE_KEY or OPENAI_API_KEY.' },
        reason: { type: 'string', description: 'One sentence the person reads: why you need it. E.g. "To list this month\'s Stripe payouts."' },
        whatFor: { type: 'string', description: 'Optional: what the key is, in a few words ("Stripe secret key, test mode").' },
        whereToGet: { type: 'string', description: 'Optional: where the person finds it ("Stripe Dashboard › Developers › API keys").' },
      },
      required: ['name', 'reason'],
    },
    intentionFor: (args) => `Ask for ${String((args as { name?: unknown } | null)?.name ?? 'a key').slice(0, 64)}`,
    handler: async (args) => {
      const a = (args as { name?: unknown; reason?: unknown; whatFor?: unknown; whereToGet?: unknown } | null) ?? {};
      const named = normalizeSecretName(typeof a.name === 'string' ? a.name : '');
      if (!named.ok) return { ok: false, error: named.reason };
      const reason = text(a.reason, MAX_REASON);
      if (!reason) return { ok: false, error: 'Say in one sentence why you need it.' };
      const run = ctx.run();
      const who = { botId: ctx.botId, startedBy: run.startedBy };
      if (ctx.credentials.secretsForRun(who).some((s) => s.name === named.name)) {
        return { ok: true, outcome: 'saved', name: named.name, use: `$${named.name}`, result: `${named.name} is already saved for you. Use $${named.name} in your command.` };
      }
      if (run.unattended) return { ok: false, error: UNATTENDED_SECRET_REQUEST };
      if (ctx.credentials.alreadyAsked(run.runId, 'secret', named.name)) {
        return { ok: false, error: `You already asked for ${named.name} in this run. Carry on without it, or say in one line what you cannot do without it.` };
      }

      const stop = ctx.bus.onAny((event, data) => {
        if (event !== 'run.updated') return;
        const r = (data as { run?: { id?: Id; status?: RunStatus } }).run;
        if (r?.id === run.runId && r.status && !GOING.includes(r.status)) ctx.credentials.cancel(run.runId);
      });
      try {
        const whatFor = text(a.whatFor, 120);
        const whereFrom = text(a.whereToGet, 300);
        const answer = await ctx.credentials.ask({
          kind: 'secret',
          botId: ctx.botId,
          runId: run.runId,
          threadId: ctx.threadId,
          name: named.name,
          reason: whatFor ? `${reason} (${whatFor})` : reason,
          whereFrom: whereFrom || null,
          startedBy: run.startedBy,
        });
        if (answer.outcome === 'saved' && answer.kind === 'secret') {
          const name = answer.secret.name;
          return {
            ok: true,
            outcome: 'saved',
            name,
            use: `$${name}`,
            result:
              `The person saved ${name}. Say so in one short line, then carry on: write $${name} in your shell command and the ` +
              'value is passed in when it runs. You will not see it; never print it.',
          };
        }
        switch (answer.outcome) {
          case 'skipped':
            return { ok: false, outcome: 'skipped', name: named.name, result: 'The person chose not to save it. Carry on without it if you can, or say in one line what you cannot do without it.' };
          case 'expired':
            return { ok: false, outcome: 'expired', name: named.name, result: 'Nobody filled in the form in time. Use ask_human to say which key you need and why, then end your turn.' };
          default:
            return { ok: false, outcome: 'cancelled', name: named.name, result: 'The run was stopped before the key was saved.' };
        }
      } finally {
        stop();
      }
    },
  };

  return [listSecrets, requestSecret];
}
