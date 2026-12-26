import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Approval, Bot, Id, Message, Run } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, type AppState, type View } from '../state/store.js';
import { ApprovalCard, needsFullCard } from '../components/ApprovalCard.js';
import { artifactTarget } from '../components/ArtifactViewer.js';
import { AskCard } from '../components/AskCard.js';
import { followLink, openInCanvas } from '../components/Canvas.js';
import { BotWallet } from '../components/BotWallet.js';
import { ChatIntro } from '../components/ChatIntro.js';
import { SecureRequestCards } from '../components/CredentialForms.js';
import { BotEditor } from '../components/Drawer.js';
import { JobCard } from '../components/JobCard.js';
import { SecureFormCards } from '../components/SecureForm.js';
import { TeamParts } from '../components/TeamParts.js';
import { useIntro } from '../lib/chatIntro.js';
import { queueComposerFill } from '../lib/composerFill.js';
import { linkAction } from '../lib/links.js';
import { browserFor } from '../lib/openUrl.js';
import { enhance } from '../lib/preview/enhance.js';
import { skillItems } from '../lib/appsCatalog.js';
import { PageView, Sheet as StoreSheet, SkillAddedBar, useAppsLists } from '../views/apps/AppsWindow.js';
import { Mobile } from './Mobile.js';
import { backWord, type At, type Extras, type Nav, type Over } from './nav.js';
import { Back, Screen } from './parts.js';
import '../desktop/prototype.css';
import '../desktop/os.css';
import '../desktop/inside.css';

/**
 * LobstackOS in a window too narrow for windows: the phone's screens, on this
 * computer's own data. Where it is stays in the store's view, as it always
 * has, so a link, a notice or a key that opens a page still opens it; the
 * screens the store has no view for (Computers, Wallet) sit on top of it.
 */

/** The screen for one of the store's views. */
export function atOf(view: View): At {
  switch (view.kind) {
    case 'home':
    case 'approvals':
    case 'work':
      return { name: 'today' };
    case 'agents':
      return { name: 'agents' };
    case 'agent':
      return view.focus === undefined ? { name: 'agent', id: view.botId } : { name: 'older', id: view.botId, part: 'approvals' };
    case 'thread':
      return { name: 'chat', id: view.threadId };
    case 'receipts':
    case 'run':
      return { name: 'receipts' };
    case 'apps':
      return { name: 'store' };
    case 'first_bot':
      return view.job || view.browse ? { name: 'older' } : { name: 'agents' };
    default:
      return { name: 'older' };
  }
}

/** What the view itself slides up: the run it names, the card it asks for, a new agent. */
export function overOf(view: View): Over | null {
  if (view.kind === 'run') return { name: 'receipt', id: view.runId };
  if (view.kind === 'approvals' && view.focus) return { name: 'approval', id: view.focus };
  if (view.kind === 'first_bot' && !view.job && !view.browse) return { name: 'new' };
  return null;
}

const VIEW: Partial<Record<At['name'], View>> = { today: { kind: 'home' }, agents: { kind: 'agents' }, receipts: { kind: 'receipts' }, store: { kind: 'apps' } };
/** Where Back goes with nothing to go back to. */
const UNDER = (at: At): At => (at.name === 'older' && at.id ? { name: 'agent', id: at.id } : at.name === 'chat' || at.name === 'agent' ? { name: 'agents' } : at.name === 'wallet' ? { name: 'today' } : { name: 'computers' });
const idOf = (a: At): string | null => ('id' in a ? (a.id ?? null) : null);
const same = (a: At, b: At): boolean => a.name === b.name && idOf(a) === idOf(b);

export function useStoreNav(): Nav {
  const state = useAppState();
  const actions = useActions();
  const [local, setLocal] = useState<{ on: View; at: At | null; over: Over | null }>({ on: state.view, at: null, over: null });
  const mine = local.on === state.view ? local : { on: state.view, at: null, over: null };
  const at = mine.at ?? atOf(state.view);
  const over = mine.over ?? overOf(state.view);
  const trail = useRef<At[]>([]);
  const last = useRef(at);
  if (!same(last.current, at)) {
    /* Going back to where it just was takes the step off; anything else adds one. */
    if (trail.current.length > 0 && same(trail.current.at(-1)!, at)) trail.current.pop();
    else trail.current.push(last.current);
    /* A tab starts again: there is nothing behind it. */
    if (at.name === 'today' || at.name === 'agents' || at.name === 'receipts' || at.name === 'computers') trail.current = [];
    last.current = at;
  }
  const from = trail.current.at(-1) ?? UNDER(at);

  const go = useCallback(
    (to: At): void => {
      const view = VIEW[to.name];
      if (to.name === 'computers' || to.name === 'wallet' || to.name === 'older') setLocal({ on: actions.store.getSnapshot().view, at: to, over: null });
      else if (to.name === 'agent') actions.setView({ kind: 'agent', botId: to.id });
      else if (to.name === 'chat') void actions.openThread(to.id);
      else if (view) {
        actions.setView(view);
        setLocal({ on: actions.store.getSnapshot().view, at: null, over: null });
      }
    },
    [actions],
  );
  return useMemo<Nav>(
    () => ({
      at,
      over,
      from,
      go,
      open: (o) => setLocal({ on: state.view, at: mine.at, over: o }),
      close: () => {
        if (mine.over) setLocal({ on: state.view, at: mine.at, over: null });
        else if (overOf(state.view)) go(atOf(state.view));
      },
      back: () => go(from),
      talk: async (botId, words) => {
        if (words) queueComposerFill(words);
        await actions.openBot(botId);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actions, at.name, idOf(at), over?.name, over && 'id' in over ? over.id : null, from, go, state.view, local],
  );
}

/** One of the app's older pages, dressed as the design. */
export const Old = ({ children, className = '' }: { children: ReactNode; className?: string }): JSX.Element => (
  <div className="lobos mob-older">
    <div className="p-stage">
      <div className={`os-old ${className}`}>{children}</div>
    </div>
  </div>
);

function Intro({ bot, threadId }: { bot: Bot; threadId: Id }): JSX.Element | null {
  const intro = useIntro({ id: threadId, botId: bot.id });
  return intro ? (
    <Old>
      <ChatIntro record={intro} bot={bot} />
    </Old>
  ) : null;
}

function Under({ message, run }: { message: Message; run: Run | undefined }): JSX.Element | null {
  const state = useAppState();
  const calls = run ? (state.runDetails[run.id]?.toolCalls ?? []) : [];
  const bot = message.authorKind === 'bot';
  if (!bot && !message.jobId) return null;
  return (
    <Old>
      {bot && message.ask ? <AskCard message={message} /> : null}
      {message.jobId ? <JobCard jobId={message.jobId} /> : null}
      {bot ? <TeamParts messageId={message.id} /> : null}
      {run ? <SecureFormCards runId={run.id} toolCalls={calls} /> : null}
      {run ? <SecureRequestCards runId={run.id} toolCalls={calls} /> : null}
    </Old>
  );
}

/** The open part of the Store: an app being connected, a skill's page. */
function StoreOpen(): JSX.Element | null {
  const state = useAppState();
  const library = useAppsLists(true);
  const skills = useMemo(() => skillItems(library ?? [], state.skills), [library, state.skills]);
  const [added, setAdded] = useState<{ skillId: Id; name: string } | null>(null);
  const open = state.apps;
  return (
    <Old className="ax os-axpage">
      {open?.page ? <PageView page={open.page} /> : null}
      {open?.sheet ? <StoreSheet sheet={open.sheet} skills={skills} onSkillAdded={setAdded} /> : null}
      {added ? <SkillAddedBar skillId={added.skillId} name={added.name} onClose={() => setAdded(null)} /> : null}
    </Old>
  );
}

const storeOpen = (s: AppState): boolean => s.view.kind === 'apps' && Boolean(s.apps?.page || s.apps?.sheet);

export function useNarrowExtras(go: Nav['go']): Extras {
  const state = useAppState();
  const actions = useActions();
  const open = storeOpen(state);
  return useMemo<Extras>(
    () => ({
      phone: false,
      intro: (bot, threadId) => <Intro bot={bot} threadId={threadId} />,
      under: (message, run) => <Under message={message} run={run} />,
      card: (approval: Approval) =>
        approval.kind !== 'payment' && needsFullCard(approval) ? (
          <Old>
            <ApprovalCard approval={approval} />
          </Old>
        ) : null,
      openFile: (artifactId, messageId) => {
        const file = actions.store.getArtifacts(messageId).find((a) => a.id === artifactId);
        if (file) openInCanvas(artifactTarget(file));
      },
      followLink: (e) => {
        const act = linkAction((e.target as HTMLElement).closest('a')?.getAttribute('href') ?? '', actions.store.findArtifactBySource);
        if (act) followLink(act, (text) => actions.store.toast('error', text), browserFor(e));
        return act !== null;
      },
      enhance: (el) => enhance(el).cleanup,
      editAgent: (bot, part) => go({ name: 'older', id: bot.id, ...(part ? { part } : {}) }),
      store: open ? <StoreOpen /> : null,
      more: [
        { icon: 'bolt', name: 'Automations', line: 'Work that runs on its own, inside your rules', run: () => actions.setView({ kind: 'routines' }) },
        { icon: 'agents', name: 'Teams', line: 'Agents that work together', run: () => actions.setView({ kind: 'teams' }) },
        { icon: 'file', name: 'Library', line: 'Everything your agents made', run: () => actions.setView({ kind: 'library' }) },
        { icon: 'wallet', name: 'Spending', line: 'What your agents cost to run', run: () => actions.setView({ kind: 'spend' }) },
        { icon: 'gear', name: 'Settings', line: 'Your account, models, rules and devices', run: () => actions.store.openSettings() },
      ],
    }),
    [actions, go, open],
  );
}

/** Everything about one agent, or the page the view asks for. */
function OlderPage({ at, page }: { at: At; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const bot = at.name === 'older' && at.id ? botById(state, at.id) : undefined;
  if (at.name !== 'older' || !bot) return <Old className="centre__view">{page}</Old>;
  const focus = state.view.kind === 'agent' ? (state.view.focus ?? at.part) : at.part;
  return (
    <Old className={at.part === 'wallet' ? 'os-page' : 'os-agent drawer__body'}>
      {at.part === 'wallet' ? <BotWallet key={bot.id} botId={bot.id} /> : <BotEditor key={bot.id} bot={bot} {...(focus && focus !== 'wallet' ? { focus } : {})} />}
    </Old>
  );
}

export function Narrow({ page, controls, children }: { page: ReactNode; /** An older page's own buttons. */ controls?: ReactNode; children: ReactNode }): JSX.Element {
  const nav = useStoreNav();
  const extras = useNarrowExtras(nav.go);
  const state = useAppState();
  const name = nav.at.name === 'older' ? botById(state, nav.at.id)?.name : undefined;
  return (
    <Mobile
      nav={nav}
      extras={extras}
      older={
        <Screen id="older" place="older">
          <div className="mob-old-top">
            <Back onClick={nav.back}>{backWord(nav.from, nav.at.name === 'older' && nav.at.id ? name : undefined)}</Back>
            {controls}
          </div>
          <OlderPage at={nav.at} page={page} />
        </Screen>
      }
    >
      {children}
    </Mobile>
  );
}
