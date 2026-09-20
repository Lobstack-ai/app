import { botTemplate, DEFAULT_MODEL_POLICY, SEED_TEMPLATE_IDS } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';

/**
 * First-run content.
 *
 * A workspace with no bots is a dead end, so a fresh database gets a few that
 * demonstrate the shape of the product without pretending to be configured.
 * Each one is deliberately generic: the user renames them, and none of them
 * carries a brand.
 *
 * WHY THERE IS NO LIST OF BOTS IN THIS FILE
 *
 * There used to be, and the create screen had a different one. The two drifted
 * -- the daemon seeded "Triage" while the client offered "Inbox triage" with a
 * different prompt -- and a user who created a bot ended up looking at four
 * bots that read as one list of fixed roles with two entries duplicated. Both
 * now read `BOT_TEMPLATES` in `@harness/core`, and `SEED_TEMPLATE_IDS` says
 * which of them a new workspace starts with and argues for that choice.
 *
 * They start with no connectors, so nothing here can reach outside the machine
 * until the user attaches one.
 */

export function seedIfEmpty(store: Store, bus: EventBus): boolean {
  if (store.bots.list({ includeArchived: true }).length > 0) return false;

  store.tx(() => {
    for (const id of SEED_TEMPLATE_IDS) {
      // Throw rather than skip: a seed id with no template is a mistake in
      // core, and a workspace quietly starting with two bots instead of three
      // is the kind of thing nobody notices for a release.
      const seed = botTemplate(id);
      if (!seed) throw new Error(`seed template not found: ${id}`);
      const bot = store.bots.create({
        name: seed.name,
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
  log().info('seed', 'created starter bots and #general', { bots: SEED_TEMPLATE_IDS.length });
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
