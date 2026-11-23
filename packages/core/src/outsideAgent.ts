/**
 * Outside agents: other people's agent programs (Claude Code, Codex, Hermes,
 * Gemini CLI, ...) running inside Lobstack under its rules.
 *
 * An outside agent is picked the way a model is, in the agent's existing
 * model picker, so it needs no screen of its own. Its "model id" carries the
 * engine that serves it: `acp:<agentId>` means "the Agent Client Protocol
 * engine, running that agent". Everything else is a model of the engine the
 * daemon runs (the Gateway, your own key, Copilot), exactly as before.
 *
 * These helpers are the one place that spelling is decided, so the router in
 * the runtime package, the model-routing rules here and the daemon all agree.
 */

/** The prefix an outside agent's model id starts with. */
export const OUTSIDE_AGENT_PREFIX = 'acp:';

/** True when this model id names an outside agent rather than a model. */
export function isOutsideAgentModel(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(OUTSIDE_AGENT_PREFIX) && id.length > OUTSIDE_AGENT_PREFIX.length;
}

/** The outside agent's own id (`claude-code` for `acp:claude-code`), or null for an ordinary model. */
export function outsideAgentId(model: string | null | undefined): string | null {
  return isOutsideAgentModel(model) ? model!.slice(OUTSIDE_AGENT_PREFIX.length) : null;
}

/** The model id an outside agent is picked by. */
export function outsideAgentModel(agentId: string): string {
  return `${OUTSIDE_AGENT_PREFIX}${agentId}`;
}

/**
 * Which engine serves this model, as a key: the model id itself for an
 * outside agent (two outside agents are two engines), `default` for anything
 * the daemon's own engine serves. A live session opened under one key must
 * not serve a turn under another.
 */
export function engineRouteKey(model: string | null | undefined): string {
  return isOutsideAgentModel(model) ? model! : 'default';
}
