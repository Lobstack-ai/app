import type { View } from '../state/store.js';

/**
 * The rail's two rooms that used to be tab bars over several pages.
 *
 * Automations was Schedules and Events; Activity was Runs, Background tasks,
 * Spend, Performance and Tables. The same schedules showed in four places and
 * the same costs in three, so each room is one page now (2026-12 sweep):
 * Automations is one list with a When column, and Spend is the month, each
 * agent against its budget, and every run. Tables moved to Library and
 * Background tasks wait in Approvals.
 *
 * The old pages' view kinds still land (`landingFor` in state/store.ts), and
 * so do the old native menu ids: `go.section.activity` opens Spend.
 */

export type SectionId = 'automations' | 'spend';

export interface Section {
  id: SectionId;
  label: string;
  /** Under the name in the menu's Go list and the rail's tooltip. */
  holds: string;
}

export const SECTIONS: readonly Section[] = [
  { id: 'automations', label: 'Automations', holds: 'Schedules and events' },
  { id: 'spend', label: 'Spend', holds: 'What your agents did and what it cost' },
];

/** Where a room opens. Takes the old id too: an older native menu still sends `activity`. */
export function sectionEntry(id: string): View {
  return id === 'automations' ? { kind: 'routines' } : { kind: 'spend' };
}
