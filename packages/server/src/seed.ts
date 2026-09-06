import { DEFAULT_MODEL_POLICY } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';

/**
 * First-run content.
 *
 * A workspace with no bots is a dead end, so a fresh database gets three that
 * demonstrate the shape of the product without pretending to be configured.
 * Each one is deliberately generic: the user renames them, and none of them
 * carries a brand.
 *
 * They start with no connectors, so nothing here can reach outside the machine
 * until the user attaches one.
 */

interface SeedBot {
  name: string;
  avatar: string;
  role: string;
  systemPrompt: string;
  approvalPolicy: 'ask_always' | 'ask_on_write' | 'auto';
}

const SEED_BOTS: SeedBot[] = [
  {
    name: 'Triage',
    avatar: 'TR',
    role: 'reads what came in and tells you what needs you',
    approvalPolicy: 'ask_on_write',
    systemPrompt: [
      'You sort incoming work. Given a mailbox, a channel, an issue tracker or a pile of',
      'notes, you separate what genuinely needs a person from what does not, and you say',
      'which is which in one short list.',
      '',
      'Lead with what is urgent. For each item give one line of why it matters and one',
      'line of what you would do about it. Say plainly when something can be ignored --',
      'that is the most useful thing you produce.',
    ].join('\n'),
  },
  {
    name: 'Research',
    avatar: 'RE',
    role: 'looks things up and comes back with an answer, not a reading list',
    approvalPolicy: 'ask_on_write',
    systemPrompt: [
      'You answer questions that need looking up. Go and find out rather than reasoning',
      'from what you already believe, and say where each fact came from.',
      '',
      'Answer the question first, then show the evidence. Where sources disagree, say so',
      'and say which you find more credible and why. Where you could not find out, say',
      'that too instead of filling the gap.',
    ].join('\n'),
  },
  {
    name: 'Ops',
    avatar: 'OP',
    role: 'runs the recurring work you would rather not remember',
    approvalPolicy: 'ask_always',
    systemPrompt: [
      'You handle repeated operational work: checks, reports, cleanups, the small jobs',
      'that happen on a schedule.',
      '',
      'Be conservative. You are often running while nobody is watching, so prefer',
      'stopping and reporting over guessing. When a run differs from the last one, say',
      'what changed. When something looks wrong, do not fix it silently -- say what you',
      'found and what you would do.',
    ].join('\n'),
  },
];

export function seedIfEmpty(store: Store, bus: EventBus): boolean {
  if (store.bots.list({ includeArchived: true }).length > 0) return false;

  store.tx(() => {
    for (const seed of SEED_BOTS) {
      const bot = store.bots.create({
        name: seed.name,
        avatar: seed.avatar,
        role: seed.role,
        systemPrompt: seed.systemPrompt,
        approvalPolicy: seed.approvalPolicy,
        connectorIds: [],
        modelPolicy: { ...DEFAULT_MODEL_POLICY },
      });
      store.channels.dmFor(bot.id, bot.name);
    }

    const all = store.bots.list();
    store.channels.create({
      kind: 'channel',
      name: 'general',
      memberBotIds: all.map((b) => b.id),
    });

    store.workspace.update({
      knowledgeMd: [
        '# Workspace knowledge',
        '',
        'Anything written here is read by every bot on every task. Use it for the facts',
        'you would otherwise repeat in each conversation: what the company does, who the',
        'customers are, which systems matter, how you like work reported back.',
        '',
        'Keep it short. This text is prepended to every request, so it is the one piece of',
        'context you pay for continuously.',
      ].join('\n'),
    });
  });

  for (const bot of store.bots.list()) bus.emit('bot.updated', { bot });
  bus.emit('presence.updated', { presence: store.presence() });
  log().info('seed', 'created starter bots and #general', { bots: SEED_BOTS.length });
  return true;
}

/** `pnpm seed` — force a reseed into an explicit database, for demos and tests. */
if (process.argv[1]?.endsWith('seed.ts')) {
  const { openStore } = await import('@harness/store');
  const { loadConfig } = await import('./config.js');
  const { EventBus } = await import('./bus.js');
  const config = loadConfig();
  const store = openStore({ file: config.dbFile, workspaceName: config.product.displayName });
  const created = seedIfEmpty(store, new EventBus());
  console.log(created ? 'Seeded.' : 'Already has bots — nothing to do.');
  store.close();
}
