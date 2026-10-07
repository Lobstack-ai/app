/**
 * "You have that tool now": the note a run gets when this conversation still
 * says it did not.
 *
 * WHY (Brandon, 2026-10-07). The Prospecting bot's thread began as a delegated
 * job whose planning run had five lookup tools. Two calls to `add_rows` there
 * came back "No tool named add_rows is available", and the bot said "I don't
 * have access to the add_rows tool". The planning session was fixed on 10-02
 * (jobs.test.ts), so later runs in the thread had every tool again -- but the
 * transcript the engine resumes still held those two refusals and the bot's own
 * "I don't have access". It believed them over its tool list, never tried
 * again, and five days later asked Brandon to add the rows himself.
 *
 * A system prompt that lists the tools is not enough against the bot's own
 * earlier words. So each run looks at this thread's record: a harness tool a
 * call here was refused as missing, that this session HAS, and that has not
 * worked here since, is named in a short note on this run's turn. Once the tool
 * succeeds in the thread the note stops, by the same rule.
 *
 * Engine-agnostic on purpose: it reads the tool_call rows the daemon writes for
 * every engine, not any one engine's transcript.
 */

/** What an engine answers when a tool is not in the session, then and now (runtime/src/wire.ts). */
const MISSING = /^"?No tool named\b/;

/** The prefixes a model guesses for the harness's own tools (`resolveToolName` in the runtime). */
const LOCAL_PREFIX = /^(?:functions[._]|(?:local|harness|lobstack)(?:__|[_./:]))/i;

export interface PastCall {
  tool: string;
  ok: boolean | null;
  resultJson: string | null;
  createdAt: string;
}

/** The tools refused as missing here, that this session has, and that have not worked here since. */
export function toolsBack(calls: readonly PastCall[], have: readonly string[]): string[] {
  const offered = new Set(have);
  const sorted = [...calls].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const back = new Map<string, string>(); // tool -> when it was last refused
  for (const c of sorted) {
    const name = c.tool.replace(LOCAL_PREFIX, '');
    if (!offered.has(name)) continue;
    if (c.ok === true) back.delete(name);
    else if (c.ok === false && MISSING.test(c.resultJson ?? '')) back.set(name, c.createdAt);
  }
  return [...back.keys()].sort();
}

/** The note itself, or null when there is nothing to say. */
export function toolsBackNote(tools: readonly string[]): string | null {
  if (tools.length === 0) return null;
  const list = tools.join(', ');
  const one = tools.length === 1;
  return (
    `[Lobstack] Earlier in this conversation ${list} ${one ? 'was' : 'were'} refused as not available: that ` +
    `was an earlier run with fewer tools. This run has ${one ? 'it' : 'them'}. Use ${one ? 'it' : 'them'} ` +
    `now -- do not tell the person you lack access, and do not ask them to do it for you.`
  );
}
