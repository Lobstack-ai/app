/**
 * What a bot can do in THIS run, said to it plainly, so it never guesses.
 *
 * WHY (Brandon, 2026-10-11: "Agents should not hallucinate nor be ignorant...
 * github is connected. everything is done... its just not working.")
 *
 * Product Engineer was asked to work on the Lobstack repo. It had the GitHub
 * connector (read-only) and no repository bound, so no `shell`. It did not
 * know any of that. It said "You're right!", decided "I have computer access
 * which means I can use the terminal!", drove the person's screen into the
 * Windows taskbar, and then offered a menu of vague options. Every one of those
 * steps was a guess about its own access.
 *
 * So the run tells the bot the truth about itself, generated from the tools it
 * was actually given and the reason for anything missing, and each gap names
 * the one tool that fixes it. Pure: a function of state, tested on fixtures.
 */

/** The bound repository, as this run sees it. */
export type RepoCapability =
  | { kind: 'none' }
  | { kind: 'ready'; name: string; path: string; branch: string }
  | { kind: 'cloning'; name: string }
  /** Bound and copied, but this run has no shell for it (a limited run, or the working copy would not open). */
  | { kind: 'unavailable'; name: string; reason: string }
  | { kind: 'failed'; name: string; error: string; gitMissing: boolean };

export interface ConnectorCapability {
  /** As the person named it, e.g. "GitHub". */
  label: string;
  kind: string;
  /** null: the connector has no read-only/write switch. */
  writes: boolean | null;
}

export interface CapabilityState {
  repo: RepoCapability;
  connectors: readonly ConnectorCapability[];
  /**
   * off: not on this computer, Labs off, or stopped.
   * ask: available, but only after the person says yes (request_computer_control).
   * on: the person said yes in this run, or their message asked for it.
   */
  desktop: 'off' | 'ask' | 'on';
  /** The apps desktop control may touch in this run, when `on`. */
  desktopApps?: readonly string[];
  /** Nobody is watching: no setup card can be answered. */
  unattended: boolean;
  /** The local tools this run was given, by name. */
  tools: readonly string[];
  /** The saved keys this agent may use (credentials.ts), by name. Never a value. */
  keys?: readonly string[];
}

/** The tools that fix a gap. */
export const SETUP_REQUEST_TOOLS = ['request_repo_binding', 'request_connector_writes', 'request_connector', 'request_computer_control'] as const;

/**
 * "## What you can do here". Short on purpose -- one line per fact, each gap
 * with its fix -- and regenerated every run, because a run can be granted a
 * repository or a yes halfway through.
 */
export function capabilitySummary(s: CapabilityState): string {
  const has = (t: string): boolean => s.tools.includes(t);
  const lines: string[] = [];

  const r = s.repo;
  if (r.kind === 'ready' && has('shell')) {
    lines.push(`- Repository: ${r.name} is bound. Your working copy is ${r.path} (branch ${r.branch}); run commands there with shell, edit with your file tools. Only for messages about that code.`);
  } else if (r.kind === 'unavailable') {
    lines.push(`- Repository: ${r.name} is bound, but you have no shell for it in this run (${r.reason}). Say so plainly.`);
  } else if (r.kind === 'cloning') {
    lines.push(`- Repository: ${r.name} is still being copied, so you have no shell yet. Say so; do not try another way.`);
  } else if (r.kind === 'failed' && r.gitMissing) {
    lines.push(`- Repository: ${r.name} could not be copied because Git isn't installed on this computer. Tell the person to install Git, then restart Lobstack.`);
  } else if (r.kind === 'failed') {
    lines.push(`- Repository: ${r.name} could not be copied (${oneLine(r.error)}).${has('request_repo_binding') ? ' To try again, call request_repo_binding.' : ''}`);
  } else if (has('request_repo_binding')) {
    lines.push('- Repository: none is bound, so you have no command line. To work on code, call request_repo_binding with the repo (owner/name or URL).');
  } else {
    lines.push('- Repository: none is bound, so you have no command line in this run.');
  }

  const keys = s.keys ?? [];
  if (keys.length) {
    lines.push(
      `- Saved keys: ${keys.map((k) => `$${k}`).join(', ')} ${keys.length === 1 ? 'is' : 'are'} in the environment of your shell commands and local connectors. Write the name; never print a value.` +
        (has('request_secret') ? ' For another, call request_secret.' : ''),
    );
  } else if (has('request_secret')) {
    lines.push('- Saved keys: none yet. When a job needs an API key or token, write one short line and call request_secret.');
  }
  if (has('fill_payment')) {
    lines.push('- Paying: fill_payment fills a saved card or bank account on the checkout page; every fill asks the person, and you press Pay yourself afterwards.');
  }

  for (const c of s.connectors) {
    if (c.writes === false) {
      lines.push(
        `- ${c.label} connector: read-only.${has('request_connector_writes') ? ` To create or change things through it, call request_connector_writes.` : ''}`,
      );
    } else if (c.writes === true) {
      lines.push(`- ${c.label} connector: can read and make changes; each change asks the person.`);
    }
  }

  if (has('request_connector')) {
    lines.push(
      '- Apps and skills: an app you do not have (list_connectors shows yours) is one card away -- call request_connector. ' +
        'A written procedure for the job may be in the library -- list_skills with search, then attach_skill. Your run carries on after a yes.',
    );
  }

  if (s.desktop === 'on') {
    const apps = s.desktopApps?.length ? s.desktopApps.join(', ') : 'the apps the person allowed';
    lines.push(`- Desktop control: on for this run, only inside ${apps}. Only for what no other tool can do.`);
  } else if (s.desktop === 'ask' && has('request_computer_control')) {
    lines.push(
      "- Desktop control: you cannot see or use the person's screen unless they say yes to request_computer_control. Never use it for code, git, files, the web or a connected service.",
    );
  } else {
    lines.push("- You cannot see or use the person's screen.");
  }
  lines.push('- The Terminal panel belongs to the person; you cannot type in it.');

  return (
    `## What you can do here\n\n${lines.join('\n')}\n\n` +
    'Never claim an access, a tool or a blocker this list does not show. When something is missing, say the one fix in a ' +
    'sentence and call its request tool; do not offer a menu of options.' +
    (s.unattended ? ' Nobody is watching this run, so no request can be answered: say what is missing and stop.' : '')
  );
}

function oneLine(text: string): string {
  const first = text.split('\n').find((l) => l.trim())?.trim() ?? 'no reason recorded';
  return first.length > 160 ? `${first.slice(0, 160)}…` : first;
}

/* ------------------------------------------------------------------ */
/* Desktop control: the last resort                                     */
/* ------------------------------------------------------------------ */

/**
 * The person's own message asks the bot to use their computer or screen. Then
 * desktop control is offered without a separate yes, because that message is
 * the yes (each action still asks).
 */
export function asksForScreen(text: string): boolean {
  /* "don't use my computer" is not a yes. */
  const NEG = String.raw`\b(?:don['’]?t|do not|never|no|not|without|stop)\b(?:\W+\w+){0,3}\W+`;
  const negated = (re: RegExp): boolean => new RegExp(NEG + `(?:${re.source})`, 'i').test(text);
  const asks = [
    /\b(?:use|control|take over|drive|operate|click (?:around )?(?:on|in))\s+(?:my|the|this)\s+(?:computer|screen|desktop|mouse|keyboard|pc|mac|laptop)\b/i,
    /\b(?:on|through|with)\s+my\s+(?:screen|desktop)\b/i,
    /\b(?:desktop|computer) control\b/i,
  ];
  return asks.some((re) => re.test(text) && !negated(re));
}


/**
 * Whether a stated goal is something a native tool does better than the
 * screen. Returns the native route in a sentence, or null when the screen is
 * a fair last resort.
 *
 * The run this was written for wanted "a terminal to clone the repository".
 * That is `request_repo_binding`, not a mouse.
 */
export function nativeRouteFor(goal: string, s: Pick<CapabilityState, 'repo' | 'connectors' | 'tools'>): string | null {
  const g = goal.toLowerCase();
  const has = (t: string): boolean => s.tools.includes(t);
  /* A named desktop app is what desktop control is for: "edit the document in Word" is not a file-tool job. */
  const inAnApp = /\b(?:in|from|with|using|inside)\s+(?:the\s+)?[A-Z][\w.-]*(?:\s+(?:app|desktop))?\b/.test(goal);
  const codeWords = /\b(?:git|clon(?:e|ing)|repos?|repositor(?:y|ies)|commits?|pull requests?|terminals?|command[- ]line|shell|powershell|cmd|npm|pnpm|compile|source code|codebase|code)\b/;
  const buildWords = /\b(?:run (?:the )?tests?|build the (?:app|project))\b/;
  if (codeWords.test(g) || (!inAnApp && buildWords.test(g))) {
    if (s.repo.kind === 'ready' && has('shell')) return 'Use shell in your working copy for that; desktop control is not for code or commands.';
    return 'Code, git and commands go through a bound repository: call request_repo_binding instead.';
  }
  if (/\b(?:in|from) (?:the )?(?:repo(?:sitory)?|working copy)\b/.test(g) && s.repo.kind === 'ready') {
    return 'Use your file tools in the working copy for files; desktop control is not for that.';
  }
  if (!inAnApp && /\b(?:browse|website|web ?site|web page|webpage|google|look up online|url|https?:)\b/.test(g)) {
    return 'Use your own browser (web_search, web_fetch, browser tools) for the web; desktop control is not for that.';
  }
  for (const c of s.connectors) {
    const name = c.label.toLowerCase();
    if (name && g.includes(name)) return `Use the ${c.label} connector for that${c.writes === false ? ' (call request_connector_writes if it must change something)' : ''}.`;
  }
  if (/\b(?:github|gitlab|slack|notion|linear|gmail)\b/.test(g)) {
    return 'That is a connected service: use its connector, not the screen.';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Style: no filler, no false agreement                                */
/* ------------------------------------------------------------------ */

/** Openers a reply must not start with (case-insensitive, after optional emoji). */
const FILLER_OPENERS = [
  /^you['’]re (?:absolutely |completely |totally )?right\b/i,
  /^great question\b/i,
  /^absolutely\b/i,
  /^i apologi[sz]e for the confusion\b/i,
  /^sorry for the confusion\b/i,
  /^good catch\b/i,
  /^certainly!/i,
];

/** The filler opener a reply starts with, or null. */
export function fillerOpener(reply: string): string | null {
  const first = reply.replace(/^[\s>#*_\p{Extended_Pictographic}️]+/u, '');
  for (const re of FILLER_OPENERS) {
    const m = re.exec(first);
    if (m) return m[0];
  }
  return null;
}

/** A markdown heading that starts with an emoji. */
export function hasEmojiHeading(reply: string): boolean {
  return /^#{1,6}\s*\p{Extended_Pictographic}/mu.test(reply);
}

/**
 * How many alternative fixes a blocked reply offers: "Option A … Option B",
 * or "I would need one of these:" followed by a list.
 */
export function suggestedFixCount(reply: string): number {
  const options = reply.match(/\bOption\s+(?:[A-Z]|\d+)\b/g)?.length ?? 0;
  if (options > 0) return options;
  if (/\b(?:one of these|any of these|a few options|several options|either of these)\b/i.test(reply)) {
    const items = reply.match(/^\s*(?:[-*]|\d+[.)])\s+/gm)?.length ?? 0;
    return Math.max(2, items);
  }
  return /\b(?:call|use)\s+request_\w+/.test(reply) || /\bto fix\b/i.test(reply) ? 1 : 0;
}
