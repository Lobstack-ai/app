import { useEffect, useRef, useState } from 'react';
import { useActions } from '../../state/app.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { G, p } from '../p.js';
import { Btn, Grow, Nothing, Pop, stage, Sure, WindowKeys, type MenuRow } from '../parts.js';
import { browserKey, desktopKey, type WebDo } from '../web/keys.js';
import { usePrints } from '../printOf.js';
import { OwnPage, pageDoes } from '../web/OwnPage.js';
import { FindBar } from '../web/Past.js';
import { SiteTile } from '../web/sites.js';
import { useShown, useWeb } from '../web/useWeb.js';
import { useWebApp } from '../web/webApp.js';
import type { WebApp } from '@harness/core';
import type { PageHandle } from '../web/WebPage.js';
import '../web/web.css';

const Tile = ({ app, size }: { app: WebApp; size: number }): JSX.Element =>
  app.icon ? <img className="os-webicon os-webtile" src={app.icon} alt="" width={size} height={size} draggable={false} /> : <SiteTile site={app.url} size={size} />;

/** An app from the web, or a site given a window: its own Chromium, logged in to nothing else. */
export function WebAppWindow({ front }: { front: boolean }): JSX.Element {
  const now = useWebApp();
  if (!now)
    return (
      <div className={p('wfull ext')}>
        <div className={p('mh ext-h')}>
          <WindowKeys />
          <b>App</b>
        </div>
        <Nothing i="apps" title="No app is open here">
          Open one from the Store, or give a site a window of its own from the Browser
        </Nothing>
      </div>
    );
  return <Running key={now.app.id} app={now.app} front={front} />;
}

function Running({ app, front }: { app: WebApp; front: boolean }): JSX.Element {
  const actions = useActions();
  const root = useRef<HTMLDivElement>(null);
  const page = useRef<PageHandle>(null);
  const shown = useShown(root);
  const [drawn, setDrawn] = useState(false);
  const web = useWeb(
    shown,
    async (frame) => {
      setDrawn(true);
      await page.current?.draw(frame);
    },
    `app:${app.id}`,
  );
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [finding, setFinding] = useState(false);
  const [off, setOff] = useState(false);
  const s = web.state;
  const tab = s?.tabs.find((t) => t.id === s.active);
  const mac = isMacPlatform();
  usePrints('ext', () => (tab?.url && !tab.error ? { name: tab.title || app.name, tab: tab.id } : null));

  const run = (what: WebDo): void => {
    if (!tab) return;
    if (what === 'find') return setFinding(true);
    // Closing its last page would leave a window with nothing in it.
    if (what === 'close' && (s?.tabs.length ?? 0) < 2) return void web.ask('web.go', { id: tab.id, to: app.url });
    pageDoes(web, tab, what, actions);
  };
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (desktopKey(e) || !root.current?.contains(e.target as Node)) return;
      const what = browserKey(e, mac);
      if (!what || !['back', 'forward', 'reload', 'find', 'bigger', 'smaller', 'same', 'print'].includes(what)) return;
      e.preventDefault();
      e.stopPropagation();
      runRef.current(what);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [mac]);

  const intro = (
    <div className={p('ext-b')}>
      <Tile app={app} size={72} />
      <div className={p('h2')} style={{ margin: '16px 0 4px' }}>
        {app.name}
      </div>
      <p className={p('muted')} style={{ maxWidth: 420, textAlign: 'center' }}>
        {app.name} runs here as a web app in its own sandbox. You log in inside {app.name}, and LobstackOS never sees that password.
      </p>
      <div className={p('ext-k')}>
        {['The internet', 'Asks: Downloads folder', 'Asks: Camera and microphone', 'No: Your other tabs'].map((t) => (
          <span key={t} className={p('tag')}>
            {t}
          </span>
        ))}
      </div>
      <p className={p('muted sm')} style={{ maxWidth: 420, textAlign: 'center' }}>
        Agents can’t see this window
      </p>
    </div>
  );
  const rows: MenuRow[] = tab
    ? [
        { label: 'Back', disabled: !tab.canBack, run: () => run('back') },
        { label: 'Forward', disabled: !tab.canForward, run: () => run('forward') },
        { label: 'Reload', run: () => run('reload') },
        { label: 'Go to Its First Page', run: () => void web.ask('web.go', { id: tab.id, to: app.url }) },
        null,
        { label: 'Find on Page…', run: () => run('find') },
        { label: 'Print…', run: () => run('print') },
        { label: 'Zoom In', run: () => run('bigger') },
        { label: 'Zoom Out', run: () => run('smaller') },
        { label: 'Actual Size', disabled: tab.zoom === 1, run: () => run('same') },
        null,
        { label: `Take ${app.name} Off This Computer…`, run: () => setOff(true) },
      ]
    : [];

  return (
    <div className={p('wfull ext')} style={{ position: 'relative' }} ref={root} {...(front ? { id: CONTENT_ID } : {})}>
      <div className={p('mh ext-h')}>
        <WindowKeys />
        <span className={p('row g8')}>
          <Tile app={app} size={20} />
          <b>{app.name}</b>
        </span>
        <Grow />
        {s && s.tabs.length > 1 ? (
          <Btn kind="sm" onClick={() => run('close')}>
            Close This Page
          </Btn>
        ) : null}
        <button
          type="button"
          className={`${p('muted')} os-webkind`}
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const at = stage().getBoundingClientRect();
            setMenu({ x: r.right - at.left - 240, y: r.bottom - at.top + 6 });
          }}
        >
          Web app
        </button>
      </div>
      {finding && tab ? (
        <FindBar
          web={web}
          id={tab.id}
          onClose={() => {
            setFinding(false);
            void web.tell('web.find', { id: tab.id, text: '' });
          }}
        />
      ) : null}
      {web.problem ? (
        <Nothing i="globe" title={`${app.name} can’t open here`}>
          {web.problem}
        </Nothing>
      ) : s && tab && (drawn || tab.error || s.status === 'stopped') ? (
        <OwnPage web={web} s={s} tab={tab} page={page} run={run} blank={intro} back={() => void web.ask('web.go', { id: tab.id, to: app.url })} />
      ) : (
        intro
      )}
      {menu ? <Pop at={menu} rows={rows} onClose={() => setMenu(null)} /> : null}
      {off ? (
        <Sure
          title={`Take ${app.name} Off This Computer?`}
          yes="Take It Off"
          onClose={() => setOff(false)}
          onYes={() =>
            void actions.transport.request('web.app', { do: 'remove', id: app.id }).then(
              () => {
                actions.store.toast('info', `${app.name} is off this computer`);
                (root.current?.querySelector('[data-c="close"]') as HTMLButtonElement | null)?.click();
              },
              (err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : 'That didn’t work'),
            )
          }
        >
          You’re logged out of it here, and what this window kept is deleted. Your account at {new URL(app.url).host} stays as it is
        </Sure>
      ) : null}
    </div>
  );
}
