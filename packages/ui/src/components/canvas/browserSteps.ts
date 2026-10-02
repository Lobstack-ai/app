import type { Step, ToolCall } from '@harness/core';
import { parseJsonObject } from '../../lib/format.js';
import { splitAddress } from './browserInput.js';

/*
 * A bot's browser steps, in words a person reads: the live step strip and
 * the filmstrip of a finished run both say `Clicked “Sign in”`, never
 * `browser/browser_click {"ref":7}`.
 *
 * The live view is told its labels by the daemon (BrowserAction.label). A
 * finished run's steps only have the tool call as it was stored -- arguments
 * and result, already redacted -- so the label is read back out of those.
 */

/** Which glyph a step gets. */
export type StepGlyph = 'click' | 'type' | 'open' | 'back' | 'reload' | 'choose' | 'look' | 'ask' | 'other';

/** `browser_click`, `browser/browser_click` or `mcp__browser__browser_click`: the tool's own name. */
export function toolName(tool: string): string {
  return tool.split(/[./]|__/).pop() ?? tool;
}

export function glyphFor(tool: string): StepGlyph {
  switch (toolName(tool)) {
    case 'browser_click':
      return 'click';
    case 'browser_type':
      return 'type';
    case 'browser_navigate':
    case 'browser_new_tab':
      return 'open';
    case 'browser_back':
      return 'back';
    case 'browser_reload':
      return 'reload';
    case 'browser_select':
      return 'choose';
    case 'browser_read':
    case 'browser_find':
    case 'browser_screenshot':
    case 'browser_current':
    case 'browser_tabs':
      return 'look';
    case 'browser_signin_required':
      return 'ask';
    default:
      return 'other';
  }
}

/** Tools that move the page somewhere: the live view draws a loading line for them. */
export function isNavigation(tool: string): boolean {
  return ['browser_navigate', 'browser_new_tab', 'browser_back', 'browser_reload'].includes(toolName(tool));
}

/** Every string inside a stored result, however the engine shaped it. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  /* `type: "text"` is the envelope's, not the browser's words. */
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) if (k !== 'type' && k !== 'mimeType') stringsIn(v, out);
  return out;
}

function resultText(resultJson: string | null): string {
  if (!resultJson) return '';
  try {
    return stringsIn(JSON.parse(resultJson)).join('\n');
  } catch {
    return resultJson;
  }
}

/** The element's label from the browser's own sentence: `[7] button "Sign in"` -> Sign in. */
function elementLabel(text: string, verb: RegExp): string | null {
  const m = new RegExp(`${verb.source}[^\\[]*\\[\\d+\\]\\s+[\\w-]+\\s+("(?:[^"\\\\]|\\\\.)*")`).exec(text);
  if (!m?.[1]) return null;
  try {
    const label = JSON.parse(m[1]) as string;
    return label.trim() || null;
  } catch {
    return null;
  }
}

function quote(s: string, max = 40): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return `“${one.length > max ? `${one.slice(0, max - 1)}…` : one}”`;
}

function hostOf(url: unknown): string | null {
  return typeof url === 'string' && url ? splitAddress(/^[a-z]+:/i.test(url) ? url : `https://${url}`).host : null;
}

/** One line for a stored browser tool call. */
export function describeBrowserCall(call: Pick<ToolCall, 'tool' | 'argsJson' | 'resultJson' | 'ok'>): string {
  const args = parseJsonObject(call.argsJson) ?? {};
  const text = resultText(call.resultJson);
  const said = ((): string => {
    switch (toolName(call.tool)) {
      case 'browser_click': {
        const label = elementLabel(text, /Clicked/);
        return label ? `Clicked ${quote(label)}` : 'Clicked on the page';
      }
      case 'browser_type': {
        const into = elementLabel(text, /into/);
        const typed = typeof args['text'] === 'string' ? args['text'] : '';
        const what = typed ? `Typed ${quote(typed, 28)}` : 'Typed';
        return into ? `${what} into ${into}` : what;
      }
      case 'browser_select': {
        const value = typeof args['value'] === 'string' ? args['value'] : '';
        return value ? `Chose ${quote(value)}` : 'Chose from a list';
      }
      case 'browser_navigate': {
        const host = hostOf(args['url']);
        return host ? `Opened ${host}` : 'Opened a page';
      }
      case 'browser_new_tab': {
        const host = hostOf(args['url']);
        return host ? `Opened ${host} in a new tab` : 'Opened a new tab';
      }
      case 'browser_back':
        return 'Went back';
      case 'browser_reload':
        return 'Reloaded the page';
      case 'browser_close_tab':
        return 'Closed a tab';
      case 'browser_read':
        return 'Read the page';
      case 'browser_find':
        return 'Looked for things to click';
      case 'browser_screenshot':
        return 'Took a picture of the page';
      case 'browser_tabs':
        return 'Checked the open tabs';
      case 'browser_current':
        return 'Checked where it is';
      case 'browser_signin_required':
        return 'Found a sign-in wall';
      default:
        return toolName(call.tool).replace(/^browser_/, '').replace(/_/g, ' ');
    }
  })();
  return call.ok === false ? `${said} · did not work` : said;
}

/** One picture in a finished run's filmstrip. */
export interface Shot {
  step: Step;
  call: ToolCall | null;
  sha: string;
  label: string;
}

/** The steps of a run that left a picture of the browser, in order, each with its label. */
export function shotsOf(steps: Step[], toolCalls: ToolCall[]): Shot[] {
  return [...steps]
    .sort((a, b) => a.ordinal - b.ordinal)
    .filter((s): s is Step & { screenshotSha: string } => typeof s.screenshotSha === 'string' && s.screenshotSha.length > 0)
    .map((step) => {
      const call = toolCalls.find((t) => t.stepId === step.id) ?? null;
      return { step, call, sha: step.screenshotSha, label: call ? describeBrowserCall(call) : step.summary };
    });
}

/** One line of what a call was given or said, for under a picture. `code` is the call as sent. */
export interface CallDetail {
  name: string;
  value: string;
  code: boolean;
}

/**
 * What the call was given and what the browser said back, as stored --
 * redacted where the daemon redacted it. Element numbers are left out: they
 * are the bot's handles on the page, and mean nothing to a person. The
 * element itself is named from the browser's own description of it.
 */
/** The page's names for things, as a person says them. */
const ROLE: Record<string, string> = { textbox: 'field', combobox: 'dropdown', searchbox: 'search field', listbox: 'list', menuitem: 'menu item', spinbutton: 'number field' };

export function callDetail(call: Pick<ToolCall, 'argsJson' | 'resultJson'> | null): CallDetail[] {
  if (!call) return [];
  const args = parseJsonObject(call.argsJson) ?? {};
  const out: CallDetail[] = [];
  const said = resultText(call.resultJson);
  const element = /\[\d+\]\s+([\w-]+)\s+("(?:[^"\\]|\\.)*")/.exec(said);
  if (element?.[1] && element[2]) {
    try {
      out.push({ name: 'Element', value: `${ROLE[element[1]] ?? element[1]} “${JSON.parse(element[2]) as string}”`, code: false });
    } catch {
      /* a label it could not read back is left out */
    }
  }
  if (typeof args['url'] === 'string' && args['url']) out.push({ name: 'Address', value: args['url'], code: true });
  if (typeof args['text'] === 'string') out.push({ name: 'Typed', value: args['text'], code: true });
  if (typeof args['value'] === 'string' && args['value']) out.push({ name: 'Choice', value: args['value'], code: true });
  if (args['submit'] === true) out.push({ name: 'Then', value: 'Pressed Enter', code: false });
  /* The browser's own sentence, without the element numbers it gives the bot. */
  const first = said.split('\n').find((l) => l.trim())?.trim().replace(/\[\d+\]\s+/g, '');
  if (first) out.push({ name: 'Result', value: first.length > 160 ? `${first.slice(0, 159)}…` : first, code: false });
  return out;
}

/** A short age for the step strip: now, 12s, 4m, 2h. */
export function shortAgo(iso: string, now = Date.now()): string {
  const secs = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(secs) || secs < 5) return 'now';
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  return `${Math.floor(secs / 3600)}h`;
}

/** Move along the filmstrip, stopping at either end. */
export function stepTo(at: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, at + delta));
}
