import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Approval, FilePlace, MailAccount, MailBoxId, MailFolders, MailMark, MailMessage, MailOutgoing, MailRow, MailRule, MailRuleInput, MailThread } from '@harness/core';
import { MICROSOFT_MAIL, MAIL_PRESETS } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { sameService } from '../../lib/connector.js';
import { BotSigil } from '../../components/Sigil.js';
import { agentFor } from '../ask.js';
import { BrandTile } from '../Brand.js';
import { Me } from '../faces.js';
import { filesAt, filesChanged } from '../filesAt.js';
import type { Glyph } from '../glyphs.js';
import { ApprovalCard } from '../lob/Approval.js';
import { holdsOnly } from '../lob/asks.js';
import { openFile } from '../openFile.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Nav, Pop, Side, Sure, Toggle, WindowKeys, type MenuRow } from '../parts.js';
import { usePrints } from '../printOf.js';
import { esc } from '../../lib/preview/escape.js';
import { useOnline } from '../shell/Bar.js';
import { rightMenu, whereAsked } from '../shell/Right.js';
import { useHere, useSpaces } from '../spaces.js';
import { useAsked } from '../windowAsk.js';
import { askFiles, askFolder } from './files/Pick.js';
import { MailAccountSheet } from './MailAccounts.js';
import { Compose, type Letter } from './MailCompose.js';
import { Message, Sender } from './MailRead.js';
import { RuleSheet } from './MailRules.js';
import { EVERYDAY, inSpace, putMail, usePutMail, type MailSpace } from './mailSpace.js';
import { None, Page, Row, Rows, Strip, Under } from './states.js';
import { aboutRow, answerTo, chipsFor, clock, forwarded, fwdSubject, nameOf, onlyTo, reSubject, typed, whenFull, whenShort } from './mailWords.js';

/**
 * Mail: the person's own email, on the design's three columns.
 *
 * It is read from their mail server through the daemon (server
 * mail/service.ts). An agent only ever has the emails a rule gives it, or the
 * conversation the person asks it to answer, and what it writes waits here
 * for a yes or goes into the box for the person to send.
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
const EMPTY: Record<string, readonly [string, string]> = {
  inbox: ['Inbox is empty', ''],
  wait: ['Nothing to approve', 'Drafts from agents show up here before they’re sent'],
  flagged: ['Nothing flagged', 'Flag an email to find it here'],
  drafts: ['No drafts', 'What you start and don’t send is kept here'],
  sent: ['Nothing sent yet', ''],
  archive: ['Archive is empty', 'Archived email stays here and in search'],
  trash: ['Trash is empty', 'Your mail provider decides how long email stays here'],
};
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
const words = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
const cut = (s: string): string => (s.length > 60 ? `${s.slice(0, 58)}…` : s);
let letters = 0;
/** What an email that came in is about, for an agent to be picked. */
const MAIL_JOB = 'email inbox: sorting email and drafting replies';

export function MailApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const ask = actions.transport;
  const online = useOnline();
  const spaces = useSpaces().spaces;
  const here = useHere();
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [accountId, setAccountId] = useState(kept);
  const [folders, setFolders] = useState<MailFolders | null>(null);
  const [rules, setRules] = useState<{ rules: MailRule[]; counts: Record<string, number> }>({ rules: [], counts: {} });
  const [box, setBox] = useState<string>('inbox');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [typedQuery, setTypedQuery] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<MailRow[] | null>(null);
  const [waits, setWaits] = useState<MailRow[]>([]);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  /* One opened from search or a message, which this list may not hold. */
  const [guest, setGuest] = useState<MailRow | null>(null);
  const [thread, setThread] = useState<{ of: string; images: boolean; got: MailThread } | null>(null);
  const [threadProblem, setThreadProblem] = useState<string | null>(null);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [sheet, setSheet] = useState<'add' | 'password' | 'remove' | null>(null);
  const [addKind, setAddKind] = useState<'gmail' | null>(null);
  const [rule, setRule] = useState<MailRule | 'new' | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [trying, setTrying] = useState(false);
  const [places, setPlaces] = useState<FilePlace[]>([]);
  const [did, setDid] = useState<Approval[]>([]);
  /* A small window keeps the mailboxes behind a button, and smaller still shows one page at a time. */
  const [boxes, setBoxes] = useState(false);
  const [reading, setReading] = useState(false);
  const puts = usePutMail();
  const [everywhere, setEverywhere] = useState(false);
  const boxesButton = useRef<HTMLButtonElement>(null);

  const account = accounts?.find((a) => a.id === accountId) ?? accounts?.[0] ?? null;
  const id = account?.id ?? null;
  const asking = useMemo(
    () => state.pendingApprovals.filter((a) => a.target === 'send_email' || MAIL_APPS.some((k) => a.target.startsWith(`${k}.`) || a.target.startsWith(`${k}:`) || a.target.startsWith(`${k}/`))),
    [state.pendingApprovals],
  );
  const connected = state.connectors.find((c) => MAIL_APPS.some((k) => sameService(c.kind, k)));
  /** Who writes a reply when asked: the agent whose work is email, then whoever a rule gives questions to. */
  const writer = useMemo(() => {
    const here = state.bots.filter((b) => !b.archived);
    const asked = rules.rules.find((r) => r.on && r.when === 'question')?.botId;
    return here.find((b) => /\b(inbox|e-?mail)\b/i.test(b.name)) ?? here.find((b) => b.id === asked) ?? agentFor(MAIL_JOB, here) ?? null;
  }, [state.bots, rules.rules]);
  const agents = state.bots.filter((b) => !b.archived);
  const name = (botId: string): string => botById(state, botId)?.name ?? 'An agent';

  /* ---------------- reading ---------------- */

  const readAccounts = useCallback((): void => {
    ask.request('mail.accounts', {}).then(
      (r) => setAccounts(r.accounts),
      (err: unknown) => {
        setAccounts((had) => had ?? []);
        setProblem(words(err));
      },
    );
  }, [ask]);
  useEffect(readAccounts, [readAccounts]);

  const turn = useRef(0);
  const load = useCallback(
    async (fresh: boolean): Promise<boolean> => {
      if (!id) return false;
      const mine = ++turn.current;
      if (fresh) {
        setRows(null);
        setNext(null);
      }
      try {
        const got = await ask.request('mail.list', { accountId: id, box, ...(query ? { query } : {}), ...(filter === 'Unread' && !query ? { unread: true } : {}) });
        if (mine !== turn.current) return true;
        /* New mail while reading further down: the newest page is replaced, what was loaded below it stays. */
        setRows((had) => {
          const oldest = got.rows.at(-1)?.at;
          if (fresh || !had || !got.next || !oldest) return got.rows;
          const here = new Set(got.rows.map((r) => r.thread));
          return [...got.rows, ...had.filter((r) => r.at < oldest && !here.has(r.thread))];
        });
        setNext((had) => (fresh || !had || !got.next ? got.next : had));
        setReadAt(new Date());
        setProblem(null);
        return true;
      } catch (err) {
        if (mine !== turn.current) return false;
        setProblem(words(err));
        setRows((had) => had ?? []);
        return false;
      }
    },
    [ask, id, box, filter, query],
  );
  const count = useCallback((): void => {
    if (!id) return;
    ask.request('mail.folders', { accountId: id }).then(setFolders, () => undefined);
    ask.request('mail.rules', { accountId: id }).then(setRules, () => undefined);
    ask.request('mail.list', { accountId: id, box: 'wait' }).then((r) => setWaits(r.rows), () => undefined);
  }, [ask, id]);
  useEffect(() => {
    setFolders(null);
    setWaits([]);
    count();
  }, [count]);
  useEffect(() => void load(true), [load]);
  /* A yes or a no given anywhere changes what is waiting here. */
  const askingNow = asking.map((a) => a.id).join();
  useEffect(() => {
    if (id) ask.request('mail.list', { accountId: id, box: 'wait' }).then((r) => setWaits(r.rows), () => undefined);
  }, [ask, id, askingNow]);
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
    const t = setTimeout(() => setQuery(typedQuery.trim()), typedQuery ? 350 : 0);
    return () => clearTimeout(t);
  }, [typedQuery]);
  useEffect(() => {
    ask.request('files.places', {}).then((r) => setPlaces(r.places), () => undefined);
  }, [ask]);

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

  /* What an agent asks about this conversation: its own answer, or one through an app that names it. */
  const askOn = useCallback((r: MailRow): Approval | undefined => (r.mark?.approvalId ? asking.find((a) => a.id === r.mark!.approvalId) : undefined) ?? asking.find((a) => a.target !== 'send_email' && aboutRow(a, r)), [asking]);
  /* Asked about something that is in no list here: it still has to be answered. */
  const loose = asking.filter((a) => ![...waits, ...(rows ?? [])].some((r) => askOn(r)?.id === a.id));
  const all = box === 'wait' && !query ? [...waits, ...(rows ?? []).filter((r) => askOn(r) && !waits.some((w) => w.thread === r.thread))].filter((r) => askOn(r)) : (rows ?? []);
  const inHere = (r: MailRow): boolean => everywhere || query !== '' || inSpace(r, here, puts);
  const shown = all.filter((r) => (filter !== 'From Agents' || query || r.mark || askOn(r)) && (filter !== 'Unread' || query || r.unread || r.thread === sel) && inHere(r));
  const looseShown = box === 'wait' && !query && filter !== 'Unread' ? loose : [];
  /* The one that was picked; when it isn't in this list, the first, as the design does. */
  const askedLoose = looseShown.find((a) => a.id === sel) ?? (shown.length === 0 ? (looseShown[0] ?? null) : null);
  const row = askedLoose ? null : (shown.find((r) => r.thread === sel) ?? (guest && guest.thread === sel ? guest : null) ?? shown[0] ?? null);
  const rowId = row?.id ?? null;
  const asked = askedLoose ?? (row ? (askOn(row) ?? null) : null);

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
    setGuest(null);
    setReading(true);
    read(r);
    if (box === 'drafts' || r.waits) void editDraftOf(r);
  };
  const go = (to: string): void => {
    setBox(to);
    setSel(null);
    setGuest(null);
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
    actions.store.toast('info', r.flagged ? 'Unflagged' : 'Flagged');
  };
  const move = (r: MailRow, to: 'inbox' | 'archive' | 'trash'): void => {
    if (!id) return;
    const at = shown.findIndex((x) => x.thread === r.thread);
    setSel((shown[at + 1] ?? shown[at - 1])?.thread ?? null);
    setReading(false);
    const from = box === 'inbox' || box === 'archive' || box === 'trash' ? box : null;
    const subject = cut(r.subject || 'No subject');
    void change(
      async () => {
        const got = await ask.request('mail.move', { accountId: id, ids: r.ids, to });
        const said = r.waits ? `“${subject}” won’t be sent` : to === 'archive' ? `Archived “${subject}”` : to === 'trash' ? `“${subject}” moved to Trash` : `“${subject}” is back in Inbox`;
        if (from && got.ids.length) {
          actions.store.toast('info', said, {
            label: 'Undo',
            run: () =>
              void ask.request('mail.move', { accountId: id, ids: got.ids, to: from }).then(
                () => setSel(r.thread),
                (err: unknown) => actions.store.toast('warn', words(err)),
              ),
          });
        } else actions.store.toast('info', said);
      },
      () => null,
      r.thread,
    );
  };

  /* ---------------- what came with it ---------------- */

  type File = { part: string; name: string };
  const openAttached = (m: MailMessage, f: File): void => {
    if (!id) return;
    ask.request('mail.saveAttachment', { accountId: id, id: m.id, part: f.part, open: true }).then(({ path }) => openFile(path), (err: unknown) => actions.store.toast('warn', words(err)));
  };
  const saveTo = (m: MailMessage, f: File, dir: string, label: string): void => {
    if (!id) return;
    ask.request('mail.saveAttachment', { accountId: id, id: m.id, part: f.part, dir }).then(
      ({ name: as }) => {
        filesChanged();
        actions.store.toast('info', `Saved ${as} in ${label}`, { label: 'Show', run: () => filesAt.folder(dir) });
      },
      (err: unknown) => actions.store.toast('warn', words(err)),
    );
  };
  const saveMenu = (m: MailMessage, f: File, r: DOMRect): void =>
    rightMenu({ x: r.left, y: r.bottom + 4 }, [
      ...(['documents', 'downloads', 'desktop'] as const).flatMap((k): MenuRow[] => {
        const at = places.find((x) => x.id === k);
        return at ? [{ label: at.name, run: () => saveTo(m, f, at.path, at.name) }] : [];
      }),
      null,
      {
        label: 'Another Folder…',
        run: () =>
          void askFolder({ title: `Save ${f.name}`, ok: 'Save Here', from: places.find((x) => x.id === 'documents')?.path }).then((dir) => dir && saveTo(m, f, dir, dir.split(/[\\/]/).filter(Boolean).at(-1) ?? 'the folder')),
      },
    ]);

  /* ---------------- writing ---------------- */

  const write = (to: Partial<Letter> = {}): void => {
    if (!id) return void setSheet('add');
    letters += 1;
    setLetter({ key: letters, accountId: id, to: '', cc: '', subject: '', text: '', carry: [], ...to });
  };
  const got = thread && row && thread.of === row.id ? thread.got : null;
  const last = got ? (got.messages.filter((m) => !m.draft).at(-1) ?? got.messages.at(-1) ?? null) : null;
  const answer = (m: MailMessage, all_: boolean, more_: Partial<Letter> = {}): void => {
    const { to, cc } = answerTo(m, account?.address ?? '', all_);
    write({ to: to.map(typed).join(', '), cc: cc.map(typed).join(', '), subject: reSubject(m.subject), answers: m.id, ...more_ });
  };
  const first = (account?.name || account?.address.split('@')[0] || '').split(/\s+/)[0] ?? '';
  const chip = (m: MailMessage, said: string): void => answer(m, false, { text: `Hi ${nameOf(m.from).split(/[\s@]/)[0]},\n\n${said}.\n\n${first}` });
  const forward = (m: MailMessage): void => write({ subject: fwdSubject(m.subject), text: forwarded(m), carry: m.attachments.map(({ part, name: n, size }) => ({ id: m.id, part, name: n, size })) });
  const editDraft = (m: MailMessage): void =>
    write({ to: m.to.map(typed).join(', '), cc: m.cc.map(typed).join(', '), subject: m.subject, text: m.text, draftId: m.id, carry: m.attachments.map(({ part, name: n, size }) => ({ id: m.id, part, name: n, size })) });
  const editDraftOf = async (r: MailRow): Promise<void> => {
    if (!id || letter?.draftId === r.id) return;
    const t = await ask.request('mail.thread', { accountId: id, id: r.id }).catch(() => null);
    const m = t?.messages.find((x) => x.id === r.id);
    if (m) editDraft(m);
  };
  const send = async (m: MailOutgoing): Promise<string | null> => {
    if (!letter) return 'Add your email first';
    let waitsNow = false;
    try {
      ({ waits: waitsNow } = await ask.request('mail.send', { accountId: letter.accountId, message: m }));
    } catch (err) {
      return words(err);
    }
    setLetter(null);
    actions.store.toast('info', waitsNow ? 'Saved. It sends when you’re back online' : `Sent to ${m.to.replace(/\s*<[^>]*>/g, '').replace(/"/g, '') || 'them'}`);
    if (rowId && !waitsNow) openThread(rowId, thread?.images);
    return null;
  };
  const putAway = (keep: MailOutgoing | null): void => {
    const from = letter?.accountId;
    setLetter(null);
    if (!keep || !from) return;
    ask.request('mail.draft', { accountId: from, message: keep }).then(
      ({ id: draft }) =>
        actions.store.toast('info', 'Saved in Drafts', draft ? { label: 'Delete It', run: () => void ask.request('mail.move', { accountId: from, ids: [draft], to: 'trash' }).catch((err: unknown) => actions.store.toast('warn', words(err))) } : undefined),
      (err: unknown) => {
        // Not lost: it comes back as it was, to try again or copy out of.
        write({ accountId: from, to: keep.to, cc: keep.cc ?? '', subject: keep.subject, text: keep.text, carry: [], ...(keep.answers ? { answers: keep.answers } : {}), ...(keep.draftId ? { draftId: keep.draftId } : {}) });
        actions.store.toast('warn', `${words(err)}. It isn’t in Drafts yet`);
      },
    );
  };
  const writeIt = async (m: MailOutgoing): Promise<string | null> => {
    if (!letter || !writer) return null;
    try {
      return (await ask.request('mail.write', { accountId: letter.accountId, botId: writer.id, to: m.to, subject: m.subject, text: m.text, ...(m.answers ? { answers: m.answers } : {}) })).text;
    } catch (err) {
      actions.store.toast('warn', words(err));
      return null;
    }
  };

  /* ---------------- rules ---------------- */

  const boxRule = box.startsWith('rule:') ? rules.rules.find((r) => r.id === box.slice(5)) : undefined;
  const saveRule = async (r: MailRuleInput, now: boolean): Promise<boolean> => {
    if (!id) return false;
    try {
      const got_ = await ask.request('mail.ruleSave', { accountId: id, rule: r, now });
      setRules(got_);
      setRule(null);
      if (!r.id) {
        const who = name(r.botId);
        go(`rule:${got_.id}`);
        actions.store.toast('info', got_.did ? `Rule added. ${who} has ${got_.did} email${got_.did === 1 ? '' : 's'} from it` : 'Rule added', {
          label: 'Undo',
          run: () =>
            void ask.request('mail.ruleDelete', { accountId: id, id: got_.id, back: true }).then((x) => {
              setRules(x);
              go('inbox');
            }, (err: unknown) => actions.store.toast('warn', words(err))),
        });
      } else void load(true);
      return true;
    } catch (err) {
      actions.store.toast('warn', words(err));
      return false;
    }
  };
  const deleteRule = (r: MailRule): void => {
    if (!id) return;
    setRule(null);
    go('inbox');
    ask.request('mail.ruleDelete', { accountId: id, id: r.id }).then(
      (x) => {
        setRules(x);
        actions.store.toast('info', `Rule “${r.name}” deleted. Emails stay where they are`, { label: 'Undo', run: () => void ask.request('mail.ruleSave', { accountId: id, rule: { id: r.id, when: r.when, botId: r.botId, then: r.then, on: r.on } }).then(setRules, (err: unknown) => actions.store.toast('warn', words(err))) });
      },
      (err: unknown) => actions.store.toast('warn', words(err)),
    );
  };

  /* ---------------- asked for from outside ---------------- */

  useAsked('mail', {
    new: () => write(),
    open: (what) => {
      const r = what as (MailRow & { accountId?: string }) | undefined;
      if (!r?.thread) return;
      if (r.accountId && r.accountId !== id) setAccountId(r.accountId);
      go('inbox');
      setGuest(r);
      setSel(r.thread);
      setReading(true);
    },
  });
  usePrints('mail', () =>
    got ? { name: got.subject || 'No subject', pages: [`<h1>${esc(got.subject || 'No subject')}</h1>${got.messages.map((m) => `<p class="by"><b>${esc(m.mine ? 'You' : nameOf(m.from))}</b> ${esc(whenFull(m.at))}</p><p class="words">${esc(m.text)}</p>`).join('')}`] } : null,
  );

  /* All read: what agents did with email, for the page that says so. */
  const caught = account !== null && box === 'inbox' && !query && filter === 'All' && rows !== null && rows.length === 0 && !problem && here.id === EVERYDAY.id;
  useEffect(() => {
    if (caught) ask.request('approval.history', { limit: 50 }).then((list) => setDid(list.filter((a) => a.state === 'granted' && (a.target === 'send_email' || MAIL_APPS.some((k) => a.target.startsWith(k)))).slice(0, 3)), () => undefined);
  }, [ask, caught]);

  useEffect(() => {
    if (!boxes) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setBoxes(false);
      boxesButton.current?.focus();
    };
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [boxes]);

  /* ---------------- the window ---------------- */

  const boxName = boxRule?.name ?? BOXES.find(([k]) => k === box)?.[2] ?? folders?.others.find((f) => `folder:${f.path}` === box)?.name ?? 'Inbox';
  const waitN = waits.filter((r) => askOn(r)).length + loose.filter((a) => !waits.some((r) => askOn(r)?.id === a.id)).length;
  const counts: Partial<Record<string, number>> = { inbox: folders?.unread ?? 0, wait: waitN, flagged: folders?.flagged ?? 0 };
  const agentApps = (): void =>
    actions.store.openApps(connected ? { filter: 'all', page: { kind: 'app', connectorId: connected.id } } : { filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } });
  const people = (r: MailRow): string => (r.waits || box === 'sent' || box === 'drafts' ? (r.to.length ? `To ${r.to.slice(0, 2).map(nameOf).join(', ')}` : 'No one yet') : nameOf(r.from));
  const face = (r: MailRow, size: number): JSX.Element => <Sender who={(r.waits || box === 'sent' || box === 'drafts' ? r.to[0] : r.from) ?? { name: '?', address: '' }} size={size} />;

  const onListKeys = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-row]')];
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    list[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };

  const newEmail = (
    <Btn kind="icon" aria-label="New email" title="New email" onClick={() => write()}>
      <G i="edit" s={15} />
    </Btn>
  );
  const icon = (i: Glyph, label: string, run: () => void, more_: { on?: boolean; m2?: string } = {}): JSX.Element => (
    <button type="button" className={p('tbtn', more_.on && 'on')} aria-label={label} title={label} {...(more_.on === undefined ? {} : { 'aria-pressed': more_.on })} {...(more_.m2 ? { 'data-m2': more_.m2 } : {})} onClick={run}>
      <G i={i} s={18} {...(more_.on ? { c: 'var(--amber)' } : {})} />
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
  /** "With Ledger", "Written by Inbox · You approved" */
  const markWords = (m: MailMark, short = false): JSX.Element =>
    m.state === 'sent' ? (
      <>
        {short ? 'By' : 'Written by'} {m.botName} · <span style={{ color: 'var(--goldtext)' }}>You approved</span>
      </>
    ) : (
      <>{m.state === 'with' ? `With ${m.botName}` : `Handled by ${m.botName}`}</>
    );
  const spaceMenu = (r: MailRow, at: DOMRect): void =>
    rightMenu({ x: at.left, y: at.bottom + 6 }, [
      ...spaces.slice(1).map((s): MenuRow => ({ label: s.name, on: inSpace(r, s, puts), run: () => toSpace(r, s) })),
      null,
      { label: 'No Workspace', run: () => toSpace(r, EVERYDAY) },
    ]);
  const toSpace = (r: MailRow, s: MailSpace): void => {
    const was = puts[r.thread] ?? null;
    putMail(r.thread, s.id);
    actions.store.toast('info', s.id === EVERYDAY.id ? 'Not in a workspace any more' : `Moved to ${s.name}`, { label: 'Undo', run: () => putMail(r.thread, was) });
  };
  const rowMenu = (r: MailRow, e: React.MouseEvent): void => {
    e.preventDefault();
    rightMenu(whereAsked(e), [
      { label: 'Open', run: () => pick(r) },
      { label: r.unread ? 'Mark as Read' : 'Mark as Unread', run: () => read(r, r.unread) },
      { label: r.flagged ? 'Unflag' : 'Flag', run: () => flag(r) },
      null,
      ...(box === 'inbox' ? [] : [{ label: 'Move to Inbox', run: () => move(r, 'inbox') }]),
      ...(box === 'archive' ? [] : [{ label: 'Archive', run: () => move(r, 'archive') }]),
      ...(box === 'trash' ? [] : [{ label: 'Move to Trash', run: () => move(r, 'trash') }]),
    ]);
  };

  const nothingOpen = (
    <>
      <div className={p('mh mread-h')}>{back}</div>
      <div className={p('fempty')}>
        <G i="mail" s={28} w={1.3} c="var(--t3)" />
        <span className={p('muted')}>{accounts ? 'Pick an email to read it here' : 'Opening your mail…'}</span>
      </div>
    </>
  );
  let pane: JSX.Element;
  if (askedLoose) {
    pane = (
      <>
        <div className={p('mh mread-h')}>{back}</div>
        <div className={p('scroll mread')}>
          <div className={p('msubj')}>
            <b>{askedLoose.intention}</b>
            <small className={p('muted')}>{name(askedLoose.botId)} is waiting for you</small>
          </div>
          <div style={{ marginTop: 16 }}>
            <ApprovalCard key={askedLoose.id} approval={askedLoose} />
          </div>
        </div>
      </>
    );
  } else if (row) {
    const here_ = thread?.of === row.id ? thread : null;
    const draft = here_?.got.messages.find((m) => m.draft);
    const mark = row.mark;
    // Only when it goes to the very address on the page; any other is spelled out.
    const theirs = here_?.got.messages.filter((m) => !m.mine).at(-1)?.from;
    const answering = asked && theirs && onlyTo(asked, theirs.address) ? nameOf(theirs) : null;
    const space = spaces.find((s) => s.id !== EVERYDAY.id && inSpace(row, s, puts));
    pane = (
      <>
        <div className={p('mh mread-h')}>
          {back}
          <span className={p('row g4')}>
            {icon('reply', 'Reply', () => last && answer(last, false))}
            {icon('replyall', 'Reply all', () => last && answer(last, true), { m2: 'replyall' })}
            {icon('fwd', 'Forward', () => last && forward(last))}
          </span>
          <span className={p('grow')} />
          {spaces.length > 1 ? (
            <button type="button" className={p('ws-tag m-wt')} aria-haspopup="menu" title="Which workspace this belongs to" onClick={(e) => spaceMenu(row, e.currentTarget.getBoundingClientRect())}>
              {space?.name ?? 'No Workspace'}
            </button>
          ) : null}
          <span className={p('row g4')}>
            {icon('flag', row.flagged ? 'Unflag' : 'Flag', () => flag(row), { on: row.flagged, m2: 'flag' })}
            {box === 'archive' || box === 'trash' ? icon('mail', 'Move to Inbox', () => move(row, 'inbox')) : icon('archive', 'Archive', () => move(row, 'archive'))}
            {box === 'trash' ? null : icon('trash', 'Move to Trash', () => move(row, 'trash'))}
          </span>
        </div>
        <div className={p('scroll mread')}>
          <div className={p('msubj')}>
            <b>{(here_?.got.subject ?? row.subject) || 'No subject'}</b>
            <small className={p('muted')}>
              {here_ ? `${here_.got.messages.length} email${here_.got.messages.length === 1 ? '' : 's'}` : threadProblem ? '' : 'Opening…'}
              {row.waits ? ' · Goes when you’re back online' : ''}
              {mark && !asked ? <> · {markWords(mark)}</> : null}
            </small>
          </div>
          {mark?.sum ? (
            <div className={p('msum')}>
              <BotSigil id={mark.botId} name={mark.botName} size={20} />
              <span>
                <b>{mark.botName}</b> <span className={p('muted')}>sums it up:</span> {mark.sum}
              </span>
            </div>
          ) : null}
          {threadProblem ? <p className={p('muted')}>{threadProblem}</p> : null}
          {here_?.got.messages.map((m) => (
            <Message key={m.id} m={m} me={account!} accountId={account!.id} onOpen={openAttached} onSave={saveMenu} onPictures={() => openThread(row.id, true)} onWrite={(to) => write({ to })} />
          ))}
          {asked ? (
            <>
              <div style={{ marginTop: 16 }}>
                <ApprovalCard key={asked.id} approval={asked} {...(answering ? { as: { head: `Reply to ${answering} · sends as you`, why: [], ...(holdsOnly(asked!, /^(to|subject|body|text|message|from)$/i) ? { raw: null } : {}) }, space: space?.name } : {})} />
              </div>
              {mark && mark.approvalId === asked.id ? (
                <small className={p('muted')} style={{ display: 'block', marginTop: 8 }}>
                  {mark.botName} read the {mark.read === 1 ? 'email' : `${mark.read} emails`} in this thread to write it
                </small>
              ) : null}
            </>
          ) : here_ && draft ? (
            <div className={p('row g8')} style={{ marginTop: 10 }}>
              <Btn onClick={() => editDraft(draft)}>
                <G i="edit" s={14} />
                &nbsp;Keep Writing
              </Btn>
            </div>
          ) : here_ && last ? (
            <>
              <div className={p('mquick')}>
                {chipsFor(last).map((q) => (
                  <button key={q} type="button" className={p('st-chip')} onClick={() => chip(last, q)}>
                    {q}
                  </button>
                ))}
              </div>
              <div className={p('row g8')} style={{ marginTop: 10 }}>
                <Btn onClick={() => answer(last, false)}>
                  <G i="reply" s={14} />
                  &nbsp;Reply
                </Btn>
                {writer ? (
                  <Btn kind="ghost" onClick={() => answer(last, false, { ask: true })}>
                    <BotSigil id={writer.id} name={writer.name} size={16} />
                    &nbsp;Ask {writer.name} to Draft a Reply
                  </Btn>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </>
    );
  } else if (caught) {
    const sorter = rules.rules.find((r) => r.on);
    pane = (
      <>
        <div className={p('mh mread-h')}>{back}</div>
        <Page
          title="You’re caught up"
          more={
            did.length ? (
              <Rows>
                {did.map((a) => (
                  <div key={a.id} className={p('gl-r')}>
                    <BotSigil id={a.botId} name={name(a.botId)} size={28} />
                    <span className={p('grow clip')}>{a.intention}</span>
                    <small className={p('num')} style={{ color: 'var(--goldtext)' }}>
                      You approved · {whenShort(a.decidedAt ?? a.createdAt)}
                    </small>
                  </div>
                ))}
              </Rows>
            ) : null
          }
        >
          Your inbox is empty. New email lands here{sorter ? `, and ${sorter.botName} tells you when one needs you` : ''}.
        </Page>
      </>
    );
  } else pane = nothingOpen;

  const side = (
    <Side label="Mail" className="narrow" style={{ width: 212 }} open={boxes}>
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
        <Me name={account?.name ?? ''} address={account?.address ?? 'Me'} />
        <span className={p('two')}>
          <span>{account ? account.name || account.address.split('@')[0] : 'Mail'}</span>
          <small className={p('muted clip')}>{account?.address ?? 'No email added'}</small>
        </span>
      </button>
      {BOXES.map(([k, i, label]) => (
        <Nav key={k} i={i} on={box === k && !query} end={(counts[k] ?? 0) > 0 ? <small className={p('num', k === 'wait' ? 'amber' : 'muted')} style={{ marginLeft: 'auto' }}>{counts[k]}</small> : null} onClick={() => go(k)}>
          <span className={p('grow')}>{label}</span>
        </Nav>
      ))}
      {account ? (
        <>
          <Cap>Rules</Cap>
          {rules.rules.map((r) => (
            <Nav
              key={r.id}
              on={boxRule?.id === r.id && !query}
              className={r.on ? '' : 'off'}
              icon={<BotSigil id={r.botId} name={r.botName} size={20} />}
              title={`${r.name}, to ${r.botName}`}
              end={!r.on || (rules.counts[r.id] ?? 0) > 0 ? <small className={p('mr-c num muted')}>{r.on ? rules.counts[r.id] : 'Off'}</small> : null}
              onClick={() => go(`rule:${r.id}`)}
            >
              <span className={p('grow clip')}>{r.name}</span>
            </Nav>
          ))}
          <Nav i="plus" className="muted" onClick={() => setRule('new')}>
            New Rule
          </Nav>
        </>
      ) : null}
      {folders && folders.others.length > 0 ? <Cap>Folders</Cap> : null}
      {folders?.others.map((f) => (
        <Nav key={f.path} i="folder" on={box === `folder:${f.path}` && !query} onClick={() => go(`folder:${f.path}`)}>
          <span className={p('grow clip')} title={f.path}>
            {f.name}
          </span>
        </Nav>
      ))}
    </Side>
  );
  const sheets = (
    <>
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
            ...(account ? [null] : []),
            { label: account ? 'Add Another Account' : 'Add Your Email', run: () => setSheet('add') },
            ...(account
              ? [
                  { label: 'Change the Password', run: () => setSheet('password') },
                  { label: 'Remove This Account', run: () => setSheet('remove') },
                ]
              : []),
            null,
            { label: connected ? 'Email for Your Agents' : 'Let Agents Use Email', run: agentApps },
          ]}
        />
      ) : null}
      {rule && id && agents.length ? <RuleSheet key={rule === 'new' ? 'new' : rule.id} had={rule === 'new' ? null : rule} accountId={id} bots={agents} first={writer?.id ?? agents[0]!.id} onSave={saveRule} onDelete={() => rule !== 'new' && deleteRule(rule)} onClose={() => setRule(null)} /> : null}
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
          {...(addKind ? { kind: addKind } : {})}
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

  if (accounts && !account) {
    const add = (kind: 'gmail' | null): void => {
      setAddKind(kind);
      setSheet('add');
    };
    return (
      <>
        {side}
        <Body front={front} className="wfull sx-only">
          <div className={`${p('mh')} os-mail-keys`}>
            <WindowKeys />
          </div>
          <Page
            first
            title="Add your email"
            more={
              <Rows>
                <Row icon={<BrandTile k="gmail" size={28} />} title="Google" note="Gmail and Google Workspace">
                  <Btn onClick={() => add('gmail')}>Log In</Btn>
                </Row>
                <Row i="mail" title="Microsoft" note="Outlook and Microsoft 365 can’t be added yet">
                  <Btn kind="ghost" onClick={() => actions.store.toast('info', MICROSOFT_MAIL)}>Why?</Btn>
                </Row>
                <Row i="mail" title="Another provider" note="Any address, with IMAP">
                  <Btn onClick={() => add(null)}>Set Up</Btn>
                </Row>
              </Rows>
            }
          >
            You make a password for this computer on your provider’s own page. No agent can read your email until you say which one.
          </Page>
        </Body>
        {sheets}
      </>
    );
  }

  const none = query
    ? (['Nothing for “' + query + '”', 'Looked in every box, names and words'] as const)
    : filter !== 'All'
      ? ([filter === 'Unread' ? 'You’ve read it all' : 'Nothing from agents', ''] as const)
      : boxRule
        ? (['No emails match yet', ''] as const)
        : (EMPTY[box] ?? (['Nothing here', ''] as const));
  const provider = account && account.kind !== 'other' ? (account.kind === 'gmail' ? 'Google' : MAIL_PRESETS[account.kind].name) : (account?.address.split('@')[1] ?? 'Your provider');
  const again = async (): Promise<void> => {
    setTrying(true);
    const ok = await load(false);
    if (ok) count();
    setTrying(false);
    if (!ok) actions.store.toast('info', 'Still not answering. It keeps trying by itself');
  };
  const since = readAt ? `This is your mail from ${clock(readAt)}` : 'Your mail shows here when it answers';
  const strip = !account ? null : account.state === 'password' ? (
    <Strip title={`${provider} logged you out.`} action={<Btn kind="sm" onClick={() => setSheet('password')}>Log In Again</Btn>}>
      You can still read what’s here. New mail and your rules are waiting
    </Strip>
  ) : !online || account.state === 'offline' ? (
    <Strip title={online ? `${provider} isn’t answering.` : 'You’re offline.'} action={<Btn kind="sm" disabled={trying} onClick={() => void again()}>{trying ? 'Trying…' : 'Try Again'}</Btn>}>
      {since}. What you send waits, then goes by itself
    </Strip>
  ) : null;
  const elsewhere = here.id === EVERYDAY.id || query ? 0 : (rows ?? []).filter((r) => !inSpace(r, here, puts)).length;

  return (
    <>
      {side}
      <Under strip={strip}>
        <div className={p('mlist m2l')} style={{ paddingTop: 0 }} data-away={reading || undefined}>
          <div className={p('mf-top')}>
            <WindowKeys />
            <button ref={boxesButton} type="button" className={p('mf-box')} aria-expanded={boxes} aria-label="Show mailboxes" onClick={() => setBoxes(true)}>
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
              <input value={typedQuery} placeholder="Search Mail" aria-label="Search Mail" autoComplete="off" onChange={(e) => setTypedQuery(e.target.value)} />
            </label>
            {newEmail}
          </div>
          {query ? (
            <div className={p('mfilt')}>
              <small className={p('muted')}>{rows === null ? 'Looking in every box…' : `${shown.length} result${shown.length === 1 ? '' : 's'} in every box`}</small>
            </div>
          ) : boxRule ? (
            <div className={p('mr-hd')}>
              <span className={p('two grow')}>
                <b>{boxRule.name}</b>
                <small className={p('muted')}>{boxRule.on ? `Goes to ${boxRule.botName}` : 'Off'}</small>
              </span>
              <Toggle label="Use this rule" on={boxRule.on} onChange={(on) => void ask.request('mail.ruleSave', { accountId: id!, rule: { id: boxRule.id, when: boxRule.when, botId: boxRule.botId, then: boxRule.then, on } }).then(setRules, (err: unknown) => actions.store.toast('warn', words(err)))} />
              <Btn onClick={() => setRule(boxRule)}>Edit</Btn>
            </div>
          ) : (
            <div className={p('mfilt')}>
              {FILTERS.map((f) => (
                <button key={f} type="button" className={p('st-chip', filter === f && 'on')} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f}
                </button>
              ))}
            </div>
          )}
          {here.id === EVERYDAY.id ? null : (
            <div className={p('m-ws')}>
              <span className={p('grow clip')}>{everywhere ? 'All mail' : <>Only <b>{here.name}</b></>}</span>
              <button type="button" className={p('link')} onClick={() => setEverywhere(!everywhere)}>
                {everywhere ? `Only ${here.name}` : elsewhere ? `Show All (${elsewhere} more)` : 'Show All'}
              </button>
            </div>
          )}
          <div className={p('m2items')} onKeyDown={onListKeys}>
            {shown.map((r) => {
              const by = askOn(r);
              return (
                <button
                  key={r.thread}
                  type="button"
                  data-row
                  className={p('mitem m2', rowThread === r.thread && 'on', r.unread && 'unread')}
                  aria-current={rowThread === r.thread || undefined}
                  onClick={() => pick(r)}
                  onContextMenu={(e) => rowMenu(r, e)}
                >
                  {r.unread ? <i className={p('mdot')} aria-label="Unread" /> : null}
                  {face(r, 36)}
                  <span className={p('m2b')}>
                    <span className={p('row')}>
                      <b className={p('grow clip')}>{people(r)}</b>
                      {r.flagged ? <G i="flag" s={12} c="var(--amber)" /> : null}
                      {r.attachments ? <G i="clip" s={12} c="var(--t3)" /> : null}
                      <small className={p('muted num')}>{whenShort(r.at)}</small>
                    </span>
                    <span className={p('clip')}>{r.subject || 'No subject'}</span>
                    <small className={p('muted clip2')}>{r.preview || (box === 'drafts' ? 'Nothing written yet' : '')}</small>
                    {by ? (
                      <small className={p('mtag')} style={{ color: 'var(--amber)' }}>
                        <BotSigil id={by.botId} name={name(by.botId)} size={16} />
                        Needs your approval
                      </small>
                    ) : r.waits ? (
                      <small className={p('mtag')}>
                        <G i="clock" s={12} />
                        <span className={p('clip')}>Goes when you’re back online</span>
                      </small>
                    ) : r.mark ? (
                      <small className={p('mtag')}>
                        <BotSigil id={r.mark.botId} name={r.mark.botName} size={16} />
                        <span className={p('clip')}>{markWords(r.mark, true)}</span>
                      </small>
                    ) : null}
                  </span>
                </button>
              );
            })}
            {looseShown.map((a) => (
              <button
                key={a.id}
                type="button"
                data-row
                className={p('mitem m2', askedLoose?.id === a.id && 'on')}
                onClick={() => {
                  setSel(a.id);
                  setReading(true);
                }}
              >
                <BotSigil id={a.botId} name={name(a.botId)} size={36} />
                <span className={p('m2b')}>
                  <span className={p('row')}>
                    <b className={p('grow clip')}>{name(a.botId)}</b>
                    <small className={p('muted num')}>{whenShort(a.createdAt)}</small>
                  </span>
                  <span className={p('clip')}>{a.intention}</span>
                  <small className={p('mtag')} style={{ color: 'var(--amber)' }}>
                    Needs your approval
                  </small>
                </span>
              </button>
            ))}
            {next && !query && filter !== 'From Agents' && box !== 'wait' ? (
              <div className="os-mail-older">
                <Btn disabled={more} onClick={() => void older()}>
                  {more ? 'Loading…' : 'Show Older'}
                </Btn>
              </div>
            ) : null}
            {shown.length + looseShown.length === 0 ? (
              rows === null ? (
                <None title="" >{accounts ? `Opening ${boxName}…` : 'Opening your mail…'}</None>
              ) : problem && account?.state === 'on' && online ? (
                <None title="Couldn’t open this" action={<Btn onClick={() => void load(true)}>Try Again</Btn>}>
                  {problem}
                </None>
              ) : here.id !== EVERYDAY.id && !everywhere && !query ? (
                <div className={p('fempty')}>
                  <G i="mail" s={24} w={1.3} c="var(--t3)" />
                  <span className={p('muted')}>No mail for {here.name} here. Open an email in All Mail and use the workspace button to put it here</span>
                </div>
              ) : (
                <None
                  title={none[0]}
                  action={
                    query || filter !== 'All' ? (
                      <Btn
                        onClick={() => {
                          setTypedQuery('');
                          setQuery('');
                          setFilter('All');
                        }}
                      >
                        {query ? 'Clear Search' : 'Show All'}
                      </Btn>
                    ) : undefined
                  }
                >
                  {none[1]}
                </None>
              )
            ) : null}
          </div>
        </div>
        <Body front={front} className="wfull" style={{ position: 'relative', minWidth: 0 }} data-reading={reading || undefined}>
          {pane}
          {letter ? <Compose key={letter.key} letter={letter} writer={writer?.name ?? null} onWrite={writeIt} onPick={() => askFiles({ title: 'Attach Files', ok: 'Attach' }).then((l) => l?.map((x) => ({ ...x, size: x.size ?? 0 })) ?? null)} onSend={send} onClose={putAway} onTrouble={(why) => actions.store.toast('warn', why)} /> : null}
        </Body>
      </Under>
      <div className={p('mf-scrim')} data-open={boxes || undefined} onClick={() => setBoxes(false)} />
      {sheets}
    </>
  );
}
