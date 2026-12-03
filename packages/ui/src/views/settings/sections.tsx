import type { SettingsSection, SettingsTab } from '../../lib/settingsSections.js';
import { Gauge, Gear, Lock, Monitor, Notebook, People, PhoneIcon, Shield, UpdateIcon } from '../../components/Icon.js';

/*
 * Settings' list, in order. The names are Title Case, as a navigation list's
 * are, and the heading over each part is the same name. `hint` is what the
 * command palette shows beside it, and the words a search matches on --
 * which is why it names what moved in (Labs, Passwords, Phone Approvals).
 */
export interface SettingsEntry {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: (p: { size?: number }) => JSX.Element;
}

export const SETTINGS_SECTIONS: readonly SettingsEntry[] = [
  { id: 'general', label: 'General', hint: 'Account, workspace, appearance and early features', icon: Gear },
  { id: 'ai', label: 'AI & Usage', hint: 'Which AI account answers, and what it has used', icon: Gauge },
  { id: 'memory', label: 'Memory', hint: 'What your agents remember', icon: Notebook },
  { id: 'permissions', label: 'Permissions', hint: 'What agents ask about first, and what they may spend', icon: Shield },
  { id: 'vault', label: 'Vault', hint: 'Passwords, keys, cards and bank accounts', icon: Lock },
  { id: 'computer', label: 'Computer', hint: 'Where it runs, phone approvals and who can reach it', icon: Monitor },
  { id: 'devices', label: 'Devices', hint: 'The computers and phones logged in to your Lobstack account', icon: PhoneIcon },
  { id: 'sharing', label: 'Sharing', hint: 'Your team, and agents to and from a file', icon: People },
  { id: 'updates', label: 'Updates', hint: 'Version, updates and reporting a problem', icon: UpdateIcon },
];

export function sectionEntry(id: SettingsSection): SettingsEntry {
  return SETTINGS_SECTIONS.find((s) => s.id === id) ?? SETTINGS_SECTIONS[0]!;
}

/**
 * What the command palette lists under "Settings ›": the parts, and the
 * groups people look for by an older name.
 */
export const SETTINGS_PLACES: ReadonlyArray<{ key: string; tab: SettingsTab; label: string; hint: string }> = [
  ...SETTINGS_SECTIONS.map((s) => ({ key: s.id, tab: s.id as SettingsTab, label: s.label, hint: s.hint })),
  { key: 'early', tab: 'labs', label: 'Early features', hint: 'Labs: features that are off until you turn them on' },
  { key: 'phone', tab: 'phone', label: 'Phone Approvals', hint: 'Answer your agents from your phone' },
];
