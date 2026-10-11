/**
 * Bots that learn, phase 1 (docs/specs/bots-that-learn.md): a bot's
 * scorecard. Thin: the numbers are core/src/outcomes.ts `buildScorecard` over
 * the days in store/src/repos/scores.ts.
 */

import {
  addDays,
  buildScorecard,
  ErrorCodes,
  localDay,
  nowIso,
  ProtocolError,
  SCORE_TREND_WEEKS,
  SCORE_WINDOW_DAYS,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'bot.scorecard';

/** How many recent runs the scorecard lists. */
const RECENT_RUNS = 20;

export const learningHandlers: { [M in Methods]: Handler<M> } = {
  'bot.scorecard': (p, deps) => {
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That bot is not here.');
    const today = localDay(nowIso());
    /* Enough days for the window and for every week of the trend. */
    const from = addDays(today, -Math.max(SCORE_WINDOW_DAYS, SCORE_TREND_WEEKS * 7));
    return {
      scorecard: buildScorecard(bot.id, deps.store.scores.days(bot.id, from, today), today),
      runs: deps.store.scores.recentRuns(bot.id, RECENT_RUNS),
    };
  },
};
