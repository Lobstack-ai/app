import { useEffect, useRef, useState } from 'react';
import type { Id, LiveBrowserInput } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { canvasState } from '../lib/canvasState.js';
import { BotSigil } from './Sigil.js';
import { Cross } from './Icon.js';
import './livebrowser.css';

/*
 * A bot's browser, live, in the canvas slot (E8.1).
 *
 * Frames arrive as events while this is open (browser.watch); nothing streams
 * when nobody is looking. Take Over hands the person the page: their clicks,
 * keys and scrolling go to it, and the bot's acting tools are refused until
 * they Hand Back -- so a bot and a person never fight over one mouse.
 */

function frameUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

export function LiveBrowser({ botId, width, sheet }: { botId: Id; width: number; sheet: boolean }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const bot = botById(state, botId);
  const name = bot?.name ?? 'The bot';
  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [page, setPage] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [control, setControl] = useState<'bot' | 'person'>('bot');
  const [running, setRunning] = useState<boolean | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const controlRef = useRef(control);
  controlRef.current = control;

  useEffect(() => {
    let live = true;
    let last: string | null = null;
    void actions.ask('browser.watch', { botId }).then((r) => live && setRunning(Boolean(r?.ok)));
    const offFrame = actions.listen('browser.frame', ({ botId: b, frame: f }) => {
      if (b !== botId || !live) return;
      const url = frameUrl(f.data);
      if (last) URL.revokeObjectURL(last);
      last = url;
      setSrc(url);
      setSize({ w: f.w, h: f.h });
      setPage({ url: f.url, title: f.title });
      setRunning(true);
    });
    const offState = actions.listen('browser.state', ({ botId: b, control: c, running: r }) => {
      if (b !== botId || !live) return;
      setControl(c);
      setRunning(r);
    });
    return () => {
      live = false;
      offFrame();
      offState();
      if (last) URL.revokeObjectURL(last);
      /* Leaving with the page in hand gives it back: the bot must not stay locked out. */
      if (controlRef.current === 'person') void actions.ask('browser.control', { botId, action: 'handback' });
      void actions.ask('browser.unwatch', { botId });
    };
  }, [actions, botId]);

  const send = (event: LiveBrowserInput): void => void actions.ask('browser.input', { botId, event });
  const mine = control === 'person';

  const onClick = (e: React.MouseEvent<HTMLImageElement>): void => {
    if (!mine || !size) return;
    const r = e.currentTarget.getBoundingClientRect();
    send({ kind: 'click', x: ((e.clientX - r.left) / r.width) * size.w, y: ((e.clientY - r.top) / r.height) * size.h });
    frame.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent): void => {
    if (!mine) return;
    if (e.key === 'Escape') return;
    e.preventDefault();
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) send({ kind: 'type', text: e.key });
    else if (/^(Enter|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) send({ kind: 'key', key: e.key });
  };
  const onWheel = (e: React.WheelEvent): void => {
    if (mine) send({ kind: 'scroll', dy: e.deltaY });
  };

  return (
    <>
      {sheet ? <button type="button" className="canvas__scrim" aria-label="Close the browser" onClick={() => canvasState.close()} /> : null}
      <aside className={`canvas lbr${sheet ? ' canvas--sheet' : ''}`} style={sheet ? undefined : { width }} aria-label={`${name}’s browser`}>
        <header className="canvas__head">
          <BotSigil id={botId} name={name} size={18} />
          <span className="canvas__id">
            <span className="canvas__name">{name}’s browser</span>
            <span className="canvas__meta" title={page.url}>
              {page.title || page.url || (running === false ? 'Not open' : 'Connecting…')}
            </span>
          </span>
          {running ? (
            <button
              type="button"
              className={`btn btn--sm${mine ? '' : ' btn--primary'}`}
              onClick={() => void actions.ask('browser.control', { botId, action: mine ? 'handback' : 'takeover' })}
            >
              {mine ? 'Hand Back' : 'Take Over'}
            </button>
          ) : null}
          <button type="button" className="canvas__icon" aria-label="Close" onClick={() => canvasState.close()}>
            <Cross size={15} />
          </button>
        </header>
        {mine ? (
          <p className="lbr__banner" role="status">
            You have the browser. {name} waits until you hand it back. Click and type on the page below.
          </p>
        ) : null}
        <div
          className={`lbr__stage${mine ? ' is-yours' : ''}`}
          ref={frame}
          tabIndex={mine ? 0 : -1}
          onKeyDown={onKey}
          onWheel={onWheel}
          aria-label={mine ? `${name}’s page, under your control` : `${name}’s page, live`}
        >
          {src ? (
            <img className="lbr__frame" src={src} alt={page.title || 'The page the bot is on'} onClick={onClick} draggable={false} />
          ) : (
            <p className="artv__handoff">
              {running === false
                ? `${name}’s browser is not open right now. It shows here while ${name} browses.`
                : 'Waiting for the first picture…'}
            </p>
          )}
        </div>
      </aside>
    </>
  );
}
