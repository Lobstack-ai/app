import { useAsked } from '../windowAsk.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MailAccount, MailBoxId, MailFolders, MailMessage, MailOutgoing, MailRow, MailThread } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { sameService } from '../../lib/connector.js';
import { BotSigil } from '../../components/Sigil.js';
import { toastApproved } from '../../components/ApprovalCard.js';
import { InboxCard } from '../../views/ApprovalInbox.js';
import { Face, Me } from '../faces.js';
import { filesAt, filesChanged } from '../filesAt.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Link, Nav, Nothing, Older, Pop, Side, Sure, WindowKeys } from '../parts.js';
import { MailAccountSheet } from './MailAccounts.js';
import { Compose, type Letter } from './MailCompose.js';
import { Message } from './MailRead.js';
import { aboutRow, answerTo, forwarded, fwdSubject, nameOf, reSubject, typed, whenShort } from './mailWords.js';

/**
 * Mail: the person's own email, on the design's three columns.
 *
 * It is read from their mail server through the daemon (server
 * mail/service.ts) and never kept here. Agents have no part in it: one that
 * works with email does it through an app from the Store and asks before it
 * sends, and what it is asking about is under Needs Approval.
 */

const BOXES: ReadonlyArray<readonly [MailBoxId | 'wait', Glyph, string]> = [
  ['inbox', 'mail', 'Inbox'],
  ['wait', 'check', 'Needs Approval'],
  ['flagged', 'flag', 'Flagged'],
  ['drafts', 'edit', 'Drafts'],
  ['sent', 'arrow', 'Sent'],
  ['archive', 'archive', 'Archive'],
  ['trash', 'trash', 'Trash'],
];
export const MAIL_APPS = ['gmail', 'outlook'];
const FILTERS = ['All', 'Unread', 'From Agents'] as const;
const LAST = 'lobstack.mail.account';
const kept = (): string => {
  try {
    return globalThis.localStorage?.getItem(LAST) ?? '';
  } catch {
    return '';
  }
};
const words = (err: unknown): string => (err instanceof Error ? err.message : String(err));
let letters = 0;

export function MailApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const ask = actions.transport;
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [accountId, setAccountId] = useState(kept);
  const [folders, setFolders] = useState<MailFolders | null>(null);
  const [box, setBox] = useState<string>('inbox');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [typedQuery, setTypedQuery] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<MailRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [thread, setThread] = useState<{ of: string; images: boolean; got: MailThread } | null>(null);
  const [threadProblem, setThreadProblem] = useState<string | null>(null);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [sheet, setSheet] = useState<'add' | 'password' | 'remove' | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  /* A small window keeps the mailboxes behind a button, and smaller still shows one page at a time. */
  const [boxes, setBoxes] = useState(false);
  const [reading, setReading] = useState(false);

  const account = accounts?.find((a) => a.id === accountId) ?? accounts?.[0] ?? null;
  const id = account?.id ?? null;
  const waiting = useMemo(
    () => state.pendingApprovals.filter((a) => MAIL_APPS.some((k) => a.target.startsWith(`${k}.`) || a.target.startsWith(`${k}:`) || a.target.startsWith(`${k}/`))),
    [state.pendingApprovals],
  );
  const connected = state.connectors.find((c) => MAIL_APPS.some((k) => sameService(c.kind, k)));

  /* ---------------- reading ---------------- */

  const readAccounts = useCallback((): void => {
    ask.request('mail.accounts', {}).then(
      (r) => setAccounts(r.accounts),
      (err: unknown) => {
        setAccounts([]);
        setProblem(words(err));
      },
    );
  }, [ask]);
  useEffect(readAccounts, [readAccounts]);

  const turn = useRef(0);
  const load = useCallback(
    async (fresh: boolean): Promise<void> => {
      if (!id || box === 'wait') return;
      const mine = ++turn.current;
      if (fresh) {
        setRows(null);
        setNext(null);
      }
      try {
        const got = await ask.request('mail.list', { accountId: id, box, ...(query ? { query } : {}), ...(filter === 'Unread' && !query ? { unread: true } : {}) });
        if (mine !== turn.current) return;
        /* New mail while reading further down: the newest page is replaced, what was loaded below it stays. */
        setRows((had) => {
          const oldest = got.rows.at(-1)?.at;
          if (fresh || !had || !got.next || !oldest) return got.rows;
          const here = new Set(got.rows.map((r) => r.thread));
          return [...got.rows, ...had.filter((r) => r.at < oldest && !here.has(r.thread))];
        });
        setNext((had) => (fresh || !had || !got.next ? got.next : had));
        setProblem(null);
      } catch (err) {
        if (mine !== turn.current) return;
        setProblem(words(err));
        setRows((had) => had ?? []);
      }
    },
    [ask, id, box, filter, query],
  );
  const count = useCallback((): void => {
    if (id) ask.request('mail.folders', { accountId: id }).then(setFolders, () => undefined);
  }, [ask, id]);
  useEffect(() => {
    setFolders(null);
    count();
  }, [count]);
  useEffect(() => void load(true), [load]);
  useEffect(
    () =>
      ask.on('mail.changed', (e) => {
        readAccounts();
        if (e.accountId !== id) return;
        count();
        void load(false);
      }),
    [ask, id, readAccounts, count, load],
  );
  useEffect(() => {
    const t = setTimeout(() => setQuery(typedQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [typedQuery]);

  const older = async (): Promise<void> => {
    if (!id || !next || more) return;
    setMore(true);
    const mine = turn.current;
    try {
      const got = await ask.request('mail.list', { accountId: id, box, before: next, ...(filter === 'Unread' ? { unread: true } : {}) });
      if (mine === turn.current) {
        setRows((had) => {
          const out = (had ?? []).map((r) => ({ ...r }));
          for (const r of got.rows) {
            const same = out.find((x) => x.thread === r.thread);
            if (same) same.ids = [...new Set([...same.ids, ...r.ids])];
            else out.push(r);
          }
          return out;
        });
        setNext(got.next);
      }
    } catch (err) {
      setProblem(words(err));
    }
    setMore(false);
  };

  const about = useMemo(() => new Map((rows ?? []).map((r) => [r.thread, waiting.find((a) => aboutRow(a, r))])), [rows, waiting]);
  const shown = (rows ?? []).filter((r) => filter !== 'From Agents' || query || about.get(r.thread));
  /* The one that was picked; when it isn't in this list, the first, as the design does. */
  const row = box === 'wait' ? null : (shown.find((r) => r.thread === sel) ?? shown[0] ?? null);
  const rowId = row?.id ?? null;
  const asked = box === 'wait' ? (waiting.find((a) => a.id === sel) ?? waiting[0] ?? null) : row ? (about.get(row.thread) ?? null) : null;

  /* Opened on its own, the first is not marked read: only picking one does that. It stays open when newer mail lands above it. */
  const rowThread = row?.thread ?? null;
  useEffect(() => {
    if (rowThread && rowThread !== sel) setSel(rowThread);
  }, [rowThread, sel]);

  const openThread = useCallback(
    (rid: string, images = false): void => {
      if (!id) return;
      setThreadProblem(null);
      ask.request('mail.thread', { accountId: id, id: rid, ...(images ? { images: true } : {}) }).then(
        (got) => setThread({ of: rid, images, got }),
        (err: unknown) => setThreadProblem(words(err)),
      );
    },
    [ask, id],
  );
  useEffect(() => {
    if (rowId) openThread(rowId);
    else setThread(null);
  }, [rowId, openThread]);

  const change = async (work: () => Promise<unknown>, patch: (r: MailRow) => MailRow | null, which: string): Promise<void> => {
    const before = rows;
    setRows((had) => (had ?? []).flatMap((r) => (r.thread === which ? (patch(r) ?? []) : [r])));
    try {
      await work();
    } catch (err) {
      setRows(before);
      actions.store.toast('warn', words(err));
    }
  };
  const read = (r: MailRow, to = true): void => {
    if (!id || r.unread === !to) return;
    setFolders((f) => (f && box === 'inbox' ? { ...f, unread: Math.max(0, f.unread + (to ? -1 : 1)) } : f));
    void change(() => ask.request('mail.read', { accountId: id, ids: r.ids, read: to }), (x) => ({ ...x, unread: !to }), r.thread);
  };
  const pick = (r: MailRow): void => {
    setSel(r.thread);
    setReading(true);
    read(r);
  };
  const go = (to: string): void => {
    setBox(to);
    setSel(null);
    setFilter('All');
    setTypedQuery('');
    setQuery('');
    setBoxes(false);
    setReading(false);
  };

  /* ---------------- tidying ---------------- */

  const flag = (r: MailRow): void => {
    if (!id) return;
    void change(() => ask.request('mail.flag', { accountId: id, ids: r.ids, flagged: !r.flagged }), (x) => ({ ...x, flagged: !r.flagged }), r.thread);
  };
  const move = (r: MailRow, to: 'inbox' | 'archive' | 'trash'): void => {
    if (!id) return;
    const at = shown.findIndex((x) => x.thread === r.thread);
    setSel((shown[at + 1] ?? shown[at - 1])?.thread ?? null);
    setReading(false);
    const from = box;
    void change(
      async () => {
        const got = await ask.request('mail.move', { accountId: id, ids: r.ids, to });
        const back = from === 'inbox' || from === 'archive' || from === 'trash' ? from : null;
        const said = to === 'archive' ? 'Archived' : to === 'trash' ? 'Moved to Trash' : 'Moved to Inbox';
        if (back && got.ids.length) {
          actions.store.toast('info', said, {
            label: 'Undo',
            run: () => void ask.request('mail.move', { accountId: id, ids: got.ids, to: back }).catch((err: unknown) => actions.store.toast('warn', words(err))),
          });
        } else actions.store.toast('info', said);
      },
      () => null,
      r.thread,
    );
  };
  const saveFile = (mid: string, part: string): void => {
    if (!id) return;
    ask.request('mail.saveAttachment', { accountId: id, id: mid, part }).then(
      ({ path, name }) => {
        filesChanged();
        actions.store.toast('info', `${name} is in Downloads`, {
          label: 'Show',
          run: () => filesAt.folder(path.slice(0, path.length - name.length - 1)),
        });
      },
      (err: unknown) => actions.store.toast('warn', words(err)),
    );
  };

  /* ---------------- writing ---------------- */

  const write = (to: Partial<Letter> = {}): void => {
    if (!id) return;
    letters += 1;
    setLetter({ key: letters, accountId: id, to: '', cc: '', subject: '', text: '', carry: [], ...to });
  };
  useAsked('mail', {
    new: () => write(),
    /* Found in search: its box, then the email. */
    open: (r) => {
      const row = r as MailRow & { accountId?: string };
      if (row.accountId && row.accountId !== id) setAccountId(row.accountId);
      go('inbox');
      pick(row);
    },
  });
  const last = thread?.got.messages.filter((m) => !m.draft).at(-1) ?? thread?.got.messages.at(-1) ?? null;
  const answer = (m: MailMessage, all: boolean): void => {
    const { to, cc } = answerTo(m, account?.address ?? '', all);
    write({ to: to.map(typed).join(', '), cc: cc.map(typed).join(', '), subject: reSubject(m.subject), answers: m.id });
  };
  const forward = (m: MailMessage): void => write({ subject: fwdSubject(m.subject), text: forwarded(m), carry: m.attachments.map(({ part, name, size }) => ({ id: m.id, part, name, size })) });
  const editDraft = (m: MailMessage): void =>
    write({ to: m.to.map(typed).join(', '), cc: m.cc.map(typed).join(', '), subject: m.subject, text: m.text, draftId: m.id, carry: m.attachments.map(({ part, name, size }) => ({ id: m.id, part, name, size })) });
  const send = async (m: MailOutgoing): Promise<string | null> => {
    if (!letter) return 'Add your email first';
    try {
      await ask.request('mail.send', { accountId: letter.accountId, message: m });
    } catch (err) {
      return words(err);
    }
    setLetter(null);
    actions.store.toast('info', 'Sent');
    if (rowId) openThread(rowId, thread?.images);
    return null;
  };
  const putAway = (keep: MailOutgoing | null): void => {
    const from = letter?.accountId;
    setLetter(null);
    if (!keep || !from || !(keep.to + (keep.cc ?? '') + keep.subject + keep.text).trim()) return;
    ask.request('mail.draft', { accountId: from, message: keep }).then(
      () => actions.store.toast('info', 'Kept in Drafts'),
      (err: unknown) => {
        // Not lost: it comes back as it was, to try again or copy out of.
        write({ accountId: from, to: keep.to, cc: keep.cc ?? '', subject: keep.subject, text: keep.text, carry: [], ...(keep.answers ? { answers: keep.answers } : {}), ...(keep.draftId ? { draftId: keep.draftId } : {}) });
        actions.store.toast('warn', `${words(err)}. It isn’t in Drafts yet`);
      },
    );
  };

  /* ---------------- the window ---------------- */

  const decide = async (yes: boolean): Promise<void> => {
    if (!asked || deciding) return;
    setDeciding(asked.id);
    const ok = await actions.decide(asked.id, yes ? 'approve_once' : 'deny');
    setDeciding(null);
    if (ok && yes) toastApproved(actions, asked);
  };
  const boxName = BOXES.find(([k]) => k === box)?.[2] ?? folders?.others.find((f) => `folder:${f.path}` === box)?.name ?? 'Inbox';
  const counts: Partial<Record<string, number>> = { inbox: folders?.unread ?? 0, wait: waiting.length, flagged: folders?.flagged ?? 0, drafts: folders?.drafts ?? 0 };
  const agents = (): void =>
    actions.store.openApps(connected ? { filter: 'all', page: { kind: 'app', connectorId: connected.id } } : { filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } });
  const people = (r: MailRow): string => (box === 'sent' || box === 'drafts' ? (r.to.length ? `To ${r.to.slice(0, 2).map(nameOf).join(', ')}` : 'No one yet') : nameOf(r.from));

  const onListKeys = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-row]')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    all[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };

  const newEmail = (
    <Btn kind="icon" aria-label="New email" title="New email" disabled={!account} onClick={() => write()}>
      <G i="edit" s={15} />
    </Btn>
  );
  const icon = (i: Glyph, label: string, run: () => void, on = false): JSX.Element => (
    <button type="button" className={p('tbtn', on && 'on')} aria-label={label} title={label} onClick={run}>
      <G i={i} s={18} {...(on ? { c: 'var(--amber)' } : {})} />
    </button>
  );
  const back = (
    <span className={p('mf-back')}>
      <WindowKeys />
      <Btn kind="ghost" onClick={() => setReading(false)}>
        <G i="chev_l" s={16} />
        <span className={p('clip')}>{boxName}</span>
      </Btn>
    </span>
  );
  const card = asked ? (
    <Older className="os-aprs">
      <InboxCard approval={asked} selected={false} busy={deciding === asked.id} onApprove={() => void decide(true)} onNotNow={() => void decide(false)} />
    </Older>
  ) : null;

  let pane: JSX.Element;
  if (box === 'wait' && asked) {
    pane = (
      <>
        <div className={p('mh mread-h')}>{back}</div>
        <div className={p('scroll mread')}>
          <div className={p('msubj')}>
            <b>{asked.intention}</b>
            <small className={p('muted')}>{botById(state, asked.botId)?.name ?? 'An agent'} is waiting for you</small>
          </div>
          {card}
        </div>
      </>
    );
  } else if (accounts && !account) {
    pane = (
      <Nothing
        i="mail"
        title="Read Your Email Here"
        action={
          <span className={p('row g8')} style={{ marginTop: 8 }}>
            <Btn kind="white" onClick={() => setSheet('add')}>
              Add Your Email
            </Btn>
            <Btn kind="ghost" onClick={agents}>
              {connected ? 'See What Agents Can Do' : 'Let Agents Use Email'}
            </Btn>
          </span>
        }
      >
        Gmail, iCloud, Yahoo, Fastmail, or any mail server. It stays with your provider, and agents can’t see it. Email for your agents is separate: they read and draft in it, and ask before they send
      </Nothing>
    );
  } else if (row) {
    const here = thread?.of === row.id ? thread : null;
    const draft = here?.got.messages.find((m) => m.draft);
    pane = (
      <>
        <div className={p('mh mread-h')}>
          {back}
          <span className={p('row g4')}>
            {last && !draft ? (
              <>
                {icon('reply', 'Reply', () => answer(last, false))}
                {icon('replyall', 'Reply all', () => answer(last, true))}
                {icon('fwd', 'Forward', () => forward(last))}
              </>
            ) : null}
          </span>
          <span className={p('grow')} />
          <span className={p('row g4')}>
            {icon('mail', row.unread ? 'Mark as read' : 'Mark as unread', () => read(row, row.unread))}
            {icon('flag', row.flagged ? 'Unflag' : 'Flag', () => flag(row), row.flagged)}
            {box === 'archive' || box === 'trash' ? icon('mail', 'Move to Inbox', () => move(row, 'inbox')) : icon('archive', 'Archive', () => move(row, 'archive'))}
            {box === 'trash' ? null : icon('trash', 'Move to Trash', () => move(row, 'trash'))}
          </span>
        </div>
        <div className={p('scroll mread')}>
          <div className={p('msubj')}>
            <b>{(here?.got.subject ?? row.subject) || 'No subject'}</b>
            <small className={p('muted')}>{here ? `${here.got.messages.length} email${here.got.messages.length === 1 ? '' : 's'}` : threadProblem ? '' : 'Opening…'}</small>
          </div>
          {threadProblem ? <p className={p('muted')}>{threadProblem}</p> : null}
          {here?.got.messages.map((m) => (
            <Message key={m.id} m={m} me={account!} onSave={saveFile} onPictures={() => openThread(row.id, true)} onWrite={(to) => write({ to })} />
          ))}
          {card ? <div style={{ marginTop: 16 }}>{card}</div> : null}
          {here && !letter ? (
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              {draft ? (
                <Btn kind="white" onClick={() => editDraft(draft)}>
                  Keep Writing
                </Btn>
              ) : last ? (
                <Btn onClick={() => answer(last, false)}>
                  <G i="reply" s={14} />
                  &nbsp;Reply
                </Btn>
              ) : null}
            </div>
          ) : null}
        </div>
      </>
    );
  } else {
    pane = (
      <>
        <div className={p('mh mread-h')}>{back}</div>
        <div className={p('fempty')}>
          <G i="mail" s={28} w={1.3} c="var(--t3)" />
          <span className={p('muted')}>{accounts ? 'Pick an email to read it here' : 'Opening your mail…'}</span>
        </div>
      </>
    );
  }

  return (
    <>
      <Side label="Mail" className="narrow" style={{ width: 212 }} open={boxes}>
        {account ? (
          <button
            type="button"
            className={p('macct')}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            title="Your mail accounts"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu(menu ? null : { x: r.left, y: r.bottom });
            }}
          >
            <Me name={account.name} address={account.address} />
            <span className={p('two')}>
              <span className={p('clip')}>{account.name || account.address.split('@')[0]}</span>
              <small className={p('muted clip')}>{account.address}</small>
            </span>
          </button>
        ) : null}
        {BOXES.map(([k, i, name]) => (
          <Nav
            key={k}
            i={i}
            on={box === k && !query}
            end={(counts[k] ?? 0) > 0 ? <small className={p('num muted')} style={{ marginLeft: 'auto', ...(k === 'wait' ? { color: 'var(--amber)' } : {}) }}>{counts[k]}</small> : null}
            onClick={() => go(k)}
          >
            <span className={p('grow')}>{name}</span>
          </Nav>
        ))}
        {folders && folders.others.length > 0 ? <Cap>Folders</Cap> : null}
        {folders?.others.map((f) => (
          <Nav key={f.path} i="folder" on={box === `folder:${f.path}` && !query} onClick={() => go(`folder:${f.path}`)}>
            <span className={p('grow clip')} title={f.path}>
              {f.name}
            </span>
          </Nav>
        ))}
        {account ? null : (
          <>
            <Cap>Accounts</Cap>
            <Nav i="plus" className="muted" onClick={() => setSheet('add')}>
              Add Your Email
            </Nav>
          </>
        )}
      </Side>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            ...(accounts ?? []).map((a) => ({
              label: a.address,
              on: a.id === id,
              run: () => {
                setAccountId(a.id);
                go('inbox');
                try {
                  globalThis.localStorage?.setItem(LAST, a.id);
                } catch {
                  // It opens on the first one next time.
                }
              },
            })),
            null,
            { label: 'Add Another Account', run: () => setSheet('add') },
            { label: 'Change the Password', run: () => setSheet('password') },
            {
              label: 'Remove This Account',
              run: () => {
                setSheet('remove');
              },
            },
            null,
            { label: connected ? 'Email for Your Agents' : 'Let Agents Use Email', run: agents },
          ]}
        />
      ) : null}
      {boxes ? <button type="button" className="os-scrim" aria-label="Hide mailboxes" onClick={() => setBoxes(false)} /> : null}
      <div className={p('mlist m2l')} style={{ paddingTop: 0 }} data-away={reading || undefined}>
        <div className={p('mf-top')}>
          <WindowKeys />
          <button type="button" className={p('mf-box')} aria-expanded={boxes} aria-label="Show mailboxes" onClick={() => setBoxes(true)}>
            <G d="M4 7h16M4 12h16M4 17h10" s={16} />
            <b className={p('clip')}>{boxName}</b>
            {(counts[box] ?? 0) > 0 ? <small className={p('num muted')}>{counts[box]}</small> : null}
          </button>
          <span className={p('grow')} />
          {newEmail}
        </div>
        <div className={p('mlh')}>
          <label className={p('search')}>
            <G i="search" s={14} />
            <input value={typedQuery} placeholder="Search Mail" aria-label="Search Mail" autoComplete="off" disabled={!account} onChange={(e) => setTypedQuery(e.target.value)} />
          </label>
          {newEmail}
        </div>
        {query ? (
          <div className={p('mfilt')}>
            <small className={p('muted')}>{rows === null ? 'Looking in every box…' : `${shown.length} result${shown.length === 1 ? '' : 's'} in every box`}</small>
          </div>
        ) : box === 'wait' ? null : (
          <div className={p('mfilt')}>
            {FILTERS.map((f) => (
              <button key={f} type="button" className={p('st-chip', filter === f && 'on')} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
        )}
        {account && account.state !== 'on' && box !== 'wait' ? (
          <div className="os-mail-note" role="status">
            <small className={p('amb')}>{account.message}</small>
            {account.state === 'password' ? <Link onClick={() => setSheet('password')}>Type a New Password</Link> : null}
          </div>
        ) : null}
        <div className={p('m2items')} onKeyDown={onListKeys}>
          {box === 'wait'
            ? waiting.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  data-row
                  className={p('mitem m2', asked?.id === a.id && 'on')}
                  onClick={() => {
                    setSel(a.id);
                    setReading(true);
                  }}
                >
                  <BotSigil id={a.botId} name={botById(state, a.botId)?.name} size={36} />
                  <span className={p('m2b')}>
                    <span className={p('row')}>
                      <b className={p('grow clip')}>{botById(state, a.botId)?.name ?? 'An agent'}</b>
                      <small className={p('muted num')}>{whenShort(a.createdAt)}</small>
                    </span>
                    <span className={p('clip')}>{a.intention}</span>
                    <small className={p('mtag')} style={{ color: 'var(--amber)' }}>
                      Needs your approval
                    </small>
                  </span>
                </button>
              ))
            : shown.map((r) => {
                const by = about.get(r.thread);
                return (
                  <button key={r.thread} type="button" data-row className={p('mitem m2', rowThread === r.thread && 'on', r.unread && 'unread')} aria-current={rowThread === r.thread || undefined} onClick={() => pick(r)}>
                    {r.unread ? <i className={p('mdot')} aria-label="Unread" /> : null}
                    <Face name={people(r).replace(/^To /, '')} size={36} />
                    <span className={p('m2b')}>
                      <span className={p('row')}>
                        <b className={p('grow clip')}>{people(r)}</b>
                        {r.flagged ? <G i="flag" s={12} c="var(--amber)" /> : null}
                        {r.attachments ? <G i="clip" s={12} c="var(--t3)" /> : null}
                        <small className={p('muted num')}>{whenShort(r.at)}</small>
                      </span>
                      <span className={p('clip')}>{r.subject || 'No subject'}</span>
                      <small className={p('muted clip2')}>{r.preview}</small>
                      {by ? (
                        <small className={p('mtag')} style={{ color: 'var(--amber)' }}>
                          <BotSigil id={by.botId} name={botById(state, by.botId)?.name} size={16} />
                          Needs your approval
                        </small>
                      ) : null}
                    </span>
                  </button>
                );
              })}
          {next && !query && filter !== 'From Agents' && box !== 'wait' ? (
            <div style={{ padding: '10px 14px' }}>
              <Btn disabled={more} onClick={() => void older()}>
                {more ? 'Loading…' : 'Show Older'}
              </Btn>
            </div>
          ) : null}
          {(box === 'wait' ? waiting : shown).length === 0 ? (
            <div className={p('fempty')} style={{ padding: '40px 16px' }}>
              {account || box === 'wait' ? (
                rows === null && box !== 'wait' ? (
                  <span className={p('muted')}>Opening {boxName}…</span>
                ) : problem && box !== 'wait' && account?.state === 'on' ? (
                  <>
                    <span className={p('muted')}>{problem}</span>
                    <Btn onClick={() => void load(true)}>Try Again</Btn>
                  </>
                ) : (
                  <>
                    <b>{query ? `Nothing for “${query}”` : 'Nothing here'}</b>
                    {filter === 'From Agents' && box !== 'wait' ? <span className={p('muted')}>Emails an agent is asking you about show here</span> : null}
                  </>
                )
              ) : accounts ? (
                <div className="os-mail-small">
                  <Btn kind="white" onClick={() => setSheet('add')}>
                    Add Your Email
                  </Btn>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <Body front={front} className="wfull" style={{ position: 'relative', minWidth: 0 }} data-reading={reading || undefined}>
        {pane}
        {letter ? <Compose key={letter.key} letter={letter} onSend={send} onClose={putAway} onTrouble={(why) => actions.store.toast('warn', why)} /> : null}
      </Body>
      {sheet === 'remove' && account ? (
        <Sure
          title="Remove This Account?"
          yes="Remove"
          onClose={() => setSheet(null)}
          onYes={() => {
            setSheet(null);
            if (letter?.accountId === account.id) setLetter(null);
            ask.request('mail.remove', { accountId: account.id }).then(
              () => {
                setRows(null);
                setSel(null);
                readAccounts();
              },
              (err: unknown) => actions.store.toast('warn', words(err)),
            );
          }}
        >
          {account.address} and its password leave this computer. The mail stays with your provider
        </Sure>
      ) : sheet === 'add' || sheet === 'password' ? (
        <MailAccountSheet
          {...(sheet === 'password' && account ? { had: account } : {})}
          onClose={() => setSheet(null)}
          onDone={(a) => {
            setSheet(null);
            setAccountId(a.id);
            readAccounts();
            go('inbox');
          }}
        />
      ) : null}
    </>
  );
}
