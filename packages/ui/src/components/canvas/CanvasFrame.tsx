import { useEffect, useMemo, useRef } from 'react';
import { PICKER_SOURCE } from '@harness/core';
import { attachmentPageHref } from '../../lib/attachmentUrl.js';
import { frameSandbox, frameSrcdoc } from '../../lib/preview/htmlFrame.js';
import { fixturesRequested } from '../../client/fixtures.js';
import { makeNonce, pickerPageHref, pickerSrcdoc, readPickerMessage, type PickerMessage } from './picker.js';

/*
 * A web page, a design or an app in the canvas, in its sandbox.
 *
 * The same rules as the viewer's HtmlFrame (lib/preview/htmlFrame.ts): never
 * `allow-same-origin`; scripts off unless the person turned them on (an app's
 * are on from the start). What this adds is pointing (picker.ts): while the
 * person points, the picker goes in and the frame may run that one script.
 *
 * A design is drawn at its true size, page by page: its pages are stacked
 * `.page` sections exactly `height` tall (server/src/outputs/toolkit.ts), so
 * the frame is as tall as all of them and the one on show is moved into a
 * window one page high. No script needed to turn a page.
 */

export function CanvasFrame({
  text,
  sha256,
  title,
  scripts,
  point,
  scale,
  width,
  height,
  page = 0,
  pages = 1,
  inert = false,
  onMessage,
}: {
  text: string;
  sha256: string;
  title: string;
  scripts: boolean;
  point: boolean;
  /** The scale the frame is drawn at, so the picker's outline stays a hairline on screen. */
  scale: number;
  /** The frame's own size in CSS pixels. For a design, one page. */
  width: number;
  height: number;
  page?: number;
  pages?: number;
  /** A design is a picture until the person points at it: no pointer events reach it. */
  inert?: boolean;
  onMessage?: (m: PickerMessage) => void;
}): JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const fixtures = fixturesRequested();
  const nonce = useMemo(() => (point ? makeNonce() : ''), [point, sha256, scripts]);

  const src = useMemo(() => {
    if (point) return fixtures ? { srcDoc: pickerSrcdoc(text, scripts, nonce) } : { src: pickerPageHref(sha256, scripts) };
    if (scripts && !fixtures) return { src: attachmentPageHref(sha256) };
    return { srcDoc: frameSrcdoc(text, scripts) };
  }, [point, scripts, fixtures, text, sha256, nonce]);

  /* Tell the picker whether it is on and how far the frame is scaled. */
  const tell = (): void => {
    frame.current?.contentWindow?.postMessage({ source: PICKER_SOURCE, type: 'mode', on: point, scale }, '*');
  };
  useEffect(() => {
    if (point) tell();
    // `tell` reads the props it needs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point, scale]);

  useEffect(() => {
    if (!point) return undefined;
    const on = (e: MessageEvent): void => {
      const m = readPickerMessage(e, frame.current?.contentWindow ?? null);
      if (!m) return;
      if (m.type === 'ready') tell();
      onMessageRef.current?.(m);
    };
    globalThis.addEventListener('message', on);
    return () => globalThis.removeEventListener('message', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point]);

  return (
    <div className="cframe" style={{ width, height }}>
      <iframe
        ref={frame}
        /* A fresh frame when the sandbox changes: its flags apply only to a new load. */
        key={`${scripts ? 's' : 'n'}${point ? 'p' : ''}`}
        className={`cframe__frame${inert && !point ? ' is-inert' : ''}`}
        title={title}
        sandbox={frameSandbox(scripts || point)}
        referrerPolicy="no-referrer"
        style={{ width, height: height * Math.max(1, pages), transform: page ? `translateY(${-page * height}px)` : undefined }}
        {...src}
      />
    </div>
  );
}
