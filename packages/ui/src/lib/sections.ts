import type { View } from '../state/store.js';

/**
 * The three rooms behind the rail's footer.
 *
 * The rail used to end in "More", a fold of eight rows (Routines, Triggers,
 * Connectors, Tables, Skills, Runs, Spend, Settings). Open, it grew over the
 * lists above it: at 820px tall the channel rows were pushed out of view, and
 * the bots and channels are what the rail is for. Brandon, 2026-10-01: "I feel
 * like there is a lot going on in the menu."
 *
 * So the eight are three rooms and Settings, grouped by the question a person
 * is asking when they go there:
 *
 *   Automations  -- what makes a bot start on its own (a clock, an event)
 *   Tools        -- what a bot is given to work with (services, methods)
 *   Activity     -- what has happened, and what it cost (runs, money, data)
 *
 * Every page is unchanged and keeps its own view kind, so links, the command
 * palette, breadcrumbs and anything a bot opens by name still work. A room is a
 * tab bar over the pages it holds, not a new page.
 */

export type SectionId = 'automations' | 'tools' | 'activity';

export type SectionPageKind = 'routines' | 'triggers' | 'connectors' | 'skills' | 'runs' | 'jobs' | 'spend' | 'performance' | 'tables';

export interface SectionPage {
  kind: SectionPageKind;
  label: string;
}

export interface Section {
  id: SectionId;
  label: string;
  /** Under the name in a tooltip, and in the menu's Go list. */
  holds: string;
  pages: SectionPage[];
}

export const SECTIONS: readonly Section[] = [
  {
    id: 'automations',
    label: 'Automations',
    holds: 'Routines and triggers',
    pages: [
      { kind: 'routines', label: 'Routines' },
      { kind: 'triggers', label: 'Triggers' },
    ],
  },
  {
    id: 'tools',
    label: 'Tools',
    holds: 'Connectors and skills',
    pages: [
      { kind: 'connectors', label: 'Connectors' },
      { kind: 'skills', label: 'Skills' },
    ],
  },
  {
    id: 'activity',
    label: 'Activity',
    holds: 'Runs, jobs, spend, performance and tables',
    pages: [
      { kind: 'runs', label: 'Runs' },
      { kind: 'jobs', label: 'Jobs' },
      { kind: 'spend', label: 'Spend' },
      { kind: 'performance', label: 'Performance' },
      { kind: 'tables', label: 'Tables' },
    ],
  },
];

/**
 * Simple mode's words for the same rooms (lib/uiMode.ts): connectors are
 * "Apps", the thing a person connects. Only the label changes; the page, its
 * view kind and every link to it stay what they are.
 */
const SIMPLE_LABEL: Partial<Record<SectionId | SectionPageKind, string>> = {
  tools: 'Apps',
  connectors: 'Apps',
};

export function roomLabel(id: SectionId | SectionPageKind, label: string, simple: boolean): string {
  return simple ? (SIMPLE_LABEL[id] ?? label) : label;
}

/** The room a view belongs to. One run is still Runs, so it is Activity. */
export function sectionOf(kind: View['kind']): Section | null {
  const look = kind === 'run' ? 'runs' : kind;
  return SECTIONS.find((s) => s.pages.some((p) => p.kind === look)) ?? null;
}

export function sectionById(id: SectionId): Section {
  const found = SECTIONS.find((s) => s.id === id);
  if (!found) throw new Error(`no section ${id}`);
  return found;
}

const LAST_KEY = (id: SectionId): string => `harness.section.${id}`;

/**
 * Where a room opens: the tab you were last on in it, or its first.
 *
 * Remembered per device. A room that always reopened on its first tab would
 * make Spend two clicks away for the person who only ever looks at Spend.
 */
export function sectionEntry(id: SectionId): View {
  const section = sectionById(id);
  let kind: SectionPageKind = section.pages[0]!.kind;
  try {
    const saved = globalThis.localStorage?.getItem(LAST_KEY(id));
    if (saved && section.pages.some((p) => p.kind === saved)) kind = saved as SectionPageKind;
  } catch {
    /* private mode: the first tab */
  }
  return { kind } as View;
}

export function rememberSectionPage(kind: View['kind']): void {
  const section = sectionOf(kind);
  if (!section) return;
  const look = kind === 'run' ? 'runs' : kind;
  try {
    globalThis.localStorage?.setItem(LAST_KEY(section.id), look);
  } catch {
    /* nothing to do */
  }
}
