import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { SettingsOpen, SettingsSection } from '../../lib/settingsSections.js';
import { useActions, useAppState } from '../../state/app.js';
import { usePresence, scrollMotion } from '../../lib/presence.js';
import { Cross, FilledIcons } from '../../components/Icon.js';
import { SETTINGS_SECTIONS } from './sections.js';
import './settings.css';

/*
 * SETTINGS, AS A WINDOW OVER THE APP.
 *
 * It was a page, which meant opening it threw away where you were, and it had
 * ten tabs with a paragraph under each. Now it is a dialog over a dimmed
 * app, a short list with icons on the left, and on the right one part as a
 * few labelled cards of one-line rows. Closing it puts you back exactly where
 * you were.
 *
 * What it owes as a dialog: `role="dialog"` and `aria-modal`, a name, Escape
 * and the X and a click on the dimmed app to close, focus kept inside while
 * it is open (Tab wraps) and handed back to whatever opened it after. The
 * smaller dialogs it opens -- a login's form, a confirm -- sit inside it in
 * the DOM, so Escape and Tab reach them first.
 */

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The innermost layer Tab should stay in: a form opened from Settings, or Settings itself. */
export function trapRoot(panel: HTMLElement): HTMLElement {
  const nested = panel.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
  return nested.length > 0 ? nested[nested.length - 1]! : panel;
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/** Mounted once, at the app's root. Renders nothing while Settings is closed. */
export function SettingsHost({ render }: { render: (section: SettingsSection) => ReactNode }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const presence = usePresence(state.settings);
  if (!presence.mounted || !presence.value) return null;
  return (
    <SettingsDialog
      open={presence.value}
      state={presence.state}
      onAnimationEnd={presence.onAnimationEnd}
      onPick={(section) => actions.store.openSettings(section)}
      onClose={() => actions.store.closeSettings()}
    >
      {render(presence.value.section)}
    </SettingsDialog>
  );
}

export function SettingsDialog({
  open,
  state = 'open',
  onPick,
  onClose,
  onAnimationEnd,
  windowed = false,
  children,
}: {
  open: SettingsOpen;
  state?: 'open' | 'closed';
  onPick: (section: SettingsSection) => void;
  onClose: () => void;
  onAnimationEnd?: (e: React.AnimationEvent) => void;
  /** Inside a LobstackOS window: the window has the frame, the X and the focus rules, so this is only the list and the part. */
  windowed?: boolean;
  children: ReactNode;
}): JSX.Element {
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  /* Focus comes in on open and goes back on close. */
  useEffect(() => {
    if (windowed) return undefined;
    returnTo.current = (document.activeElement as HTMLElement | null) ?? null;
    panel.current?.focus({ preventScroll: true });
    return () => {
      const back = returnTo.current;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [windowed]);

  /* A new part starts at its top -- or at the group an old link named. */
  useIsoLayoutEffect(() => {
    const box = body.current;
    if (!box) return;
    if (!open.anchor) {
      box.scrollTop = 0;
      return;
    }
    const target = box.querySelector<HTMLElement>(`#sx-${open.anchor}`);
    if (target) target.scrollIntoView({ block: 'start', behavior: scrollMotion() });
  }, [open.section, open.anchor]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !panel.current) return;
    const items = focusables(trapRoot(panel.current));
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const here = document.activeElement;
    if (e.shiftKey && (here === first || here === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && here === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const parts = (
    <>
        <nav className="sx__nav" aria-label="Settings">
          {SETTINGS_SECTIONS.map((s) => {
            const Icon = s.icon;
            const on = s.id === open.section;
            return (
              <button
                key={s.id}
                type="button"
                className={`sx__tab${on ? ' is-on' : ''}`}
                aria-current={on ? 'page' : undefined}
                onClick={() => onPick(s.id)}
              >
                <FilledIcons on={on}>
                  <Icon size={16} />
                </FilledIcons>
                <span>{s.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="sx__body" ref={body} data-section={open.section}>
          {children}
        </div>
    </>
  );

  if (windowed) return <div className="sx__panel sx__panel--window">{parts}</div>;

  return (
    <div className="sx" data-state={state}>
      <div className="sx__scrim" aria-hidden="true" onClick={onClose} />
      <div
        className="sx__panel"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        aria-describedby="sx-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onAnimationEnd={onAnimationEnd}
      >
        {parts}
        <button type="button" className="sx__close" aria-label="Close settings" onClick={onClose}>
          <Cross size={14} />
        </button>
      </div>
    </div>
  );
}
