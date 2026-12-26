import { useEffect, useRef, useState } from 'react';
import type { MailAttachment, MailMessage } from '@harness/core';
import { formatBytes } from '../../lib/format.js';
import { browserFor, openPage } from '../../lib/openUrl.js';
import { G, p } from '../p.js';
import { Face, Me } from '../faces.js';
import { Link } from '../parts.js';
import { apart, linked, mailPage, nameOf, whenFull } from './mailWords.js';

/** One email in a conversation: who, when, what they wrote, and what came with it. */

const open = (url: string, e: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }): void => void openPage(url, browserFor(e)).catch(() => undefined);

function Words({ text }: { text: string }): JSX.Element {
  return (
    <>
      {linked(text).map((x, i) =>
        x.url ? (
          <a
            key={i}
            href={x.url}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => {
              e.preventDefault();
              open(x.url!, e);
            }}
          >
            {x.text}
          </a>
        ) : (
          x.text
        ),
      )}
    </>
  );
}

/**
 * An email that came as a web page, in a frame that can run nothing and load
 * nothing (`mailPage` and the sandbox each say so; the daemon cleaned it
 * first). The frame is as tall as what is in it. Its links open where every
 * link here opens.
 */
function MailFrame({ html, from, onWrite }: { html: string; from: string; onWrite: (to: string) => void }): JSX.Element {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  const write = useRef(onWrite);
  write.current = onWrite;
  const ready = (): void => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    const measure = (): void => setHeight(Math.min(20_000, Math.max(40, doc.body.scrollHeight)));
    measure();
    new ResizeObserver(measure).observe(doc.body);
    doc.addEventListener('click', (e) => {
      const href = (e.target as Element | null)?.closest?.('a')?.getAttribute('href') ?? '';
      e.preventDefault();
      if (/^https?:/i.test(href)) open(href, e);
      else if (/^mailto:/i.test(href)) {
        try {
          write.current(decodeURIComponent(href.slice(7).split('?')[0]!));
        } catch {
          // An address nobody could write to.
        }
      }
    });
  };
  return <iframe ref={frame} className="os-mail-page" title={`Email from ${from}`} sandbox="allow-same-origin" srcDoc={mailPage(html)} style={{ height }} onLoad={ready} />;
}

export function Attached({ files, onSave }: { files: ReadonlyArray<Pick<MailAttachment, 'part' | 'name' | 'type' | 'size'>>; onSave: (part: string) => void }): JSX.Element {
  return (
    <div className={p('matts')}>
      {files.map((f) => (
        <button key={f.part} type="button" className={p('att')} title={`Save ${f.name} to Downloads`} onClick={() => onSave(f.part)}>
          <span className={p('att-i')}>
            <G i={/^image\//.test(f.type) ? 'image' : 'doc'} s={16} />
          </span>
          <span className={p('two')}>
            <span className={p('clip')}>{f.name}</span>
            <small className={p('muted')}>{formatBytes(f.size)}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

export function Message({ m, me, onSave, onPictures, onWrite }: { m: MailMessage; me: { name: string; address: string }; onSave: (id: string, part: string) => void; onPictures: () => void; onWrite: (to: string) => void }): JSX.Element {
  const [whole, setWhole] = useState(false);
  const { own, quoted } = apart(m.text);
  const to = [...m.to, ...m.cc].map((a) => (a.address.toLowerCase() === me.address.toLowerCase() ? me.name.trim().split(/\s+/)[0] || 'you' : nameOf(a)));
  useEffect(() => setWhole(false), [m.id]);
  return (
    <div className={p('mmsg')}>
      {m.mine ? <Me {...me} /> : <Face name={nameOf(m.from)} />}
      <div className={p('grow')}>
        <div className={p('row')}>
          <b className={p('grow clip')} style={{ fontWeight: 500 }} title={m.from.address}>
            {m.mine ? 'You' : nameOf(m.from)}
          </b>
          <small className={p('muted num')}>{whenFull(m.at)}</small>
        </div>
        <small className={p('muted')} title={[...m.to, ...m.cc].map((a) => a.address).join(', ')}>
          {m.draft ? 'Draft' : ''}
          {m.draft && to.length ? ' · ' : ''}
          {to.length ? `To ${to.slice(0, 3).join(', ')}${to.length > 3 ? ` and ${to.length - 3} more` : ''}` : ''}
        </small>
        {m.html !== null ? (
          <>
            {m.blocked ? (
              <div className="os-mail-blocked">
                <small className={p('muted')}>Pictures from the internet are off. Loading them tells the sender you opened this</small>
                <Link onClick={onPictures}>Show Pictures</Link>
              </div>
            ) : null}
            <MailFrame html={m.html} from={nameOf(m.from)} onWrite={onWrite} />
          </>
        ) : (
          <div className={p('mtext')}>
            <Words text={whole || !quoted ? m.text : own} />
            {quoted && !whole ? (
              <button type="button" className="os-mail-more" aria-label="Show what this answers" title="Show what this answers" onClick={() => setWhole(true)}>
                …
              </button>
            ) : null}
          </div>
        )}
        {m.attachments.length > 0 ? <Attached files={m.attachments} onSave={(part) => onSave(m.id, part)} /> : null}
      </div>
    </div>
  );
}
