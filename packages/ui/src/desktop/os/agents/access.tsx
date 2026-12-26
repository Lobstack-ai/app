import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ACCESS_CHOICES, ACCESS_PLACES, cleanAccess, NO_ACCESS, type AccessLevel, type AccessPlace, type AgentAccess, type ApprovalRule, type Bot, type Connector } from '@harness/core';
import type { Actions } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { G, p } from '../../p.js';
import { stage } from '../../parts.js';

/** What each agent may use: the seven places on this computer, and the apps it was given. */

const CALENDAR = 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4';
const CODE = 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5';
const SEND = 'M4 12l16-8-6 16-3-7z';

export const PLACE: Record<AccessPlace, { name: string; note: string; icon: (s: number) => JSX.Element }> = {
  mail: { name: 'Mail', note: 'Your inbox and attachments', icon: (s) => <G i="mail" s={s} /> },
  calendar: { name: 'Calendar', note: 'Events and invites', icon: (s) => <G d={CALENDAR} s={s} /> },
  files: { name: 'Files', note: 'Its own folder, and ones you share with it', icon: (s) => <G i="folder" s={s} /> },
  web: { name: 'Web', note: 'Pages it opens to do a job', icon: (s) => <G i="globe" s={s} /> },
  money: { name: 'Money', note: 'Paying from its own wallet', icon: (s) => <G i="coin" s={s} /> },
  send: { name: 'Send as You', note: 'Emails, posts and invites in your name', icon: (s) => <G d={SEND} s={s} /> },
  code: { name: 'Code', note: 'Your repositories', icon: (s) => <G d={CODE} s={s} /> },
};
export const PLACES = ACCESS_PLACES;
export const LEVEL: Record<AccessLevel, string> = { none: 'No Access', read: 'Read', save: 'Read and Save', ask: 'Asks First' };
const ONLY: Partial<Record<AccessPlace, string>> = { money: 'Paying someone new without asking isn’t an option', send: 'Sending as you always asks', files: 'Deleting always asks', web: 'It asks before it clicks or types on a site' };

export const accessOf = (bot: Pick<Bot, 'access'>): AgentAccess => cleanAccess(bot.access);
export const canUse = (bot: Pick<Bot, 'access'>): string => {
  const a = accessOf(bot);
  return PLACES.filter((x) => a[x] !== 'none').map((x) => PLACE[x].name).join(', ') || 'Nothing yet';
};

export async function setAccess(actions: Actions, bot: Bot, place: AccessPlace, level: AccessLevel): Promise<void> {
  const was = accessOf(bot)[place];
  if (was === level) return;
  await actions.updateBot(bot.id, { access: { ...accessOf(bot), [place]: level } });
  const now = botById(actions.store.getSnapshot(), bot.id);
  if (now && accessOf(now)[place] === level) actions.store.toast('info', `${bot.name}: ${PLACE[place].name} · ${LEVEL[level]}`);
}

/** Every agent's access to everything on this computer, gone in one press, and back in one. */
export async function takeAllAway(actions: Actions, bots: readonly Bot[]): Promise<void> {
  const was = bots.map((b) => [b.id, accessOf(b)] as const);
  for (const b of bots) await actions.updateBot(b.id, { access: { ...NO_ACCESS } });
  actions.store.toast('info', 'All access taken away. Agents can still ask you', { label: 'Undo', run: () => void Promise.all(was.map(([id, access]) => actions.updateBot(id, { access }))) });
}

/* ---- an app ---- */

export type AppLevel = 'none' | 'read' | 'ask';
export const APP_LEVEL: Record<AppLevel, string> = { none: 'Take It Away', read: 'Read', ask: 'Read, Asks to Change' };
const isAppRule = (r: ApprovalRule, kind: string): boolean => r.source === 'app' && r.server === kind;
export const appLevel = (bot: Pick<Bot, 'approvalRules' | 'connectorIds'>, c: Connector): AppLevel =>
  !bot.connectorIds.includes(c.id) ? 'none' : (bot.approvalRules ?? []).some((r) => isAppRule(r, c.kind)) ? 'read' : 'ask';

/** Read is one rule at the top of the agent's own list, so the list and this row can't disagree. */
export function appPatch(bot: Pick<Bot, 'approvalRules' | 'connectorIds'>, c: Connector, level: AppLevel): Pick<Bot, 'connectorIds'> & { approvalRules: ApprovalRule[] } {
  const rest = (bot.approvalRules ?? []).filter((r) => !isAppRule(r, c.kind));
  const ids = bot.connectorIds.filter((id) => id !== c.id);
  return {
    connectorIds: level === 'none' ? ids : [...ids, c.id],
    approvalRules: level === 'read' ? [{ id: `app_${c.kind}`, kind: null, server: c.kind, tool: null, changes: true, decision: 'deny', source: 'app' }, ...rest] : rest,
  };
}
export async function setApp(actions: Actions, bot: Bot, c: Connector, level: AppLevel, name = c.label): Promise<void> {
  await actions.updateBot(bot.id, appPatch(bot, c, level));
  const now = botById(actions.store.getSnapshot(), bot.id);
  if (!now || appLevel(now, c) !== level) return;
  if (level === 'none') actions.store.toast('info', `${bot.name} can’t use ${name} any more`, { label: 'Undo', run: () => void actions.updateBot(bot.id, { connectorIds: bot.connectorIds, approvalRules: bot.approvalRules ?? [] }) });
  else actions.store.toast('info', `${bot.name} can use ${name}: ${level === 'read' ? 'read' : 'read, asks to change'}`);
}

/* ---- the little menu ---- */

export interface LevelRow {
  label: string;
  on: boolean;
  run: () => void;
}

/** The design's own menu for a level: a check on the one it has, and a line about what can't be chosen. */
export function LevelMenu({ at, rows, note, onClose, children }: { at: { x: number; y: number; right?: boolean }; rows: readonly LevelRow[]; note?: string | undefined; onClose: () => void; children?: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = box.current!;
    const s = stage().getBoundingClientRect();
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.right ? at.x - r.width + 24 : at.x, s.width - r.width - 8))}px`;
    if (at.y + r.height > s.height - 12) el.style.top = `${s.height - r.height - 12}px`;
    (el.querySelector<HTMLElement>(`.${p('on')}`) ?? el.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    const away = (e: PointerEvent): void => {
      if (!el.contains(e.target as Node)) close.current();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [at]);
  return createPortal(
    <div
      id="pcmenu"
      ref={box}
      role="menu"
      style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => {
        const all = [...box.current!.querySelectorAll<HTMLElement>('button')];
        const k = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {rows.map((r) => (
        <button
          key={r.label}
          type="button"
          role="menuitemradio"
          aria-checked={r.on}
          className={p('mrow', r.on && 'on')}
          onClick={() => {
            onClose();
            r.run();
          }}
        >
          <span>{r.label}</span>
          {r.on ? <G i="check" s={14} /> : null}
        </button>
      ))}
      {children}
      {note ? <small style={{ padding: '6px 8px', display: 'block' }}>{note}</small> : null}
    </div>,
    stage(),
  );
}

export const placeRows = (actions: Actions, bot: Bot, place: AccessPlace): { rows: LevelRow[]; note: string | undefined } => ({
  rows: ACCESS_CHOICES[place].map((l) => ({ label: LEVEL[l], on: accessOf(bot)[place] === l, run: () => void setAccess(actions, bot, place, l) })),
  note: ONLY[place],
});
