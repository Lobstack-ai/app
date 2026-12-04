/**
 * Settings' parts, and where every older link to Settings lands.
 *
 * Settings was a page with ten tabs; it is a dialog with eight parts now
 * (views/settings), nine since Devices (Phase 0, accounts and devices). Every link that was ever written -- a readiness fix that
 * opens "engine", the menu's About that opens "about", a toast that says "see
 * Settings › Logins" -- still has to land on the thing it meant, so the old
 * ids are kept as names that map onto a part and, where the part is long, a
 * group inside it to scroll to.
 *
 * Pure, no React: the store reads it to open the dialog.
 */

/** The parts, in the order the dialog's list shows them. */
export type SettingsSection = 'general' | 'ai' | 'memory' | 'permissions' | 'vault' | 'computer' | 'devices' | 'sharing' | 'updates';

/** The ids the ten-tab page used. Still accepted everywhere a part is. */
export type LegacySettingsTab = 'engine' | 'logins' | 'runs' | 'phone' | 'labs' | 'about';

export type SettingsTab = SettingsSection | LegacySettingsTab;

/** What is open: a part, and optionally a group in it to bring into view. */
export interface SettingsOpen {
  section: SettingsSection;
  /** The `id` of a group in that part (`sx-<anchor>`). */
  anchor?: string;
}

export const SETTINGS_SECTION_IDS: readonly SettingsSection[] = [
  'general',
  'ai',
  'memory',
  'permissions',
  'vault',
  'computer',
  'devices',
  'sharing',
  'updates',
];

const LEGACY: Record<LegacySettingsTab, SettingsOpen> = {
  engine: { section: 'ai' },
  logins: { section: 'vault' },
  runs: { section: 'computer' },
  phone: { section: 'computer', anchor: 'devices' },
  labs: { section: 'general', anchor: 'early' },
  about: { section: 'updates' },
};

/** Where a tab id -- new or old, or none -- opens Settings. */
export function settingsOpenFor(tab?: SettingsTab | null): SettingsOpen {
  if (!tab) return { section: 'general' };
  if ((SETTINGS_SECTION_IDS as readonly string[]).includes(tab)) return { section: tab as SettingsSection };
  return LEGACY[tab as LegacySettingsTab] ?? { section: 'general' };
}
