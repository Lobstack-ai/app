import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CodePlace } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { useMachine } from '../machine.js';
import { useModels } from '../models.js';
import { homeOf, programs, run } from './run.js';
import { homely, matches, pipe, resolve, split, suggest, tokens, type Known, type Reply } from './words.js';

/** Lobstack Shell's memory: what was typed and what came back. It stays while LobstackOS is open, whichever window shows it. */

export interface Said {
  id: number;
  /** Null for a line the shell says by itself. */
  line: string | null;
  prompt: string;
  /** Null while it is still working on it. */
  reply: Reply | null;
}
class Board {
  said: Said[] = [];
  history: string[] = [];
  cwd: string | null = null;
  #n = 0;
  readonly heard = new Set<() => void>();
  #now = 0;
  changed(): void {
    this.#now += 1;
    this.heard.forEach((h) => h());
  }
  now = (): number => this.#now;
  hear = (h: () => void): (() => void) => {
    this.heard.add(h);
    return () => this.heard.delete(h);
  };
  add(line: string | null, prompt: string, reply: Reply | null): number {
    this.#n += 1;
    this.said = [...this.said.slice(-300), { id: this.#n, line, prompt, reply }];
    this.changed();
    return this.#n;
  }
  answer(id: number, reply: Reply): void {
    this.said = this.said.map((x) => (x.id === id ? { ...x, reply } : x));
    this.changed();
  }
  clear(): void {
    this.said = [];
    this.changed();
  }
}
const boards = new Map<string, Board>();
const boardOf = (key: string): Board => {
  const had = boards.get(key);
  if (had) return had;
  const b = new Board();
  boards.set(key, b);
  return b;
};

export interface LobstackShell {
  said: readonly Said[];
  history: readonly string[];
  prompt: string;
  busy: boolean;
  known: Known;
  suggest: (v: string) => string;
  matches: (v: string) => string[];
  run: (line: string) => Promise<void>;
  say: (reply: Reply) => void;
  /** Something typed, and what it came to, worked out elsewhere. */
  answer: (line: string, reply: Reply) => void;
  /** A line given up with Ctrl C. */
  drop: (line: string) => void;
  clear: () => void;
}

/** `key`: whose memory. `place`: the project Astac's files are in. `other`: something this shell has no word for; true when it was taken. */
export function useShell(key: string, { place, watch, other }: { place: CodePlace | null; watch: () => void; other?: (line: string) => boolean }): LobstackShell {
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const machine = useMachine();
  const board = boardOf(key);
  useSyncExternalStore(board.hear, board.now, board.now);
  const [home, setHome] = useState<string | null>(null);
  const [here, setHere] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const cwd = board.cwd ?? home ?? '';

  useEffect(() => {
    let live = true;
    void actions.transport.request('files.places', {}).then((r) => live && setHome(homeOf(r.places)), () => undefined);
    return () => {
      live = false;
    };
  }, [actions]);
  /* What Tab can finish: the folder it stands in, and the project's programs. */
  useEffect(() => {
    if (!cwd) return undefined;
    let live = true;
    void actions.transport.request('files.list', { path: cwd }).then((r) => live && setHere(r.entries.filter((e) => e.kind === 'folder' && !e.name.startsWith('.')).map((e) => e.name)), () => undefined);
    return () => {
      live = false;
    };
  }, [actions, cwd]);
  const repoId = place?.repoId;
  const threadId = place?.threadId;
  useEffect(() => {
    if (!repoId) return undefined;
    let live = true;
    void actions.transport.request('code.files', { repoId, ...(threadId ? { threadId } : {}) }).then((r) => live && setFiles(programs(r.files).map((f) => f.slice(f.lastIndexOf('/') + 1))), () => undefined);
    return () => {
      live = false;
    };
  }, [actions, repoId, threadId]);

  const space = state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.name ?? '';
  const name = (space.trim().split(/\s+/)[0] || 'lobstack').toLowerCase();
  const prompt = home && cwd && cwd !== home ? `${name} ${homely(cwd, home)} ›` : `${name} ›`;
  const bots = state.bots;
  const known = useMemo<Known>(
    () => ({ agents: bots.filter((b) => !b.archived).map((b) => b.name), models: (models?.models ?? []).filter((m) => m.pays).map((m) => m.name), programs: files, here }),
    [bots, models, files, here],
  );

  const go = useCallback(
    async (typed: string): Promise<void> => {
      const line = typed.trim();
      if (line === 'clear') {
        board.history.push(line);
        return board.clear();
      }
      if (!line) return void board.add('', prompt, { text: '' });
      if (board.history.at(-1) !== line) board.history.push(line);
      const [first = '', ...filters] = split(line);
      const [word = '', ...rest] = tokens(first);
      if (other?.(line)) return;
      const id = board.add(line, prompt, null);
      let reply = await run(word.toLowerCase(), rest, { actions, models, machine, home, cwd, cd: (to) => void (board.cwd = resolve(to, to, home ?? to)), history: board.history, place, watch });
      for (const f of filters) reply = pipe(reply, f);
      board.answer(id, reply);
    },
    [actions, board, cwd, home, machine, models, other, place, prompt, watch],
  );

  return {
    said: board.said,
    history: board.history,
    prompt,
    busy: board.said.some((x) => x.reply === null),
    known,
    suggest: (v) => suggest(v, board.history, known),
    matches: (v) => matches(v, known),
    run: go,
    say: (reply) => void board.add(null, prompt, reply),
    answer: (line, reply) => void board.add(line, prompt, reply),
    drop: (line) => void board.add(`${line}^C`, prompt, { text: '' }),
    clear: () => board.clear(),
  };
}
