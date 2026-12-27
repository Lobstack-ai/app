import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type WebState, type WebTab, type WebUnder } from '@harness/core';
import { useActions } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { p } from '../p.js';
import { Btn, type MenuRow } from '../parts.js';
import { openFile } from '../openFile.js';
import { openTool } from '../tools.js';
import type { WebDo } from './keys.js';
import { useMyself } from './myself.js';
import { Autofill, Keep, PermitAsk, showInFiles, useLoginsFor } from './Pops.js';
import { Results } from './Results.js';
import type { Web } from './useWeb.js';
import { WebPage, stepZoom, type PageHandle } from './WebPage.js';
import { AskSheet } from './WebSheets.js';
import { isProgram, siteOf } from './webText.js';
import { Coming, TabWrong, Wrong } from './Wrong.js';

/**
 * The page in front, in the Browser and in a site's own window: Chromium's
 * picture of it, what went wrong instead, and everything it can ask.
 */
export function OwnPage({ web, s, tab, page, run, blank, back }: { web: Web; s: WebState; tab: WebTab; page: { current: PageHandle | null }; run: (what: WebDo) => void; /** What a tab with nothing in it shows. */ blank: ReactNode; /** Leave a page that isn't safe. */ back: () => void }): JSX.Element {
  const actions = useActions();
  const mac = isMacPlatform();
  const me = useMyself();
  const area = useRef<HTMLDivElement>(null);
  const [trying, setTrying] = useState(false);
  const [why, setWhy] = useState(false);
  useEffect(() => {
    setWhy(false);
    setTrying(false);
  }, [tab.id, tab.url, tab.error]);
  const { store } = actions;

  /* A download that ends says so, once. */
  const going = useRef(new Set<string>());
  useEffect(() => {
    for (const d of s.downloads) {
      if (d.state === 'going') going.current.add(d.id);
      else if (going.current.delete(d.id)) {
        if (d.state === 'done') store.toast('info', `${d.name} is in Downloads`, isProgram(d.name) ? { label: 'Show', run: () => showInFiles(d) } : { label: 'Open', run: () => d.path && openFile(d.path) });
        else if (d.state === 'failed') store.toast('warn', `${d.name} didn’t finish downloading`);
      }
    }
  }, [s.downloads]);
  /* A site they let send notifications says something. */
  const said = useRef(s.said?.n ?? 0);
  useEffect(() => {
    if (!s.said || s.said.n <= said.current) return;
    said.current = s.said.n;
    store.toast('info', `${s.said.from}: ${[s.said.title, s.said.body].filter(Boolean).join('. ')}`);
  }, [s.said]);

  const logins = useLoginsFor(web, tab, s.field !== null);
  const cmd = (k: string): string => (mac ? `⌘${k}` : `Ctrl ${k}`);

  const under = (u: WebUnder): MenuRow[] => {
    const words = u.selected.trim();
    const copy = (text: string): void => void copyText(text).then(() => page.current?.focus());
    const rows: MenuRow[] = [];
    if (u.link) {
      const { link } = u;
      rows.push({ label: 'Open Link in New Tab', run: () => void web.ask('web.open', { url: link, behind: true }) }, { label: 'Copy Link', run: () => copy(link) }, { label: 'Save Link to Downloads', run: () => void web.ask('web.save', { id: tab.id, url: link }) }, null);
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
            () => store.toast('info', `Press ${cmd('V')} to paste here`),
          ),
      });
    }
    if (words && !u.link) {
      const short = words.replace(/\s+/g, ' ');
      rows.push({ label: `Search for “${short.length > 24 ? `${short.slice(0, 23)}…` : short}”`, run: () => void web.ask('web.open', { url: short.slice(0, 500) }) });
    }
    if (rows.length && rows[rows.length - 1] !== null) rows.push(null);
    if (!u.link && !u.image && !words)
      rows.push(
        { label: 'Back', disabled: !tab.canBack, run: () => run('back') },
        { label: 'Forward', disabled: !tab.canForward, run: () => run('forward') },
        { label: 'Reload', note: cmd('R'), run: () => run('reload') },
        null,
        { label: 'Find on Page…', note: cmd('F'), run: () => run('find') },
        { label: 'Save Page as PDF', run: () => run('pdf') },
        { label: 'Print…', note: cmd('P'), run: () => run('print') },
        null,
      );
    rows.push({ label: 'Ask About This Page…', note: 'Ctrl Shift A', run: () => void (openTool('ask', { el: area.current, title: tab.title, url: tab.url, ...(words ? { text: words } : {}) }) || store.toast('warn', 'Ask About This isn’t here yet')) });
    return rows;
  };

  const room = area.current?.clientWidth ?? 0;
  let body: ReactNode;
  if (!tab.url && !tab.error) body = blank;
  else if (s.status === 'stopped')
    body = (
      <div className={p('bpage')}>
        <Wrong
          title="The Browser didn’t start"
          acts={
            <Btn kind="white" onClick={() => void web.tell('web.retry', {})}>
              Try Again
            </Btn>
          }
        >
          {s.problem}
        </Wrong>
      </div>
    );
  else if (tab.error)
    body = (
      <div className={p('bpage')} title={tab.error.code}>
        <TabWrong
          tab={tab}
          does={{
            trying,
            why,
            setWhy,
            again: () => {
              setTrying(true);
              setTimeout(() => (setTrying(false), run('reload')), 400);
            },
            search: (words) => void web.ask('web.go', { id: tab.id, to: words }),
            open: (host) => void web.ask('web.go', { id: tab.id, to: host }),
            back,
            close: () => run('close'),
            network: () => store.set({ settings: { section: 'general', anchor: 'network' } }),
          }}
        />
      </div>
    );
  else if (tab.results) body = <Results web={web} tab={tab} />;
  else body = <WebPage key={tab.id} web={web} tab={tab} ask={s.ask} menu={under} handle={(h) => (page.current = h)} coming={<div className={`${p('bpage')} os-webcoming`}><Coming /></div>} />;

  const { ask, field } = s;
  return (
    <>
      <div className="os-webarea" ref={area} aria-busy={tab.loading}>
        {body}
        {field && field.tabId === tab.id && logins.length > 0 && !tab.error ? (
          <Autofill
            box={field.box}
            room={room}
            logins={logins}
            onFill={(l) =>
              me.prove('Your PIN, to Fill This In', `${l.username} on ${siteOf(tab.url)}`, async (pin) => {
                await actions.transport.request('web.fill', { ...(web.which ? { in: web.which } : {}), id: tab.id, loginId: l.id, ...(pin ? { pin } : {}) });
                page.current?.focus();
              })
            }
          />
        ) : null}
      </div>
      {ask?.kind === 'permit' ? <PermitAsk key={ask.id} web={web} ask={ask} /> : ask && ask.kind !== 'choose' ? <AskSheet key={ask.id} web={web} ask={ask} after={() => page.current?.focus()} /> : null}
      {s.keep ? <Keep key={s.keep.id} web={web} keep={s.keep} /> : null}
      {me.sheet}
    </>
  );
}

/** What every page can be told to do, wherever it is. Null when it is not one of these. */
export function pageDoes(web: Web, tab: WebTab, what: WebDo, actions: ReturnType<typeof useActions>): boolean {
  const { store } = actions;
  const blank = !tab.url && !tab.error;
  const zoom = (z: number): void => void web.tell('web.zoom', { id: tab.id, zoom: z });
  switch (what) {
    case 'back':
    case 'forward':
      void web.tell('web.step', { id: tab.id, how: what });
      return true;
    case 'reload':
      if (tab.url) void web.tell('web.step', { id: tab.id, how: 'reload' });
      return true;
    case 'close':
      void web.tell('web.tab', { id: tab.id, do: 'close' });
      return true;
    case 'pdf':
      if (!blank && !tab.error) void web.ask('web.save', { id: tab.id, as: 'pdf' }).then((r) => r?.path && store.toast('info', 'Saved the page to Downloads', { label: 'Open', run: () => openFile(r.path!) }));
      return true;
    case 'print':
      if (!blank && !tab.error && !openTool('print', { title: tab.title, url: tab.url, el: document.querySelector('.os-webpage > canvas'), pdf: () => web.ask('web.save', { id: tab.id, as: 'pdf' }).then((r) => r?.path ?? null) })) pageDoes(web, tab, 'pdf', actions);
      return true;
    case 'bigger':
    case 'smaller':
      zoom(stepZoom(tab.zoom, what === 'bigger' ? 1 : -1));
      return true;
    case 'same':
      zoom(1);
      return true;
    default:
      return false;
  }
}
