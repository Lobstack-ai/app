import type { SettingsSection, SettingsTab } from '../../lib/settingsSections.js';
import { Gear, Lock, Notebook, People, PhoneIcon, Shield, Spark, UpdateIcon, Wrench } from '../../components/Icon.js';

/*
 * Settings' list, in order. Sentence case, like every other label in the app,
 * and the heading over each part is the same words.
 *
 * Organised around what a person has to trust (app sweep, 2026-12-13):
 * Permissions, Memory and Runtime -- what agents can do, what they know and
 * what runs them -- come straight after General; the keys they use without
 * seeing them, your devices and your team next; Advanced and About last. One
 * word each (2026-12-13): the hint carries the sentence. Usage and the plan
 * are in Spend, with the rest of what agents cost. `hint` is what the command
 * palette shows beside a part, and the words a search matches on -- which is
 * why it says what each part was called before.
 */
export interface SettingsEntry {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: (p: { size?: number }) => JSX.Element;
}

export const SETTINGS_SECTIONS: readonly SettingsEntry[] = [
  { id: 'general', label: 'General', hint: 'Your account, this workspace, theme and notifications', icon: Gear },
  {
    id: 'permissions',
    label: 'Permissions',
    hint: 'What agents can do: what always asks first, folders, desktop control',
    icon: Shield,
  },
  { id: 'memory', label: 'Memory', hint: 'What agents know: about you, your business and each agent', icon: Notebook },
  { id: 'runtime', label: 'Runtime', hint: 'What runs your agents: Lobstack, your own key or another agent program', icon: Spark },
  { id: 'vault', label: 'Vault', hint: 'Passwords, keys, cards and bank accounts agents use without seeing', icon: Lock },
  { id: 'devices', label: 'Devices', hint: 'Your computers and phones, and phone approvals', icon: PhoneIcon },
  { id: 'sharing', label: 'Sharing', hint: 'Your team, and agents to and from a file', icon: People },
  {
    id: 'advanced',
    label: 'Advanced',
    hint: 'Model routing, early features, where it runs and where your data lives',
    icon: Wrench,
  },
  { id: 'about', label: 'About', hint: 'Version, updates and reporting a problem', icon: UpdateIcon },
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
  { key: 'phone', tab: 'phone', label: 'Phone approvals', hint: 'Answer your agents from your phone' },
  { key: 'data', tab: 'data', label: 'Data', hint: 'Where your data and logs live, and the key that locks saved secrets' },
  { key: 'routing', tab: 'routing', label: 'Model routing', hint: 'Which model companies and models agents may use' },
];
