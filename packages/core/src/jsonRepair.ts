/**
 * JSON from a model, read with the tolerance the usual damage needs and no more.
 *
 * Models that are asked for JSON get it right nearly every time, and the few
 * misses are the same handful of mistakes: the object wrapped in a Markdown
 * code fence, a comma left before a closing bracket, the last `}` missing, or
 * the whole object sent as a JSON string of itself. Each of those has exactly
 * one reading, so it is repaired, and the repair is named so it can be counted.
 *
 * What this never does is guess. Single quotes, unquoted keys, comments, a
 * value cut off mid-string, a dangling key or comma: none of those has one
 * reading, so they stay a failure for the caller to report. Closing a missing
 * tail is the one repair that could lose data -- `[1, 2, 3` closed is a list
 * the model may not have finished -- so it is opt-in (`closeTail`), and the
 * caller turns it on only when the model said it was done (a normal stop, not
 * a length cut-off or a dropped stream). Even then a tail is closed only when
 * the text stops right after a complete value: never inside a string, never
 * after a key, a colon, a comma or an open bracket, because closing those would
 * invent an empty value.
 */

export type JsonRepair = 'fence' | 'trailing_comma' | 'closed_tail' | 'double_encoded';

export type LooseJson =
  | { ok: true; value: unknown; repairs: JsonRepair[] }
  /** `truncated`: the text stops inside an open object, array or string. */
  | { ok: false; error: string; truncated: boolean };

export function parseJsonLoose(raw: string, opts: { closeTail?: boolean } = {}): LooseJson {
  const repairs: JsonRepair[] = [];
  let text = raw.trim();

  const done = (value: unknown): LooseJson => {
    const inner = unwrapDoubleEncoded(value);
    if (inner !== undefined) return { ok: true, value: inner, repairs: [...repairs, 'double_encoded'] };
    return { ok: true, value, repairs };
  };

  const first = tryParse(text);
  if (first.ok) return done(first.value);

  const unfenced = stripFence(text);
  if (unfenced !== text) {
    repairs.push('fence');
    text = unfenced;
    const again = tryParse(text);
    if (again.ok) return done(again.value);
  }

  const s = scan(text);
  if (s.text !== text) {
    repairs.push('trailing_comma');
    text = s.text;
    const again = tryParse(text);
    if (again.ok) return done(again.value);
  }

  const truncated = s.inString || s.stack.length > 0;
  if (opts.closeTail && s.closable) {
    const closed = tryParse(text + [...s.stack].reverse().map((c) => (c === '{' ? '}' : ']')).join(''));
    if (closed.ok) {
      repairs.push('closed_tail');
      return done(closed.value);
    }
  }
  const err = tryParse(text);
  return { ok: false, error: err.ok ? 'not JSON' : err.error, truncated };
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** ```json … ``` around the whole text, closed or not. */
function stripFence(text: string): string {
  if (!text.startsWith('```')) return text;
  // Plain string work, not regexes: `\n?\s*` before the closing fence backtracks badly on long runs of newlines.
  const firstBreak = text.indexOf('\n');
  let body = firstBreak === -1 ? '' : text.slice(firstBreak + 1);
  body = body.trimEnd();
  if (body.endsWith('```')) body = body.slice(0, -3);
  return body.trim();
}

/** An object or array that was sent as a JSON string of itself: `"{\"a\":1}"`. */
function unwrapDoubleEncoded(value: unknown): unknown {
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return undefined;
  const inner = tryParse(t);
  return inner.ok && inner.value !== null && typeof inner.value === 'object' ? inner.value : undefined;
}

interface Scan {
  /** The text with trailing commas removed. */
  text: string;
  /** Brackets still open at the end, outermost first. */
  stack: Array<'{' | '['>;
  inString: boolean;
  /** The text ends right after a complete value, so closing its brackets adds nothing but brackets. */
  closable: boolean;
}

/**
 * One string-aware pass: drops commas that sit right before `}` or `]`, and
 * works out whether the end of the text is a place where closing the open
 * brackets would invent nothing.
 */
function scan(text: string): Scan {
  const stack: Array<'{' | '['> = [];
  /* Per open object: whether its current key has had its colon (so a string now is a value). */
  const afterColon: boolean[] = [];
  let out = '';
  let inString = false;
  let escaped = false;
  let mismatched = false;
  /** What the last significant thing was: a complete value, or something that still needs one. */
  let endsOnValue = false;
  let stringIsKey = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        inString = false;
        endsOnValue = !stringIsKey;
      }
      continue;
    }
    switch (ch) {
      case '"': {
        inString = true;
        const top = stack[stack.length - 1];
        stringIsKey = top === '{' && !afterColon[afterColon.length - 1];
        endsOnValue = false;
        out += ch;
        break;
      }
      case ',': {
        let j = i + 1;
        while (j < text.length && /\s/.test(text[j]!)) j += 1;
        const next = text[j];
        if (next === '}' || next === ']') break; // A trailing comma: dropped.
        if (stack[stack.length - 1] === '{') afterColon[afterColon.length - 1] = false;
        endsOnValue = false;
        out += ch;
        break;
      }
      case ':':
        if (stack[stack.length - 1] === '{') afterColon[afterColon.length - 1] = true;
        endsOnValue = false;
        out += ch;
        break;
      case '{':
      case '[':
        stack.push(ch);
        if (ch === '{') afterColon.push(false);
        endsOnValue = false;
        out += ch;
        break;
      case '}':
      case ']': {
        const open = stack.pop();
        if (open === '{') afterColon.pop();
        if ((ch === '}' && open !== '{') || (ch === ']' && open !== '[')) mismatched = true;
        endsOnValue = true;
        out += ch;
        break;
      }
      default:
        if (!/\s/.test(ch)) endsOnValue = true; // A number or a literal.
        out += ch;
    }
  }
  /* Inside an object a value only completes a pair after its colon; `{"a"` ends on a key. */
  const top = stack[stack.length - 1];
  const pairDone = top !== '{' || afterColon[afterColon.length - 1] === true;
  return {
    text: out,
    stack,
    inString,
    closable: !inString && !mismatched && stack.length > 0 && endsOnValue && pairDone,
  };
}
