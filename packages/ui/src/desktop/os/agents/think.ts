import { applyPreset, botRuntime, DEFAULT_MODEL_POLICY, effectiveConstraints, type Bot } from '@harness/core';
import type { Actions } from '../../../state/app.js';

/** What an agent thinks with, as one id: another company's agent (`acp:…`), or its main model. */
export const modelOf = (bot: Bot): string => botRuntime(bot) ?? bot.modelPolicy.primary;

export async function pickModel(actions: Actions, bot: Bot, id: string): Promise<void> {
  if (id === modelOf(bot)) return;
  if (/^(acp|astac):/.test(id)) return actions.updateBot(bot.id, { runtime: id });
  const state = actions.store.getSnapshot();
  const limits = effectiveConstraints(state.workspace?.modelRouting ?? null, bot.routing?.constraints ?? null);
  const router = state.models.find((m) => m.id === id)?.router === true;
  const preset = router ? 'cheapest' : 'specific';
  await actions.updateBot(bot.id, {
    runtime: null,
    modelPolicy: applyPreset(preset, bot.modelPolicy ?? DEFAULT_MODEL_POLICY, state.engine, state.models, limits, id),
    routing: { preset, ...(bot.routing?.constraints ? { constraints: bot.routing.constraints } : {}) },
  });
}
