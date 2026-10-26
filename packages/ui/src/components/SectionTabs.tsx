import { useEffect, type ReactNode } from 'react';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { rememberSectionPage, roomLabel, type Section } from '../lib/sections.js';
import './sectiontabs.css';

/**
 * The tabs over a room's pages: Automations (Routines, Triggers), Tools
 * (Connectors, Skills), Activity (Runs, Spend, Tables). See lib/sections.ts.
 *
 * Underlined tabs, not the pill switch some pages already use inside their
 * body (Skills' Installed / Library): two pill switches stacked would read as
 * one control with two rows. These are navigation, so they are links-shaped
 * and they say so to a screen reader.
 */
const WIDE = new Set(['runs', 'tables']);

export function SectionTabs({ section, children }: { section: Section; children: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const here = state.view.kind === 'run' ? 'runs' : state.view.kind;

  useEffect(() => {
    rememberSectionPage(state.view.kind);
  }, [state.view.kind]);

  return (
    // Runs and Tables are wide pages (.page--wide); the tabs line up with them.
    <div className={`room${WIDE.has(here) ? ' room--wide' : ''}`}>
      <nav className="room__tabs" aria-label={roomLabel(section.id, section.label, simple)}>
        {section.pages.map((p) => (
          <button
            key={p.kind}
            type="button"
            className={`room__tab${here === p.kind ? ' is-on' : ''}`}
            aria-current={here === p.kind ? 'page' : undefined}
            onClick={() => actions.setView({ kind: p.kind })}
          >
            {roomLabel(p.kind, p.label, simple)}
          </button>
        ))}
      </nav>
      <div className="room__page">{children}</div>
    </div>
  );
}
