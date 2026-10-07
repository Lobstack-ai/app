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
import { TOOL_FAMILIES } from '@harness/core';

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
