/**
 * Debugging JavaScript and TypeScript: Node's own inspector, over the socket
 * it opens on this computer. Positions are the file's own, because Node reads
 * TypeScript by blanking the types out, not by rewriting it.
 */

import { realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import type { CodeDebugState, CodeFrame, CodeStepKind, CodeStop, CodeVar } from '@harness/core';

/** What codeRun.ts asks of a debugger, whatever the language. */
export interface Debuggee {
  step(how: CodeStepKind): Promise<void>;
  stops(list: readonly CodeStop[]): Promise<void>;
  vars(frame: string, ref?: string): Promise<CodeVar[]>;
  say(frame: string, text: string): Promise<{ value: string; ref: string | null; bad: boolean }>;
  end(): void;
}
/** Without its `runId`, which the debugger doesn't know. */
export type Told = CodeDebugState extends infer S ? (S extends { runId: string } ? Omit<S, 'runId'> : never) : never;

export const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const at = s.address();
      s.close(() => (at && typeof at === 'object' ? done(at.port) : fail(new Error('No port is free.'))));
    });
  });

/** One folder can go by two names: through a link, or by the short name Windows keeps for it. A program may say either. */
export function namesOf(root: string): string[] {
  try {
    return [...new Set([root, realpathSync.native(root)])];
  } catch {
    return [root];
  }
}
/** A path as the project writes it, or null outside of it. */
export function within(root: string, full: string): string | null {
  for (const r of namesOf(root)) {
    const rel = relative(r, full);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel.split(sep).join('/');
  }
  return null;
}
const WINDOWS = process.platform === 'win32';
/**
 * Matches a file however Node writes it: as a path or as an address, and with
 * any character written as itself or as %XX, because Node's own parts don't
 * agree on which ones to write that way.
 */
export function urlOf(full: string): string {
  const one = (c: string): string => {
    if (WINDOWS && c === sep) return '[\\\\/]';
    // Windows doesn't mind how a letter is written, and Node keeps it as it was typed.
    if (/[a-z]/i.test(c)) return WINDOWS ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c;
    if (/[\d/]/.test(c)) return c;
    const bytes = [...Buffer.from(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
    return `(?:${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${bytes})`;
  };
  return `(?:file:\\/\\/\\/?)?${[...full].map(one).join('')}`;
}

const MAX = 200;
export const brief = (s: string): string => (s.length > MAX ? `${s.slice(0, MAX)}…` : s);

interface Remote {
  type: string;
  subtype?: string;
  className?: string;
  value?: unknown;
  unserializableValue?: string;
  description?: string;
  objectId?: string;
  preview?: { overflow: boolean; subtype?: string; description?: string; properties: Array<{ name: string; type: string; subtype?: string; value?: string }>; entries?: Array<{ key?: { description?: string; type: string }; value: { description?: string; type: string } }> };
}
const bit = (x: { type: string; subtype?: string; value?: string }): string => (x.type === 'string' ? JSON.stringify(x.value ?? '') : x.type === 'function' ? 'ƒ' : x.type === 'accessor' ? '…' : (x.value ?? x.type));

/** A value in one line, the way it would be typed. */
export function words(v: Remote | undefined): string {
  if (!v) return 'not set yet';
  if (v.type === 'string') return brief(JSON.stringify(v.value));
  if (v.type === 'undefined') return 'undefined';
  if (v.type === 'function') return brief(/^class\b/.test(v.description ?? '') ? (v.description ?? '').split('{')[0]!.trim() : `ƒ ${/^(?:async\s+)?function\*?\s*([\w$]+)/.exec(v.description ?? '')?.[1] ?? ''}()`);
  if (v.type !== 'object' || v.subtype === 'null') return v.unserializableValue ?? String(v.value ?? v.description);
  const { preview: p } = v;
  if (!p || ['error', 'date', 'regexp', 'promise', 'proxy'].includes(v.subtype ?? '')) return brief((v.description ?? 'Object').split('\n')[0]!);
  if (p.entries) return brief(`${v.description ?? ''} {${p.entries.map((e) => `${e.key ? `${e.key.description} → ` : ''}${e.value.description}`).join(', ')}${p.overflow ? ', …' : ''}}`);
  if (v.subtype === 'array' || v.subtype === 'typedarray') return brief(`[${p.properties.map(bit).join(', ')}${p.overflow ? ', …' : ''}]`);
  const name = v.className && v.className !== 'Object' ? `${v.className} ` : '';
  return brief(`${name}{${p.properties.map((x) => `${x.name}: ${bit(x)}`).join(', ')}${p.overflow ? ', …' : ''}}`);
}

interface Scope {
  type: string;
  object: { objectId?: string };
}
interface CallFrame {
  callFrameId: string;
  functionName: string;
  url: string;
  location: { scriptId: string; lineNumber: number };
  scopeChain: Scope[];
  this?: Remote;
}
interface Paused {
  callFrames: CallFrame[];
  reason: string;
  data?: Remote;
  hitBreakpoints?: string[];
}

/** What Node puts around every file. Nobody wrote it, so nobody needs to see it. */
const WRAPPER = new Set(['exports', 'require', 'module', '__filename', '__dirname']);
const GROUP: Readonly<Record<string, CodeVar['group']>> = { local: 'here', block: 'here', catch: 'here', with: 'here', eval: 'here', closure: 'around', module: 'file', script: 'file' };
const STEP: Readonly<Record<CodeStepKind, string>> = { go: 'Debugger.resume', over: 'Debugger.stepOver', into: 'Debugger.stepInto', out: 'Debugger.stepOut', pause: 'Debugger.pause' };

export class NodeDebug implements Debuggee {
  private readonly waiting = new Map<number, { done: (v: never) => void; fail: (e: Error) => void }>();
  private n = 0;
  private frames: CallFrame[] = [];
  private paused = false;
  private readonly set = new Map<string, string>();
  private readonly urls = new Map<string, string>();
  private how: CodeStepKind | null = null;
  private first = true;
  private ended = false;

  private constructor(
    private readonly ws: WebSocket,
    private readonly root: string,
    private readonly tell: (s: Told) => void,
  ) {
    ws.on('message', (raw) => this.hear(JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown }));
    ws.on('close', () => this.over());
    ws.on('error', () => this.over());
  }

  /** Joins a program started with `--inspect-brk` on this port, which waits at its first line until told to go. */
  static async join(port: number, root: string, stops: readonly CodeStop[], tell: (s: Told) => void, alive: () => boolean): Promise<NodeDebug> {
    let url: string | undefined;
    for (let i = 0; i < 600 && !url; i += 1) {
      if (!alive()) throw new Error('It ended before it could be debugged. What it said is in Output.');
      url = await fetch(`http://127.0.0.1:${port}/json/list`)
        .then((r) => r.json() as Promise<Array<{ webSocketDebuggerUrl?: string }>>)
        .then((l) => l[0]?.webSocketDebuggerUrl)
        .catch(() => undefined);
      if (!url) await new Promise((r) => setTimeout(r, 50));
    }
    if (!url) throw new Error('Node didn’t open its debugger in thirty seconds.');
    const ws = new WebSocket(url, { perMessageDeflate: false });
    await new Promise<void>((done, fail) => {
      ws.once('open', () => done());
      ws.once('error', fail);
    });
    const it = new NodeDebug(ws, root, tell);
    await it.ask('NodeRuntime.enable').catch(() => undefined);
    await it.ask('NodeRuntime.notifyWhenWaitingForDisconnect', { enabled: true }).catch(() => undefined);
    await it.ask('Runtime.enable');
    await it.ask('Debugger.enable');
    // Stepping goes through the project's lines, not into Node or packages.
    await it.ask('Debugger.setBlackboxPatterns', { patterns: ['^node:', '/node_modules/', '^$'] }).catch(() => undefined);
    await it.ask('Debugger.setPauseOnExceptions', { state: 'uncaught' });
    await it.stops(stops);
    await it.ask('Runtime.runIfWaitingForDebugger');
    return it;
  }

  private ask<T>(method: string, params: object = {}): Promise<T> {
    if (this.ended) return Promise.reject(new Error('That program has ended.'));
    this.n += 1;
    const id = this.n;
    return new Promise<T>((done, fail) => {
      this.waiting.set(id, { done: done as (v: never) => void, fail });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  private hear(m: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown }): void {
    if (m.id !== undefined) {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.fail(new Error(m.error.message));
      else w?.done(m.result as never);
      return;
    }
    if (m.method === 'Debugger.scriptParsed') {
      const { scriptId, url } = m.params as { scriptId: string; url: string };
      this.urls.set(scriptId, url);
    } else if (m.method === 'Debugger.resumed') {
      this.paused = false;
      this.frames = [];
      this.tell({ state: 'running' });
    } else if (m.method === 'Debugger.paused') this.stopped(m.params as Paused);
    // It ran to its end and waits for the debugger to leave.
    else if (m.method === 'NodeRuntime.waitingForDisconnect') this.end();
  }

  private stopped(p: Paused): void {
    const first = this.first;
    this.first = false;
    // It always waits at its first line. With lines to stop at, those are where the person wants to be.
    if (first && this.set.size && !p.hitBreakpoints?.length) return void this.ask('Debugger.resume').catch(() => undefined);
    this.frames = p.callFrames.slice(0, 60);
    this.paused = true;
    const frames = this.frames.map((f): CodeFrame => {
      const at = this.fileOf(f);
      return { id: f.callFrameId, name: f.functionName || (at ? 'top of the file' : 'Node'), path: at, line: f.location.lineNumber + 1 };
    });
    const error = p.reason === 'exception' || p.reason === 'promiseRejection';
    this.tell({
      state: 'paused',
      why: error ? 'error' : p.hitBreakpoints?.length ? 'line' : first ? 'start' : this.how === 'pause' ? 'asked' : 'step',
      text: error ? brief((p.data?.description ?? words(p.data)).split('\n')[0]!) : null,
      frames: frames.some((f) => f.path) ? frames.filter((f) => f.path) : frames.slice(0, 1),
    });
  }

  private fileOf(f: CallFrame): string | null {
    const url = f.url || this.urls.get(f.location.scriptId) || '';
    // Usually an address, but a file whose types were taken out goes by its plain path.
    if (!url.startsWith('file:') && !isAbsolute(url)) return null;
    try {
      return within(this.root, url.startsWith('file:') ? fileURLToPath(url) : url);
    } catch {
      return null;
    }
  }

  async step(how: CodeStepKind): Promise<void> {
    this.how = how;
    if (this.paused === (how === 'pause')) return;
    await this.ask(STEP[how]);
  }

  async stops(list: readonly CodeStop[]): Promise<void> {
    const want = new Set(list.map((s) => `${s.line}:${s.path}`));
    for (const [key, id] of this.set) {
      if (want.has(key)) continue;
      this.set.delete(key);
      if (id) await this.ask('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => undefined);
    }
    for (const s of list) {
      const key = `${s.line}:${s.path}`;
      if (this.set.has(key)) continue;
      const urlRegex = `^(?:${namesOf(this.root).map((r) => urlOf(`${r}${sep}${s.path.split('/').join(sep)}`)).join('|')})$`;
      this.set.set(key, '');
      const r = await this.ask<{ breakpointId: string }>('Debugger.setBreakpointByUrl', { lineNumber: s.line - 1, urlRegex }).catch(() => null);
      if (r) this.set.set(key, r.breakpointId);
    }
  }

  async vars(frame: string, ref?: string): Promise<CodeVar[]> {
    if (ref) return this.inside(ref, 'here');
    const f = this.frames.find((x) => x.callFrameId === frame);
    if (!f) return [];
    const out: CodeVar[] = [];
    const seen = new Set<string>();
    if (f.this?.objectId && f.this.className !== 'global' && f.this.className !== 'Object') out.push({ name: 'this', value: words(f.this), ref: f.this.objectId, group: 'here' });
    for (const s of f.scopeChain) {
      const group = GROUP[s.type];
      if (!group || !s.object.objectId) continue;
      for (const v of await this.inside(s.object.objectId, group)) {
        if (seen.has(v.name) || (WRAPPER.has(v.name) && s.type !== 'module')) continue;
        seen.add(v.name);
        out.push(v);
      }
    }
    return out;
  }

  private async inside(objectId: string, group: CodeVar['group']): Promise<CodeVar[]> {
    const { result } = await this.ask<{ result: Array<{ name: string; value?: Remote; get?: Remote; enumerable: boolean }> }>('Runtime.getProperties', { objectId, ownProperties: true, generatePreview: true });
    return result
      .filter((x) => x.name !== '__proto__' && (x.enumerable || x.name === 'length' || x.name === 'message'))
      .slice(0, 200)
      .map((x) => ({ name: x.name, value: x.get && !x.value ? 'worked out when read' : words(x.value), ref: x.value?.type === 'object' && x.value.subtype !== 'null' ? (x.value.objectId ?? null) : null, group }));
  }

  async say(frame: string, text: string): Promise<{ value: string; ref: string | null; bad: boolean }> {
    const r = await this.ask<{ result: Remote; exceptionDetails?: { exception?: Remote; text: string } }>('Debugger.evaluateOnCallFrame', { callFrameId: frame, expression: text, generatePreview: true, objectGroup: 'said', silent: true });
    if (r.exceptionDetails) return { value: brief((r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0]!), ref: null, bad: true };
    return { value: words(r.result), ref: r.result.type === 'object' && r.result.subtype !== 'null' ? (r.result.objectId ?? null) : null, bad: false };
  }

  end(): void {
    this.ws.close();
  }
  private over(): void {
    if (this.ended) return;
    this.ended = true;
    this.paused = false;
    for (const w of this.waiting.values()) w.fail(new Error('That program has ended.'));
    this.waiting.clear();
    this.tell({ state: 'ended' });
  }
}
