import type { ReactNode } from 'react';
import type { WebTab } from '@harness/core';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { knownAs } from './sites.js';

/** One stop between this computer and the page: its name, how it is, and its picture. */
export type Stop = readonly [name: string, how: string, i: Glyph, bad?: boolean];

/** Where the break is: each stop in order, the one that failed marked, and what comes after it dimmed. */
function Chain({ stops }: { stops: readonly Stop[] }): JSX.Element {
  const broke = stops.findIndex((s) => s[3]);
  return (
    <div className={p('sx-ch')} role="img" aria-label={stops.map(([n, how]) => `${n}: ${how}`).join('. ')}>
      {stops.map(([name, how, i, bad], k) => (
        <span key={name} style={{ display: 'contents' }}>
          {k > 0 ? <span className={p('sx-l', bad ? 'bad' : broke >= 0 && k > broke && 'dim')}>{bad ? <G i="x" s={12} w={2.2} /> : null}</span> : null}
          <span className={p('sx-n', bad ? 'bad' : broke >= 0 && k > broke && 'dim')}>
            <i>
              <G i={i} s={18} />
            </i>
            <b>{name}</b>
            <small>{how}</small>
          </span>
        </span>
      ))}
    </div>
  );
}

/** A page that did not open: where it broke, what that means, and what to press. */
export function Wrong({ stops, red = false, title, children, acts, safe = [], more }: { stops?: readonly Stop[]; red?: boolean; title: string; children: ReactNode; acts?: ReactNode; safe?: readonly string[]; more?: ReactNode }): JSX.Element {
  return (
    <div className={p('sx-pg web', red && 'red')}>
      <div className={p('sx-in')}>
        {stops ? <Chain stops={stops} /> : null}
        <h2>{title}</h2>
        <p>{children}</p>
        {acts ? <div className={p('sx-a')}>{acts}</div> : null}
        {safe.length ? (
          <ul className={p('sx-safe')}>
            {safe.map((x) => (
              <li key={x}>
                <G i="check" s={14} />
                <span>{x}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {more}
      </div>
    </div>
  );
}

const HERE: Stop = ['This Computer', 'Working', 'desk'];
const NET: Stop = ['Internet', 'Working', 'wifi'];
const nameIn = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export interface WrongDoes {
  again: () => void;
  trying: boolean;
  search: (words: string) => void;
  open: (host: string) => void;
  back: () => void;
  close: () => void;
  network: () => void;
  why: boolean;
  setWhy: (on: boolean) => void;
}

/** What a tab says when its page did not open. */
export function TabWrong({ tab, does }: { tab: WebTab; does: WrongDoes }): JSX.Element {
  const e = tab.error!;
  const host = nameIn(tab.url);
  const again = (
    <Btn kind="white" disabled={does.trying} onClick={does.again}>
      {does.trying ? 'Trying…' : 'Try Again'}
    </Btn>
  );
  const close = (
    <Btn kind="ghost" onClick={does.close}>
      Close Tab
    </Btn>
  );
  const near = e.near ?? [];
  if (e.kind === 'offline')
    return (
      <Wrong
        stops={[HERE, ['Internet', 'Not connected', 'wifioff', true], [host, 'Waiting', 'globe']]}
        title="You’re offline"
        acts={
          <>
            {again}
            <Btn kind="ghost" onClick={does.network}>
              Network Settings
            </Btn>
          </>
        }
      >
        {host} loads by itself when you’re back.
      </Wrong>
    );
  if (e.kind === 'no-site')
    return (
      <Wrong
        stops={[HERE, NET, [host, /TUNNEL/.test(e.code) ? 'Can’t be reached' : 'Doesn’t exist', 'globe', true]]}
        title="There’s no site at this address"
        acts={
          <>
            <Btn kind="white" onClick={() => does.search(host.replace(/\.[a-z]+(:\d+)?$/, '').replace(/[.-]/g, ' '))}>
              Search the Web
            </Btn>
            {near[0] ? <Btn onClick={() => does.open(near[0]!)}>Open {near[0]}</Btn> : null}
            {close}
          </>
        }
      >
        Your internet is fine. {host} may be misspelled.{near.length ? ` You’ve been to ${near.join(' and ')} lately.` : ''}
      </Wrong>
    );
  if (e.kind === 'unsafe') {
    const known = near[0] ? knownAs(near[0]).name : host;
    return (
      <Wrong
        red
        stops={[HERE, NET, [host, 'Not who it says it is', 'warn', true]]}
        title={`This may not be ${known}`}
        acts={
          <>
            <Btn kind="white" onClick={does.back}>
              Go Back
            </Btn>
            <Btn kind="ghost" aria-expanded={does.why} onClick={() => does.setWhy(!does.why)}>
              {does.why ? 'Hide Details' : 'Why Was This Blocked?'}
            </Btn>
          </>
        }
        safe={['Nothing was sent to it', 'Agents can’t open it, and can’t skip this page']}
        more={
          does.why ? (
            <div className={p('gl sx-why')}>
              {(e.facts ?? []).map(([k, v]) => (
                <div key={k} className={p('gl-r')}>
                  <span className={p('muted grow')}>{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            </div>
          ) : null
        }
      >
        {near[0] ? `The address is spelled almost like ${near[0]}, but it` : `${host}`} couldn’t prove who it belongs to. Don’t type a card number or a password here.
      </Wrong>
    );
  }
  if (e.kind === 'crashed')
    return (
      <Wrong title={e.title} acts={<>{again}{close}</>}>
        {e.text}
      </Wrong>
    );
  return (
    <Wrong stops={[HERE, NET, [host, { refused: 'Not answering', slow: 'Too slow', loop: 'Going in circles', blocked: 'Blocked' }[e.kind as string] ?? 'Didn’t open', 'server', true]]} title={e.title} acts={<>{again}{close}</>}>
      {e.text}
    </Wrong>
  );
}

/** A page on its way: its line, and its shape. */
export const Coming = (): JSX.Element => (
  <>
    <div className={p('sx-load')}>
      <i />
    </div>
    <div className={p('sx-sk web')}>
      <b />
      <p />
      <p />
      <p className={p('s')} />
      <div />
    </div>
  </>
);
