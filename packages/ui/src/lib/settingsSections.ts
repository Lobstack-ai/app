/**
 * Settings' parts, and where every older link to Settings lands.
 *
 * Settings was a page with ten tabs, then a dialog with nine parts. Since the
 * app sweep (2026-12-13) the parts follow what a person has to trust: what
 * agents can do, what they know and what they cost, with General first and
 * Advanced and About last. Every link that was ever written -- a readiness
 * fix that opens "engine", the menu's About, a toast that says "see Settings ›
 * Logins", "Settings › Computer" -- still has to land on the thing it meant,
 * so the old ids are kept as names that map onto a part and, where the part
 * is long, a group inside it to scroll to.
 *
 * Pure, no React: the store reads it to open the dialog.
 */

/** The parts, in the order the dialog's list shows them. */
export type SettingsSection =
  | 'general'
  | 'permissions'
  | 'memory'
  | 'ai'
  | 'vault'
  | 'devices'
  | 'sharing'
  | 'advanced'
  | 'about';

/** Ids older builds and links used. Still accepted everywhere a part is. */
export type LegacySettingsTab =
  | 'engine'
  | 'logins'
  | 'runs'
  | 'phone'
  | 'labs'
  | 'computer'
  | 'updates'
  | 'data'
  | 'routing'
  | 'desktop';

export type SettingsTab = SettingsSection | LegacySettingsTab;

/** What is open: a part, and optionally a group in it to bring into view. */
export interface SettingsOpen {
  section: SettingsSection;
  /** The `id` of a group in that part (`sx-<anchor>`). */
  anchor?: string;
}

export const SETTINGS_SECTION_IDS: readonly SettingsSection[] = [
  'general',
  'permissions',
  'memory',
  'ai',
  'vault',
  'devices',
  'sharing',
  'advanced',
  'about',
];

const LEGACY: Record<LegacySettingsTab, SettingsOpen> = {
  engine: { section: 'ai' },
  logins: { section: 'vault' },
  /* "Where it runs": this computer or a server. */
  runs: { section: 'advanced', anchor: 'runs-on' },
  phone: { section: 'devices', anchor: 'phone' },
  labs: { section: 'advanced', anchor: 'early' },
  /* Computer was split up: phones to Devices, desktop control to what agents can do, the rest to Advanced. */
  computer: { section: 'devices' },
  desktop: { section: 'permissions', anchor: 'desktop' },
  updates: { section: 'about' },
  /* "Settings › Data": where the database, the logs and the vault's key are. */
  data: { section: 'advanced', anchor: 'data' },
  routing: { section: 'advanced', anchor: 'model-routing' },
};

/** Where a tab id -- new or old, or none -- opens Settings. */
export function settingsOpenFor(tab?: SettingsTab | null): SettingsOpen {
  if (!tab) return { section: 'general' };
  if ((SETTINGS_SECTION_IDS as readonly string[]).includes(tab)) return { section: tab as SettingsSection };
  return LEGACY[tab as LegacySettingsTab] ?? { section: 'general' };
}
