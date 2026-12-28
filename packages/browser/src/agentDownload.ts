/**
 * A file a page in an agent's browser wants to download.
 *
 * Nothing an agent does saves a file on the computer by itself. Chromium
 * brings the file to its own temporary folder; this asks the daemon, over the
 * socket human checks use (humanCheck.ts), and the daemon asks the person. On
 * a yes the daemon copies it into Downloads. On a no, or with nobody to ask,
 * it is deleted. The agent does not wait: it is told the person was asked.
 */

import { connect } from 'node:net';

export interface DownloadAsk {
  name: string;
  /** The site it came from. */
  host: string;
  /** The person has the browser: pressing the link was their yes. */
  person: boolean;
  /** Where Chromium put the whole file, once it is all there. Rejects when it did not arrive. */
  file: () => Promise<string>;
}
export type DownloadOutcome = 'saved' | 'declined' | 'failed';
export type DownloadAsker = (ask: DownloadAsk) => Promise<DownloadOutcome>;

export function downloadAsker(env: NodeJS.ProcessEnv = process.env): DownloadAsker {
  const path = env.HARNESS_CHECK_SOCKET?.trim();
  const token = env.HARNESS_LIVE_TOKEN?.trim();
  const botId = env.HARNESS_BOT_ID?.trim();
  if (!path || !token || !botId) return () => Promise.resolve('declined');
  return (ask) =>
    new Promise((resolve) => {
      const socket = connect(path);
      const say = (msg: Record<string, unknown>): void => void socket.write(`${JSON.stringify(msg)}\n`);
      const done = (how: DownloadOutcome): void => {
        resolve(how);
        socket.destroy();
      };
      let buffer = '';
      socket.setEncoding('utf8');
      socket.once('connect', () => {
        say({ type: 'hello', token });
        say({ type: 'download', botId, threadId: env.HARNESS_THREAD_ID?.trim() || null, name: ask.name, host: ask.host, person: ask.person });
      });
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          let said: { type?: string; outcome?: string };
          try {
            said = JSON.parse(line) as typeof said;
          } catch {
            return done('failed');
          }
          if (said.type === 'answer') {
            if (said.outcome !== 'continue') return done('declined');
            ask.file().then((file) => say({ type: 'file', path: file }), () => done('failed'));
          } else if (said.type === 'kept') return done(said.outcome === 'saved' ? 'saved' : 'failed');
        }
      });
      socket.on('error', () => done('failed'));
      socket.on('close', () => done('failed'));
    });
}
