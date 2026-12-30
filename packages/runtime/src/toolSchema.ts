/**
 * Making a connector's tool acceptable to every model provider.
 *
 * THE BUG THIS EXISTS FOR (2026-09-30)
 *
 * A bot with the Higgsfield connector answered "No reply" to everything. The
 * Gateway's request log had the reason: Anthropic refused the whole request,
 * before the model ever ran, with
 *
 *   tools.63.custom.input_schema: input_schema does not support oneOf, allOf,
 *   or anyOf at the top level
 *
 * One of the connector's ninety-odd tools described its input as "one of these
 * shapes". That is valid JSON Schema, and OpenAI accepts it, but one tool in a
 * form one provider rejects takes down every call the bot makes -- including
 * the ones that never touch that tool.
 *
 * So every connector tool passes through here once, when its server is
 * connected, and comes out in the shape all providers take:
 *
 *  - The top level is a plain object schema. `oneOf` / `anyOf` at the top are
 *    folded into one object: every property any shape allows, required only if
 *    every shape requires it, and a sentence in the description naming the
 *    shapes so the model still knows which fields go together. `allOf` is
 *    merged (all properties, all requirements).
 *  - A missing or non-object `type`, a missing `properties`, and a top-level
 *    `$schema` / `$id` / `not` are fixed or dropped. Nested schemas are left
 *    exactly as the server wrote them: providers accept combinators below the
 *    top, and rewriting them would change what the tool means.
 *  - The name the model sees is at most 64 characters of [A-Za-z0-9_-] and
 *    unique within the session. 64 is the tightest limit any provider sets.
 *    The daemon looks tools up by this name, so shortening it is safe.
 */

import { createHash } from 'node:crypto';

type Schema = Record<string, unknown>;

const COMBINATORS = ['oneOf', 'anyOf', 'allOf'] as const;
const DROP_AT_TOP = ['$schema', '$id', 'not'] as const;

function isObject(v: unknown): v is Schema {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function requiredOf(s: Schema): string[] {
  return Array.isArray(s.required) ? s.required.filter((r): r is string => typeof r === 'string') : [];
}

function propertiesOf(s: Schema): Schema {
  return isObject(s.properties) ? s.properties : {};
}

/** One branch's fields, for the sentence that names the shapes. */
function describeBranch(b: Schema): string {
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  const keys = Object.keys(propertiesOf(b));
  const req = new Set(requiredOf(b));
  const fields = keys.map((k) => (req.has(k) ? k : `${k}?`)).join(', ');
  if (title && fields) return `${title} (${fields})`;
  return fields || title || 'no fields';
}

/**
 * The same tool input, in a shape every provider accepts at the top level.
 * Pure: never mutates what it is given.
 */
export function normalizeToolSchema(raw: unknown): Schema {
  if (!isObject(raw)) return { type: 'object', properties: {} };
  const out: Schema = { ...raw };
  for (const k of DROP_AT_TOP) delete out[k];

  const notes: string[] = [];
  const props: Schema = { ...propertiesOf(out) };
  let required = new Set(requiredOf(out));

  for (const key of COMBINATORS) {
    const branches = Array.isArray(out[key]) ? (out[key] as unknown[]).filter(isObject) : [];
    delete out[key];
    if (branches.length === 0) continue;

    for (const b of branches) {
      for (const [name, def] of Object.entries(propertiesOf(b))) {
        // The first shape's definition of a field wins. Two shapes defining the
        // same field differently is rare, and either definition is a field the
        // tool accepts.
        if (!(name in props)) props[name] = def;
      }
    }

    if (key === 'allOf') {
      for (const b of branches) for (const r of requiredOf(b)) required.add(r);
    } else {
      // Required only if EVERY shape requires it: anything else would forbid a
      // shape the tool accepts.
      const each = branches.map((b) => new Set(requiredOf(b)));
      const common = [...(each[0] ?? new Set<string>())].filter((r) => each.every((s) => s.has(r)));
      for (const r of common) required.add(r);
      if (branches.length > 1) {
        notes.push(`Send exactly one of these shapes: ${branches.map(describeBranch).join('; ')}.`);
      }
    }
  }

  out.type = 'object';
  out.properties = props;
  // A requirement for a field that no longer exists anywhere would make the
  // tool uncallable.
  required = new Set([...required].filter((r) => r in props));
  if (required.size > 0) out.required = [...required];
  else delete out.required;

  if (notes.length > 0) {
    const had = typeof out.description === 'string' && out.description.trim() ? `${out.description.trim()} ` : '';
    out.description = had + notes.join(' ');
  }
  return out;
}

/** The tightest function-name limit any provider sets (OpenAI, Gemini). */
export const MAX_TOOL_NAME = 64;

function clean(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * `server__tool`, made safe for every provider and unique among `taken`
 * (which it adds to). Over-long names keep their start and gain a short hash
 * of the full original, so two long names that share a prefix stay distinct.
 */
export function wireToolName(server: string, tool: string, taken: Set<string>, sep = '__'): string {
  const full = `${clean(server)}${sep}${clean(tool)}`;
  let name = full;
  const hash = (salt: string) =>
    createHash('sha256').update(`${server}\u0000${tool}\u0000${salt}`).digest('hex').slice(0, 8);
  if (name.length > MAX_TOOL_NAME) name = `${full.slice(0, MAX_TOOL_NAME - 9)}_${hash('')}`;
  let n = 1;
  while (taken.has(name)) {
    n += 1;
    name = `${full.slice(0, MAX_TOOL_NAME - 9)}_${hash(String(n))}`;
  }
  taken.add(name);
  return name;
}
