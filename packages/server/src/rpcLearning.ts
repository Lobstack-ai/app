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
  dayRange,
  type Id,
  type MethodName,
  type ScoreMark,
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
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here.');
    const today = localDay(nowIso());
    /* Enough days for the window and for every week of the trend. */
    const from = addDays(today, -Math.max(SCORE_WINDOW_DAYS, SCORE_TREND_WEEKS * 7));
    return {
      scorecard: buildScorecard(bot.id, deps.store.scores.days(bot.id, from, today), today),
      runs: deps.store.scores.recentRuns(bot.id, RECENT_RUNS),
      marks: marksFor(deps, bot.id, bot.skillIds, dayRange(from).from),
    };
  },
};

/**
 * What changed how this bot works, since `sinceIso`: improvements a person
 * kept, and new versions of its skills (bots that learn, the join). A version
 * a kept improvement made is shown once, as the improvement.
 */
function marksFor(deps: RpcDeps, botId: Id, skillIds: readonly Id[], sinceIso: string): ScoreMark[] {
  const since = Date.parse(sinceIso);
  const clip = (s: string) => (s.length > 80 ? `${s.slice(0, 79)}…` : s);
  const marks: ScoreMark[] = [];
  for (const i of deps.store.improvements.list({ botId, statuses: ['kept', 'edited'], limit: 200 })) {
    if (i.decidedAt === null || i.decidedAt < since) continue;
    marks.push({ at: new Date(i.decidedAt).toISOString(), kind: 'improvement', label: `Kept: ${clip(i.afterText)}` });
  }
  for (const id of skillIds) {
    const skill = deps.store.skills.get(id);
    if (!skill) continue;
    for (const v of deps.store.skills.versions(id)) {
      if (v.createdAt < sinceIso || v.source === 'import' || v.source === 'improvement') continue;
      marks.push({ at: v.createdAt, kind: 'skill', label: `${skill.title}: version ${v.n}` });
    }
  }
  // Earned permissions taken back (step 4); a kept one is already a kept improvement above.
  for (const g of deps.store.grants.listByBot(botId)) {
    if (g.revokedAt && g.revokedAt >= sinceIso) marks.push({ at: g.revokedAt, kind: 'improvement', label: `Asks again: ${clip(g.label)}` });
  }
  return marks.sort((a, b) => a.at.localeCompare(b.at));
}
