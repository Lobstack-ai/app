import { createContext, useContext, type ReactNode } from 'react';
import type { Approval, Bot, Id, Message, Run } from '@harness/core';

/**
 * Where the phone is. Four screens have a tab; the rest open from them. An
 * approval, a receipt and a new agent slide up over the screen they were
 * opened from, as the design has them.
 *
 * Two things show these screens, and each says where it is in its own way:
 * the paired phone keeps it in the address (phone/router.ts), and the app in
 * a window too narrow for windows keeps it in the store's own view
 * (mobile/Narrow.tsx), so everything that opens a page still lands.
 */
export type At =
  | { name: 'today' }
  | { name: 'agents' }
  | { name: 'receipts' }
  | { name: 'computers' }
  | { name: 'store' }
  | { name: 'wallet' }
  | { name: 'agent'; id: Id }
  | { name: 'chat'; id: Id }
  /** One of the app's older pages: the Library, a team, everything about one agent. Never on the paired phone. */
  | { name: 'older'; id?: Id; part?: 'wallet' | 'approvals' };

export type Over = { name: 'approval'; id: Id } | { name: 'receipt'; id: Id } | { name: 'new' };

export const TABS = ['today', 'agents', 'receipts', 'computers'] as const;
export type Tab = (typeof TABS)[number];

export interface Nav {
  at: At;
  over: Over | null;
  /** Where Back goes. */
  from: At;
  go: (at: At) => void;
  open: (over: Over) => void;
  /** Slide away what is over the screen. */
  close: () => void;
  back: () => void;
  /** Open an agent's conversation, with words ready in the box if there are any. */
  talk: (botId: Id, words?: string) => Promise<void>;
}

/**
 * What the app can do on a computer and the paired phone cannot: cards that
 * take a secret, a file opened beside the conversation, an app being
 * connected. They are handed in rather than imported, so none of it is in the
 * phone's own bundle.
 */
export interface Extras {
  /** True on the paired phone: it says "this phone", and money is approved with Face ID. */
  phone: boolean;
  /** Under a reply: a form to fill in, a question with choices, a job, a team's parts. */
  under?: (message: Message, run: Run | undefined) => ReactNode;
  /** Above the first message: a new agent introducing itself. */
  intro?: (bot: Bot, threadId: Id) => ReactNode;
  /** A whole card for a request that takes more than a yes or no; nothing when the phone's own will do. */
  card?: (approval: Approval) => ReactNode;
  /** Open a file an agent made. */
  openFile?: (artifactId: Id, messageId: Id) => void;
  /** Follow a link in a reply. True when it was taken care of. */
  followLink?: (e: React.MouseEvent) => boolean;
  /** Maths and diagrams, drawn once a reply is in place. Hands back how to clear them. */
  enhance?: (el: HTMLElement | null) => (() => void) | undefined;
  /** Everything about one agent, to change. */
  editAgent?: (bot: Bot, part?: 'wallet' | 'approvals') => void;
  /** The parts of the Store that need a form: connecting an app, a skill's page. */
  store?: ReactNode;
  /** The app's other pages, for the foot of Computers. */
  more?: ReadonlyArray<{ icon: 'gear' | 'bolt' | 'file' | 'wallet' | 'agents'; name: string; line: string; run: () => void }>;
}

const NavContext = createContext<Nav | null>(null);
const ExtrasContext = createContext<Extras>({ phone: true });

export function MobileProvider({ nav, extras, children }: { nav: Nav; extras: Extras; children: ReactNode }): JSX.Element {
  return (
    <ExtrasContext.Provider value={extras}>
      <NavContext.Provider value={nav}>{children}</NavContext.Provider>
    </ExtrasContext.Provider>
  );
}

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('The phone screens need a MobileProvider.');
  return nav;
}

export const useExtras = (): Extras => useContext(ExtrasContext);

/** What Back says, by where it goes. */
export function backWord(at: At, chatName?: string | undefined): string {
  switch (at.name) {
    case 'today':
      return 'Today';
    case 'agents':
      return 'Agents';
    case 'receipts':
      return 'Receipts';
    case 'computers':
      return 'Computers';
    case 'store':
      return 'Store';
    case 'wallet':
      return 'Wallet';
    case 'agent':
      return chatName ?? 'Agent';
    case 'chat':
      return chatName ?? 'Chat';
    default:
      return 'Back';
  }
}

/** The tab a screen sits under. Nothing: the tab bar is away. */
export function tabOf(at: At, from: At): Tab | null {
  switch (at.name) {
    case 'today':
    case 'agents':
    case 'receipts':
    case 'computers':
      return at.name;
    case 'wallet':
      return 'today';
    case 'store':
      return from.name === 'agents' ? 'agents' : 'computers';
    case 'older':
      return at.id ? 'agents' : 'computers';
    default:
      return null;
  }
}
