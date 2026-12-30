import { useEffect, useRef, useState } from 'react';
import { attachmentPageHref } from '../../lib/attachmentUrl.js';
import { frameSandbox, frameSrcdoc } from '../../lib/preview/htmlFrame.js';
import { fixturesRequested } from '../../client/fixtures.js';

/** The width a page is laid out at before it is scaled into a thumbnail. */
const THUMB_WIDTH = 1280;

/**
 * An HTML file, rendered in a sandboxed frame. See lib/preview/htmlFrame.ts
 * for the rules; this component only picks srcdoc or the daemon's page route
 * and, for the thread, scales a desktop-width page down into a card.
 */
export function HtmlFrame({
  text,
  sha256,
  title,
  scripts = false,
  compact = false,
}: {
  text: string;
  sha256: string;
  title: string;
  scripts?: boolean;
  compact?: boolean;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.33);

  useEffect(() => {
    if (!compact || !box.current || typeof ResizeObserver === 'undefined') return undefined;
    const el = box.current;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / THUMB_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  const fromDaemon = scripts && !fixturesRequested();
  const frame = (
    <iframe
      /* A new frame when scripts flip: sandbox flags only apply to a fresh load. */
      key={scripts ? 'scripts' : 'static'}
      className="html-frame__frame"
      title={title}
      sandbox={frameSandbox(scripts)}
      referrerPolicy="no-referrer"
      loading="lazy"
      {...(fromDaemon ? { src: attachmentPageHref(sha256) } : { srcDoc: frameSrcdoc(text, scripts) })}
      {...(compact ? { tabIndex: -1, 'aria-hidden': true, style: { transform: `scale(${scale})` } } : {})}
    />
  );

  if (compact) {
    return (
      <div className="html-frame html-frame--thumb" ref={box}>
        {frame}
      </div>
    );
  }
  return <div className="html-frame">{frame}</div>;
}
