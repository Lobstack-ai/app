import type { SettingsSection } from '../lib/settingsSections.js';
import { SettingsHost } from './settings/SettingsDialog.js';
import { GeneralSection } from './settings/General.js';
import { AiUsageSection } from './settings/AiUsage.js';
import { MemorySection } from './settings/MemorySection.js';
import { ComputerSection } from './settings/Computer.js';
import { DevicesSection } from './settings/Devices.js';
import { UpdatesSection } from './settings/Updates.js';
import { PermissionsTab } from './Permissions.js';
import { VaultTab } from './Credentials.js';
import { SharingTab } from './Sharing.js';
import './views.css';

/*
 * SETTINGS.
 *
 * A dialog over the app since 2026-10-27 (views/settings/SettingsDialog.tsx),
 * in Grok's shape: nine parts, each a few labelled cards of one-line rows.
 *
 *   General       account, workspace, appearance, conversations, early features
 *   AI & Usage    which AI account answers, the usage meter, the plan
 *   Memory        what agents remember, taste, shared knowledge
 *   Permissions   what always asks, what goes ahead, each agent's cap
 *   Vault         logins, keys, cards and bank accounts, one list
 *   Computer      where it runs, desktop control, phone approvals, data
 *   Devices       the computers and phones on your Lobstack account
 *   Sharing       your team, and agents to and from a file
 *   Updates       version, updates, reporting a problem
 *
 * Every older tab id still opens the right part (lib/settingsSections.ts).
 */

export { SETTINGS_SECTIONS, SETTINGS_PLACES } from './settings/sections.js';
export { UnsignedNotice } from './settings/Updates.js';
export { PeopleSection, vaultKeyCopy } from './settings/Computer.js';
export { AdvancedRow as AdvancedSection } from './settings/General.js';

export function SettingsSectionView({ section }: { section: SettingsSection }): JSX.Element {
  switch (section) {
    case 'ai':
      return <AiUsageSection />;
    case 'memory':
      return <MemorySection />;
    case 'permissions':
      return <PermissionsTab />;
    case 'vault':
      return <VaultTab />;
    case 'computer':
      return <ComputerSection />;
    case 'devices':
      return <DevicesSection />;
    case 'sharing':
      return <SharingTab />;
    case 'updates':
      return <UpdatesSection />;
    case 'general':
    default:
      return <GeneralSection />;
  }
}

/** Mounted once at the app's root; renders only while Settings is open. */
export function SettingsWindow(): JSX.Element | null {
  return <SettingsHost render={(section) => <SettingsSectionView key={section} section={section} />} />;
}
