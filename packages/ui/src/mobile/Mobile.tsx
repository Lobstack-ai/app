import type { ReactNode } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { AgentPage, Agents } from './Agents.js';
import { ApproveSheet } from './Approve.js';
import { Chat } from './Chat.js';
import { Computers } from './Computers.js';
import type { Glyph } from './glyphs.js';
import { NewAgent } from './NewAgent.js';
import { MobileProvider, tabOf, useNav, type Extras, type Nav, type Over, type Tab } from './nav.js';
import { HalfHost, Sheet } from './parts.js';
import { ReceiptSheet, Receipts } from './Receipts.js';
import { Store } from './Store.js';
import { Today } from './Today.js';
import { Wallet } from './Wallet.js';
import { Ic, m } from './m.js';
import './prototype.css';
import './mobile.css';

/**
 * LobstackOS at phone size: one screen at a time, the tab bar under the four
 * that have a tab, and what slides up over them. The paired phone
 * (phone/PhoneApp.tsx) and a window too narrow for windows (Narrow.tsx) both
 * show this, each with its own way of saying where it is.
 */
export function Mobile({ nav, extras, older = null, children }: { nav: Nav; extras: Extras; /** One of the app's older pages, when that is where it is. */ older?: ReactNode; children?: ReactNode }): JSX.Element {
  const tab = tabOf(nav.at, nav.from);
  return (
    <MobileProvider nav={nav} extras={extras}>
      <div className="mob" data-screen={nav.at.name} data-over={nav.over?.name}>
        <div className={m('scr')}>
          <HalfHost>
            <Current older={older} />
            <Tabs current={tab} />
            <Sheet label={overLabel(nav.over)} onClose={nav.close}>
              {nav.over ? <OverScreen over={nav.over} /> : null}
            </Sheet>
          </HalfHost>
          <Toasts />
        </div>
        {children}
      </div>
    </MobileProvider>
  );
}

const overLabel = (over: Over | null): string => (over?.name === 'approval' ? 'Approval' : over?.name === 'receipt' ? 'Receipt' : 'New agent');

export function Current({ older = null }: { older?: ReactNode }): JSX.Element {
  const { at } = useNav();
  switch (at.name) {
    case 'today':
      return <Today />;
    case 'agents':
      return <Agents />;
    case 'agent':
      return <AgentPage botId={at.id} />;
    case 'chat':
      return <Chat threadId={at.id} />;
    case 'receipts':
      return <Receipts />;
    case 'computers':
      return <Computers />;
    case 'store':
      return <Store />;
    case 'wallet':
      return <Wallet />;
    case 'older':
      return <>{older}</>;
  }
}

export function OverScreen({ over }: { over: Over }): JSX.Element {
  switch (over.name) {
    case 'approval':
      return <ApproveSheet key={over.id} approvalId={over.id} />;
    case 'receipt':
      return <ReceiptSheet key={over.id} runId={over.id} />;
    case 'new':
      return <NewAgent />;
  }
}

const ITEMS: ReadonlyArray<readonly [tab: Tab, label: string, icon: Glyph]> = [
  ['today', 'Today', 'today'],
  ['agents', 'Agents', 'agents'],
  ['receipts', 'Receipts', 'rcpt'],
  ['computers', 'Computers', 'comp'],
];

export function Tabs({ current }: { current: Tab | null }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const waiting = state.pendingApprovals.length;
  return (
    <nav className={m('tabs', !current && 'hide')} aria-label="Main" aria-hidden={current ? undefined : true}>
      {ITEMS.map(([tab, label, icon]) => {
        const count = tab === 'today' && waiting > 0 ? waiting : null;
        return (
          <button key={tab} type="button" className={m(current === tab && 'on')} aria-current={current === tab ? 'page' : undefined} aria-label={count ? `${label}, ${count} waiting` : label} tabIndex={current ? undefined : -1} onClick={() => nav.go({ name: tab })}>
            <Ic i={icon} s={24} />
            {label}
            {count ? (
              <span className={m('badge num')} aria-hidden="true">
                {count > 99 ? '99+' : count}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

/** What just happened, over the clock. The newest one; an error stays until it is tapped. */
function Toasts(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const t = state.toasts.at(-1);
  return (
    <div className={m('toast', t && 'on')} role="status" aria-live="polite">
      {t ? (
        <>
          <button type="button" className={m('grow')} onClick={() => actions.store.dismissToast(t.id)}>
            {t.message}
          </button>
          {t.action ? (
            <button
              type="button"
              style={{ color: 'var(--blue)' }}
              onClick={() => {
                t.action?.run();
                actions.store.dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
