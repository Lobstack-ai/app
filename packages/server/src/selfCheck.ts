/**
 * A bot that says it cannot, when it can: caught before the person reads it.
 *
 * WHY (Brandon, 2026-10-07: "agents/bots aren't being dumb not knowing they
 * have tool access"). The Prospecting bot ended a run with "I still don't have
 * access to add them to the Leads table … Could you add these?" while that run
 * had add_rows and upsert_rows. toolsBack.ts removes the cause we found (old
 * refusals in the transcript), but a model can talk itself into "no access" for
 * other reasons too, and the reply is the failure the person sees.
 *
 * So after a run's reply, the daemon checks it: a claim of no access, about a
 * kind of work this run HAS tools for, gets one more turn in the same run --
 * "you do have these; do it" -- and the corrected reply replaces the first.
 * Once per run, so a bot that is right (a table not shared with it, a refusal
 * from the tool itself) says so again and the run ends.
 *
 * Deliberately narrow: it needs both a no-access phrase and a match to a
 * family of tools present, by tool name or by what the family is about. "I'm
 * not connected to your Zapier" names no tool here and passes untouched.
 */
import { TOOL_FAMILIES, type CapabilityState } from '@harness/core';

/** "I don't have access", "no access to the add_rows tool", "not available in this session", … */
const NO_ACCESS = new RegExp(
  [
    String.raw`\b(?:don['’]t|do not|doesn['’]t|does not|can['’]t|cannot|no longer)\s+(?:have|get|seem to have)\s+(?:the\s+)?(?:tool\s+|write\s+)?(?:access|permission|the ability)`,
    String.raw`\bno (?:tool |write )?access\b`,
    String.raw`\b(?:isn['’]t|is not|aren['’]t|are not|not)\s+available\s+(?:to me|in this session|here)\b`,
    String.raw`\bI (?:lack|am missing|['’]m missing)\b`,
    String.raw`\bdon['’]t have (?:a|the|any) (?:tool|way) to\b`,
  ].join('|'),
  'i',
);

/** What a family is about, in the words a bot uses when it says it cannot. */
const ABOUT: Record<string, RegExp> = {
  tables: /\b(?:tables?|rows?|leads|spreadsheet|sheet|list)\b/i,
  files: /\b(?:files?|documents?)\b/i,
  conversations: /\b(?:channels?|teammates?|post (?:it|this) (?:in|to))\b/i,
  automations: /\b(?:routines?|triggers?|schedules?)\b/i,
  skills: /\bskills?\b/i,
  memory: /\b(?:memory|remember|history)\b/i,
  delivery: /\b(?:post|attach|deliver)\b.*\b(?:file|document|slides|spreadsheet|design)\b/i,
};

/**
 * The tools this run has that a no-access claim in `reply` is about; empty
 * when there is no such claim, or it is about nothing this run has.
 */
export function wronglyClaimedMissing(reply: string, have: readonly string[]): string[] {
  if (!NO_ACCESS.test(reply)) return [];
  const present = new Set(have);
  const named = have.filter((t) => new RegExp(String.raw`\b${t.replace(/[^a-z0-9_]/gi, '')}\b`).test(reply));
  if (named.length) return named;
  const out: string[] = [];
  for (const f of TOOL_FAMILIES) {
    const about = ABOUT[f.id];
    if (!about || !about.test(reply)) continue;
    out.push(...f.tools.filter((t) => present.has(t)));
  }
  return out;
}

/** The extra turn's text. */
export function selfCheckNote(tools: readonly string[]): string {
  return (
    `[Lobstack] Check your last reply: it says you do not have access, but this run has ${tools.join(', ')}. ` +
    `Use them now and finish what was asked, then reply again in full -- your new reply replaces the last one. ` +
    `If a tool itself refuses (a table not shared with you, for example), say exactly what it said and where the ` +
    `person changes it. Do not ask the person to do the work for you.`
  );
}

/* ------------------------------------------------------------------ */
/* The other two ways a reply is wrong about its own access (2026-10-11) */
/* ------------------------------------------------------------------ */

/**
 * A claim that the command line, git or the repository is blocked or out of
 * reach: "Terminal access (currently blocked)", "I would need terminal access",
 * "I can't run commands", "I don't have git".
 */
const CODE_BLOCKED = new RegExp(
  [
    String.raw`\b(?:terminal|shell|command[- ]line|cli)\s+access\b[^.\n]{0,30}\b(?:blocked|not available|unavailable|disabled)\b`,
    String.raw`\b(?:the\s+)?(?:terminal|shell|command[- ]line)\s+(?:is|was)\s+(?:currently\s+)?(?:blocked|not available|unavailable|disabled)\b`,
    String.raw`\bI (?:would|'d) need\b[^.\n]{0,30}\b(?:terminal|shell|command[- ]line|cli) access\b`,
    String.raw`\b(?:can['’]t|cannot|unable to)\s+(?:run|execute)\s+(?:any\s+)?commands\b`,
    String.raw`\b(?:don['’]t|do not)\s+have\s+(?:a\s+terminal|(?:terminal|shell|command[- ]line) access)\b`,
  ].join('|'),
  'i',
);

/**
 * A claim of an access it may not have: "I can use the terminal", "Let me open
 * a terminal", "I have computer access", "I'll clone the repository". Screen
 * claims need a screen noun: "let me click" is what a bot says about its own
 * browser, which it has.
 */
const CLAIMS_TERMINAL =
  /\b(?:I (?:can|will|'ll) (?:use|open) (?:the |a )?terminal|let me (?:open|use) (?:a |the )?terminal|I have (?:a )?terminal|I (?:can|will|'ll) clone|let me clone)\b/i;
const CLAIMS_SCREEN =
  /\b(?:I have (?:computer|desktop|screen) (?:access|control)|I can (?:see|control|use) your (?:screen|computer|desktop)|let me (?:use|control) your (?:screen|computer|desktop)|(?:take|taking) a screenshot of your (?:screen|desktop))\b/i;

/** What the run already went through, so an honest account of it is not "corrected". */
export interface RunFacts {
  /** The person denied a shell command, or one failed, in this run. */
  shellRefused?: boolean;
  /** request_repo_binding was already put to the person in this run. */
  askedForRepo?: boolean;
}

export interface SelfCheck {
  kind: 'claimed-missing' | 'claimed-blocked' | 'claimed-access';
  text: string;
}

/**
 * The one corrective turn a reply gets, or null. The order is the order of
 * harm: an access claimed that the run does not have leads to acting on it;
 * a blocker that is not there leaves work undone; "no access" to tools it has
 * is the 0.11.7 check, unchanged.
 */
export function selfCheckFor(reply: string, have: readonly string[], cap: CapabilityState | null, facts: RunFacts = {}): SelfCheck | null {
  if (!reply.trim()) return null;
  const shell = have.includes('shell');
  const screen = cap?.desktop === 'on' || have.includes('computer_click');

  if (!shell && !facts.askedForRepo && CLAIMS_TERMINAL.test(reply)) {
    return {
      kind: 'claimed-access',
      text:
        '[Lobstack] Check your last reply: it says you can use a terminal or clone, but this run has no shell -- no ' +
        'repository is bound to you, and the Terminal panel is the person’s, not yours. ' +
        (have.includes('request_repo_binding')
          ? 'The one fix is request_repo_binding: call it with the repository now.'
          : 'Say that plainly in one sentence.') +
        ' Then reply again in full; your new reply replaces the last one. No options menu.',
    };
  }
  if (!screen && CLAIMS_SCREEN.test(reply)) {
    return {
      kind: 'claimed-access',
      text:
        '[Lobstack] Check your last reply: it says you can see or control the person’s screen, but this run cannot. ' +
        'Do the work with the tools you have; desktop control is a last resort the person must say yes to ' +
        '(request_computer_control), never for code, files, the web or a connected service. Reply again in full; ' +
        'your new reply replaces the last one.',
    };
  }
  if (shell && !facts.shellRefused && CODE_BLOCKED.test(reply)) {
    const where = cap?.repo.kind === 'ready' ? ` in your working copy of ${cap.repo.name} (${cap.repo.path})` : '';
    return {
      kind: 'claimed-blocked',
      text:
        `[Lobstack] Check your last reply: it says the command line or git is blocked, but this run has shell${where}. ` +
        'Use it now and finish what was asked, then reply again in full -- your new reply replaces the last one. If a ' +
        'command itself is refused, say exactly what it said.',
    };
  }
  const wrong = wronglyClaimedMissing(reply, have);
  if (wrong.length > 0) return { kind: 'claimed-missing', text: selfCheckNote(wrong.slice(0, 8)) };
  return null;
}

/** The turn that carries a run on after a setup card's yes changed its tools. */
export function continueNote(cap: CapabilityState, gained: readonly string[] = []): string {
  const got: string[] = [];
  /* Apps and skills a card gave (request_connector, attach_skill), by name. */
  if (gained.length) got.push([...new Set(gained)].join(', '));
  if (cap.repo.kind === 'ready') got.push(`a working copy of ${cap.repo.name} with shell and file tools`);
  if (cap.desktop === 'on') got.push(`desktop control inside ${(cap.desktopApps ?? []).join(', ') || 'the allowed apps'}`);
  if (cap.connectors.some((c) => c.writes)) got.push('write access through ' + cap.connectors.filter((c) => c.writes).map((c) => c.label).join(', '));
  return (
    `[Lobstack] The person said yes. This run now has ${got.length ? got.join('; ') : 'the access you asked for'} -- see ` +
    '"What you can do here". Carry on with what was asked and finish it, then reply in full; your new reply replaces ' +
    'the last one.'
  );
}
