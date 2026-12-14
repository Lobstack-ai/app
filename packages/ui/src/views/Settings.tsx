import type { SettingsSection } from '../lib/settingsSections.js';
import { SettingsHost } from './settings/SettingsDialog.js';
import { GeneralSection } from './settings/General.js';
import { RuntimeSection } from './settings/Runtime.js';
import { MemorySection } from './settings/MemorySection.js';
import { DevicesSection } from './settings/Devices.js';
import { AboutSection } from './settings/Updates.js';
import { AdvancedSection as AdvancedPart } from './settings/Advanced.js';
import { PermissionsTab } from './Permissions.js';
import { VaultTab } from './Credentials.js';
import { SharingTab } from './Sharing.js';
import './views.css';

/*
 * SETTINGS.
 *
 * A dialog over the app (views/settings/SettingsDialog.tsx): a short list of
 * parts on the left, each part a few labelled cards of one-line rows. The
 * parts follow what a person has to trust (app sweep, 2026-12-13):
 *
 *   General              account, workspace name, theme, notifications, conversations
 *   Permissions          what agents can do: what always asks, folders, desktop control, each agent's cap
 *   Memory               what agents know: about you, your business, each agent, preferences
 *   Runtime              what runs your agents and who bills it (usage and the plan are in Spend)
 *   Vault                logins, keys, cards and bank accounts, one list
 *   Devices              computers and phones on your account, phone approvals
 *   Sharing              your team, people on a shared server, agents to and from a file
 *   Advanced             early features, documents, model routing, search keys,
 *                        where it runs, where the data lives, prices
 *   About                version, updates, reporting a problem
 *
 * Every older tab id still opens the right part (lib/settingsSections.ts).
 */

export { SETTINGS_SECTIONS, SETTINGS_PLACES } from './settings/sections.js';
export { UnsignedNotice } from './settings/Updates.js';
export { PeopleSection, vaultKeyCopy } from './settings/Computer.js';
export { AdvancedRow as AdvancedSection } from './settings/General.js';

export function SettingsSectionView({ section }: { section: SettingsSection }): JSX.Element {
  switch (section) {
    case 'runtime':
      return <RuntimeSection />;
    case 'memory':
      return <MemorySection />;
    case 'permissions':
      return <PermissionsTab />;
    case 'vault':
      return <VaultTab />;
    case 'devices':
      return <DevicesSection />;
    case 'sharing':
      return <SharingTab />;
    case 'advanced':
      return <AdvancedPart />;
    case 'about':
      return <AboutSection />;
    case 'general':
    default:
      return <GeneralSection />;
  }
}

/** Mounted once at the app's root; renders only while Settings is open. */
export function SettingsWindow(): JSX.Element | null {
  return <SettingsHost render={(section) => <SettingsSectionView key={section} section={section} />} />;
}
