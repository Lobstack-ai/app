/**
 * The app's real daemon, started with no window, and the socket a window uses.
 *
 * The same way scripts/perf-baseline.mjs starts it: from source through tsx,
 * in a throwaway data folder, with nothing inherited that could point it at a
 * real install, a real key or a real shell. No `--engine` flag, on purpose:
 * the engine is chosen afterwards with `provider.set`, exactly as Settings
 * does, so what runs is the BYOK path a person would set up by hand.
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function portOpen(port) {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(250, () => finish(false));
  });
}

/** A port nothing is listening on, from `start` upwards. */
export async function freePort(start) {
  for (let port = start; port < start + 200; port += 1) {
    if (!(await portOpen(port))) return port;
  }
  throw new Error(`No free port between ${start} and ${start + 200}.`);
}

export async function startDaemon({ root, dataDir, workDir, port, node = process.execPath }) {
  const tsx = createRequire(join(root, 'packages/server/package.json')).resolve('tsx/cli');
  const env = { ...process.env, HARNESS_DATA_DIR: dataDir, HARNESS_PRODUCT_CONFIG: join(root, 'product.config.json') };
  for (const key of Object.keys(env)) {
    if (/^(HARNESS_(TOKEN|VAULT_KEY|SECRETS|DEV|DB|ENGINE|SHELL_.*|PACKAGED|NOTIFY.*|PUBLIC_URL|WORK_DIR)|LOBSTACK_.*)$/.test(key)) {
      delete env[key];
    }
  }
  const args = [tsx, 'src/main.ts', `--data-dir=${dataDir}`, `--port=${port}`, `--work-dir=${workDir}`, '--log-level=info'];
  const child = spawn(node, args, {
    cwd: join(root, 'packages/server'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  /* The last lines it printed, kept for a crash report: nothing else would show why it stopped. */
  const lines = [];
  let partial = '';
  const keep = (stream) => (chunk) => {
    const text = partial + String(chunk);
    const parts = text.split(/\r?\n/);
    partial = parts.pop() ?? '';
    for (const line of parts) lines.push(`${stream}: ${line}`);
    if (lines.length > 400) lines.splice(0, lines.length - 400);
  };
  child.stdout.on('data', keep('out'));
  child.stderr.on('data', keep('err'));
  const output = () => [...lines, ...(partial ? [partial] : [])].join('\n');
  let exited = null;
  let stopping = false;
  const exitListeners = new Set();
  const onGone = (code, signal) => {
    if (exited) return;
    exited = { code, signal, at: new Date().toISOString() };
    if (!stopping) for (const l of exitListeners) l(exited);
  };
  // `exit` is the process; `close` is its pipes. Either may come first, so both are watched.
  child.once('exit', onGone);
  child.once('close', onGone);
  child.once('error', (err) => {
    lines.push(`err: could not run the app: ${err.message}`);
    onGone(null, null);
  });

  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) break;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) break;
    await sleep(250);
  }
  if (exited || Date.now() > deadline) {
    if (!exited) child.kill();
    throw new Error(`The app did not start${exited ? ` (it stopped with code ${exited.code ?? exited.signal})` : ' within two minutes'}.\n${output().split('\n').slice(-40).join('\n')}`);
  }

  return {
    pid: child.pid,
    token: readFileSync(join(dataDir, 'token'), 'utf8').trim(),
    output,
    /** The last `n` lines it printed, stdout and stderr together, in order. */
    lastLines: (n) => output().split('\n').slice(-n).join('\n'),
    /** Called once if it stops on its own (not through `stop`). */
    onExit(listener) {
      exitListeners.add(listener);
    },
    get exited() {
      return exited;
    },
    async stop() {
      stopping = true;
      if (exited) return;
      child.kill('SIGTERM');
      const until = Date.now() + 10_000;
      while (!exited && Date.now() < until) await sleep(50);
      if (!exited) child.kill('SIGKILL');
    },
  };
}

/** The socket, the way the window uses it: request/response frames plus events. */
export function openSocket({ root, port, token, timeoutMs = 60_000 }) {
  const WebSocket = createRequire(join(root, 'packages/server/package.json'))('ws');
  return new Promise((resolveOpen, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, ['lobstack.v1', `auth.${token}`]);
    const pending = new Map();
    const listeners = new Set();
    let next = 0;
    ws.on('message', (data) => {
      let frame;
      try {
        frame = JSON.parse(String(data));
      } catch {
        return;
      }
      if (frame.t === 'res') {
        const waiter = pending.get(frame.id);
        pending.delete(frame.id);
        if (!waiter) return;
        if (frame.ok) waiter.resolve(frame.result);
        else waiter.reject(new Error(`${waiter.method}: ${frame.error?.message ?? 'failed'}`));
      } else if (frame.t === 'evt') {
        for (const listener of listeners) {
          try {
            listener(frame.event, frame.data);
          } catch {
            // one bad listener must not stop the others
          }
        }
      }
    });
    const closeListeners = new Set();
    let closed = false;
    ws.once('error', reject);
    // A closed socket answers nothing: fail every waiting call now, not after its timeout.
    ws.on('close', (code) => {
      closed = true;
      for (const [id, waiter] of pending) {
        pending.delete(id);
        waiter.reject(new Error(`${waiter.method}: the connection to the app closed`));
      }
      for (const l of closeListeners) l(code);
    });
    ws.once('open', () =>
      resolveOpen({
        call(method, params = {}) {
          return new Promise((res, rej) => {
            if (closed) {
              rej(new Error(`${method}: the connection to the app closed`));
              return;
            }
            const id = String((next += 1));
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method}: no answer in ${Math.round(timeoutMs / 1000)} seconds`));
            }, timeoutMs);
            pending.set(id, {
              method,
              resolve: (v) => {
                clearTimeout(timer);
                res(v);
              },
              reject: (e) => {
                clearTimeout(timer);
                rej(e);
              },
            });
            ws.send(JSON.stringify({ t: 'req', id, method, params }));
          });
        },
        on(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onClose(listener) {
          closeListeners.add(listener);
        },
        get closed() {
          return closed;
        },
        close() {
          closeListeners.clear();
          ws.close();
        },
      }),
    );
  });
}
