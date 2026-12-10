import { useEffect, type ReactNode } from 'react';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { rememberSectionPage, roomLabel, type Section } from '../lib/sections.js';
import { panelShows, useRail } from '../lib/railState.js';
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
export function SectionTabs({ section, children }: { section: Section; children: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const here = state.view.kind === 'run' ? 'runs' : state.view.kind;
  // The side panel already lists this room's pages while it shows them (dual-side-nav.md).
  const listed = panelShows(useRail(), section.id);

  useEffect(() => {
    rememberSectionPage(state.view.kind);
  }, [state.view.kind]);

  return (
    // Every page in a room is on the wide shell (A-12), so the tabs line up
    // with whichever one is open.
    <div className="room">
      {listed ? null : (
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
      )}
      <div className="room__page">{children}</div>
    </div>
  );
}
