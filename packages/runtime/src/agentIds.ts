/**
 * Which agent, and which team, a Lobstack Gateway call is made for.
 *
 * Every model call the Lobstack engine makes carries the agent's id as
 * `x-lobstack-agent`, and -- when the agent is answering in a channel set up as
 * a team -- the channel's id as `x-lobstack-team`, so lobstack.ai's Console can
 * show what each agent and each team ran on Lobstack.
 *
 * WHAT GOES, AND WHAT DOES NOT
 *
 * Two random ids made on this computer (`bot_…`, `ch_…`; core ids.ts). Never
 * a name, a role or a prompt: names stay here, and the Console calls the
 * agents it sees "Agent 1", "Agent 2". Only on a request already going to the
 * Gateway, with the key it was already using. The other engines (an outside
 * agent, a key of your own) run on the person's own plan, never reach the
 * Gateway, and never read these.
 *
 * THE CONTRACT (lobstack.ai src/lib/gateway/runtime-agent.ts): each id is the
 * run id's shape, 1-128 of `[A-Za-z0-9._:-]` starting with a letter or digit,
 * and a team id needs an agent id on the same call. The Gateway answers
 * anything else with a 400, so an id that does not fit is never sent: a call
 * must never fail over its own bookkeeping.
 */

import { cleanRunId } from './runFinish.js';

export const AGENT_HEADER = 'x-lobstack-agent';
export const TEAM_HEADER = 'x-lobstack-team';

/** The headers to add to one Gateway call, or nothing. */
export function agentIdHeaders(agentId: string | null | undefined, teamId: string | null | undefined): Record<string, string> {
  const agent = cleanRunId(agentId);
  if (!agent) return {};
  const team = cleanRunId(teamId);
  return team ? { [AGENT_HEADER]: agent, [TEAM_HEADER]: team } : { [AGENT_HEADER]: agent };
}
