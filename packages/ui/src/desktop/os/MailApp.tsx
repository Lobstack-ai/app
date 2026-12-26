import { useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { sameService } from '../../lib/connector.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Nav, Nothing, Side } from '../parts.js';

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
  const connected = state.connectors.find((c) => MAIL_APPS.some((k) => sameService(c.kind, k)));
  const waiting = state.pendingApprovals.filter((a) => MAIL_APPS.some((k) => a.target.startsWith(`${k}.`) || a.target.startsWith(`${k}:`)));
  return (
    <>
      <Side label="Mail" className="narrow" style={{ width: 212 }}>
        {FOLDERS.map(([i, name]) => (
          <Nav
            key={name}
            i={i}
            on={at === name}
            end={name === 'Needs Approval' && waiting.length > 0 ? <small className={p('num amber')} style={{ marginLeft: 'auto' }}>{waiting.length}</small> : null}
            onClick={() => (name === 'Needs Approval' && waiting.length > 0 ? actions.setView({ kind: 'approvals', focus: waiting[0]!.id }) : setAt(name))}
          >
            <span className={p('grow')}>{name}</span>
          </Nav>
        ))}
        <Cap>Accounts</Cap>
        <Nav i="plus" className="muted" onClick={() => actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } })}>
          Add an Account
        </Nav>
      </Side>
      <div className={p('mlist m2l')} style={{ paddingTop: 0 }}>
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
        </div>
      </div>
      <Body front={front} className="wfull" style={{ position: 'relative', minWidth: 0 }}>
        <Nothing
          i="mail"
          title={connected ? 'Your Agents Can Use Your Email' : 'No Email Here Yet'}
          action={
            <Btn
              kind="white"
              onClick={() => actions.store.openApps(connected ? { filter: 'all', page: { kind: 'app', connectorId: connected.id } } : { filter: 'all', sheet: { kind: 'add', connectorKind: 'gmail' } })}
            >
              {connected ? `See What They Can Do in ${connected.label}` : 'Connect Your Email'}
            </Btn>
          }
        >
          {connected
            ? 'They read and draft in it, and ask before they send. Reading it yourself in this window is still being built'
            : 'Connect it and your agents can sort it and draft replies. They ask before they send. Reading it yourself in this window is still being built'}
        </Nothing>
      </Body>
    </>
  );
}
