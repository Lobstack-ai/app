import type { Glyph } from '../../glyphs.js';

/** Every page of Settings: its name, its icon, where it sits, and what else it is found by. */

export type PageId =
  | 'home' | 'system' | 'about' | 'display' | 'sound' | 'power' | 'notifications' | 'backup' | 'apps' | 'conversations' | 'advanced' | 'problem' | 'setup'
  | 'bluetoothdevices' | 'bluetooth' | 'devices' | 'phone' | 'computer' | 'printers'
  | 'network'
  | 'personalization' | 'look' | 'voice' | 'desktop' | 'lock'
  | 'accounts' | 'team'
  | 'models' | 'spending' | 'time' | 'accessibility'
  | 'privacy' | 'permissions' | 'memory' | 'vault'
  | 'update';

export interface PageInfo {
  name: string;
  /** The line under it in its group. */
  sub?: string;
  i?: Glyph;
  d?: string;
  parent?: PageId;
  words?: string;
  /** Reached from Help or another page, not listed. */
  hidden?: boolean;
  /** Opens somewhere else. */
  out?: boolean;
}

export const EXT = 'M7 17L17 7M9 7h8v8';
export const PALETTE = 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4zM7.5 12.5h.01M10 8h.01M14.5 8h.01';
export const BODY = 'M12 4.5a1.5 1.5 0 1 1 0-.01M5 8.5l7 1.5 7-1.5M12 10v4.5M9 21l3-6.5 3 6.5';
export const BELL = 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0';
const HOUSE = 'M4 11l8-7 8 7v9h-5v-6H9v6H4z';
const CELL = 'M4 8h13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM21 11v2M6 11v2M9 11v2';
const PRINTER = 'M7 8V3h10v5M7 17H4V9.5A1.5 1.5 0 0 1 5.5 8h13A1.5 1.5 0 0 1 20 9.5V17h-3M7 14h10v7H7z';

export const PAGES: Record<PageId, PageInfo> = {
  home: { name: 'Home', d: HOUSE },
  system: { name: 'System', i: 'monitor' },
  about: { name: 'About', sub: 'Name, chip, memory, storage', i: 'info', parent: 'system', words: 'about this computer rename processor serial' },
  display: { name: 'Display', sub: 'Screens, size, brightness, night light', i: 'monitor', parent: 'system', words: 'scale zoom refresh rate arrange' },
  sound: { name: 'Sound', sub: 'Volume, output, input', i: 'speaker', parent: 'system', words: 'speakers microphone mute alerts' },
  power: { name: 'Power and Battery', sub: 'Battery, sleep, and what agents do on battery', d: CELL, parent: 'system', words: 'lid charging awake speed' },
  notifications: { name: 'Notifications', sub: 'How agents and apps get your attention', d: BELL, parent: 'system', words: 'approvals the brief badge do not disturb messages' },
  backup: { name: 'Backup', sub: 'Copies you can go back to', i: 'monitor', parent: 'system', words: 'restore recovery move your things' },
  apps: { name: 'Apps and Startup', sub: 'Which app opens what, and what opens when you log in', i: 'grid', parent: 'system', words: 'default apps' },
  conversations: { name: 'Conversations', sub: 'How long they are kept, and taking them with you', i: 'chat', parent: 'system', words: 'history export' },
  advanced: { name: 'Advanced', sub: 'Early features, model routing, and where your data lives', i: 'gear', parent: 'system', words: 'labs server where it runs data limits web search keys prices' },
  problem: { name: 'Try a Problem', i: 'monitor', parent: 'system', hidden: true },
  setup: { name: 'Setup', i: 'monitor', parent: 'system', hidden: true },
  bluetoothdevices: { name: 'Bluetooth and Devices', i: 'bt' },
  bluetooth: { name: 'Bluetooth', sub: 'Headphones, keyboards, mice', i: 'bt', parent: 'bluetoothdevices', words: 'mouse pair' },
  devices: { name: 'Devices', sub: 'Your phone, the Lobstack Computer, pairing', i: 'phone2', parent: 'bluetoothdevices', words: 'phone telegram approve pair server' },
  phone: { name: 'Add a Phone', i: 'phone2', parent: 'devices', hidden: true },
  computer: { name: 'Add a Lobstack Computer', i: 'box', parent: 'devices', hidden: true },
  printers: { name: 'Printers and Scanners', sub: 'Add one, see what’s printing, scan a page', d: PRINTER, parent: 'bluetoothdevices', words: 'print' },
  network: { name: 'Network and Internet', i: 'wifi', words: 'wi-fi vpn firewall airplane ethernet offline' },
  personalization: { name: 'Personalization', d: PALETTE },
  look: { name: 'Theme and Wallpaper', sub: 'Light or dark, colors, your own picture', d: PALETTE, parent: 'personalization', words: 'accent agent cursors' },
  voice: { name: 'Lobstack’s Voice', sub: 'Who reads things to you, and how fast', i: 'vol', parent: 'personalization', words: 'speech speak read aloud listen talk sound agents voices accent speed' },
  desktop: { name: 'Desktop and Dock', sub: 'Widgets, icons, and what stays in the dock', i: 'monitor', parent: 'personalization', words: 'widgets' },
  lock: { name: 'Lock Screen and Screen Saver', sub: 'What shows when you step away', d: PALETTE, parent: 'personalization', words: 'idle' },
  accounts: { name: 'Accounts', i: 'user', words: 'log in log out pin people recovery words face' },
  team: { name: 'Team', i: 'people', parent: 'accounts', words: 'company name logo sharing invite rules bill to' },
  models: { name: 'Models and Plans', i: 'chip', words: 'claude chatgpt copilot key local' },
  spending: { name: 'Spending', i: 'coin', words: 'money limits budget cost' },
  time: { name: 'Time and Language', i: 'globe', words: 'region clock calendar week' },
  accessibility: { name: 'Accessibility', d: BODY, words: 'vision hearing motor text size magnifier contrast captions motion read aloud pointer' },
  privacy: { name: 'Privacy and Security', i: 'lock', words: 'privacy report agent activity console clipboard export delete lost' },
  permissions: { name: 'What Agents Can Do', sub: 'What asks you first, folders, and using this computer', i: 'shield', parent: 'privacy', words: 'what agents can touch permissions rules automations' },
  memory: { name: 'What Agents Remember', sub: 'About you, your business and each agent', i: 'mem', parent: 'privacy', words: 'memory knowledge notes' },
  vault: { name: 'Passwords and Cards', sub: 'Agents use them without seeing them', i: 'key', parent: 'privacy', words: 'vault logins keys' },
  update: { name: 'LobstackOS Update', i: 'dl', words: 'version report a problem licences' },
};

/** The sidebar. Null is a gap. */
export const SIDE: ReadonlyArray<PageId | null> = ['home', 'system', 'bluetoothdevices', 'network', 'personalization', 'accounts', null, 'models', 'spending', null, 'time', 'accessibility', 'privacy', 'update'];

const under = (parent: PageId): PageId[] => (Object.keys(PAGES) as PageId[]).filter((id) => PAGES[id].parent === parent && !PAGES[id].hidden);
export const GROUPS: Partial<Record<PageId, PageId[]>> = { system: under('system'), bluetoothdevices: under('bluetoothdevices'), personalization: under('personalization') };

export function topOf(id: PageId): PageId {
  const { parent } = PAGES[id];
  return parent ? topOf(parent) : id;
}
