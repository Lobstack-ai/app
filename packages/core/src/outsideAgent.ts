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

/*
 * THE OTHER DIRECTION: an agent running outside the app (Claude Code, Codex,
 * OpenClaw, Cursor in a terminal) that uses one Lobstack agent's tools and
 * connectors through Lobstack's MCP door (server outsideMcp.ts). Its runs are
 * served by an engine of their own that calls no model: the outside app is
 * the model. Never listed in a picker; a run asks for it by name.
 */

/** The prefix of the outside-app engine's model id. */
export const OUTSIDE_APP_PREFIX = 'outside-app:';

/** The model id a run started by the outside-app door is served under. */
export const OUTSIDE_APP_MODEL = `${OUTSIDE_APP_PREFIX}mcp`;

/** The environment variable the door's key is passed in (never on the command line, where `ps` shows it). */
export const OUTSIDE_APP_KEY_ENV = 'LOBSTACK_AGENT_KEY';

/** What Settings shows about an agent's door, and the key only once, when it is made. */
export interface OutsideAccessView {
  botId: string;
  /** A key is set and works. */
  on: boolean;
  /** The key's last four characters, to tell one from another. Never the key. */
  hint: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  /** The outside app that last came in, by the name it gave (MCP clientInfo). */
  lastClient: string | null;
  /** The door is open on this computer. False when it could not start. */
  available: boolean;
  /** The program to run and its arguments before `--agent`: the app's own Node and the door script. */
  command: string | null;
  script: string | null;
  /** Only in `outsideAccess.create`'s answer, once. */
  key?: string;
}

/*
 * What an outside agent costs, in the words every surface uses (Brandon,
 * 2026-11-27). Lobstack doesn't bill it -- the person's own account with the
 * agent's maker does -- so no tier and no "$0.00" is ever shown for one: zero
 * would read as free, and it isn't.
 */

/** The line under an outside agent in a model picker: "Runs on your own Anthropic account". */
export function ownAccountLine(vendor?: string | null): string {
  const v = vendor?.trim();
  return v ? `Runs on your own ${v} account` : 'Runs on your own account';
}

/** In a cost column, for an outside agent's usage that has no figure of its own. */
export const OWN_ACCOUNT_COST = 'Your own account';

/** The short hint for one that Lobstack installs the first time it is used. */
export const INSTALLS_ON_FIRST_USE = 'installs on first use';

/**
 * One yes a person gave an outside agent that is remembered, as Settings ›
 * Permissions › Outside agents lists it (`outsideAgents.consents.list`).
 * Display fields only: never the stored key, the content hash it carries, or
 * the signature.
 */
export interface OutsideAgentConsent {
  /** Opaque, stable while the yes is remembered; what `outsideAgents.consents.forget` takes. */
  id: string;
  /**
   * `settings`: it may start in this project with the project's own agent
   * settings, exactly as they were. `network`: it may run in this project
   * although the project limits which sites its commands reach.
   */
  kind: 'settings' | 'network';
  /** The agent's name from the catalogue ("Claude Code"), or its id for one no longer listed. */
  agentName: string;
  /** The repository's name, or "<agent>’s folder" for an agent with no repository. */
  place: string;
  /** When the yes was given (ISO), or null when it can't be read. */
  at: string | null;
}

/** The sentence a remembered yes is listed with: "Claude Code may start in my-repo with its project settings". */
export function consentSentence(c: Pick<OutsideAgentConsent, 'kind' | 'agentName' | 'place'>): { before: string; place: string; after: string } {
  return c.kind === 'settings'
    ? { before: `${c.agentName} may start in `, place: c.place, after: ' with its project settings' }
    : { before: `${c.agentName} may run in `, place: c.place, after: ' outside your allowed sites' };
}
