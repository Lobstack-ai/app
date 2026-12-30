/**
 * `my_spend`: what this bot has cost this month, against its budget, and who
 * its work is billed to.
 *
 * "How much have you spent?" and "how close are you to your budget?" are
 * questions people ask a bot directly, and the answers are on the Spend page
 * the bot could not see. Its own figures only: another bot's spend is not its
 * business, and the workspace total is one click away for the person.
 *
 * Read-only. Changing a budget or a client is the person's, in the bot's
 * profile; no tool does it, and the result says where.
 */

import type { Bot, LocalToolSpec } from '@harness/core';
import type { Store } from '@harness/store';

export interface SpendToolContext {
  store: Store;
  bot: Bot;
}

export const SPEND_TOOLS = ['my_spend'] as const;

const usd = (n: number): number => Math.round(n * 100) / 100;

export function buildSpendTools(ctx: SpendToolContext): LocalToolSpec[] {
  const { store } = ctx;
  return [
    {
      name: 'my_spend',
      description:
        'Your own spend this month: dollars, runs and model requests, your monthly budget and how much of it is left, ' +
        'whether you are paused for going over it, and which client your work is billed to.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        /* Read at call time: a person may change the budget mid-conversation. */
        const bot = store.bots.get(ctx.bot.id) ?? ctx.bot;
        const summary = store.spendSummary();
        const row = summary.byBot.find((b) => b.botId === bot.id);
        const presence = store.presence().find((p) => p.botId === bot.id);
        const spent = presence?.spendMtdUsd ?? row?.usd ?? 0;
        /* Money it paid counts toward the same budget (core spendLimit.ts). */
        const paid = presence?.paidMtdUsd ?? 0;
        const billedTo = bot.billTo ?? store.workspace.get().billTo ?? null;
        return {
          since: summary.monthStart,
          spentUsd: usd(spent),
          ...(paid > 0 ? { paidUsd: usd(paid) } : {}),
          runs: row?.runs ?? 0,
          modelRequests: row?.requests ?? 0,
          budgetUsd: bot.budgetUsd > 0 ? bot.budgetUsd : null,
          ...(bot.budgetUsd > 0 ? { leftUsd: usd(Math.max(0, bot.budgetUsd - spent - paid)) } : {}),
          pausedForBudget: presence?.budgetPaused ?? false,
          billedTo,
          note:
            (bot.budgetUsd > 0 ? '' : 'You have no monthly budget. ') +
            `Your budget and who you bill are set by the person, in ${bot.name}'s profile → Budget.`,
        };
      },
    },
  ];
}
