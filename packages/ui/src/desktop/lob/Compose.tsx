import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { DEFAULT_EFFORT, MAX_ATTACHMENTS_PER_MESSAGE, astacProgram, botRuntime, joinNames, teamWording, type Bot, type FileEntry } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, channelById, presenceFor } from '../../state/store.js';
import { engineHasEffort } from '../../components/EffortPicker.js';
import { chooseWork, useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { filesFrom, human, readFiles, type PendingAttachment } from '../../lib/attach.js';
import { displayChannelName } from '../../lib/channel.js';
import { onComposerFill, takeQueuedFill } from '../../lib/composerFill.js';
import { imeComposing } from '../../lib/ime.js';
import { workChoices } from '../../lib/runtimes.js';
import { runToStop } from '../../lib/working.js';
import { ModelButton } from '../ModelPicker.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { iconFor, Tile } from './FileTile.js';
import { hearGiven, takeGiven } from './giveFiles.js';
import { askAbout } from './askAbout.js';
import { voice } from './voice.js';

/** The message box: words, files, who does the work, and your voice. */

const SEND = 'M12 18V6M7 11l5-5 5 5';
const drafts = new Map<string, string>();

export interface ComposeHandle {
  take: (files: readonly File[]) => void;
}

function useBlocked(bot: Bot | undefined): string | null {
  const state = useAppState();
  if (state.status === 'failed') return 'Lobstack isn’t running on this computer. Nothing sends until it’s back';
  if (state.status !== 'open') return 'Reconnecting. You can send again in a moment';
  if (bot && presenceFor(state, bot.id).budgetPaused) return `${bot.name} is paused: it has used its money for the month. Raise its limit in Manage`;
  return null;
}

export const Compose = forwardRef<ComposeHandle, { onPicking: (open: boolean) => void }>(function Compose({ onPicking }, handle): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const thread = state.thread;
  const threadId = thread?.id ?? null;
  const channel = channelById(state, thread?.channelId);
  const team = channel?.kind === 'channel' ? channel : undefined;
  const bot = botById(state, thread?.botId);
  const who = team ? displayChannelName(team.name) : (bot?.name ?? 'Agent');
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingAttachment[]>([]);
  const [menu, setMenu] = useState(false);
  const [behind, setBehind] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const blocked = useBlocked(team ? undefined : bot);
  const now = useRef({ text, files });
  now.current = { text, files };

  /* A draft belongs to its conversation, and waits there. */
  useEffect(() => {
    const queued = threadId ? takeQueuedFill() : null;
    setText(queued ?? (threadId ? (drafts.get(threadId) ?? '') : ''));
    setBehind(false);
    if (queued) requestAnimationFrame(() => caret(queued.length));
    return () => {
      if (!threadId) return;
      if (now.current.text.trim()) drafts.set(threadId, now.current.text);
      else drafts.delete(threadId);
      for (const f of now.current.files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      setFiles([]);
    };
  }, [threadId]);
  const caret = (at: number): void => {
    field.current?.focus({ preventScroll: true });
    field.current?.setSelectionRange(at, at);
  };
  useEffect(
    () =>
      onComposerFill((value) => {
        takeQueuedFill();
        setText(value);
        requestAnimationFrame(() => caret(value.length));
      }),
    [],
  );

  /* One line, growing with what is typed. */
  useEffect(() => {
    const el = field.current;
    if (!el) return undefined;
    const fit = (): void => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    if (form.current) ro?.observe(form.current);
    return () => ro?.disconnect();
  }, [text]);

  const take = useCallback(
    async (given: readonly File[]): Promise<void> => {
      if (given.length === 0) return;
      const got = await readFiles(given, now.current.files.length);
      if (got.attachments.length > 0) setFiles((had) => [...had, ...got.attachments]);
      if (got.refusals.length > 0) actions.store.toast('warn', got.refusals[0]!.replace(/\.$/, ''));
      field.current?.focus({ preventScroll: true });
    },
    [actions],
  );
  /* Something for this conversation from elsewhere: a picture of the screen, a spreadsheet for an accountant. */
  useEffect(() => {
    if (!threadId) return undefined;
    const got = (): void => void take(takeGiven());
    got();
    return hearGiven(got);
  }, [threadId, take]);
  useImperativeHandle(handle, () => ({ take: (f) => void take(f) }), [take]);
  const drop = (key: string): void =>
    setFiles((had) => {
      const going = had.find((f) => f.key === key);
      if (going?.previewUrl) URL.revokeObjectURL(going.previewUrl);
      return had.filter((f) => f.key !== key);
    });

  /* In a team: "@Ana and @Ben" are the agents who answer. */
  const members = useMemo(() => (team ? team.memberBotIds.flatMap((id) => botById(state, id) ?? []).filter((b) => !b.archived) : []), [team, state.bots]);
  const named = useMemo(() => {
    if (!text.includes('@')) return [];
    return members
      .flatMap((b) => {
        const m = new RegExp(`(?:^|[\\s(\\[{])@${b.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[ \\t]+')}(?![A-Za-z0-9_-])`, 'i').exec(text);
        return m ? [{ b, at: m.index }] : [];
      })
      .sort((a, b) => a.at - b.at)
      .map((x) => x.b);
  }, [members, text]);
  const names = named.map((b) => b.name);
  const turns = named.length < 2 ? null : teamWording(text.replace(/@\S+/g, ' ')) === 'parallel' ? `${names[0]} leads. ${joinNames(names)} work on it together, and you get one answer` : `${joinNames(names)} take turns, each building on the last`;
  /* "@An": the team's agents to pick from. */
  const at = /(?:^|\s)@([\w-]*)$/.exec(text.slice(0, field.current?.selectionStart ?? text.length));
  const [skipped, setSkipped] = useState<string | null>(null);
  const offers = team && at && skipped !== text ? members.filter((b) => b.name.toLowerCase().startsWith(at[1]!.toLowerCase()) && b.name.toLowerCase() !== at[1]!.toLowerCase()).slice(0, 6) : [];
  const [offer, setOffer] = useState(0);
  const pickName = (b: Bot): void => {
    const end = field.current?.selectionStart ?? text.length;
    const start = end - (at?.[1]?.length ?? 0) - 1;
    const next = `${text.slice(0, start)}@${b.name} ${text.slice(end)}`;
    setText(next);
    setOffer(0);
    requestAnimationFrame(() => caret(start + b.name.length + 2));
  };

  const send = (): void => {
    const body = text.trim();
    if ((!body && files.length === 0) || blocked || !thread) return;
    const clear = (): void => {
      drafts.delete(thread.id);
      setText('');
      setBehind(false);
      for (const f of files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      setFiles([]);
    };
    const first = named.length > 0 && new RegExp(`^@${named[0]!.name}\\b`, 'i').test(body) ? named[0] : undefined;
    if (behind && body) {
      const to = first ?? bot;
      if (!to) return;
      void actions.ask('job.create', { threadId: thread.id, botId: to.id, brief: body.replace(/^@[\w-]+(?: [\w-]+)*\s*/, '') });
      return clear();
    }
    void actions.send(
      body,
      first?.id,
      files.map((f) => ({ name: f.name, mediaType: f.mediaType, dataBase64: f.dataBase64 })),
      engineHasEffort(state.engine) && !team ? (bot?.thinkingDefault ?? DEFAULT_EFFORT) : undefined,
    );
    clear();
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (imeComposing(e)) return;
    if (offers.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        return setOffer((offer + (e.key === 'ArrowDown' ? 1 : offers.length - 1)) % offers.length);
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return pickName(offers[Math.min(offer, offers.length - 1)]!);
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        return setSkipped(text);
      }
    }
    if (e.key === 'Escape' && !text.trim() && files.length === 0) {
      const going = runToStop(state.runs);
      if (!going) return;
      e.preventDefault();
      e.stopPropagation();
      void actions.interrupt(going.id);
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  useEffect(() => {
    if (!menu) return undefined;
    form.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent): void => {
      if (!(e.target as HTMLElement).closest('.p-ch-menu, [data-plus]')) setMenu(false);
    };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [menu]);
  const item = (i: 'folder' | 'upload' | 'image' | 'clock' | 'check', words: string, run: () => void): JSX.Element => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setMenu(false);
        run();
      }}
    >
      <G i={i} s={16} />
      <span>{words}</span>
    </button>
  );

  const runtime = bot ? botRuntime(bot) : null;
  return (
    <form
      ref={form}
      className={p('ask ch-ask', (files.length > 0 || behind) && 'has')}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {blocked ? (
        <div className="lob-line" role="status">
          {blocked}
        </div>
      ) : turns ? (
        <div className="lob-line" role="status">
          {turns}
        </div>
      ) : null}
      {files.length > 0 || behind ? (
        <div className={p('ch-tray')}>
          {files.map((f) => (
            <Tile key={f.key} name={f.name} note={human(f.bytes)} mediaType={f.mediaType} picture={f.previewUrl} onRemove={() => drop(f.key)} />
          ))}
          {behind ? (
            <span className={p('att rm')} role="group" aria-label="In the background">
              <span className={p('att-i')}>
                <G i="clock" s={16} />
              </span>
              <span className={p('two')}>
                <span>In the Background</span>
                <small className={p('muted')}>{who} plans it, and you approve the plan</small>
              </span>
              <button type="button" className={p('att-x')} aria-label="Do it here instead" onClick={() => setBehind(false)}>
                <G i="x" s={12} />
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className={p('ch-row')}>
        <button type="button" ref={plus} data-plus className={p('btn ghost icon')} aria-label="Add files" aria-haspopup="menu" aria-expanded={menu} disabled={blocked !== null} onClick={() => setMenu(!menu)}>
          <G i="plus" s={18} />
        </button>
        <textarea
          id="lob-say"
          ref={field}
          rows={1}
          value={text}
          disabled={blocked !== null}
          placeholder={`Message ${who}`}
          aria-label={`Message ${who}`}
          autoComplete="off"
          aria-expanded={team ? offers.length > 0 : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setOffer(0);
          }}
          onKeyDown={onKey}
          onPaste={(e) => {
            const got = filesFrom(e.clipboardData);
            if (got.length === 0) return;
            e.preventDefault();
            void take(got);
          }}
        />
        {bot && !team && !astacProgram(runtime) ? (
          <ModelButton
            value={runtime ?? ''}
            ctx={`agent:${bot.id}`}
            onPick={(id) => {
              const c = workChoices(state.models, own, runtime).find((x) => (x.runtime ?? '') === id);
              void chooseWork(actions, bot, c ?? ({ runtime: id || null } as Parameters<typeof chooseWork>[2]));
            }}
          />
        ) : null}
        {bot && !team && threadId ? (
          <button type="button" className={p('btn ghost icon')} aria-label={`Talk to ${who}`} disabled={blocked !== null} onClick={() => voice.start(actions, bot.id, threadId)}>
            <G i="mic" s={16} />
          </button>
        ) : null}
        <button type="submit" className={p('send')} aria-label="Send" aria-keyshortcuts="Enter" disabled={blocked !== null}>
          <G d={SEND} s={16} w={2} />
        </button>
      </div>
      {menu ? (
        <div
          className={p('ch-menu')}
          role="menu"
          onKeyDown={(e) => {
            const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
            const k = all.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setMenu(false);
              plus.current?.focus();
            }
          }}
        >
          {item('folder', 'From Files', () => onPicking(true))}
          {item('upload', 'Upload From This Computer', () => picker.current?.click())}
          {item('image', 'Something on My Screen', () => askAbout.open({ to: who, give: (f) => void take([f]) }))}
          {!team && bot ? item(behind ? 'check' : 'clock', 'Do It in the Background', () => (setBehind(!behind), field.current?.focus())) : null}
        </div>
      ) : null}
      {offers.length > 0 ? (
        <div className={p('ch-menu')} role="listbox" aria-label="Agents in this team">
          {offers.map((b, i) => (
            <button key={b.id} type="button" role="option" aria-selected={i === offer} className={i === offer ? 'lob-on' : undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => pickName(b)}>
              <G i="users" s={16} />
              <span>{b.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      <input
        ref={picker}
        type="file"
        id="ch-file"
        multiple
        hidden
        onChange={(e) => {
          void take([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </form>
  );
});

/** Files on this computer, to hand over: just the ticked ones. */
export function PickFiles({ who, onClose, onPick }: { who: string; onClose: () => void; onPick: (files: File[]) => void }): JSX.Element {
  const actions = useActions();
  const [list, setList] = useState<Array<FileEntry & { at: string }> | null>(null);
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      const places = (await actions.ask('files.places', {}))?.places.filter((x) => ['desktop', 'documents', 'downloads', 'pictures'].includes(x.id)) ?? [];
      const got = await Promise.all(places.map(async (x) => ((await actions.transport.request('files.list', { path: x.path }).catch(() => null))?.entries ?? []).map((f) => ({ ...f, at: x.name }))));
      const all = got
        .flat()
        .filter((f) => f.kind === 'file' && !f.hidden)
        .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''));
      if (live) setList(all.slice(0, 40));
    })();
    return () => {
      live = false;
    };
  }, [actions]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);
  const add = async (): Promise<void> => {
    setBusy(true);
    const out: File[] = [];
    for (const path of sel) {
      const f = list?.find((x) => x.path === path);
      const got = await actions.transport.request('files.preview', { path }).catch((e: unknown) => ({ kind: 'none' as const, why: e instanceof Error ? e.message : 'That file didn’t open' }));
      if (!f) continue;
      if (got.kind === 'none') actions.store.toast('warn', got.why.replace(/\.$/, ''));
      else if (got.kind === 'text' && got.truncated) actions.store.toast('warn', `${f.name} is too long to send. Put it in a folder ${who} can read instead`);
      else if (got.kind === 'text') out.push(new File([got.text], f.name, { type: 'text/plain' }));
      else out.push(new File([Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0))], f.name, { type: got.mime }));
    }
    setBusy(false);
    onClose();
    if (out.length > 0) onPick(out);
  };
  return (
    <>
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('st-sheet ch-pick')} role="dialog" aria-modal="true" aria-label={`Pick files for ${who}`}>
        <div className={p('row g8')}>
          <b className={p('grow')}>Give {who} Files</b>
          <small className={p('muted')}>{who} gets read access to just these</small>
        </div>
        <div className={p('ch-pl')}>
          {list?.map((f) => (
            <label key={f.path} className={p('ch-pi')}>
              <input type="checkbox" checked={sel.has(f.path)} disabled={!sel.has(f.path) && sel.size >= MAX_ATTACHMENTS_PER_MESSAGE} onChange={(e) => setSel((s) => new Set(e.target.checked ? [...s, f.path] : [...s].filter((x) => x !== f.path)))} />
              <span className={p('att-i')}>
                <G i={iconFor({ name: f.name, mediaType: '' })} s={16} />
              </span>
              <span className={p('two grow')}>
                <span className={p('clip')}>{f.name}</span>
                <small className={p('muted')}>
                  {f.at}
                  {f.size !== null ? ` · ${human(f.size)}` : ''}
                </small>
              </span>
            </label>
          ))}
          {list === null ? <p className={p('muted')}>Looking in your folders…</p> : list.length === 0 ? <p className={p('muted')}>Nothing on your Desktop or in Documents, Downloads or Pictures yet</p> : null}
        </div>
        <div className={p('row g8')} style={{ marginTop: 12 }}>
          <span className={p('grow')} />
          <Btn kind="subtle" onClick={onClose} autoFocus>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || sel.size === 0} onClick={() => void add()}>
            {busy ? 'Adding…' : 'Add'}
          </Btn>
        </div>
      </div>
    </>
  );
}
