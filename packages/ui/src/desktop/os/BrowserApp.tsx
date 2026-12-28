import { useCallback, useEffect, useRef, useState } from 'react';
import { WEB_SEARCH_NAMES, WEB_SEARCHES, type AgentDownload, type AgentPage as AgentPageState, type WebMark, type WebState, type WebTab } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { useCanvas } from '../../lib/canvasState.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { openUrl } from '../../lib/openUrl.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { LOOKS } from '../../components/agentLook.js';
import { BotSigil } from '../../components/Sigil.js';
import { G, p } from '../p.js';
import { usePrints } from '../printOf.js';
import { useAsked } from '../windowAsk.js';
import { Btn, Pop, WindowKeys, stage, type MenuRow } from '../parts.js';
import { AgentPage } from '../web/AgentPage.js';
import { Around, Icon, OwnAddress, type BarProps, type Opened } from '../web/Bar.js';
import { browserKey, desktopKey, type WebDo } from '../web/keys.js';
import { NewTab } from '../web/NewTab.js';
import { OwnPage, pageDoes } from '../web/OwnPage.js';
import { Passwords } from '../web/Passwords.js';
import { FindBar, History } from '../web/Past.js';
import { Downloads, Site } from '../web/Pops.js';
import { knownAs } from '../web/sites.js';
import { useShown, useWeb, type Web } from '../web/useWeb.js';
import { openWebApp } from '../web/webApp.js';
import { ClearSheet, NameSheet } from '../web/WebSheets.js';
import { shortAddress, siteOf } from '../web/webText.js';
import type { PageHandle } from '../web/WebPage.js';
import { Wrong } from '../web/Wrong.js';
import '../web/web.css';

/**
 * Browser: your own tabs and the agents', side by side.
 *
 * Yours are a real Chromium on this computer, on a profile no agent has
 * (server/src/webBrowser.ts). An agent's is its own browser: watch it work,
 * stop it, or take over.
 */

type Menu = { at: { x: number; y: number }; rows: MenuRow[] } | null;
const under = (el: Element, right = false): { x: number; y: number } => {
  const r = el.getBoundingClientRect();
  const at = stage().getBoundingClientRect();
  return { x: (right ? r.right - 260 : r.left) - at.left, y: r.bottom - at.top + 6 };
};

export function BrowserApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<PageHandle>(null);
  const shown = useShown(root);
  const [agent, setAgent] = useState<string | null>(null);
  const web = useWeb(shown && agent === null, (frame) => page.current?.draw(frame));
  const [pop, setPop] = useState<Opened>(null);
  const [adding, setAdding] = useState<string | undefined>(undefined);
  const [menu, setMenu] = useState<Menu>(null);
  const [agentMenu, setAgentMenu] = useState<{ x: number; y: number } | null>(null);
  const [rename, setRename] = useState<WebMark | null>(null);

  /* ---------------------------- agents' browsers ---------------------------- */
  const bots = state.bots.filter((b) => !b.archived);
  const nameOf = (id: string): string => bots.find((b) => b.id === id)?.name ?? 'An agent';
  const [pages, setPages] = useState<readonly AgentPageState[]>([]);
  const [asks, setAsks] = useState<readonly AgentDownload[]>([]);
  const [asked, setAsked] = useState<string | null>(null);
  const [titles, setTitles] = useState<Readonly<Record<string, string>>>({});
  const left = useRef(new Set<string>());
  useEffect(() => {
    if (!shown || web.problem) return undefined;
    let live = true;
    const look = (): void =>
      void web.tell('web.agents', {}).then((r) => {
        if (!live || !r) return;
        for (const id of left.current) if (!r.open.includes(id)) left.current.delete(id);
        setPages((was) => (JSON.stringify(was) === JSON.stringify(r.pages) ? was : r.pages));
        setAsks((was) => (JSON.stringify(was) === JSON.stringify(r.downloads) ? was : r.downloads));
      });
    look();
    const t = setInterval(look, 3_000);
    const off = actions.listen('browser.downloads', ({ downloads }) => setAsks(downloads));
    return () => {
      live = false;
      clearInterval(t);
      off();
    };
  }, [shown, web, actions]);
  const see = useCallback((id: string): void => {
    left.current.delete(id);
    setAsked(id);
    setAgent(id);
  }, []);
  /* An agent that just opened a page, or asked for a hand with one, comes forward. */
  useEffect(() => {
    if (canvas.browser) see(canvas.browser);
  }, [canvas.browser, see]);
  const theirs = bots.filter((b) => (pages.some((x) => x.botId === b.id) && !left.current.has(b.id)) || b.id === asked);
  const at = theirs.find((b) => b.id === agent) ?? null;
  useEffect(() => {
    if (agent !== null && !theirs.some((b) => b.id === agent)) setAgent(null);
  }, [agent, theirs]);
  const leave = (id: string): void => {
    left.current.add(id);
    if (asked === id) setAsked(null);
    if (agent === id) setAgent(null);
    setPages((was) => was.filter((x) => x.botId !== id));
  };
  const stop = (id: string): void =>
    void actions.homeOverview().then(async (now) => {
      const runs = (now?.working ?? []).filter((r) => r.run.botId === id);
      await Promise.all(runs.map((r) => actions.interrupt(r.run.id)));
      actions.store.toast('info', runs.length ? `${nameOf(id)} stopped. It saved what it found so far` : `${nameOf(id)} isn’t working on anything right now`);
    });

  const s = web.state;
  const mine = (): void => setAgent(null);
  const openMine = (url?: string, behind = false): void => {
    if (!behind) mine();
    void web.ask('web.open', { ...(url ? { url } : {}), ...(behind ? { behind } : {}) });
  };
  const show = (to: Opened): void => {
    setAdding(undefined);
    setPop(to);
  };
  const bar: BarProps = {
    pop,
    onPop: show,
    dot: asks.length > 0 || Boolean(s?.downloads.some((d) => d.state === 'going')),
    marks: s?.showMarks ? s.marks : [],
    onOpen: (url) => openMine(url),
    onMark: (m, behind) => {
      const tab = s?.tabs.find((t) => t.id === s.active);
      if (behind || at || !tab) return openMine(m.url, behind);
      void web.ask('web.go', { id: tab.id, to: m.url });
    },
    onMarkMenu: (m, where) => {
      const i = s!.marks.indexOf(m);
      setMenu({
        at: where,
        rows: [
          { label: 'Open in New Tab', run: () => openMine(m.url) },
          { label: 'Rename…', run: () => setRename(m) },
          { label: 'Move Left', disabled: i === 0, run: () => void web.ask('web.mark', { do: 'change', id: m.id, to: i - 1 }) },
          { label: 'Move Right', disabled: i === s!.marks.length - 1, run: () => void web.ask('web.mark', { do: 'change', id: m.id, to: i + 1 }) },
          null,
          { label: 'Remove Bookmark', run: () => void web.ask('web.mark', { do: 'remove', id: m.id }) },
        ],
      });
    },
  };

  return (
    <div className={p('wfull')} style={{ position: 'relative' }} ref={root} {...(front ? { id: CONTENT_ID } : {})}>
      <Tabs
        web={web}
        agent={at?.id ?? null}
        agents={theirs.map((b) => ({ id: b.id, name: b.name, title: titles[b.id] || pages.find((x) => x.botId === b.id)?.title || shortAddress(pages.find((x) => x.botId === b.id)?.url ?? '') || `${b.name}’s Browser` }))}
        onMine={mine}
        onAgent={see}
        onAgentMenu={(id, where) => {
          see(id);
          setAgentMenu(where);
        }}
        onLeave={leave}
        onProfile={(el) => {
          mine();
          setMenu({ at: under(el, true), rows: [] });
        }}
      />
      {at ? (
        <AgentPage
          key={at.id}
          web={web}
          bot={at}
          bar={bar}
          site={pop === 'site'}
          onSite={() => show(pop === 'site' ? null : 'site')}
          onTitle={(t) => setTitles((was) => (was[at.id] === t ? was : { ...was, [at.id]: t }))}
          onStop={() => stop(at.id)}
          menuAt={agentMenu}
          onMenu={setAgentMenu}
        />
      ) : web.problem ? (
        <div className={p('bpage')}>
          <Wrong title="Your Browser isn’t here">{web.problem}</Wrong>
        </div>
      ) : s ? (
        <Mine web={web} s={s} page={page} root={root} front={front} bar={bar} agentTabs={theirs.length} menu={menu} setMenu={setMenu} />
      ) : (
        <div className={p('bpage')} aria-busy="true" />
      )}
      {pop === 'dl' ? <Downloads web={web} s={s} asks={asks} nameOf={nameOf} onClose={() => setPop(null)} /> : null}
      {pop === 'key' ? <Passwords onClose={() => setPop(null)} onOpen={(site) => openMine(site)} {...(adding === undefined ? {} : { start: adding })} /> : null}
      {menu && menu.rows.length ? <Pop key={menu.rows.length} at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
      {rename ? (
        <NameSheet
          title="Rename Bookmark"
          name={rename.name}
          onClose={() => setRename(null)}
          onSave={(name) => {
            void web.ask('web.mark', { do: 'change', id: rename.id, name });
            setRename(null);
          }}
        />
      ) : null}
    </div>
  );
}

/* ================================================================ */
/* The tabs                                                          */
/* ================================================================ */

const nameOfTab = (t: WebTab): string => t.title || (t.url ? shortAddress(t.url) : 'New tab');

function Tabs({ web, agent, agents, onMine, onAgent, onAgentMenu, onLeave, onProfile }: { web: Web; agent: string | null; agents: ReadonlyArray<{ id: string; name: string; title: string }>; onMine: () => void; onAgent: (id: string) => void; onAgentMenu: (id: string, at: { x: number; y: number }) => void; onLeave: (id: string) => void; onProfile: (el: Element) => void }): JSX.Element {
  const [menu, setMenu] = useState<Menu>(null);
  const tabs = web.state?.tabs ?? [];
  const strip = useRef<HTMLSpanElement>(null);
  /* Dragged to a new place: it moves there as it goes. */
  const drag = useRef<{ id: string; x: number; moved: boolean } | null>(null);
  const over = useRef<{ id: string; to: number } | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const shown = order ? order.map((id) => tabs.find((t) => t.id === id)).filter((t): t is WebTab => t !== undefined) : tabs;

  /* More tabs than fit: the one in front is brought into view. */
  const count = tabs.length + agents.length;
  useEffect(() => void strip.current?.querySelector('.p-btab.p-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [count, agent, web.state?.active]);

  const pick = (id: string): void => {
    onMine();
    void web.tell('web.tab', { id, do: 'pick' });
  };
  const close = (id: string): void => void web.tell('web.tab', { id, do: 'close' });
  const spot = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = stage().getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  return (
    <div className={p('btabs')}>
      <WindowKeys />
      <span className={`${p('row')} os-webtabs`} style={{ gap: 2, minWidth: 0, flex: 1, alignSelf: 'flex-end' }} role="tablist" aria-label="Tabs" ref={strip}>
        {agents.map((b) => (
          <span
            key={b.id}
            className={p('btab', b.id === agent && 'on')}
            title={`${b.name} · ${b.title}`}
            onPointerDown={(e) => e.button === 0 && !(e.target as Element).closest('[data-x]') && onAgent(b.id)}
            onAuxClick={(e) => e.button === 1 && onLeave(b.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onAgentMenu(b.id, spot(e));
            }}
          >
            <BotSigil id={b.id} name={b.name} size={16} />
            <button type="button" role="tab" className={`${p('clip grow')} os-webtab`} aria-selected={b.id === agent} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onAgent(b.id)}>
              {b.title}
            </button>
            <button type="button" data-x aria-label={`Close ${b.name}’s tab`} title="Close Tab. The agent keeps working" onClick={() => onLeave(b.id)}>
              <G i="x" s={12} />
            </button>
          </span>
        ))}
        {shown.map((t) => (
          <span
            key={t.id}
            className={p('btab', agent === null && t.id === web.state?.active && 'on')}
            data-id={t.id}
            title={t.url ? `${nameOfTab(t)}\n${shortAddress(t.url)}` : undefined}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as Element).closest('[data-x]')) return;
              e.stopPropagation();
              pick(t.id);
              drag.current = { id: t.id, x: e.clientX, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || (!d.moved && Math.abs(e.clientX - d.x) < 6)) return;
              d.moved = true;
              const rest = [...strip.current!.querySelectorAll<HTMLElement>('[data-id]')].filter((el) => el.dataset.id !== d.id);
              const to = rest.filter((el) => {
                const r = el.getBoundingClientRect();
                return r.left + r.width / 2 < e.clientX;
              }).length;
              if (over.current?.to === to) return;
              over.current = { id: d.id, to };
              const ids = rest.map((el) => el.dataset.id!);
              ids.splice(to, 0, d.id);
              setOrder(ids);
            }}
            onPointerUp={() => {
              const o = over.current;
              drag.current = null;
              over.current = null;
              if (o) void web.tell('web.tab', { id: o.id, do: 'move', to: o.to }).then(() => setTimeout(() => setOrder(null), 60));
            }}
            onAuxClick={(e) => e.button === 1 && close(t.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({
                at: spot(e),
                rows: [
                  { label: 'New Tab', run: () => (onMine(), void web.ask('web.open', {})) },
                  { label: 'Reload', disabled: !t.url, run: () => void web.tell('web.step', { id: t.id, how: 'reload' }) },
                  { label: 'Duplicate', disabled: !t.url, run: () => void web.ask('web.open', { url: t.url }) },
                  { label: 'Give It a Window of Its Own', disabled: !t.url || t.error !== null || t.results !== null, run: () => void openWebApp(web, { name: knownAs(siteOf(t.url)).name, url: t.url, icon: t.icon }) },
                  null,
                  { label: 'Close Tab', run: () => close(t.id) },
                  { label: 'Close Other Tabs', disabled: tabs.length < 2, run: () => tabs.filter((x) => x.id !== t.id).forEach((x) => close(x.id)) },
                  { label: 'Reopen Closed Tab', disabled: !web.state?.closed, run: () => void web.tell('web.reopen', {}) },
                ],
              });
            }}
          >
            {t.loading ? <span className="os-webspin" aria-label="Loading" /> : <Icon src={t.icon} />}
            <button type="button" role="tab" className={`${p('clip grow')} os-webtab`} aria-selected={agent === null && t.id === web.state?.active} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(t.id)}>
              {nameOfTab(t)}
            </button>
            <button type="button" data-x aria-label={`Close ${nameOfTab(t)}`} onClick={() => close(t.id)}>
              <G i="x" s={12} />
            </button>
          </span>
        ))}
        {web.problem ? null : (
          <button
            type="button"
            className={p('bnew')}
            aria-label="New tab"
            onClick={() => {
              onMine();
              void web.ask('web.open', {});
            }}
          >
            <G i="plus" s={16} />
          </button>
        )}
      </span>
      {web.state ? (
        <button type="button" className={p('bprof')} data-web-profile aria-haspopup="menu" title="Your Browser: profile, history, bookmarks and more" onClick={(e) => onProfile(e.currentTarget)}>
          <span className={p('av')} style={{ width: 16, height: 16, borderRadius: 8, background: `linear-gradient(180deg, ${LOOKS.flower.from}, ${LOOKS.flower.to})` }} aria-hidden="true">
            <G i="user" s={9} />
          </span>
          {web.state.profile}
        </button>
      ) : null}
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/* ================================================================ */
/* Your own page, and everything around it                           */
/* ================================================================ */

function Mine({ web, s, page, root, front, bar, agentTabs, menu, setMenu }: { web: Web; s: WebState; page: { current: PageHandle | null }; root: { current: HTMLDivElement | null }; front: boolean; bar: BarProps; agentTabs: number; menu: Menu; setMenu: (m: Menu) => void }): JSX.Element {
  const actions = useActions();
  const mac = isMacPlatform();
  const tab = s.tabs.find((t) => t.id === s.active)!;
  const address = useRef<HTMLInputElement>(null);
  const [clearing, setClearing] = useState(false);
  const [history, setHistory] = useState(false);
  const [finding, setFinding] = useState(false);
  const blank = !tab.url && !tab.error;
  const marked = s.marks.find((m) => m.url === tab.url);

  useEffect(() => {
    setHistory(false);
    setFinding(false);
    if (bar.pop === 'site') bar.onPop(null);
  }, [tab.id]);
  useEffect(() => setHistory(false), [tab.url]);

  const toggleMark = (): void => {
    if (marked) void web.ask('web.mark', { do: 'remove', id: marked.id }).then((r) => r && actions.store.toast('info', 'Bookmark removed'));
    else if (tab.url) void web.ask('web.mark', { do: 'add', name: tab.title || siteOf(tab.url), url: tab.url }).then((r) => r && actions.store.toast('info', 'Added to your bookmarks'));
  };

  useAsked('browser', { new: () => run('new'), find: () => run('find') });
  usePrints('browser', () => (tab.url && !tab.error ? { name: nameOfTab(tab), tab: tab.id } : null));
  const run = (what: WebDo): void => {
    if (what.startsWith('tab')) {
      const n = Number(what.slice(3));
      const t = n === 9 ? s.tabs[s.tabs.length - 1] : s.tabs[n - 1];
      if (t) void web.tell('web.tab', { id: t.id, do: 'pick' });
      return;
    }
    if (pageDoes(web, tab, what, actions)) return;
    const near = (by: number): void => {
      const i = s.tabs.findIndex((t) => t.id === s.active);
      void web.tell('web.tab', { id: s.tabs[(i + by + s.tabs.length) % s.tabs.length]!.id, do: 'pick' });
    };
    switch (what) {
      case 'new':
        return void web.ask('web.open', {});
      case 'reopen':
        return void web.tell('web.reopen', {});
      case 'address':
        return address.current?.focus();
      case 'next':
        return near(1);
      case 'last':
        return near(-1);
      case 'find':
        return blank || tab.error || tab.results ? undefined : (setHistory(false), setFinding(true));
      case 'mark':
        return toggleMark();
      case 'history':
        return setHistory((v) => !v);
      case 'downloads':
        return bar.onPop(bar.pop === 'dl' ? null : 'dl');
      default:
        return undefined;
    }
  };

  /* The browser's shortcuts, from anywhere in its window, ahead of the page and the desktop. */
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const at = e.target as Element;
      // Pressed in the dock, or nowhere in particular: it belongs to the window in front.
      const loose = front && (at.contains(root.current) || !at.closest?.('.p-win, input, textarea, [contenteditable], [role="dialog"]'));
      if (desktopKey(e) || !(root.current?.contains(at) || loose)) return;
      const what = browserKey(e, mac);
      if (!what) return;
      e.preventDefault();
      e.stopPropagation();
      runRef.current(what);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [front, mac, root]);

  /* The name at the end of the tabs opens everything that is about the browser and not the page. */
  const cmd = (k: string): string => (mac ? `⌘${k}` : `Ctrl ${k}`);
  useEffect(() => {
    if (!menu || menu.rows.length) return;
    const main = menu.at;
    setMenu({
      at: main,
      rows: [
        ...(['Work', 'Personal'] as const).map((name) => ({
          label: name,
          on: s.profile === name,
          run: () => s.profile !== name && void web.ask('web.set', { profile: name }).then((r) => r && actions.store.toast('info', `${name} profile · its own logins and history`)),
        })),
        null,
        { label: marked ? 'Remove Bookmark' : 'Bookmark This Page', note: cmd('D'), disabled: blank || Boolean(tab.error), run: toggleMark },
        { label: 'Show Bookmarks Bar', on: s.showMarks, run: () => void web.ask('web.set', { showMarks: !s.showMarks }) },
        { label: 'History', note: mac ? '⌘Y' : 'Ctrl H', run: () => run('history') },
        { label: 'Reopen Closed Tab', note: cmd('Shift T'), disabled: !s.closed, run: () => run('reopen') },
        null,
        { label: 'Find on Page…', note: cmd('F'), disabled: blank || Boolean(tab.error), run: () => run('find') },
        { label: 'Zoom In', note: cmd('+'), disabled: blank || tab.zoom >= 3, run: () => run('bigger') },
        { label: 'Zoom Out', note: cmd('−'), disabled: blank || tab.zoom <= 0.25, run: () => run('smaller') },
        { label: 'Actual Size', note: `${Math.round(tab.zoom * 100)}%`, disabled: tab.zoom === 1, run: () => run('same') },
        { label: 'Print…', note: cmd('P'), disabled: blank || Boolean(tab.error), run: () => run('print') },
        { label: 'Save Page as PDF', disabled: blank || Boolean(tab.error), run: () => run('pdf') },
        { label: 'Give It a Window of Its Own', disabled: blank || Boolean(tab.error) || tab.results !== null, run: () => void openWebApp(web, { name: knownAs(siteOf(tab.url)).name, url: tab.url, icon: tab.icon }) },
        { label: 'Open in Another Browser', disabled: !tab.url, run: () => void openUrl(tab.url) },
        null,
        { label: 'Search With…', note: WEB_SEARCH_NAMES[s.search], run: () => setMenu({ at: main, rows: WEB_SEARCHES.map((x) => ({ label: WEB_SEARCH_NAMES[x], on: x === s.search, run: () => void web.ask('web.set', { search: x }) })) }) },
        { label: 'Clear Browsing Data…', run: () => setClearing(true) },
      ],
    });
  }, [menu]);

  return (
    <>
      <Around
        {...bar}
        back={tab.canBack}
        forward={tab.canForward}
        reload={Boolean(tab.url)}
        loading={tab.loading && !blank}
        onStep={(how) => (how === 'stop' ? void web.tell('web.step', { id: tab.id, how }) : run(how))}
        address={<OwnAddress web={web} tab={tab} s={s} input={address} onSite={() => bar.onPop(bar.pop === 'site' ? null : 'site')} onDone={() => page.current?.focus()} onZoom={() => run('same')} />}
      />

      {s.held ? (
        <div className={p('bstrip')} role="status">
          <G i="info" s={16} />
          <span className={p('grow clip')}>
            {s.held.from || 'This page'} tried to open another page <span className={p('muted')}>{shortAddress(s.held.url)}</span>
          </span>
          <Btn kind="ghost" onClick={() => void web.tell('web.held', { open: false })}>
            Keep It Closed
          </Btn>
          <Btn onClick={() => void web.tell('web.held', { open: true })}>Open It</Btn>
        </div>
      ) : null}
      {finding ? (
        <FindBar
          web={web}
          id={tab.id}
          onClose={() => {
            setFinding(false);
            void web.tell('web.find', { id: tab.id, text: '' });
            page.current?.focus();
          }}
        />
      ) : null}

      {history ? (
        <div className="os-webarea">
          <History web={web} onClear={() => setClearing(true)} onClose={() => setHistory(false)} onOpen={(url, behind) => void (behind ? web.ask('web.open', { url, behind }) : web.ask('web.go', { id: tab.id, to: url }))} />
        </div>
      ) : (
        <OwnPage
          web={web}
          s={s}
          tab={tab}
          page={page}
          run={run}
          back={() => (tab.canBack ? run('back') : void web.tell('web.tab', { id: tab.id, do: 'close' }))}
          blank={<NewTab key={tab.id} web={web} s={s} agentTabs={agentTabs} go={(to) => void web.ask('web.go', { id: tab.id, to })} />}
        />
      )}
      {bar.pop === 'site' && tab.url ? <Site web={web} url={tab.url} bad={tab.error !== null} permits={s.permits} tabId={tab.id} agents="Reads pages, asks to log in" onClose={() => bar.onPop(null)} /> : null}
      {clearing ? <ClearSheet web={web} onClose={() => setClearing(false)} /> : null}
    </>
  );
}
