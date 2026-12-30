/**
 * A tool call's arguments, made trustworthy before anything acts on them.
 *
 * Every engine that runs its own tool loop (the Gateway, BYOK) sends calls
 * through one `ToolArgsGate` per session, in two steps:
 *
 *  1. `take`, before the model's message is stored: the arguments are parsed
 *     with the repairs in core `parseJsonLoose` (code fence, trailing comma,
 *     a missing last bracket when the model said it was done, an object sent
 *     as a string). A repaired call is rewritten in the transcript as the clean
 *     JSON, so the provider is handed back something valid on every later
 *     round. Arguments that cannot be read become `{}` (see the 2026-09-29 loop
 *     in wire.ts) and the call is marked cut off or invalid.
 *  2. `check`, once the tool is known: the arguments are validated against the
 *     tool's own JSON schema. A call that fails is NEVER run -- no approval
 *     card, no handler, no connector -- and the model reads exactly what was
 *     wrong. That answer is the one retry: the model's next call to the tool
 *     comes back through here like any other. A second failure of the same
 *     tool in the turn gets a plain "stop sending it this way" instead, and
 *     the turn's repeat-failure guard (TurnWatch) ends a loop at three.
 *
 * Nothing here invents a value. A repair changes punctuation; the only value
 * ever removed is an explicit `null` the strict wire schema made the model
 * write for a field it was free to leave out (see `strictParameters`).
 *
 * If the validator cannot compile a schema (a remote `$ref`, a keyword it does
 * not know how to read), the call is checked for being an object and nothing
 * more -- the tool's own checks still apply. A tool must not become uncallable
 * because our reading of its schema failed.
 */

import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parseJsonLoose, type ArgCheck } from '@harness/core';
import type { WireToolCall } from './wire.js';

type Schema = Record<string, unknown>;

/*
 * THE LOOP THE CUT-OFF PATH ENDS (2026-09-29)
 *
 * A research bot on the Gateway was asked for a document. It wrote the whole
 * document into one `post_document` call, the reply ran past the output limit
 * (the Gateway's default is 4,096 tokens when a caller sends none), and the
 * stream stopped mid-argument. The arguments were half a JSON string, so they
 * parsed to `null`, the tool ran on nothing and answered "title was empty", and
 * the model -- told its title was empty, which was not the problem -- apologised
 * and did exactly the same thing again. Twelve rounds, two dollars, no document.
 *
 * Three things end it:
 *  1. A call whose arguments do not parse never runs. The model is told the
 *     real reason (cut off at the length limit, or not valid JSON) and what to
 *     do instead, and the half-written arguments are replaced with `{}` so they
 *     are not paid for again on every later round.
 *  2. The same tool failing the same way three times in one turn stops the turn
 *     with a plain message, whatever the cause (RepeatFailureGuard, wire.ts).
 *  3. The engines ask for a reply limit instead of taking the Gateway's default.
 */

/** Why a call's arguments could not be read at all. */
export type CutOffReason = 'length' | 'stopped' | 'invalid';

/** What the model reads instead of a result, for a call that never ran. */
export function cutOffToolMessage(name: string, reason: CutOffReason): string {
  if (reason === 'length') {
    return (
      `The ${name} call was cut off: the reply reached its length limit before the arguments ` +
      'were finished, so nothing ran. Do not send the same call again. ' +
      (PIECEWISE.has(name)
        ? 'Send it in pieces instead: call add_part (tool "' +
          name +
          '", the same title) once for each part of about 1,500 words -- or ten slides, or a few hundred rows -- ' +
          `then call ${name} with the same title and the last part. It is joined into one file. ` +
          (name === 'post_document'
            ? 'If add_part is not available, split it into parts and post each part as its own document ("… — Part 1", "… — Part 2").'
            : '')
        : 'Make it shorter: send less in one call, or split the work across several calls.')
    );
  }
  if (reason === 'stopped') {
    return (
      `The ${name} call was cut off: the reply stopped before the call was finished (the connection closed), ` +
      'so nothing ran. Send the whole call again if it is still needed.'
    );
  }
  return (
    `The ${name} call's arguments were not valid JSON, so nothing ran. ` +
    'Send the call again with a JSON object that matches the tool’s parameters.'
  );
}

/** Tools whose content can be built up with `add_part` (see server/outputs/drafts.ts). */
const PIECEWISE = new Set(['post_document', 'post_design', 'post_slides', 'post_spreadsheet', 'post_diagram', 'post_file']);

/** The error shown on the step in the thread. */
export function cutOffStepError(reason: CutOffReason): string {
  if (reason === 'length') return 'Cut off: the reply hit its length limit before this call was finished, so nothing ran.';
  if (reason === 'stopped') return 'Cut off: the reply stopped before this call was finished, so nothing ran.';
  return 'The arguments were not valid JSON, so nothing ran.';
}

function isObject(v: unknown): v is Schema {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

/*
 * Lenient about the SCHEMA, exact about the VALUE. Connector schemas are
 * written by strangers against assorted drafts, so unknown keywords and
 * formats are ignored rather than refused, and schemas are not meta-validated.
 * No coercion, no defaults filled in, nothing removed: the arguments are
 * judged as the model sent them.
 */
const AJV_OPTIONS = {
  strict: false,
  allErrors: true,
  validateFormats: false,
  validateSchema: false,
  addUsedSchema: false,
} as const;

/*
 * Two readers, because the drafts disagree about tuples. Draft-07 (Ajv's
 * default) does not know `prefixItems`, so `{prefixItems: [...], items: false}`
 * -- a 2020-12 tuple -- reads there as "an array with no items" and refuses
 * every valid value. A schema that says it is 2020-12, or uses `prefixItems`,
 * is read as 2020-12. `$defs` alone is read the same way by both, so a schema
 * that only has that falls back to draft-07 when 2020-12 cannot compile it (a
 * draft-07 tuple, `items: [...]`). A schema neither can compile is checked for
 * being an object and nothing more (`argProblems`).
 */
const draft07 = new Ajv(AJV_OPTIONS);
const draft2020 = new Ajv2020(AJV_OPTIONS);

function readersFor(schema: Schema): Array<Ajv | Ajv2020> {
  if ((typeof schema.$schema === 'string' && schema.$schema.includes('2020-12')) || hasKey(schema, 'prefixItems')) return [draft2020];
  return hasKey(schema, '$defs') ? [draft2020, draft07] : [draft07];
}

/** Whether `key` is a keyword anywhere in the schema. */
function hasKey(v: unknown, key: string, depth = 0): boolean {
  if (depth > 64 || v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some((x) => hasKey(x, key, depth + 1));
  return Object.entries(v).some(([k, x]) => k === key || hasKey(x, key, depth + 1));
}

const compiled = new WeakMap<object, ValidateFunction | null>();

function validatorFor(schema: Schema): ValidateFunction | null {
  if (compiled.has(schema)) return compiled.get(schema)!;
  let fn: ValidateFunction | null = null;
  for (const reader of readersFor(schema)) {
    try {
      fn = reader.compile(schema);
    } catch {
      fn = null;
    } finally {
      // Ajv keeps its own strong cache keyed by the schema object; local tools
      // are rebuilt per run, so leaving them there would grow without bound.
      try {
        reader.removeSchema(schema);
      } catch {
        /* not cached */
      }
    }
    if (fn) break;
  }
  compiled.set(schema, fn);
  return fn;
}

/** Whether a schema can be checked at all (the validator could read it). */
export function canValidate(schema: unknown): boolean {
  return isObject(schema) && validatorFor(schema) !== null;
}

/** At most this many problems are listed; the first few are what a model fixes. */
const MAX_PROBLEMS = 8;

/**
 * What is wrong with `args` under `schema`, one line each, or `[]` when nothing
 * is. Arguments that are not an object are always wrong.
 */
export function argProblems(schema: unknown, args: unknown): string[] {
  if (!isObject(args)) return [`the arguments must be a JSON object, not ${describe(args)}`];
  if (!isObject(schema)) return [];
  const validate = validatorFor(schema);
  if (!validate || validate(args)) return [];
  const lines = [...new Set((validate.errors ?? []).map(problemText).filter((l): l is string => l !== null))];
  if (lines.length === 0) lines.push('the arguments do not match the tool’s parameters');
  return lines.length > MAX_PROBLEMS ? [...lines.slice(0, MAX_PROBLEMS), `…and ${lines.length - MAX_PROBLEMS} more`] : lines;
}

function where(path: string): string {
  if (!path) return 'the arguments';
  const parts = path
    .split('/')
    .slice(1)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  return parts.reduce((acc, p) => (/^\d+$/.test(p) ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p), '');
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'an array';
  if (typeof v === 'string') return v.length > 40 ? 'a string' : `the string ${JSON.stringify(v)}`;
  return typeof v === 'object' ? 'an object' : `${typeof v} ${JSON.stringify(v)}`;
}

function problemText(e: ErrorObject): string | null {
  const at = where(e.instancePath);
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `${at === 'the arguments' ? '' : `${at}: `}"${String(p.missingProperty)}" is required and was not sent`;
    case 'additionalProperties':
      return `${at === 'the arguments' ? '' : `${at}: `}"${String(p.additionalProperty)}" is not one of this tool’s parameters`;
    case 'enum':
      return `${at} must be one of ${(p.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`;
    case 'type':
      return `${at} must be ${String(p.type)}`;
    case 'const':
      return `${at} must be ${JSON.stringify(p.allowedValue)}`;
    case 'anyOf':
    case 'oneOf':
      // The branch errors say what each shape wanted; this line adds nothing.
      return e.keyword === 'oneOf' && p.passingSchemas ? `${at} matches more than one allowed shape` : null;
    case 'if':
      return null;
    default:
      return `${at} ${e.message ?? 'is not allowed'}`;
  }
}

/* ------------------------------------------------------------------ */
/* Strict schemas (OpenAI Structured Outputs for function tools)       */
/* ------------------------------------------------------------------ */

/*
 * `strict: true` makes the provider decode a call's arguments against the
 * schema, so they are valid by construction. The price is a narrower schema
 * language: every object closed (`additionalProperties: false`), every
 * property listed in `required` (an optional one is written as "may be
 * null"), and many keywords refused outright.
 *
 * So the strict copy carries the STRUCTURE only. Keywords that merely narrow a
 * value (lengths, ranges, patterns, formats, defaults) are dropped from it --
 * `argProblems` still holds the call to the original schema, which keeps them
 * all. Anything whose structure strict mode cannot say (a free-form object, a
 * map keyed by pattern, `oneOf`/`allOf`/`not`, a `$ref`, a tuple, a value of
 * no stated type) makes the whole tool non-strict, and it is sent exactly as
 * before. Better a tool that is merely checked than a request refused.
 *
 * And strict never changes what a tool means. It applies only to a schema that
 * is ALREADY closed everywhere (`additionalProperties: false` on every object),
 * and has no optional field that may already be null: there, strict's "null
 * for a field left out" can only mean that, and is read back that way. Any
 * other tool -- most connectors, which leave objects open -- is sent as is.
 */

/** Narrow a value without changing its shape; safe to leave to `argProblems`. */
const VALUE_ONLY = new Set([
  'default', 'examples', 'example', 'format', 'pattern', 'minLength', 'maxLength',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties',
  'readOnly', 'writeOnly', 'deprecated', '$comment', 'contentEncoding', 'contentMediaType',
  'markdownDescription', 'nullable',
]);

/** Carried into the strict copy, rebuilt where they need to be. */
const STRUCTURE = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'anyOf', 'description', 'title']);

const SCALARS = new Set(['string', 'number', 'integer', 'boolean', 'null']);

const strictCache = new WeakMap<object, Schema | null>();

/** The strict-mode copy of a tool's parameters, or null when it cannot have one. */
export function strictParameters(schema: unknown): Schema | null {
  if (!isObject(schema)) return null;
  if (strictCache.has(schema)) return strictCache.get(schema)!;
  let out: Schema | null = null;
  try {
    out = schema.type === 'object' ? toStrict(schema, 0) : null;
  } catch {
    out = null;
  }
  strictCache.set(schema, out);
  return out;
}

/* OpenAI's documented ceiling on nesting; deeper is refused, so deeper is non-strict. */
const MAX_DEPTH = 10;

class NotStrict extends Error {}

function toStrict(s: Schema, depth: number): Schema {
  if (depth > MAX_DEPTH) throw new NotStrict('too deep');
  for (const k of Object.keys(s)) {
    if (!STRUCTURE.has(k) && !VALUE_ONLY.has(k)) throw new NotStrict(k);
  }
  const out: Schema = {};
  if (typeof s.description === 'string') out.description = s.description;
  if (typeof s.title === 'string') out.title = s.title;

  if (Array.isArray(s.anyOf)) {
    // Unions of scalars only: an object inside a union would need its nulls
    // read back through whichever branch matched, and that is a guess.
    const branches = s.anyOf.map((b) => {
      if (!isObject(b)) throw new NotStrict('anyOf');
      const t = toStrict(b, depth + 1);
      if (!scalarOnly(t)) throw new NotStrict('anyOf object');
      return t;
    });
    if (s.type !== undefined || s.properties !== undefined) throw new NotStrict('anyOf with siblings');
    out.anyOf = branches;
    return s.nullable === true ? orNull(out) : out;
  }

  if (s.enum !== undefined) {
    if (!Array.isArray(s.enum) || s.enum.some((v) => v !== null && typeof v === 'object')) throw new NotStrict('enum');
    out.enum = s.enum;
  }
  if (s.const !== undefined) {
    if (s.const !== null && typeof s.const === 'object') throw new NotStrict('const');
    out.const = s.const;
  }
  const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
  if (types.length === 0 && s.enum === undefined && s.const === undefined) throw new NotStrict('no type');
  if (types.some((t) => typeof t !== 'string')) throw new NotStrict('type');
  if (types.length > 0) out.type = s.type;

  const isObj = types.includes('object');
  const isArr = types.includes('array');
  if (isObj && isArr) throw new NotStrict('object or array');
  if (types.length > 1 && (isObj || isArr) && !types.every((t) => t === 'null' || t === 'object' || t === 'array')) {
    throw new NotStrict('mixed');
  }

  if (isObj) {
    const props = s.properties === undefined ? {} : s.properties;
    if (!isObject(props)) throw new NotStrict('properties');
    // Strict closes every object. One the tool left open -- `additionalProperties`
    // unset or anything but false, which includes `{type: "object"}` with no
    // properties, "any object", as many connectors declare -- would be closed
    // by it, and the model could then never send what the tool takes. Only an
    // object already closed may be sent strict; a closed one with no
    // properties means exactly `{}` either way.
    if (s.additionalProperties !== false) throw new NotStrict('open object');
    const required = new Set(Array.isArray(s.required) ? s.required.filter((r): r is string => typeof r === 'string') : []);
    const outProps: Schema = {};
    for (const [name, def] of Object.entries(props)) {
      if (!isObject(def)) throw new NotStrict('property');
      // Strict makes an optional field required-but-nullable, and reads a null
      // back as "not given" (dropStrictNulls). A field that is optional AND may
      // already be null has two meanings for that null -- left out, or set to
      // nothing (`due: null` clearing a date) -- and nothing can tell them apart.
      if (!required.has(name) && allowsNull(def)) throw new NotStrict('optional and nullable');
      const strict = toStrict(def, depth + 1);
      outProps[name] = required.has(name) ? strict : orNull(strict);
    }
    out.properties = outProps;
    out.required = Object.keys(outProps);
    out.additionalProperties = false;
  } else if (s.properties !== undefined || s.required !== undefined) {
    throw new NotStrict('properties on a non-object');
  }

  if (isArr) {
    if (!isObject(s.items)) throw new NotStrict('items');
    out.items = toStrict(s.items, depth + 1);
  } else if (s.items !== undefined) {
    throw new NotStrict('items on a non-array');
  }
  // OpenAPI's `nullable` is not a strict keyword; the null it allows is said in the type instead.
  return s.nullable === true ? orNull(out) : out;
}

function scalarOnly(s: Schema): boolean {
  if (Array.isArray(s.anyOf)) return s.anyOf.every((b) => isObject(b) && scalarOnly(b));
  const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
  return types.every((t) => typeof t === 'string' && SCALARS.has(t));
}

/** An optional field in strict mode: required, but allowed to be null. */
function orNull(s: Schema): Schema {
  if (Array.isArray(s.anyOf)) return { ...s, anyOf: [...s.anyOf, { type: 'null' }] };
  const out: Schema = { ...s };
  if (out.type !== undefined) {
    const types = Array.isArray(out.type) ? out.type : [out.type];
    if (!types.includes('null')) out.type = [...types, 'null'];
  }
  if (Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
  if (out.const !== undefined) return { anyOf: [{ const: out.const }, { type: 'null' }], ...(out.description ? { description: out.description } : {}) };
  return out;
}

function allowsNull(s: Schema): boolean {
  if (s.nullable === true) return true;
  if (s.type === 'null' || (Array.isArray(s.type) && s.type.includes('null'))) return true;
  if (Array.isArray(s.enum) && s.enum.includes(null)) return true;
  if (s.const === null) return true;
  for (const k of ['anyOf', 'oneOf'] as const) {
    if (Array.isArray(s[k]) && (s[k] as unknown[]).some((b) => isObject(b) && allowsNull(b))) return true;
  }
  return false;
}

/**
 * The arguments with the nulls a strict schema asked for taken back out: a
 * field the ORIGINAL schema made optional, and does not allow to be null, sent
 * as `null`, means "not given". Only for a tool `strictParameters` accepted, so
 * no optional field it walks may be null on its own account (that tool would
 * not be strict) -- a null kept here is one for a required field, judged by
 * `argProblems` like any other value. Pure; walks objects and arrays the way
 * `toStrict` built them.
 */
export function dropStrictNulls(args: unknown, schema: unknown): unknown {
  if (!isObject(schema)) return args;
  if (Array.isArray(args)) {
    return isObject(schema.items) ? args.map((v) => dropStrictNulls(v, schema.items)) : args;
  }
  if (!isObject(args) || !isObject(schema.properties)) return args;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const out: Schema = {};
  for (const [k, v] of Object.entries(args)) {
    const def = schema.properties[k];
    if (!isObject(def)) {
      out[k] = v;
      continue;
    }
    if (v === null && !required.has(k) && !allowsNull(def)) continue;
    out[k] = dropStrictNulls(v, def);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The gate                                                            */
/* ------------------------------------------------------------------ */

export type ArgsVerdict =
  | { ok: true; args: unknown; argCheck?: ArgCheck }
  | {
      ok: false;
      /** The arguments as read, for the step in the thread; null when unreadable. */
      args: unknown;
      argCheck: 'invalid';
      /** What the model reads as the call's result. */
      message: string;
      /** What the step in the thread shows. */
      stepError: string;
    };

export class ToolArgsGate {
  private readonly cut = new Map<string, CutOffReason>();
  private readonly repaired = new Set<string>();
  /** Invalid calls this turn, per tool, and the tools whose next good call is a retry. */
  private readonly failures = new Map<string, number>();
  private readonly awaitingRetry = new Set<string>();

  begin(): void {
    this.cut.clear();
    this.repaired.clear();
    this.failures.clear();
    this.awaitingRetry.clear();
  }

  /**
   * Before the model's message is stored. Rewrites each call's arguments in
   * place: repaired JSON as the clean text, unreadable JSON as `{}`.
   *
   * `finished` is whether the model said it was done (a normal stop reason).
   * Only then may a missing last bracket be closed: a stream that was cut or
   * dropped stopped wherever it stopped, and closing it would quietly keep
   * half a list.
   *
   * `stopped` is a stream that ended with no sign it was complete (wire.ts
   * `streamStopped`). Its calls with no arguments, or arguments that do not
   * read, are cut off: the empty string is where the arguments would have
   * been, not a tool that takes none.
   */
  take(calls: WireToolCall[], opts: { hitLength: boolean; finished: boolean; stopped?: boolean }): void {
    for (const call of calls) {
      const raw = call.function.arguments;
      if (!raw || !raw.trim()) {
        if (opts.stopped) {
          this.cut.set(call.id, 'stopped');
          call.function.arguments = '{}';
        }
        continue; // Otherwise a tool taking no arguments sends none.
      }
      const read = parseJsonLoose(raw, { closeTail: opts.finished && !opts.hitLength });
      if (read.ok && isObject(read.value)) {
        if (read.repairs.length > 0) {
          call.function.arguments = JSON.stringify(read.value);
          this.repaired.add(call.id);
        }
        continue;
      }
      const truncated = !read.ok && read.truncated;
      this.cut.set(call.id, opts.hitLength ? 'length' : opts.stopped ? 'stopped' : truncated ? 'length' : 'invalid');
      call.function.arguments = '{}';
    }
  }

  /**
   * Once the tool is known. `schema` is its parameters (undefined for a tool
   * this session does not have: that is answered elsewhere). `strict` is
   * whether the request offered this schema to the provider in strict form.
   */
  check(call: WireToolCall, schema: unknown, opts: { strict?: boolean } = {}): ArgsVerdict {
    const name = call.function.name;
    const cut = this.cut.get(call.id);
    if (cut) return this.fail(name, null, cutOffToolMessage(name, cut), cutOffStepError(cut));

    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments || '{}');
    } catch {
      // `take` was not run on this call (a re-offered ask, a test): read it now.
      const read = parseJsonLoose(call.function.arguments);
      if (!read.ok || !isObject(read.value)) return this.fail(name, null, cutOffToolMessage(name, 'invalid'), cutOffStepError('invalid'));
      args = read.value;
    }
    if (schema === undefined) return { ok: true, args };

    if (opts.strict && strictParameters(schema)) args = dropStrictNulls(args, schema);
    const problems = argProblems(schema, args);
    if (problems.length > 0) {
      const n = (this.failures.get(name) ?? 0) + 1;
      return this.fail(name, args, invalidArgsMessage(name, problems, n), `The arguments did not match the tool’s parameters, so nothing ran: ${problems.join('; ')}`);
    }

    if (this.awaitingRetry.delete(name)) return { ok: true, args, argCheck: 'retried' };
    return this.repaired.has(call.id) ? { ok: true, args, argCheck: 'repaired' } : { ok: true, args };
  }

  private fail(name: string, args: unknown, message: string, stepError: string): ArgsVerdict {
    this.failures.set(name, (this.failures.get(name) ?? 0) + 1);
    this.awaitingRetry.add(name);
    return { ok: false, args, argCheck: 'invalid', message, stepError };
  }
}

/**
 * The gate for an engine whose SDK reads the arguments and runs the tool loop
 * itself (Copilot). The SDK shows one call at several points -- its start, its
 * permission ask, its handler, its end -- in an order that is the SDK's. Each
 * point asks here by the call's id and gets the same verdict, counted once, so
 * the per-turn counts and `argCheck` match the engines that own their loop.
 *
 * `schemaOf` answers for the tools this gate judges (ours); for any other it
 * returns undefined, and `check` returns null: not ours to judge.
 */
export class ParsedArgsGate {
  private readonly gate = new ToolArgsGate();
  private readonly seen = new Map<string, ArgsVerdict>();

  constructor(private readonly schemaOf: (name: string) => unknown) {}

  /** A new turn: counts and retries start again, as `ToolArgsGate.begin`. */
  begin(): void {
    this.gate.begin();
    this.seen.clear();
  }

  check(callId: string, name: string, args: unknown): ArgsVerdict | null {
    const known = this.seen.get(callId);
    if (known) return known;
    const schema = this.schemaOf(name);
    if (schema === undefined) return null;
    const verdict = this.gate.check({ id: callId, type: 'function', function: { name, arguments: JSON.stringify(args ?? {}) } }, schema);
    this.seen.set(callId, verdict);
    return verdict;
  }

  /** The verdict already given for a call, if any. */
  verdictFor(callId: string): ArgsVerdict | undefined {
    return this.seen.get(callId);
  }
}

/**
 * What the model reads for a call that failed its schema. The first time it is
 * the retry: exactly what to fix, and not to fill a gap with a guess. After
 * that it says to stop sending the call this way.
 */
export function invalidArgsMessage(name: string, problems: readonly string[], nth: number): string {
  const list = problems.map((p) => `- ${p}`).join('\n');
  if (nth <= 1) {
    return (
      `The ${name} call's arguments did not match the tool's parameters, so nothing ran:\n${list}\n` +
      'Send the call once more with exactly these fixed and everything else the same. Use only values you ' +
      'actually have: if a required value is not known, ask the person for it instead of guessing.'
    );
  }
  return (
    `The ${name} call's arguments still did not match the tool's parameters, so nothing ran:\n${list}\n` +
    'Do not send this call again the same way. Re-read the tool’s parameters and send a call that matches them, ' +
    'use a different approach, or tell the person plainly what is missing.'
  );
}
