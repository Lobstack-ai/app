import { actionClass } from './autonomy.js';
import type { ApprovalKind } from './domain.js';

/*
 * WHAT ON THIS COMPUTER AN AGENT CAN USE (LobstackOS, Agents › Access).
 *
 * Seven places, one level each, set by the person on the agent's page. It is
 * a ceiling and nothing else: a level never makes a call go ahead that the
 * approval gate would ask about, it only refuses calls the person took away.
 * Read in two places, as `toolsOff` is: the run is not given the tools it may
 * not use, and the gate refuses the call for an engine that was given them
 * anyway.
 *
 *   mail      LobstackOS Mail, the person's own accounts. Off until given.
 *   calendar  LobstackOS Calendar. Off until given.
 *   files     files on this computer and the agent's own working folder.
 *   web       its browser. `read` opens pages; `save` may also ask to click.
 *   money     paying from its own wallet, which always follows its limits.
 *   send      sending in the person's name, through any app. Always asks.
 *   code      the repository it works in: `read` looks, `ask` may change it.
 */

export const ACCESS_PLACES = ['mail', 'calendar', 'files', 'web', 'money', 'send', 'code'] as const;
export type AccessPlace = (typeof ACCESS_PLACES)[number];
export type AccessLevel = 'none' | 'read' | 'save' | 'ask';
export type AgentAccess = Record<AccessPlace, AccessLevel>;

export const ACCESS_CHOICES: Record<AccessPlace, readonly AccessLevel[]> = {
  mail: ['none', 'read', 'save'],
  calendar: ['none', 'read', 'save'],
  files: ['none', 'read', 'save'],
  web: ['none', 'read', 'save'],
  money: ['none', 'ask'],
  send: ['none', 'ask'],
  code: ['none', 'read', 'ask'],
};

/** What every agent had before this existed, so nothing changes under anybody. */
export const DEFAULT_ACCESS: Readonly<AgentAccess> = { mail: 'none', calendar: 'none', files: 'save', web: 'save', money: 'ask', send: 'ask', code: 'ask' };
export const NO_ACCESS: Readonly<AgentAccess> = { mail: 'none', calendar: 'none', files: 'none', web: 'none', money: 'none', send: 'none', code: 'none' };

/** From the wire or the database: known places and levels only, the rest as they were. */
export function cleanAccess(raw: unknown, from: Readonly<AgentAccess> = DEFAULT_ACCESS): AgentAccess {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...from };
  for (const place of ACCESS_PLACES) {
    const v = r[place];
    if (typeof v === 'string' && (ACCESS_CHOICES[place] as readonly string[]).includes(v)) out[place] = v as AccessLevel;
  }
  return out;
}

/** The harness's own tools that belong to one place, and whether they change something there. */
const TOOL_PLACE: Record<string, readonly [AccessPlace, 'look' | 'change']> = {
  read_my_mail: ['mail', 'look'],
  read_my_email: ['mail', 'look'],
  save_mail_draft: ['mail', 'change'],
  move_my_mail: ['mail', 'change'],
  read_my_calendar: ['calendar', 'look'],
  save_calendar_event: ['calendar', 'change'],
  read_local_file: ['files', 'look'],
  list_local_folder: ['files', 'look'],
  save_local_file: ['files', 'change'],
  shell: ['code', 'change'],
};

const PLACE_NAME: Record<AccessPlace, string> = { mail: 'your Mail', calendar: 'your Calendar', files: 'files on this computer', web: 'the web', money: 'money', send: 'sending as you', code: 'code' };

const short = (level: AccessLevel, need: 'look' | 'change'): boolean => level === 'none' || (need === 'change' && level === 'read');

/** Whether a tool of ours may be given to a run at all. */
export function toolAllowed(access: Readonly<AgentAccess>, tool: string): boolean {
  const at = TOOL_PLACE[tool];
  return !at || !short(access[at[0]], at[1]);
}

export interface AccessAsk {
  kind: ApprovalKind;
  server?: string | null;
  target: string;
  args?: unknown;
  readOnly?: boolean;
}

/** Which place this call is in, and whether it only looks. Null: none of the seven. */
export function accessPlaceOf(ask: AccessAsk, inRepo: boolean): readonly [AccessPlace, 'look' | 'change'] | null {
  const server = ask.server ?? null;
  if (ask.kind === 'payment') return ['money', 'change'];
  if (server === 'browser' || ask.kind === 'url' || ask.kind === 'login') return ['web', ask.readOnly || ask.kind === 'url' ? 'look' : 'change'];
  if (ask.kind === 'shell') return ['code', 'change'];
  if (ask.kind === 'files') return ['files', ask.target.startsWith('save:') ? 'change' : 'look'];
  if (ask.kind === 'read') return [inRepo ? 'code' : 'files', 'look'];
  if (ask.kind === 'write') return [inRepo ? 'code' : 'files', 'change'];
  const own = TOOL_PLACE[ask.target.replace(/^(harness|local)[./]/, '')];
  if (own && (server === null || server === 'harness' || server === 'local')) return own;
  if (ask.kind === 'mcp' && !ask.readOnly && actionClass({ kind: ask.kind, server, target: ask.target, args: ask.args, money: false }) === 'message_send') return ['send', 'change'];
  return null;
}

/** Why the person's choice refuses this call, in words for the agent, or null when it doesn't. */
export function accessRefusal(access: Readonly<AgentAccess> | null | undefined, ask: AccessAsk, inRepo: boolean): string | null {
  if (!access) return null;
  const at = accessPlaceOf(ask, inRepo);
  if (!at || !short(access[at[0]], at[1])) return null;
  const [place] = at;
  return access[place] === 'read'
    ? `The person lets this agent look at ${PLACE_NAME[place]}, not change anything there. Do not try another way. If it is needed, say so and ask them to change it on this agent's page.`
    : `The person has not given this agent access to ${PLACE_NAME[place]}. Do not try another way. If it is needed, say so and ask them to change it on this agent's page.`;
}

/** The same, for the person: whose setting it is, not what the agent should do about it. Null when their setting isn't what refused it. */
export function accessRefusedLine(name: string, access: Readonly<AgentAccess> | null | undefined, ask: AccessAsk, inRepo: boolean): string | null {
  if (!access) return null;
  const at = accessPlaceOf(ask, inRepo);
  if (!at || !short(access[at[0]], at[1])) return null;
  const [place] = at;
  return access[place] === 'read' ? `${name} may only look at ${PLACE_NAME[place]}, so it changed nothing` : `${name} has no access to ${PLACE_NAME[place]}, so it did nothing there`;
}

/** One line for the agent's instructions, so it says what it can't reach instead of trying. */
export function accessNote(access: Readonly<AgentAccess> | null | undefined): string {
  if (!access) return '';
  const none = ACCESS_PLACES.filter((x) => access[x] === 'none').map((x) => PLACE_NAME[x]);
  const look = ACCESS_PLACES.filter((x) => access[x] === 'read').map((x) => PLACE_NAME[x]);
  return [none.length > 0 ? `You have no access to: ${none.join(', ')}.` : '', look.length > 0 ? `You can look at, but not change: ${look.join(', ')}.` : ''].filter(Boolean).join(' ');
}
