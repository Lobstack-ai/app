/**
 * What a small model on this computer needs that a cloud model does not.
 *
 * The first real run of the local engine (a 9B model on an 8 GB card, through
 * llama.cpp) showed where small models lose: the app sent about 20,000 tokens
 * of instructions and ~80 tool definitions before the task, so nothing under
 * a 32k context could start, and a model that could do the work wrote some of
 * its tool calls as text instead of as calls. Everything here answers one of
 * those, and applies ONLY to a server on this computer -- the `local` engine,
 * or BYOK pointed at a loopback base URL (`leanEndpoint`). The Gateway and
 * every cloud vendor keep the full tool list and their own defaults.
 *
 *   tools      a subset per turn: the built-ins every agent leans on, the
 *              tools this conversation already used, and the families
 *              (core toolFamilies.ts) the turn's words point at, then the
 *              connectors the person gave the agent, capped by count and by
 *              size (`pickTools`). `find_tools` reaches the rest. Descriptions are cut to
 *              their first sentences (`compactWireTool`). A tool not offered
 *              is still the agent's: a call to it runs exactly as before.
 *   sampling   per model family, from the model's own card (`samplingFor`),
 *              and a reply limit, so a reply cannot run the context out.
 *   calls      a call the model wrote as text -- Qwen/Hermes `<tool_call>`
 *              tags, the Qwen3-Coder `<function=…>` form, Nemotron's
 *              `<TOOLCALL>`, a JSON code fence -- is read back as a call
 *              (`recoverTextToolCalls`). Arguments that cannot be read are
 *              kept as they were written, so ToolArgsGate answers the model
 *              with what was wrong instead of running the tool on `{}`.
 *
 * Pure functions; byok.ts decides when they apply.
 */

import { parseJsonLoose, type LocalToolSpec } from '@harness/core';

/* ------------------------------------------------------------------ */
/* Which endpoints                                                     */
/* ------------------------------------------------------------------ */

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** True for an http(s) URL whose host is this computer. */
export function isLoopbackUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Reply limit and sampling                                            */
/* ------------------------------------------------------------------ */

/**
 * The longest reply asked for. A local server otherwise generates until the
 * context is full; this leaves room for the prompt on a 16k context and is
 * still more than a chat turn or one `add_part` piece needs (thinking counts).
 */
export const LOCAL_MAX_TOKENS = 8192;

export interface Sampling {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  min_p?: number;
  presence_penalty?: number;
}

/**
 * Sampling for a model family, from its card. Unknown families get nothing,
 * so the server's own defaults (or the person's flags) stand.
 *
 *   Nemotron   NVIDIA's card: temperature 0.6, top_p 0.95 for tool calling.
 *   Qwen 3.x   Qwen's card, the thinking-mode "precise" set: 0.6 / 0.95,
 *              top_k 20, min_p 0, presence_penalty 0. Its general set adds a
 *              presence penalty of 1.5, which taxes the quotes and keys a
 *              JSON argument has to repeat; tool calls are the precise case.
 *   Astacor    Built on Qwen 3.8 and tested with Qwen's set.
 */
export function samplingFor(model: string): Sampling {
  const id = model.toLowerCase();
  if (id.includes('nemotron')) return { temperature: 0.6, top_p: 0.95 };
  if (/qwen-?3|astacor/.test(id)) return { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 };
  return {};
}

/* ------------------------------------------------------------------ */
/* The tool subset                                                     */
/* ------------------------------------------------------------------ */

/** About a third of what an agent with everything on is offered. */
export const LOCAL_TOOL_CAP = 30;

/**
 * And no more than this many characters of tool definitions (as sent, after
 * `compactWireTool`): about 3,700 tokens, which with the app's instructions
 * keeps a first request under 8,000 tokens, so a 16k context has room to work.
 */
export const LOCAL_TOOL_BUDGET_CHARS = 15_000;

/**
 * Offered every turn when the agent has them: asking the person, memory,
 * files on this computer, a command in its project, a document, and a look at
 * its tables: "email Alex" doesn't say that Alex's address is in one. The rest
 * of what an agent can do is offered when the turn is about it.
 */
export const ALWAYS_OFFERED = [
  'find_tools',
  'ask_human',
  'remember',
  'recall_memory',
  'read_local_file',
  'list_local_folder',
  'shell',
  'edit_file',
  'write_file',
  'post_document',
  'list_tables',
  'query_table',
];

export interface ToolCard {
  name: string;
  description: string;
  /** Characters its definition takes on the wire, for the budget. Absent counts as nothing. */
  size?: number;
  /** The agents this tool can reach, by name. Saying one's name in the turn offers the tool. */
  agents?: readonly string[];
  /** The connector it is on, when the person gave this agent one. Offered whenever there is room. */
  connector?: string;
}

/** The agents a tool can reach: the names its `bot` parameter takes (server localTools.ts). */
export function agentsOf(parameters: unknown): string[] {
  const bot = (parameters as { properties?: { bot?: { enum?: unknown } } } | null | undefined)?.properties?.bot?.enum;
  return Array.isArray(bot) ? bot.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : [];
}

const letterOrDigit = /[\p{L}\p{N}]/u;

/** The name as whole words in the text, ignoring case: "Ana" is in "ask Ana?", not in "banana". */
function mentions(text: string, name: string): boolean {
  const t = text.toLowerCase();
  const n = name.trim().toLowerCase();
  for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) {
    if (!letterOrDigit.test(t[i - 1] ?? '') && !letterOrDigit.test(t[i + n.length] ?? '')) return true;
  }
  return false;
}

/** A group of tools offered together: core toolFamilies.ts `ToolFamily`, as far as this needs it. */
export interface ToolGroup {
  title: string;
  tools: readonly string[];
  purpose: string;
}

/* Words that say nothing about which tool a turn needs. */
const STOP = new Set(
  (
    'the a an and or but to of in on at by for with from into onto as is are was were be been it its this that these those ' +
    'i me my we our you your he she they them their his her there here what which who whom when where why how all any each ' +
    'do does did done not no yes can could should would will shall may might must just only also then than so very too ' +
    'please now new make made get got use used using want need like one two three some more most other same own about ' +
    'tool tools call calls called return returns returned give given set if else up out off over again once instead ' +
    'person people agent agents work job thing things way time first last never always every'
  ).split(' '),
);

/* Verbs in tool names. A verb alone says little: "add" fits rows, columns and parts. */
const VERBS = new Set(
  (
    'list add get set update delete remove create read write save query describe request fill post run upsert search ' +
    'find attach detach forget recall remember edit ask send check plan close back reload change show open'
  ).split(' '),
);

/*
 * One thing said in different words. "Email Alex" must reach a tool called `mail_send`,
 * and "the shared file" one called `drive_read`: without it an agent looked everywhere
 * but the drive the person had connected, and said the file didn't exist.
 */
const SAME: Record<string, string> = {
  email: 'mail', inbox: 'mail', gmail: 'mail',
  drive: 'file', onedrive: 'file', dropbox: 'file', sharepoint: 'file',
};

function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  return w;
}

/** The words of a text that can say what it is about, lower-cased and roughly stemmed. */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    const word = stem(raw);
    out.push(SAME[word] ?? word);
  }
  return out;
}

/** The nouns of a tool's name: `add_rows` -> row, `browser__web_fetch` -> browser, web, fetch. */
const nounsOf = (name: string): string[] => terms(name.replace(/_+/g, ' ')).filter((w) => !VERBS.has(w));

/** A tool's first sentence: what it is. */
const firstSentence = (description: string): string => description.split(/\.\s/, 1)[0]!.slice(0, 200);

/**
 * The tools to offer this turn.
 *
 *  1. The built-ins in `ALWAYS_OFFERED` the agent has.
 *  2. Tools this conversation already called (`used`): a transcript that uses
 *     a tool keeps offering it, so the model can do the same again.
 *  3. The tools that reach an agent the turn names. "Hand this over to Ledger"
 *     has no word like "agent" or "teammate" in it, so nothing else here would
 *     offer them, and a local model answered in words instead of handing over.
 *  4. Whole groups (`groups`: core toolFamilies.ts, the same grouping
 *     "## Your tools" uses) that the turn's words (`texts`) are about, and any
 *     tool in no group (the browser's) that is. A connector's tools are a group
 *     too (`connectorGroups`). A group is
 *     offered whole, so the lookup comes with the change and a word the
 *     matching does not know ("move" for update_routine) loses nothing.
 *
 * How "about" is judged: each word of the turn is weighted by how few
 * candidates share it. A noun in a name -- the group's title or a tool's name,
 * `table` in `create_table` -- counts three times; a word of the group's
 * purpose or a tool's first sentence counts once. A candidate needs a noun in
 * a name, or two different nouns elsewhere, to count at all (one stray word,
 * "signed", must not bring in the logins), and is kept within a third of the
 * best match (half when no name matched).
 *
 *  5. With room left, the rest of the connectors the person gave this agent
 *     (`connector`). Being given one is a sign it is needed, whatever words the turn
 *     uses. Tools that still don't fit are reached with `find_tools`.
 *
 * Capped at `cap` tools and `budget` characters, filled in that priority; a
 * group goes in in its own order (lookups first), so a second group that does
 * not fit is cut short rather than pushing the request over. Nothing matching
 * leaves the first three and the last.
 */
export function pickTools(
  tools: readonly ToolCard[],
  texts: readonly string[],
  used: ReadonlySet<string>,
  groups: readonly ToolGroup[],
  limits: { cap?: number; budget?: number } = {},
): Set<string> {
  const cap = limits.cap ?? LOCAL_TOOL_CAP;
  const budget = limits.budget ?? LOCAL_TOOL_BUDGET_CHARS;
  const have = new Map(tools.map((t) => [t.name, t]));
  const chosen = new Set<string>();
  let spent = 0;
  let full = false;
  const add = (name: string): void => {
    const size = have.get(name)?.size ?? 0;
    if (full || chosen.has(name)) return;
    // The first tool that does not fit ends the list: what follows is less relevant, not smaller.
    if (chosen.size >= cap || spent + size > budget) {
      full = true;
      return;
    }
    chosen.add(name);
    spent += size;
  };
  for (const name of ALWAYS_OFFERED) if (have.has(name)) add(name);
  for (const t of tools) if (used.has(t.name)) add(t.name);
  for (const t of tools) if (t.agents?.some((a) => texts.some((x) => mentions(x, a)))) add(t.name);

  for (const name of rankTools(tools, texts, groups)) add(name);
  for (const t of tools) if (t.connector) add(t.name);
  return chosen;
}

/** A connector with more tools than this is several groups, not one. */
const CONNECTOR_GROUP_MAX = 12;

/**
 * A connector's tools as groups, so that "email Alex" brings the search with
 * the send, and one connector weighs as much as one built-in family. A big one
 * is split by the first word of its tools' names: `mail_send`, `mail_read`.
 */
function connectorGroups(tools: readonly ToolCard[]): string[][] {
  const by = (list: readonly ToolCard[], key: (t: ToolCard) => string): ToolCard[][] => {
    const out = new Map<string, ToolCard[]>();
    for (const t of list) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
    return [...out.values()];
  };
  const firstWord = (t: ToolCard): string => t.name.slice(t.name.indexOf('__') + 2).split(/[^A-Za-z0-9]/)[0]!.toLowerCase();
  return by(tools.filter((t) => t.connector), (t) => t.connector!)
    .flatMap((mine) => (mine.length > CONNECTOR_GROUP_MAX ? by(mine, firstWord) : [mine]))
    .map((group) => group.map((t) => t.name));
}

/** The tools these words are about, best first: see `pickTools` for how that is judged. */
export function rankTools(tools: readonly ToolCard[], texts: readonly string[], groups: readonly ToolGroup[]): string[] {
  const query = new Set(texts.flatMap(terms));
  if (query.size === 0) return [];
  const have = new Map(tools.map((t) => [t.name, t]));

  /* The candidates: each group the agent has some of, and each tool in no group. */
  const grouped = new Set<string>();
  const units: { members: string[]; names: Set<string>; words: Set<string>; connector?: boolean }[] = [];
  for (const g of groups) {
    const members = g.tools.filter((t) => have.has(t));
    if (members.length === 0) continue;
    members.forEach((m) => grouped.add(m));
    units.push({
      members,
      names: new Set([...terms(g.title), ...members.flatMap(nounsOf)].filter((w) => !VERBS.has(w))),
      words: new Set([...terms(g.purpose), ...members.flatMap((m) => terms(firstSentence(have.get(m)!.description)))]),
    });
  }
  for (const members of connectorGroups(tools)) {
    members.forEach((m) => grouped.add(m));
    units.push({ connector: true, members, names: new Set(members.flatMap(nounsOf)), words: new Set(members.flatMap((m) => terms(firstSentence(have.get(m)!.description)))) });
  }
  for (const t of tools) {
    if (!grouped.has(t.name)) units.push({ members: [t.name], names: new Set(nounsOf(t.name)), words: new Set(terms(firstSentence(t.description))) });
  }
  for (const u of units) for (const n of u.names) u.words.delete(n);

  const df = new Map<string, number>();
  for (const u of units) for (const w of new Set([...u.names, ...u.words])) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string): number => Math.log(1 + units.length / (df.get(w) ?? units.length));

  const scored = units
    .map((u) => {
      let score = 0;
      let hits = 0;
      let byName = false;
      for (const w of query) {
        if (u.names.has(w)) {
          score += 3 * idf(w);
          byName = true;
        } else if (u.words.has(w)) {
          score += idf(w);
          if (!VERBS.has(w)) hits += 1;
        }
      }
      return { members: u.members, score, byName, given: Boolean(u.connector) && byName, eligible: byName || hits >= 2 };
    })
    .filter((s) => s.eligible)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return [];

  const top = scored[0]!.score;
  const kept = scored.filter((s) => s.score >= top / (s.byName ? 3 : 2));
  /* A connector the person gave this agent, named in the turn, goes first: a long request
     picks up enough stray words ("post", "line") for built-in groups to crowd it out. */
  return [...kept.filter((s) => s.given), ...kept.filter((s) => !s.given)].flatMap((s) => s.members);
}

/** At most this many tools from one look. */
const FOUND_MAX = 12;

/** What `find_tools` finds for a need, best first: never one that is always offered. */
export function foundTools(tools: readonly ToolCard[], need: string, groups: readonly ToolGroup[]): string[] {
  return rankTools(tools.filter((t) => !ALWAYS_OFFERED.includes(t.name)), [need], groups).slice(0, FOUND_MAX);
}

/** The arguments of a `find_tools` call, as text; '' when they don't say. */
export function needOf(args: unknown): string {
  const need = (args as { need?: unknown } | null | undefined)?.need;
  return typeof need === 'string' ? need : '';
}

/**
 * The way to a tool that isn't offered. Without it a local model that needed
 * one had no way to say so: it told the person it couldn't, or that it had.
 * What it finds is offered from the next step on (byok.ts `offeredTools`).
 */
export function findToolsSpec(cards: () => readonly ToolCard[], groups: readonly ToolGroup[]): LocalToolSpec {
  return {
    name: 'find_tools',
    description:
      'You have more tools than the ones listed. Say what you need to do and the tools for it are added to your list. ' +
      'Use this before you say you can’t do something.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: { need: { type: 'string', description: 'In a few words: "send an email", "change a table row", "add a calendar event".' } },
      required: ['need'],
    },
    handler: async (args) => {
      const all = cards();
      const found = foundTools(all, needOf(args), groups);
      if (found.length === 0) return { found: [], note: 'No tool matches that. Try other words, or tell the person what you can’t do.' };
      const about = new Map(all.map((t) => [t.name, t.description]));
      return { found: found.map((name) => ({ name, does: shorten(about.get(name) ?? '', 120) })), note: 'These are in your list now. Call the one you need.' };
    },
  };
}

/* ------------------------------------------------------------------ */
/* Shorter descriptions                                                */
/* ------------------------------------------------------------------ */

/** The opening of a description, ending at a sentence where it can. */
export function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  if (end >= max / 3) return cut.slice(0, end + 1);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max / 2 ? space : max).trimEnd()}…`;
}

const TOOL_DESCRIPTION_MAX = 200;
const PARAM_DESCRIPTION_MAX = 80;

/** A schema with every `description` shortened; nothing else changes. */
function compactSchema(schema: unknown, depth = 0): unknown {
  if (Array.isArray(schema)) return schema.map((s) => compactSchema(s, depth));
  if (!schema || typeof schema !== 'object' || depth > 12) return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === 'description' && typeof v === 'string') out[k] = shorten(v, PARAM_DESCRIPTION_MAX);
    // `properties` maps names to schemas: a property called "description" is a schema, not text.
    else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([p, s]) => [p, compactSchema(s, depth + 1)]));
    } else out[k] = compactSchema(v, depth + 1);
  }
  return out;
}

/** One Chat Completions tool with its descriptions cut down; the schema's meaning is untouched. */
export function compactWireTool(tool: unknown): unknown {
  const t = tool as { type?: string; function?: { name: string; description?: string; parameters?: unknown } };
  if (!t?.function) return tool;
  const { description, parameters, ...rest } = t.function;
  return {
    ...t,
    function: {
      ...rest,
      description: shorten(description ?? '', TOOL_DESCRIPTION_MAX),
      ...(parameters !== undefined ? { parameters: compactSchema(parameters) } : {}),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Tool calls written as text                                          */
/* ------------------------------------------------------------------ */

export interface TextToolCall {
  name: string;
  /** JSON text. Left as the model wrote it when it does not parse, so the gate can say so. */
  arguments: string;
}

const asArgs = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? {}));

/** `{"name": …, "arguments": …}` (or `parameters`), or an array of them. Null when the text says no such thing. */
function fromJson(body: string): TextToolCall[] | null {
  const read = parseJsonLoose(body, { closeTail: true });
  if (read.ok) {
    const items = Array.isArray(read.value) ? read.value : [read.value];
    const calls: TextToolCall[] = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') return null;
      const o = item as Record<string, unknown>;
      const fn = (o.function && typeof o.function === 'object' ? o.function : o) as Record<string, unknown>;
      if (typeof fn.name !== 'string' || !fn.name) return null;
      calls.push({ name: fn.name, arguments: asArgs(fn.arguments ?? fn.parameters ?? {}) });
    }
    return calls.length ? calls : null;
  }
  // Not JSON as a whole. If the name is plain, keep the arguments as written:
  // the gate tells the model they did not parse, which is its retry.
  const name = /"name"\s*:\s*"([^"]{1,128})"/.exec(body)?.[1];
  const key = /"(?:arguments|parameters)"\s*:\s*/.exec(body);
  if (!name || !key) return null;
  let args = body.slice(key.index + key[0].length).trim();
  if (args.endsWith('}')) args = args.slice(0, -1).trimEnd();
  return [{ name, arguments: args || '{' }];
}

/** Qwen3-Coder / Nemotron: `<function=name><parameter=key>value</parameter></function>`. */
function fromXml(body: string): TextToolCall[] | null {
  const calls: TextToolCall[] = [];
  const fnRe = /<function=([^>\s]{1,128})>([\s\S]*?)(?:<\/function>|$)/g;
  for (let m = fnRe.exec(body); m; m = fnRe.exec(body)) {
    const args: Record<string, unknown> = {};
    const pRe = /<parameter=([^>\s]{1,128})>([\s\S]*?)<\/parameter>/g;
    for (let p = pRe.exec(m[2]!); p; p = pRe.exec(m[2]!)) {
      const raw = p[2]!.replace(/^\n/, '').replace(/\n$/, '');
      const json = parseJsonLoose(raw);
      // A value that reads as JSON (a number, a list, an object) is that; anything else is the text itself.
      args[p[1]!] = json.ok && typeof json.value !== 'string' ? json.value : raw;
    }
    calls.push({ name: m[1]!, arguments: JSON.stringify(args) });
  }
  return calls.length ? calls : null;
}

function readBody(body: string): TextToolCall[] | null {
  const inner = body.trim();
  if (inner.includes('<function=')) return fromXml(inner);
  return fromJson(inner);
}

const TAGS: Array<[RegExp, RegExp]> = [
  [/<tool_call>/gi, /<\/tool_call>/i],
  [/<toolcall>/gi, /<\/toolcall>/i],
  [/<function_call>/gi, /<\/function_call>/i],
];

/**
 * Tool calls a model wrote into its reply instead of as calls, and the reply
 * without them. Only calls to tools this session has (`known`) count; a reply
 * that merely shows JSON, or names a tool it does not have, is left as text.
 * Null when there is nothing to recover.
 */
export function recoverTextToolCalls(text: string, known: (name: string) => boolean): { calls: TextToolCall[]; rest: string } | null {
  if (!text || text.length > 200_000) return null;
  const found: TextToolCall[] = [];
  let rest = text;

  for (const [open, close] of TAGS) {
    open.lastIndex = 0;
    if (!open.test(rest)) continue;
    open.lastIndex = 0;
    const pieces = rest.split(open);
    let kept = pieces[0]!;
    for (const piece of pieces.slice(1)) {
      const end = close.exec(piece);
      const body = end ? piece.slice(0, end.index) : piece;
      const after = end ? piece.slice(end.index + end[0].length) : '';
      const calls = readBody(body);
      if (calls && calls.every((c) => known(c.name))) found.push(...calls);
      else kept += piece; // not a call to a tool here: the text stays as written
      kept += after;
    }
    rest = kept;
  }

  // A bare `<function=…>` block with no wrapper.
  if (found.length === 0 && rest.includes('<function=')) {
    const at = rest.indexOf('<function=');
    const calls = fromXml(rest.slice(at));
    if (calls && calls.every((c) => known(c.name))) {
      found.push(...calls);
      rest = rest.slice(0, at);
    }
  }

  // A JSON code fence, or the whole reply, that is nothing but a call.
  if (found.length === 0) {
    const fence = /```(?:json|tool_call|tool)?[ \t]*\r?\n([\s\S]*?)```/i.exec(rest);
    const candidate = fence ? fence[1]! : rest.trim().startsWith('{') || rest.trim().startsWith('[') ? rest : '';
    if (candidate) {
      const read = parseJsonLoose(candidate.trim());
      const calls = read.ok ? fromJson(candidate) : null;
      if (calls && calls.every((c) => known(c.name))) {
        found.push(...calls);
        rest = fence ? rest.slice(0, fence.index) + rest.slice(fence.index + fence[0].length) : '';
      }
    }
  }

  return found.length ? { calls: found, rest: rest.trim() } : null;
}
