import { usePrints } from '../printOf.js';
import { useAsked } from '../windowAsk.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WEB_SEARCH_NAMES, WEB_SEARCHES, type WebDownload, type WebState, type WebTab, type WebUnder, type WebVisit } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { presenceFor } from '../../state/store.js';
import { useCanvas } from '../../lib/canvasState.js';
import { copyText } from '../../lib/clipboard.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { openUrl } from '../../lib/openUrl.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { BotSigil } from '../../components/Sigil.js';
import { BrowserTab } from '../../components/canvas/BrowserTab.js';
import { filesAt } from '../filesAt.js';
import { G, p } from '../p.js';
import { Btn, Nothing, Older, Pop, Toggle, WindowKeys, stage, type MenuRow } from '../parts.js';
import { browserKey, desktopKey, type WebDo } from '../web/keys.js';
import { useShown, useWeb, type Web } from '../web/useWeb.js';
import { WebPage, stepZoom, type PageHandle } from '../web/WebPage.js';
import { AskSheet, ClearSheet, NameSheet } from '../web/WebSheets.js';
import { byDay, clockOf, downloadNote, shortAddress, siteOf, topSites } from '../web/webText.js';

/**
 * Browser: your own tabs, then a tab for each agent that has a page open.
 *
 * Yours are a real Chromium on this computer, on a profile no agent has
 * (server/src/webBrowser.ts). An agent's are its own browser: watch it work,
 * or take over.
 */
const STAR = 'M12 4l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.8z';
const DOTS = 'M12 5h.01M12 12h.01M12 19h.01';

export function BrowserApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const canvas = useCanvas();
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<PageHandle>(null);
  const shown = useShown(root);
  const [agent, setAgent] = useState<string | null>(null);
  const web = useWeb(shown && agent === null, (frame) => page.current?.draw(frame));

  /* ---------------------------- agents' browsers ---------------------------- */
  const bots = state.bots.filter((b) => !b.archived);
  const [running, setRunning] = useState<readonly string[]>([]);
  const [opened, setOpened] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!shown || web.problem) return undefined;
    let live = true;
    const look = (): void => void web.tell('web.agents', {}).then((r) => live && r && setRunning((was) => (was.join() === r.open.join() ? was : r.open)));
    look();
    const t = setInterval(look, 4_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [shown, web]);
  const see = useCallback((id: string): void => {
    setOpened((was) => (was.includes(id) ? was : [...was, id]));
    setAgent(id);
  }, []);
  /* An agent that just opened a page, or asked for a hand with one, comes forward. */
  useEffect(() => {
    if (canvas.browser) see(canvas.browser);
  }, [canvas.browser, see]);
  const theirs = bots.filter((b) => running.includes(b.id) || opened.includes(b.id) || presenceFor(state, b.id).activeRuns > 0 && b.id === agent);
  const at = theirs.find((b) => b.id === agent) ?? null;
  useEffect(() => {
    if (agent !== null && !theirs.some((b) => b.id === agent)) setAgent(null);
  }, [agent, theirs]);

  return (
    <div className={p('wfull')} style={{ position: 'relative' }} ref={root} {...(front ? { id: CONTENT_ID } : {})}>
      <Tabs
        web={web}
        agent={at?.id ?? null}
        agents={theirs}
        bots={bots}
        onMine={() => setAgent(null)}
        onAgent={see}
        onLeave={(id) => {
          setOpened((was) => was.filter((x) => x !== id));
          setRunning((was) => was.filter((x) => x !== id));
          if (agent === id) setAgent(null);
        }}
      />
      {at ? (
        <Older className="os-browser">
          <BrowserTab key={at.id} botId={at.id} />
        </Older>
      ) : web.problem ? (
        <Nothing i="globe" title="Your Browser Isn’t Here">
          {web.problem}
        </Nothing>
      ) : web.state ? (
        <Mine web={web} s={web.state} page={page} root={root} front={front} />
      ) : (
        <div className={p('bpage')} aria-busy="true" />
      )}
    </div>
  );
}

/* ================================================================ */
/* The tabs                                                          */
/* ================================================================ */

function Icon({ src, s = 14 }: { src: string | null; s?: number }): JSX.Element {
  return src ? <img className="os-webicon" src={src} alt="" width={s} height={s} draggable={false} /> : <G i="globe" s={s} />;
}

const nameOf = (t: WebTab): string => t.title || t.error?.title || (t.url ? shortAddress(t.url) : 'New Tab');

function Tabs({ web, agent, agents, bots, onMine, onAgent, onLeave }: { web: Web; agent: string | null; agents: ReadonlyArray<{ id: string; name: string }>; bots: ReadonlyArray<{ id: string; name: string }>; onMine: () => void; onAgent: (id: string) => void; onLeave: (id: string) => void }): JSX.Element {
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const tabs = web.state?.tabs ?? [];
  const strip = useRef<HTMLSpanElement>(null);
  /* Dragged to a new place: it moves there as it goes. */
  const drag = useRef<{ id: string; x: number; moved: boolean } | null>(null);
  const over = useRef<{ id: string; to: number } | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const shown = order ? order.map((id) => tabs.find((t) => t.id === id)).filter((t): t is WebTab => t !== undefined) : tabs;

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
      <span className={p('row')} style={{ gap: 2, minWidth: 0, flex: 1, alignSelf: 'flex-end' }} role="tablist" aria-label="Tabs" ref={strip}>
        {shown.map((t) => (
          <span
            key={t.id}
            className={p('btab', agent === null && t.id === web.state?.active && 'on')}
            data-id={t.id}
            title={t.url ? `${nameOf(t)}\n${shortAddress(t.url)}` : undefined}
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
                  null,
                  { label: 'Close Tab', run: () => close(t.id) },
                  { label: 'Close Other Tabs', disabled: tabs.length < 2, run: () => tabs.filter((x) => x.id !== t.id).forEach((x) => close(x.id)) },
                  { label: 'Reopen Closed Tab', disabled: !web.state?.closed, run: () => void web.tell('web.reopen', {}) },
                ],
              });
            }}
          >
            {t.loading ? <span className="os-webspin" aria-label="Loading" /> : <Icon src={t.icon} />}
            <button type="button" role="tab" className="os-webtab" aria-selected={agent === null && t.id === web.state?.active} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(t.id)}>
              {nameOf(t)}
            </button>
            <button type="button" data-x aria-label={`Close ${nameOf(t)}`} onClick={() => close(t.id)}>
              <G i="x" s={12} />
            </button>
          </span>
        ))}
        {agents.map((b) => (
          <span key={b.id} className={p('btab', b.id === agent && 'on')} onPointerDown={(e) => e.button === 0 && !(e.target as Element).closest('[data-x]') && onAgent(b.id)}>
            <BotSigil id={b.id} name={b.name} size={16} />
            <button type="button" role="tab" className="os-webtab" aria-selected={b.id === agent} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onAgent(b.id)}>
              {b.name}
            </button>
            <button type="button" data-x aria-label={`Close ${b.name}’s tab`} onClick={() => onLeave(b.id)}>
              <G i="x" s={12} />
            </button>
          </span>
        ))}
        {web.problem ? null : (
          <button
            type="button"
            className={p('bnew')}
            aria-label="New Tab"
            title="New Tab"
            onClick={() => {
              onMine();
              void web.ask('web.open', {});
            }}
          >
            <G i="plus" s={16} />
          </button>
        )}
      </span>
      {bots.length > 0 ? (
        <button
          type="button"
          className={p('bprof')}
          aria-haspopup="menu"
          title="Watch an agent’s browser"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ at: { ...spot({ clientX: r.left, clientY: r.bottom + 6 }) }, rows: bots.map((b) => ({ label: b.name, note: agents.some((x) => x.id === b.id) ? 'Open' : undefined, run: () => onAgent(b.id) })) });
          }}
        >
          <G i="eye" s={14} />
          Agents
        </button>
      ) : null}
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/* ================================================================ */
/* Your own page, and everything around it                           */
/* ================================================================ */

type Panel = 'downloads' | 'site' | null;
type Over = { kind: 'clear' } | { kind: 'rename'; id: string; name: string } | null;

function Mine({ web, s, page, root, front }: { front: boolean;  web: Web; s: WebState; page: { current: PageHandle | null }; root: { current: HTMLDivElement | null } }): JSX.Element {
  const actions = useActions();
  const mac = isMacPlatform();
  const tab = s.tabs.find((t) => t.id === s.active)!;
  const address = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [over, setOver] = useState<Over>(null);
  const [history, setHistory] = useState(false);
  const [finding, setFinding] = useState(false);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const blank = !tab.url && !tab.error;
  const marked = s.marks.find((m) => m.url === tab.url);

  useEffect(() => {
    setHistory(false);
    setFinding(false);
    setPanel((was) => (was === 'site' ? null : was));
  }, [tab.id]);
  useEffect(() => setHistory(false), [tab.url]);

  /* A download that ends says so, once. */
  const going = useRef(new Set<string>());
  useEffect(() => {
    for (const d of s.downloads) {
      if (d.state === 'going') going.current.add(d.id);
      else if (going.current.delete(d.id)) {
        if (d.state === 'done') actions.store.toast('info', `Saved ${d.name} to Downloads`, { label: 'Show', run: () => showFile(d) });
        else if (d.state === 'failed') actions.store.toast('warn', `${d.name} didn’t finish downloading`);
      }
    }
  }, [s.downloads]);
  const showFile = (d: WebDownload): void => {
    if (d.path) filesAt.folder(d.path.replace(/[\\/][^\\/]*$/, ''));
    actions.setView({ kind: 'library' });
  };

  const toggleMark = (): void => {
    if (marked) void web.ask('web.mark', { do: 'remove', id: marked.id });
    else if (tab.url) void web.ask('web.mark', { do: 'add', name: tab.title || siteOf(tab.url), url: tab.url });
  };
  const savePdf = (): void => void web.ask('web.save', { id: tab.id, as: 'pdf' }).then((r) => r?.path && actions.store.toast('info', 'Saved the page to Downloads'));
  const zoom = (z: number): void => void web.tell('web.zoom', { id: tab.id, zoom: z });

  useAsked('browser', { new: () => run('new'), find: () => run('find') });
  usePrints('browser', () => (tab.url && !tab.error ? { name: nameOf(tab), tab: tab.id } : null));
  const run = (what: WebDo): void => {
    const step = (how: 'back' | 'forward' | 'reload'): void => void web.tell('web.step', { id: tab.id, how });
    const near = (by: number): void => {
      const i = s.tabs.findIndex((t) => t.id === s.active);
      void web.tell('web.tab', { id: s.tabs[(i + by + s.tabs.length) % s.tabs.length]!.id, do: 'pick' });
    };
    if (what.startsWith('tab')) {
      const n = Number(what.slice(3));
      const t = n === 9 ? s.tabs[s.tabs.length - 1] : s.tabs[n - 1];
      if (t) void web.tell('web.tab', { id: t.id, do: 'pick' });
      return;
    }
    switch (what) {
      case 'new':
        return void web.ask('web.open', {});
      case 'close':
        return void web.tell('web.tab', { id: tab.id, do: 'close' });
      case 'reopen':
        return void web.tell('web.reopen', {});
      case 'address':
        return address.current?.focus();
      case 'reload':
        return tab.url ? step('reload') : undefined;
      case 'back':
      case 'forward':
        return step(what);
      case 'next':
        return near(1);
      case 'last':
        return near(-1);
      case 'find':
        return blank || tab.error ? undefined : setFinding(true);
      case 'mark':
        return toggleMark();
      case 'history':
        return setHistory((v) => !v);
      case 'downloads':
        return setPanel((v) => (v === 'downloads' ? null : 'downloads'));
      case 'pdf':
        return blank ? undefined : savePdf();
      case 'bigger':
      case 'smaller':
        return zoom(stepZoom(tab.zoom, what === 'bigger' ? 1 : -1));
      case 'same':
        return zoom(1);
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

  const cmd = (k: string): string => (mac ? `⌘${k}` : `Ctrl ${k}`);
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const box = stage().getBoundingClientRect();
    const main = { x: r.right - box.left - 260, y: r.bottom - box.top + 6 };
    setMenu({
      at: main,
      rows: [
        { label: 'New Tab', note: cmd('T'), run: () => run('new') },
        { label: 'Reopen Closed Tab', note: cmd('Shift T'), disabled: !s.closed, run: () => run('reopen') },
        null,
        { label: 'Zoom In', note: cmd('+'), disabled: tab.zoom >= 3, run: () => run('bigger') },
        { label: 'Zoom Out', note: cmd('−'), disabled: tab.zoom <= 0.25, run: () => run('smaller') },
        { label: 'Actual Size', note: `${Math.round(tab.zoom * 100)}%`, disabled: tab.zoom === 1, run: () => run('same') },
        null,
        { label: 'Find on Page…', note: cmd('F'), disabled: blank, run: () => run('find') },
        { label: 'Save Page as PDF', note: cmd('P'), disabled: blank || Boolean(tab.error), run: savePdf },
        { label: 'Open in Another Browser', disabled: !tab.url, run: () => void openUrl(tab.url) },
        null,
        { label: 'History', note: mac ? '⌘Y' : 'Ctrl H', run: () => run('history') },
        { label: 'Downloads', note: cmd('J'), run: () => run('downloads') },
        { label: 'Show Bookmarks Bar', on: s.showMarks, run: () => void web.ask('web.set', { showMarks: !s.showMarks }) },
        { label: 'Search With…', note: WEB_SEARCH_NAMES[s.search], run: () => setMenu({ at: main, rows: WEB_SEARCHES.map((x) => ({ label: WEB_SEARCH_NAMES[x], on: x === s.search, run: () => void web.ask('web.set', { search: x }) })) }) },
        { label: 'Clear Browsing Data…', run: () => setOver({ kind: 'clear' }) },
      ],
    });
  };

  const under = (u: WebUnder): MenuRow[] => {
    const words = u.selected.trim();
    const copy = (text: string): void => void copyText(text).then(() => page.current?.focus());
    const rows: MenuRow[] = [];
    if (u.link) {
      const { link } = u;
      rows.push(
        { label: 'Open Link in New Tab', run: () => void web.ask('web.open', { url: link, behind: true }) },
        { label: 'Copy Link', run: () => copy(link) },
        { label: 'Save Link to Downloads', run: () => void web.ask('web.save', { id: tab.id, url: link }) },
        null,
      );
    }
    if (u.image) {
      const { image } = u;
      rows.push({ label: 'Open Picture in New Tab', run: () => void web.ask('web.open', { url: image }) }, { label: 'Save Picture to Downloads', run: () => void web.ask('web.save', { id: tab.id, url: image }) }, null);
    }
    if (words) rows.push({ label: 'Copy', note: cmd('C'), run: () => copy(u.selected) });
    if (words && u.editable) rows.push({ label: 'Cut', note: cmd('X'), run: () => void web.tell('web.copy', { id: tab.id, cut: true }).then((r) => r && copy(r.text)) });
    if (u.editable) {
      rows.push({
        label: 'Paste',
        note: cmd('V'),
        run: () =>
          void (navigator.clipboard?.readText?.() ?? Promise.reject(new Error('none'))).then(
            (text) => {
              page.current?.focus();
              if (text) void web.tell('web.input', { id: tab.id, event: { kind: 'text', text } });
            },
            () => actions.store.toast('info', `Press ${cmd('V')} to paste here`),
          ),
      });
    }
    if (words && !u.link) {
      const said = words.replace(/\s+/g, ' ');
      rows.push({ label: `Search for “${said.length > 24 ? `${said.slice(0, 23)}…` : said}”`, run: () => void web.ask('web.open', { url: said.slice(0, 500) }) });
    }
    if (rows.length && rows[rows.length - 1] !== null) rows.push(null);
    if (!u.link && !u.image && !words) {
      rows.push(
        { label: 'Back', disabled: !tab.canBack, run: () => run('back') },
        { label: 'Forward', disabled: !tab.canForward, run: () => run('forward') },
        { label: 'Reload', note: cmd('R'), run: () => run('reload') },
        null,
        { label: 'Find on Page…', note: cmd('F'), run: () => run('find') },
        { label: 'Save Page as PDF', note: cmd('P'), run: savePdf },
      );
    }
    while (rows[rows.length - 1] === null) rows.pop();
    return rows;
  };

  const loadingFirst = tab.loading && !blank;
  return (
    <>
      <div className={p('baddr')}>
        <span className={p('row br-nav')}>
          <button type="button" className={p('tbtn')} aria-label="Back" title="Back" disabled={!tab.canBack} onClick={() => run('back')}>
            <G i="chev_l" s={18} />
          </button>
          <button type="button" className={p('tbtn')} aria-label="Forward" title="Forward" disabled={!tab.canForward} onClick={() => run('forward')}>
            <G i="chev_r" s={18} />
          </button>
          {tab.loading ? (
            <button type="button" className={p('tbtn')} aria-label="Stop" title="Stop" onClick={() => void web.tell('web.step', { id: tab.id, how: 'stop' })}>
              <G i="x" s={16} />
            </button>
          ) : (
            <button type="button" className={p('tbtn')} aria-label="Reload" title="Reload" disabled={!tab.url} onClick={() => run('reload')}>
              <G d="M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.500 4v3.500H16" s={16} />
            </button>
          )}
        </span>
        <AddressBar web={web} tab={tab} s={s} input={address} onSite={() => setPanel(panel === 'site' ? null : 'site')} onDone={() => page.current?.focus()} onMark={toggleMark} marked={Boolean(marked)} zoomed={tab.zoom !== 1 ? `${Math.round(tab.zoom * 100)}%` : null} onZoom={() => zoom(1)} />
        <button type="button" className={p('tbtn')} aria-label="Passwords" title="Passwords" onClick={() => actions.store.openSettings('logins')}>
          <G i="key" s={18} />
        </button>
        <button type="button" className={p('tbtn bdl')} aria-label="Downloads" title="Downloads" aria-expanded={panel === 'downloads'} onClick={() => run('downloads')}>
          <G i="dl" s={18} />
          {s.downloads.some((d) => d.state === 'going') ? <i /> : null}
        </button>
        <button type="button" className={p('tbtn')} aria-label="More" title="More" aria-haspopup="menu" onClick={openMenu}>
          <G d={DOTS} s={18} w={3} />
        </button>
      </div>

      {s.showMarks && s.marks.length > 0 ? (
        <div className={p('bmarks')} role="toolbar" aria-label="Bookmarks">
          {s.marks.map((m) => (
            <button
              key={m.id}
              type="button"
              className={p('bm')}
              title={shortAddress(m.url)}
              onClick={(e) => void (e.ctrlKey || e.metaKey ? web.ask('web.open', { url: m.url, behind: true }) : web.ask('web.go', { id: tab.id, to: m.url }))}
              onAuxClick={(e) => e.button === 1 && void web.ask('web.open', { url: m.url, behind: true })}
              onContextMenu={(e) => {
                e.preventDefault();
                const box = stage().getBoundingClientRect();
                const i = s.marks.indexOf(m);
                setMenu({
                  at: { x: e.clientX - box.left, y: e.clientY - box.top },
                  rows: [
                    { label: 'Open in New Tab', run: () => void web.ask('web.open', { url: m.url }) },
                    { label: 'Rename…', run: () => setOver({ kind: 'rename', id: m.id, name: m.name }) },
                    { label: 'Move Left', disabled: i === 0, run: () => void web.ask('web.mark', { do: 'change', id: m.id, to: i - 1 }) },
                    { label: 'Move Right', disabled: i === s.marks.length - 1, run: () => void web.ask('web.mark', { do: 'change', id: m.id, to: i + 1 }) },
                    null,
                    { label: 'Remove Bookmark', run: () => void web.ask('web.mark', { do: 'remove', id: m.id }) },
                  ],
                });
              }}
            >
              <Icon src={m.icon} s={12} />
              <span>{m.name}</span>
            </button>
          ))}
        </div>
      ) : null}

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

      <div className="os-webarea" aria-busy={loadingFirst}>
        {history ? (
          <History web={web} onClear={() => setOver({ kind: 'clear' })} onClose={() => setHistory(false)} onOpen={(url, behind) => void (behind ? web.ask('web.open', { url, behind }) : web.ask('web.go', { id: tab.id, to: url }))} />
        ) : s.status === 'stopped' && !blank ? (
          <Nothing
            i="globe"
            title="The Browser Didn’t Start"
            action={
              <Btn kind="white" onClick={() => void web.tell('web.retry', {})}>
                Try Again
              </Btn>
            }
          >
            {s.problem}
          </Nothing>
        ) : tab.error ? (
          <Nothing
            i={tab.error.kind === 'offline' ? 'wifioff' : tab.error.kind === 'unsafe' ? 'shield' : 'globe'}
            title={tab.error.title}
            action={
              <>
                <Btn kind="white" onClick={() => run('reload')}>
                  Try Again
                </Btn>
                <small className={`${p('muted')} os-webcode`}>{tab.error.code}</small>
              </>
            }
          >
            {tab.error.text}
          </Nothing>
        ) : blank ? (
          <NewTab web={web} s={s} tab={tab} />
        ) : (
          <WebPage key={tab.id} web={web} tab={tab} ask={s.ask} menu={under} handle={(h) => (page.current = h)} />
        )}
        {loadingFirst && !history ? <span className="os-webload" aria-hidden="true" /> : null}
      </div>

      {panel === 'downloads' ? <Downloads web={web} s={s} onShow={showFile} onClose={() => setPanel(null)} /> : null}
      {panel === 'site' ? <Site tab={tab} onClose={() => setPanel(null)} /> : null}
      {s.ask && s.ask.kind !== 'choose' ? <AskSheet key={s.ask.id} web={web} ask={s.ask} after={() => page.current?.focus()} /> : null}
      {over?.kind === 'clear' ? <ClearSheet web={web} onClose={() => setOver(null)} /> : null}
      {over?.kind === 'rename' ? (
        <NameSheet
          title="Rename Bookmark"
          name={over.name}
          onClose={() => setOver(null)}
          onSave={(name) => {
            void web.ask('web.mark', { do: 'change', id: over.id, name });
            setOver(null);
          }}
        />
      ) : null}
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} key={menu.rows.length} /> : null}
    </>
  );
}

/* ---------------------------- the address ---------------------------- */

function AddressBar({ web, tab, s, input, onSite, onDone, onMark, marked, zoomed, onZoom }: { web: Web; tab: WebTab; s: WebState; input: { current: HTMLInputElement | null }; onSite: () => void; onDone: () => void; onMark: () => void; marked: boolean; zoomed: string | null; onZoom: () => void }): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<WebVisit[]>([]);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    setDraft(null);
    setAt(-1);
  }, [tab.id, tab.url]);
  useEffect(() => {
    const q = draft?.trim() ?? '';
    if (!q || q === tab.url) return setFound([]);
    let live = true;
    const t = setTimeout(
      () =>
        void web.tell('web.history', { q, limit: 40 }).then((r) => {
          if (!live || !r) return;
          const seen = new Set<string>();
          setFound(r.visits.filter((v) => !seen.has(v.url) && seen.add(v.url)).slice(0, 6));
          setAt(-1);
        }),
      90,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [draft, tab.url]);
  const go = (to: string): void => {
    if (!to.trim()) return;
    setDraft(null);
    setFound([]);
    input.current?.blur();
    void web.ask('web.go', { id: tab.id, to }).then(onDone);
  };
  const safe = /^https:/i.test(tab.url) && !tab.error;
  return (
    <form
      className="os-webbar"
      onSubmit={(e) => {
        e.preventDefault();
        go(at >= 0 ? found[at]!.url : (draft ?? tab.url));
      }}
    >
      <label className={p('bbar')}>
        {tab.url && draft === null ? (
          <button type="button" className={p('bsite')} data-safe={safe} aria-label="About this site" title="About This Site" onClick={onSite}>
            <G i={safe ? 'lock' : 'info'} s={12} />
          </button>
        ) : (
          <G i="search" s={12} />
        )}
        <input
          ref={input}
          value={draft ?? shortAddress(tab.url)}
          placeholder="Search or type an address"
          aria-label="Address"
          aria-expanded={found.length > 0}
          role="combobox"
          aria-controls="os-webhints"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onFocus={(e) => {
            setDraft(tab.url);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }}
          onBlur={() => {
            setDraft(null);
            setFound([]);
          }}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.currentTarget.blur();
              onDone();
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
              e.preventDefault();
              setAt((v) => Math.min(found.length - 1, Math.max(-1, v + (e.key === 'ArrowDown' ? 1 : -1))));
            }
          }}
        />
        {zoomed ? (
          <button type="button" className="os-webzoom" title="Back to Actual Size" onClick={onZoom}>
            {zoomed}
          </button>
        ) : null}
        {tab.url && !tab.error ? (
          <button type="button" className="os-webstar" aria-pressed={marked} aria-label={marked ? 'Remove bookmark' : 'Bookmark this page'} title={marked ? 'Remove Bookmark' : 'Bookmark This Page'} onClick={onMark}>
            <G d={STAR} s={15} />
          </button>
        ) : null}
      </label>
      {found.length > 0 ? (
        <div className="os-webhints" id="os-webhints" role="listbox">
          {found.map((v, i) => (
            <button key={v.id} type="button" role="option" aria-selected={i === at} className={p('mitem2')} onMouseDown={(e) => (e.preventDefault(), go(v.url))}>
              <Icon src={s.marks.find((m) => m.url === v.url)?.icon ?? s.tabs.find((t) => siteOf(t.url) === siteOf(v.url))?.icon ?? null} />
              <span className={p('clip')}>{v.title || shortAddress(v.url)}</span>
              <small className={p('muted clip')}>{shortAddress(v.url)}</small>
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
}

function FindBar({ web, id, onClose }: { web: Web; id: string; onClose: () => void }): JSX.Element {
  const [text, setText] = useState('');
  const [spot, setSpot] = useState<{ at: number; of: number } | null>(null);
  const look = (words: string, step: 1 | -1 | 0): void => void web.tell('web.find', { id, text: words, step }).then((r) => r && setSpot(words ? r : null));
  useEffect(() => {
    const t = setTimeout(() => look(text, 1), 120);
    return () => clearTimeout(t);
  }, [text, id]);
  return (
    <div className="os-webfind" role="search">
      <input
        autoFocus
        value={text}
        placeholder="Find on page"
        aria-label="Find on page"
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            look(text, e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className={p('muted num')} role="status">
        {spot ? (spot.of ? `${spot.at} of ${spot.of}` : 'Not found') : ''}
      </span>
      <Btn kind="ghost icon sm" aria-label="Previous" title="Previous" disabled={!spot?.of} onClick={() => look(text, -1)}>
        <G d="M6 15l6-6 6 6" s={14} />
      </Btn>
      <Btn kind="ghost icon sm" aria-label="Next" title="Next" disabled={!spot?.of} onClick={() => look(text, 1)}>
        <G d="M6 9l6 6 6-6" s={14} />
      </Btn>
      <Btn kind="ghost icon sm" aria-label="Close" onClick={onClose}>
        <G i="x" s={14} />
      </Btn>
    </div>
  );
}

/* ---------------------------- panels ---------------------------- */

/** Closes a panel when the person presses anywhere else. */
function useAway(onClose: () => void): { current: HTMLDivElement | null } {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest?.('[aria-expanded="true"]')) close.current();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, []);
  return box;
}

export function Downloads({ web, s, onShow, onClose }: { web: Web; s: WebState; onShow: (d: WebDownload) => void; onClose: () => void }): JSX.Element {
  const box = useAway(onClose);
  return (
    <div className={p('bpop')} role="dialog" aria-label="Downloads" ref={box} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className={p('row')} style={{ marginBottom: 8 }}>
        <b className={p('grow')}>Downloads</b>
        {s.downloads.some((d) => d.state !== 'going') ? (
          <Btn kind="ghost sm" title="The files stay in Downloads" onClick={() => void web.ask('web.download', { do: 'forget' })}>
            Clear List
          </Btn>
        ) : null}
      </div>
      <div className="os-weblong">
        {s.downloads.length === 0 ? <p className={p('muted')}>Files you download show up here, and in your Downloads folder</p> : null}
        {s.downloads.map((d) => (
          <div key={d.id} className={p('bfile')}>
            <G i="doc" s={20} />
            <span className={p('two grow')}>
              <span className={p('clip')} title={d.name}>
                {d.name}
              </span>
              <small className={p('muted')}>{downloadNote(d)}</small>
              {d.state === 'going' && d.total ? (
                <span className={p('pbar')}>
                  <i style={{ width: `${Math.round((d.got / d.total) * 100)}%` }} />
                </span>
              ) : null}
            </span>
            {d.state === 'going' ? (
              <Btn kind="ghost sm" onClick={() => void web.ask('web.download', { do: 'cancel', id: d.id })}>
                Cancel
              </Btn>
            ) : d.state === 'done' ? (
              <Btn kind="ghost icon sm" aria-label={`Show ${d.name} in Files`} title="Show in Files" onClick={() => onShow(d)}>
                <G i="folder" s={16} />
              </Btn>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function Site({ tab, onClose }: { tab: WebTab; onClose: () => void }): JSX.Element {
  const box = useAway(onClose);
  const safe = /^https:/i.test(tab.url) && !tab.error;
  return (
    <div className={p('bpop bsitepop')} role="dialog" aria-label="About this site" ref={box}>
      <div className={p('row g8')}>
        <G i={safe ? 'lock' : 'warn'} s={14} />
        <b className={p('grow')}>{safe ? 'Connection Is Secure' : 'Connection Isn’t Secure'}</b>
      </div>
      <p className={p('muted')} style={{ margin: '4px 0 12px' }}>
        {safe ? siteOf(tab.url) : `Anyone between you and ${siteOf(tab.url)} could read or change this page. Don’t type a password here`}
      </p>
      {[
        ['Camera and microphone', 'Off'],
        ['Location', 'Off'],
        ['Notifications', 'Off'],
        ['Agents', 'Can’t see this tab'],
      ].map(([k, v]) => (
        <div key={k} className={p('crow')}>
          <span className={p('grow')}>{k}</span>
          <span className={p('muted sm')}>{v}</span>
        </div>
      ))}
    </div>
  );
}

function History({ web, onOpen, onClear, onClose }: { web: Web; onOpen: (url: string, behind: boolean) => void; onClear: () => void; onClose: () => void }): JSX.Element {
  const [q, setQ] = useState('');
  const [visits, setVisits] = useState<WebVisit[] | null>(null);
  const rev = web.state?.rev;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void web.tell('web.history', { q, limit: 300 }).then((r) => live && r && setVisits(r.visits)), q ? 120 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, rev]);
  const days = useMemo(() => byDay(visits ?? []), [visits]);
  return (
    <div className="os-webhist" role="region" aria-label="History" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className={p('row g8')}>
        <b className={p('grow')}>History</b>
        <Btn kind="ghost" onClick={onClear}>
          Clear Browsing Data…
        </Btn>
        <Btn kind="ghost icon" aria-label="Close History" onClick={onClose}>
          <G i="x" s={14} />
        </Btn>
      </div>
      <label className={p('search')}>
        <G i="search" s={14} />
        <input autoFocus value={q} placeholder="Search history" aria-label="Search history" onChange={(e) => setQ(e.target.value)} />
      </label>
      {visits && visits.length === 0 ? <p className={p('muted')}>{q ? `Nothing matches “${q}”` : 'Pages you open show up here. Only this computer keeps them'}</p> : null}
      {days.map((d) => (
        <section key={d.day}>
          <small className={p('muted')}>{d.day}</small>
          {d.visits.map((v) => (
            <div key={v.id} className="os-webvisit">
              <small className={p('muted num')}>{clockOf(v.at)}</small>
              <button type="button" title={v.url} onClick={(e) => onOpen(v.url, e.ctrlKey || e.metaKey)}>
                <span className={p('clip')}>{v.title || shortAddress(v.url)}</span>
                <small className={p('muted clip')}>{siteOf(v.url)}</small>
              </button>
              <Btn kind="ghost icon sm" aria-label={`Remove ${v.title || v.url} from history`} title="Remove" onClick={() => (setVisits((was) => was?.filter((x) => x.id !== v.id) ?? null), void web.tell('web.forget', { visit: v.id }))}>
                <G i="x" s={12} />
              </Btn>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/* ---------------------------- a new tab ---------------------------- */

const LOOK = 'lobstack.web.newtab';
const WALLS = { drift: { is: p('wp-drift').slice(2), name: 'Drift' }, dusk: { is: p('wp-dusk').slice(2), name: 'Dusk' }, graphite: { is: p('wp-graphite').slice(2), name: 'Graphite' } };
interface Look {
  wall: 'drift' | 'dusk' | 'graphite';
  clock: boolean;
  sites: boolean;
}
const FIRST_LOOK: Look = { wall: 'drift', clock: true, sites: true };
function savedLook(): Look {
  try {
    return { ...FIRST_LOOK, ...(JSON.parse(globalThis.localStorage?.getItem(LOOK) ?? '{}') as Partial<Look>) };
  } catch {
    return FIRST_LOOK;
  }
}

function NewTab({ web, s, tab }: { web: Web; s: WebState; tab: WebTab }): JSX.Element {
  const [look, setLook] = useState(savedLook);
  const [change, setChange] = useState(false);
  const [q, setQ] = useState('');
  const [sites, setSites] = useState<Array<{ site: string; url: string }>>([]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => void web.tell('web.history', { limit: 500 }).then((r) => r && setSites(topSites(r.visits, 8))), []);
  const set = (part: Partial<Look>): void => {
    const next = { ...look, ...part };
    setLook(next);
    try {
      globalThis.localStorage?.setItem(LOOK, JSON.stringify(next));
    } catch {
      // Kept for as long as the window.
    }
  };
  const [clock, half] = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).split(/\s(?=[AP]M)/i);
  return (
    <div className={p('bpage')}>
      <div className={p('nt2', WALLS[look.wall].is)}>
        <div className={p('nt2-top')}>
          <span />
          {look.clock ? (
            <div className={p('nt2-clock')}>
              <b className={p('num')}>{clock}</b>
              {half ? <small>{half}</small> : null}
            </div>
          ) : null}
        </div>
        <div className={p('nt2-mid')}>
          <form
            className={p('nt2-q')}
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) void web.ask('web.go', { id: tab.id, to: q });
            }}
          >
            <G i="search" s={18} />
            <input autoFocus value={q} placeholder="Search or type an address" aria-label="Search or type an address" autoComplete="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
          </form>
          {look.sites && sites.length > 0 ? (
            <div className={p('nt2-sites')}>
              {sites.map(({ site, url }) => {
                const icon = [...s.tabs, ...s.marks].find((x) => x.icon && siteOf(x.url) === site)?.icon;
                return (
                  <button key={site} type="button" className={p('nt2-s')} title={site} onClick={() => void web.ask('web.go', { id: tab.id, to: url })}>
                    <span className={p('nt2-si')}>{icon ? <Icon src={icon} s={22} /> : <b>{site[0]?.toUpperCase()}</b>}</span>
                    <small className={p('clip')}>{site}</small>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        <div className={p('nt2-foot')}>
          <span className={p('grow')} />
          <button type="button" className={p('nt2-c')} aria-expanded={change} onClick={() => setChange((v) => !v)}>
            <G d="M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4" s={15} />
            <span>Customize</span>
          </button>
        </div>
        {change ? (
          <div className={p('nt2-cust')} role="dialog" aria-label="Customize New Tab">
            <b>New Tab</b>
            {(
              [
                ['clock', 'Clock'],
                ['sites', 'Top sites'],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className={p('crow')}>
                <span className={p('grow')}>{label}</span>
                <Toggle label={label} on={look[k]} onChange={(on) => set({ [k]: on })} />
              </div>
            ))}
            <small className={p('muted')}>Background</small>
            <div className={p('nt2-wps')}>
              {(['drift', 'dusk', 'graphite'] as const).map((w) => (
                <button key={w} type="button" className={p('nt2-wp', WALLS[w].is, look.wall === w && 'on')} aria-label={WALLS[w].name} aria-pressed={look.wall === w} onClick={() => set({ wall: w })} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
