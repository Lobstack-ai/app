/**
 * Debugging Python: its own `bdb`, which every Python 3 comes with, driven by
 * the small program below over a socket on this computer. Nothing has to be
 * installed. The program being debugged keeps the terminal to itself, so what
 * it prints and asks for works as it always does.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import type { CodeStepKind, CodeStop, CodeVar } from '@harness/core';
import type { Debuggee, Told } from './debugNode.js';

const HELPER = String.raw`# Written by Lobstack Code to debug your program. Safe to delete.
import bdb, json, os, reprlib, socket, sys, threading, traceback, types

port, secret, root, target = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
sys.argv = sys.argv[4:]
line = socket.create_connection(("127.0.0.1", port))
heard = line.makefile("r", encoding="utf-8")
lock = threading.Lock()


def tell(**what):
    with lock:
        line.sendall((json.dumps(what) + "\n").encode("utf-8"))


short = reprlib.Repr()
short.maxstring = short.maxother = short.maxlong = 200
short.maxlist = short.maxtuple = short.maxset = short.maxfrozenset = short.maxdict = short.maxdeque = 12
short.maxlevel = 3


def words(v):
    try:
        return short.repr(v).replace("\n", " ")[:200]
    except Exception as e:
        return "can't be shown: %s" % type(e).__name__


HERE = os.path.normcase(os.path.abspath(__file__))
ROOT = os.path.normcase(os.path.realpath(root)) + os.sep


class Debug(bdb.Bdb):
    def __init__(self):
        super().__init__()
        self.known = {}
        self.refs = {}
        self.next = threading.Semaphore(0)
        self.what = None
        self.frame = None
        self.first = True
        self.asked = False
        self.leaving = None
        self.stops = set()

    def ours(self, frame):
        f = frame.f_code.co_filename
        if f not in self.known:
            p = os.path.normcase(os.path.realpath(f))
            rest = p[len(ROOT):] if p.startswith(ROOT) else None
            self.known[f] = rest is not None and "site-packages" not in rest and not rest.startswith(("venv" + os.sep, ".venv" + os.sep)) and p != HERE
        return self.known[f]

    # Only the project's own lines, never the library's.
    def stop_here(self, frame):
        return self.ours(frame) and super().stop_here(frame)

    # The usual one stops watching when there is nowhere to stop, and then a line added later is never met.
    def set_continue(self):
        self._set_stopinfo(self.botframe, None, -1)

    def set_stops(self, wanted):
        now = {(os.path.join(root, *p.split("/")), n) for p, n in wanted}
        for f, n in self.stops - now:
            self.clear_break(f, n)
        for f, n in now - self.stops:
            self.set_break(f, n)
        self.stops = now

    def user_line(self, frame):
        first, self.first = self.first, False
        at_stop = (self.canonic(frame.f_code.co_filename), frame.f_lineno) in {(self.canonic(f), n) for f, n in self.stops}
        if first and self.stops and not at_stop:
            return self.set_continue()
        why = "asked" if self.asked else "line" if at_stop else "start" if first else "step"
        self.asked = False
        self.wait(frame, why, None)

    # Out of a function lands where it was called from, even when nothing is left to do on that line.
    def user_return(self, frame, value):
        if frame is not self.leaving:
            return
        self.leaving = None
        back = frame.f_back
        while back and not self.ours(back):
            back = back.f_back
        if back:
            self.wait(back, "step", None)

    def wait(self, frame, why, text):
        frames, f = [], frame
        while f and len(frames) < 60:
            if self.ours(f):
                name = f.f_code.co_name
                frames.append((f, {"name": "top of the file" if name == "<module>" else name, "file": os.path.realpath(f.f_code.co_filename), "line": f.f_lineno}))
            f = f.f_back
        self.hold([x[0] for x in frames], [x[1] for x in frames], why, text)
        if why == "error":
            return
        do = self.what
        self.leaving = frame if do == "out" else None
        if do == "over":
            self.set_next(frame)
        elif do == "into":
            self.set_step()
        elif do == "out":
            self.set_return(frame)
        else:
            self.set_continue()

    def hold(self, frames, told, why, text):
        self.refs = {}
        self.frame = frames
        self.what = None
        tell(state="paused", why=why, text=text, frames=told)
        self.next.acquire()
        self.frame = None
        self.refs = {}
        tell(state="running")

    def var(self, name, v, group):
        ref = None
        if isinstance(v, (list, tuple, set, frozenset, dict)) and len(v) or (hasattr(v, "__dict__") and v.__dict__ and not isinstance(v, (type, types.ModuleType, types.FunctionType))):
            ref = str(len(self.refs) + 1)
            self.refs[ref] = v
        return {"name": name, "value": words(v), "ref": ref, "group": group}

    def names(self, scope, group):
        return [self.var(k, v, group) for k, v in list(scope.items())[:200] if not (k.startswith("__") and k.endswith("__")) and not isinstance(v, types.ModuleType)]

    def vars(self, frame, ref):
        if ref:
            v = self.refs[ref]
            if isinstance(v, dict):
                return [self.var(words(k), x, "here") for k, x in list(v.items())[:200]]
            if isinstance(v, (list, tuple, set, frozenset)):
                return [self.var(str(i), x, "here") for i, x in enumerate(list(v)[:200])]
            return [self.var(k, x, "here") for k, x in list(v.__dict__.items())[:200]]
        f = self.frame[int(frame)]
        if f.f_locals is f.f_globals or f.f_code.co_name == "<module>":
            return self.names(f.f_globals, "here")
        mine = self.names(f.f_locals, "here")
        has = {x["name"] for x in mine}
        return mine + [x for x in self.names(f.f_globals, "file") if x["name"] not in has]

    def say(self, frame, text):
        f = self.frame[int(frame)]
        try:
            try:
                v = eval(compile(text, "<asked>", "eval"), f.f_globals, f.f_locals)
            except SyntaxError:
                exec(compile(text, "<asked>", "exec"), f.f_globals, f.f_locals)
                return {"value": "done", "ref": None, "bad": False}
            x = self.var("", v, "here")
            return {"value": x["value"], "ref": x["ref"], "bad": False}
        except BaseException as e:
            return {"value": "%s: %s" % (type(e).__name__, e), "ref": None, "bad": True}


it = Debug()


def listen():
    for raw in heard:
        m = json.loads(raw)
        do, n = m["do"], m.get("id")
        try:
            r = None
            if do == "stops":
                it.set_stops([(s["path"], s["line"]) for s in m["stops"]])
            elif do == "vars":
                r = it.vars(m["frame"], m.get("ref"))
            elif do == "say":
                r = it.say(m["frame"], m["text"])
            elif do == "pause":
                if it.frame is None:
                    it.asked = True
                    it._set_stopinfo(None, None)
            elif it.frame is not None:
                it.what = do
                it.next.release()
            tell(id=n, result=r)
        except BaseException as e:
            tell(id=n, error="%s: %s" % (type(e).__name__, e))


tell(secret=secret)
it.set_stops([(s["path"], s["line"]) for s in json.loads(heard.readline())["stops"]])
threading.Thread(target=listen, daemon=True).start()

sys.path[0] = os.path.dirname(os.path.abspath(target))
space = {"__name__": "__main__", "__file__": target, "__builtins__": __builtins__, "__spec__": None, "__doc__": None, "__package__": None}
made = types.ModuleType("__main__")
made.__dict__.update(space)
sys.modules["__main__"] = made
code = 0
try:
    with open(target, "rb") as f:
        body = compile(f.read(), target, "exec")
    it.run(body, made.__dict__)
except SystemExit as e:
    code = e.code if isinstance(e.code, int) else 0 if e.code is None else 1
    if isinstance(e.code, str):
        print(e.code, file=sys.stderr)
except KeyboardInterrupt:
    code = 130
except BaseException as e:
    sys.settrace(None)
    tb = e.__traceback__
    seen, told = [], []
    while tb:
        if it.ours(tb.tb_frame):
            name = tb.tb_frame.f_code.co_name
            seen.insert(0, tb.tb_frame)
            told.insert(0, {"name": "top of the file" if name == "<module>" else name, "file": os.path.realpath(tb.tb_frame.f_code.co_filename), "line": tb.tb_lineno})
        tb = tb.tb_next
    if seen:
        it.hold(seen, told, "error", ("%s: %s" % (type(e).__name__, e))[:200])
    skip = e.__traceback__
    while skip and not it.ours(skip.tb_frame):
        skip = skip.tb_next
    traceback.print_exception(type(e), e, skip)
    code = 1
sys.stdout.flush()
sys.exit(code)
`;

interface Said {
  id?: number;
  result?: unknown;
  error?: string;
  secret?: string;
  state?: 'paused' | 'running';
  why?: 'start' | 'line' | 'step' | 'error' | 'asked';
  text?: string | null;
  frames?: Array<{ name: string; file: string; line: number }>;
}

export class PythonDebug implements Debuggee {
  private readonly waiting = new Map<number, { done: (v: never) => void; fail: (e: Error) => void }>();
  private n = 0;
  private rest = '';
  private ended = false;

  private constructor(
    private readonly line: Socket,
    private readonly tell: (s: Told) => void,
    private readonly rel: (full: string) => string | null,
  ) {
    line.on('close', () => this.over());
    line.on('error', () => this.over());
  }

  /** Opens the socket and says how to start the program so that it joins. */
  static async open(dir: string): Promise<{ args: (root: string, program: string) => string[]; join: (stops: readonly CodeStop[], tell: (s: Told) => void, rel: (full: string) => string | null, alive: () => boolean) => Promise<PythonDebug>; close: () => void }> {
    mkdirSync(dir, { recursive: true });
    const helper = join(dir, 'lobstack_debug.py');
    writeFileSync(helper, HELPER);
    const secret = randomBytes(18).toString('hex');
    const server: Server = createServer();
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', done);
    });
    const at = server.address();
    const port = at && typeof at === 'object' ? at.port : 0;
    return {
      args: (root, program) => ['-u', helper, String(port), secret, root, program],
      close: () => server.close(),
      join: (stops, tell, rel, alive) =>
        new Promise((done, fail) => {
          const give = (why: string): void => {
            clearInterval(look);
            server.close();
            fail(new Error(why));
          };
          /* A slow Windows machine that reads every new program for viruses needed more than ten. */
          let left = 300;
          const look = setInterval(() => {
            left -= 1;
            if (!alive()) give('It ended before it could be debugged. What it said is in Output.');
            else if (!left) give('Python didn’t start its debugger in thirty seconds.');
          }, 100);
          server.on('connection', (line) => {
            line.setEncoding('utf8');
            let first = '';
            const hello = (chunk: string): void => {
              first += chunk;
              const end = first.indexOf('\n');
              if (end < 0) return first.length > 1000 ? void line.destroy() : undefined;
              line.off('data', hello);
              let ok = false;
              try {
                ok = (JSON.parse(first.slice(0, end)) as Said).secret === secret;
              } catch {
                /* not ours */
              }
              if (!ok) return void line.destroy();
              clearInterval(look);
              server.close();
              const it = new PythonDebug(line, tell, rel);
              line.on('data', (c: string) => it.hear(c));
              line.write(`${JSON.stringify({ stops })}\n`);
              done(it);
              it.hear(first.slice(end + 1));
            };
            line.on('data', hello);
          });
        }),
    };
  }

  private hear(chunk: string): void {
    this.rest += chunk;
    for (let end = this.rest.indexOf('\n'); end >= 0; end = this.rest.indexOf('\n')) {
      const m = JSON.parse(this.rest.slice(0, end)) as Said;
      this.rest = this.rest.slice(end + 1);
      if (m.id != null) {
        const w = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) w?.fail(new Error(m.error));
        else w?.done(m.result as never);
      } else if (m.state === 'running') this.tell({ state: 'running' });
      else if (m.state === 'paused') this.tell({ state: 'paused', why: m.why ?? 'step', text: m.text ?? null, frames: (m.frames ?? []).map((f, i) => ({ id: String(i), name: f.name, path: this.rel(f.file), line: f.line })) });
    }
  }
  private ask<T>(what: object): Promise<T> {
    if (this.ended) return Promise.reject(new Error('That program has ended.'));
    this.n += 1;
    const id = this.n;
    return new Promise<T>((done, fail) => {
      this.waiting.set(id, { done: done as (v: never) => void, fail });
      this.line.write(`${JSON.stringify({ id, ...what })}\n`);
    });
  }

  step(how: CodeStepKind): Promise<void> {
    return this.ask({ do: how });
  }
  stops(list: readonly CodeStop[]): Promise<void> {
    return this.ask({ do: 'stops', stops: list });
  }
  vars(frame: string, ref?: string): Promise<CodeVar[]> {
    return this.ask({ do: 'vars', frame, ...(ref ? { ref } : {}) });
  }
  say(frame: string, text: string): Promise<{ value: string; ref: string | null; bad: boolean }> {
    return this.ask({ do: 'say', frame, text });
  }
  end(): void {
    this.line.destroy();
  }
  private over(): void {
    if (this.ended) return;
    this.ended = true;
    for (const w of this.waiting.values()) w.fail(new Error('That program has ended.'));
    this.waiting.clear();
    this.tell({ state: 'ended' });
  }
}
