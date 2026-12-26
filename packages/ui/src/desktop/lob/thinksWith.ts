import { botRuntime, type Bot } from '@harness/core';
import { useAppState } from '../../state/app.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { workName } from '../../lib/runtimes.js';
import { modelFor, modelOf, useModels } from '../models.js';

/** The model an agent thinks with, or a new job when no agent is meant. Somebody else's computer keeps its list to itself: then it is what the run says. */
export function useThinksWith(): (bot?: Bot | null) => string {
  const v = useModels();
  const state = useAppState();
  const own = useOwnRuntime();
  return (bot) => (v ? modelOf(v, bot ? modelFor(v, bot.id) : v.default).name : workName(bot ? botRuntime(bot) : null, state.models, own));
}
