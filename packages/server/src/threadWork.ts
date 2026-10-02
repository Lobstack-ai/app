import { widenAllowlist, type Id } from '@harness/core';
import type { Store } from '@harness/store';

/**
 * What a thread actually did, read back off the tool calls it made.
 *
 * Both distillers -- `distilRoutine` and `distilSkill` -- answer the same
 * question about a thread that already worked: which tools was it allowed, and
 * what did it do with them. That question was answered twice, and only half of
 * it was ever asked.
 *
 * WHAT WAS WRONG, AND WHY IT MATTERED MORE THAN IT LOOKED. Both distillers read
 * `step.summary`, which is the string `orchestrator.ts` builds as
 * `${server}/${tool}` and nothing else. So a thread where a bot opened a repo's
 * Actions page, found the failing job, read the log and filed an issue distilled
 * to:
 *
 *     When this ran before, the work was: browser/browser_navigate,
 *     browser/browser_find, browser/browser_read, github/create_issue.
 *
 * -- which names the verbs and loses every noun. A routine built from that has
 * to rediscover which page, which search, which repository, and a person
 * reading it cannot tell whether it captured the right thing. All of it was in
 * the database the whole time: `tool_call.args_json` holds the full arguments,
 * and `toolCalls.listByThread` already returns them in execution order.
 *
 * WHAT THIS IS NOT. It is not a replay script, and the distinction is load
 * bearing rather than a caveat. `browser_click` and `browser_type` take an
 * integer `ref` from the numbered list `browser_find` returns, and those numbers
 * are invalidated by navigation -- they are per page generation, tracked in a
 * WeakMap that does not outlive the session. The human-readable label the number
 * stood for is never persisted anywhere. So `{"ref": 3}` from last Tuesday
 * identifies nothing today, and writing it into an instruction would produce a
 * routine that looks precise and clicks whatever happens to be third. Those
 * fields are dropped, deliberately, and what comes out is prose for a bot to act
 * on with fresh eyes: the URL it should open, the text it searched for, the
 * command it ran.
 */

/**
 * The tools a thread is allowed to carry into a routine.
 *
 * Only calls that actually succeeded. A routine distilled from a thread where
 * the human *refused* a call must not hand that call back to a bot running
 * unattended at 6am -- which is exactly what an allowlist built from every
 * attempted tool would do.
 *
 * Plus the siblings of what it used (`widenAllowlist`, toolFamilies.ts): a
 * thread that read a table brings the row writes, and a thread that posted a
 * file brings add_part. Without that, a routine learned from a run that only
 * looked things up could never write down what it found. A sibling the thread
 * tried and did NOT get -- refused by the person, or failed -- is withheld, for
 * the same reason as above.
 */
export function grantedToolNames(store: Store, threadId: Id): string[] {
  const calls = store.toolCalls.listByThread(threadId).map((call) => ({ name: `${call.server}/${call.tool}`, ok: call.ok === true }));
  const names = calls.filter((c) => c.ok).map((c) => c.name);
  const notGot = calls.filter((c) => !c.ok && !names.includes(c.name)).map((c) => c.name);
  return widenAllowlist(names, notGot);
}

/**
 * Argument names that say nothing a later run can use.
 *
 * `ref`, `index` and `tabId` are handles into a page or a session that no longer
 * exists -- see the note above on why a stored `ref` is worse than no ref.
 * `why` and `timeoutSeconds` are the model's own commentary and plumbing: the
 * instruction already carries the human's intent, and a reason invented for one
 * run is not a fact about the work.
 */
const NOT_WORTH_KEEPING = new Set(['ref', 'index', 'tabId', 'tab_id', 'why', 'timeoutSeconds']);

/** Longest single argument value kept, in characters. */
const MAX_VALUE_CHARS = 140;

/**
 * How many distinct calls to show per tool.
 *
 * Three, for the reason `skill-hint.ts` already gives about counting unique
 * steps: "a loop that read forty files is one thing learned, not forty". The old
 * code got this for free by collapsing everything to a tool name; keeping
 * arguments means a forty-file loop would otherwise become forty lines in a
 * prompt billed on every turn.
 */
const MAX_EXAMPLES_PER_TOOL = 3;

/** Longest the whole rendered block may be, in characters. */
const MAX_WORK_CHARS = 2_000;

/**
 * One call, rendered as the nouns it acted on.
 *
 * Returns null when nothing survived -- a call whose only arguments were a
 * `ref`, or whose values were all redacted. The tool name is still worth
 * showing in that case, which is what the caller does with a null.
 */
function describeArgs(argsJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argsJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const parts: string[] = [];
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (NOT_WORTH_KEEPING.has(key)) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      continue;
    }
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    /*
     * `redactValue` in vault.ts replaces a vault secret, and any value under a
     * key matching /pass|secret|token|key|auth/, with this exact marker before
     * the row is written. Printing it back would put the word "[redacted]" into
     * an instruction as though it were a value to use.
     */
    if (text === '[redacted]') continue;
    const clipped = text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text;
    parts.push(clipped);
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The work a thread did, as lines a person can read and a bot can act on.
 *
 * Successful calls only, for the same reason `grantedToolNames` uses that
 * filter: a refused call is not something the thread proved, and repeating it as
 * "the work" would describe a run that did not happen.
 *
 * Grouped by tool and ordered by first use, so the shape of the work survives
 * without one chatty tool crowding out the rest.
 */
export function describeGrantedWork(store: Store, threadId: Id): string[] {
  const order: string[] = [];
  const seen = new Map<string, { examples: string[]; extra: number }>();

  for (const call of store.toolCalls.listByThread(threadId)) {
    if (call.ok !== true) continue;
    const name = `${call.server}/${call.tool}`;
    let entry = seen.get(name);
    if (!entry) {
      entry = { examples: [], extra: 0 };
      seen.set(name, entry);
      order.push(name);
    }

    const described = describeArgs(call.argsJson);
    if (described === null) continue;
    if (entry.examples.includes(described)) continue;
    if (entry.examples.length >= MAX_EXAMPLES_PER_TOOL) {
      entry.extra += 1;
      continue;
    }
    entry.examples.push(described);
  }

  const lines: string[] = [];
  let budget = MAX_WORK_CHARS;
  for (const name of order) {
    const entry = seen.get(name);
    if (!entry) continue;
    const tail = entry.extra > 0 ? ` (and ${entry.extra} more)` : '';
    const line =
      entry.examples.length > 0
        ? `${name} — ${entry.examples.join('; ')}${tail}`
        : /* Every argument was a page handle or a secret. The tool still ran, and
             saying so is more use than dropping it. */
          name;
    /*
     * Cut the list rather than the last line. A line truncated mid-URL reads as
     * a value to use and is not one; a list that stops and says it stopped is
     * honest about what is missing.
     */
    if (line.length + 1 > budget) {
      lines.push(`…and ${order.length - lines.length} more tool(s), not listed here`);
      break;
    }
    budget -= line.length + 1;
    lines.push(line);
  }

  return lines;
}
