/**
 * Files agents want to download, waiting for the person (the browser's end:
 * browser/src/agentDownload.ts). Kept in memory: an ask is gone when the
 * agent's browser is.
 */

import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { basename } from 'node:path';
import type { AgentDownload, WebDownload } from '@harness/core';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import { downloadName, keepFile } from './webBrowser.js';

/** As many as fit in a list. Past this a page is not asking, it is flooding. */
const MOST = 5;

interface Waiting {
  ask: AgentDownload;
  answer: (yes: boolean) => void;
}

export class AgentDownloads {
  private readonly waiting = new Map<string, Waiting>();

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly opts: {
      folder: () => string;
      /** The agent's name and the job it is on. Null when there is no such agent. */
      about: (botId: string, threadId: string | null) => { name: string; job: string } | null;
      /** Put it in the list of downloads the person sees. */
      brought: (d: WebDownload) => void;
    },
  ) {}

  list(): AgentDownload[] {
    return [...this.waiting.values()].map((w) => w.ask);
  }

  answer(id: string, yes: boolean): boolean {
    const w = this.waiting.get(id);
    w?.answer(yes);
    return w !== undefined;
  }

  private tell(): void {
    this.bus.emit('browser.downloads', { downloads: this.list() });
  }

  /** One ask, on its own connection, from the first message to the file in Downloads. */
  async take(socket: Socket, msg: Record<string, unknown>, next: () => Promise<Record<string, unknown> | null>): Promise<void> {
    const say = (m: Record<string, unknown>): void => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(m)}\n`);
    };
    const botId = typeof msg.botId === 'string' ? msg.botId : '';
    const who = this.opts.about(botId, typeof msg.threadId === 'string' ? msg.threadId : null);
    const mine = this.list().filter((a) => a.botId === botId).length;
    if (!who || mine >= MOST) {
      say({ type: 'answer', outcome: 'skip' });
      return void socket.end();
    }
    const name = downloadName(String(msg.name ?? ''));
    const from = /^[a-z0-9.:[\]-]{1,260}$/i.test(String(msg.host)) ? String(msg.host) : '';
    let yes = msg.person === true;
    if (!yes) {
      const id = `agd_${randomBytes(6).toString('hex')}`;
      yes = await new Promise<boolean>((resolve) => {
        const gone = (): void => resolve(false);
        socket.once('close', gone);
        this.waiting.set(id, { ask: { id, botId, job: who.job, name, from, size: null }, answer: resolve });
        this.tell();
      });
      this.waiting.delete(id);
      this.tell();
    }
    say({ type: 'answer', outcome: yes ? 'continue' : 'skip' });
    if (!yes) return void socket.end();
    const file = await next();
    try {
      if (typeof file?.path !== 'string') throw new Error('the file did not arrive');
      const to = await keepFile(file.path, this.opts.folder(), name);
      const { size } = await stat(to);
      this.opts.brought({ id: randomBytes(4).toString('hex'), by: { id: botId, name: who.name }, name: basename(to), from, state: 'done', got: size, total: size, path: to, at: new Date().toISOString() });
      say({ type: 'kept', outcome: 'saved' });
    } catch (err) {
      log().warn('browser', 'a file an agent downloaded could not be kept', { err });
      say({ type: 'kept', outcome: 'failed' });
    }
    socket.end();
  }
}
