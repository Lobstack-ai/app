import { useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { sameService } from '../../lib/connector.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Nav, Nothing, Side, WindowKeys } from '../parts.js';

/**
 * Mail.
 *
 * The window, its folders and its search are the design's. Reading and
 * answering your own mail here needs a mail account the app itself can read,
 * which is not built; an email app from the Store is for agents. So this says
 * so, and never shows a message that isn't one.
 */

const FOLDERS: ReadonlyArray<readonly [Glyph, string]> = [
  ['mail', 'Inbox'],
  ['check', 'Needs Approval'],
  ['flag', 'Flagged'],
  ['edit', 'Drafts'],
  ['arrow', 'Sent'],
  ['archive', 'Archive'],
  ['trash', 'Trash'],
];

export const MAIL_APPS = ['gmail', 'outlook'];

export function MailApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [at, setAt] = useState('Inbox');
  const [filter, setFilter] = useState('All');
  /* A small window keeps the mailboxes behind a button, as the design does. */
  const [boxes, setBoxes] = useState(false);
  const connected = state.connectors.find((c) => MAIL_APPS.some((k) => sameService(c.kind, k)));
  const waiting = state.pendingApprovals.filter((a) => MAIL_APPS.some((k) => a.target.startsWith(`${k}.`) || a.target.startsWith(`${k}:`)));
  const connect = (
    <Btn
      kind="white"
      onClick={() => actions.store.openApps(connected ? { filter: 'all', page: { kind: 'app', connectorId: connected.id } } : { filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } })}
    >
      {connected ? 'See What They Can Do' : 'Connect Your Email'}
    </Btn>
  );
  return (
    <>
      <Side label="Mail" className="narrow" style={{ width: 212 }} open={boxes}>
        {FOLDERS.map(([i, name]) => (
          <Nav
            key={name}
            i={i}
            on={at === name}
            end={name === 'Needs Approval' && waiting.length > 0 ? <small className={p('num')} style={{ color: 'var(--amber)', marginLeft: 'auto' }}>{waiting.length}</small> : null}
            onClick={() => (name === 'Needs Approval' && waiting.length > 0 ? actions.setView({ kind: 'approvals', focus: waiting[0]!.id }) : (setAt(name), setBoxes(false)))}
          >
            <span className={p('grow')}>{name}</span>
          </Nav>
        ))}
        <Cap>Accounts</Cap>
        <Nav i="plus" className="muted" onClick={() => actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } })}>
          Add an Account
        </Nav>
      </Side>
      {boxes ? <button type="button" className="os-scrim" aria-label="Hide mailboxes" onClick={() => setBoxes(false)} /> : null}
      <div className={p('mlist m2l')} style={{ paddingTop: 0 }}>
        <div className={p('mf-top')}>
          <WindowKeys />
          <button type="button" className={p('mf-box')} aria-expanded={boxes} aria-label="Show mailboxes" onClick={() => setBoxes(true)}>
            <G d="M4 7h16M4 12h16M4 17h10" s={16} />
            <b className={p('clip')}>{at}</b>
          </button>
        </div>
        <div className={p('mlh')}>
          <label className={p('search')}>
            <G i="search" s={14} />
            <input placeholder="Search Mail" aria-label="Search Mail" autoComplete="off" disabled />
          </label>
        </div>
        <div className={p('mfilt')}>
          {['All', 'Unread', 'From Agents'].map((f) => (
            <button key={f} type="button" className={p('st-chip', filter === f && 'on')} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
        <div className={p('m2items')}>
          <p className={p('muted')} style={{ padding: '16px 14px' }}>
            Nothing in {at}
          </p>
          <div className="os-mail-small">{connect}</div>
        </div>
      </div>
      <Body front={front} className="wfull" style={{ position: 'relative', minWidth: 0 }}>
        <Nothing
          i="mail"
          title={connected ? 'Your Agents Can Use Your Email' : 'No Email Here Yet'}
          action={connect}
        >
          {connected
            ? 'They read and draft in it, and ask before they send. Reading it yourself in this window is still being built'
            : 'Connect it and your agents can sort it and draft replies. They ask before they send. Reading it yourself in this window is still being built'}
        </Nothing>
      </Body>
    </>
  );
}
