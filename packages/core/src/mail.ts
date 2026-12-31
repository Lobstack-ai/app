/**
 * The person's own email, for the Mail app. Owner only: see
 * server/src/rpcMail.ts. Nothing here is a tool an agent has.
 *
 * Mail stays on the mail server. The daemon keeps the account's name and
 * servers in a file and the password in the vault; messages are read when
 * asked for and never written to disk here, except an attachment the person
 * saves.
 */

export type MailKind = 'gmail' | 'icloud' | 'yahoo' | 'fastmail' | 'privateemail' | 'other';

export interface MailServer {
  host: string;
  port: number;
  /**
   * `tls` from the first byte; `starttls` upgraded before the password is
   * sent, or not used at all; `none` only to this computer itself.
   */
  security: 'tls' | 'starttls' | 'none';
}

export interface MailPreset {
  name: string;
  domains: readonly string[];
  imap: MailServer;
  smtp: MailServer;
  /** What to type in the password box, and where it comes from. */
  password: string;
  /** Where the person makes one. */
  help: string;
}

const tls = (host: string, port: number): MailServer => ({ host, port, security: 'tls' });

export const MAIL_PRESETS: Record<Exclude<MailKind, 'other'>, MailPreset> = {
  gmail: {
    name: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imap: tls('imap.gmail.com', 993),
    smtp: tls('smtp.gmail.com', 465),
    password: 'Google needs an app password here, not your usual one. It needs 2-Step Verification to be on',
    help: 'https://myaccount.google.com/apppasswords',
  },
  icloud: {
    name: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: tls('imap.mail.me.com', 993),
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    password: 'Apple needs an app-specific password here, not your usual one',
    help: 'https://account.apple.com/account/manage',
  },
  yahoo: {
    name: 'Yahoo',
    domains: ['yahoo.com', 'ymail.com', 'rocketmail.com', 'yahoo.co.uk', 'yahoo.ca', 'yahoo.fr', 'yahoo.de', 'yahoo.in'],
    imap: tls('imap.mail.yahoo.com', 993),
    smtp: tls('smtp.mail.yahoo.com', 465),
    password: 'Yahoo needs an app password here, not your usual one',
    help: 'https://login.yahoo.com/account/security',
  },
  fastmail: {
    name: 'Fastmail',
    domains: ['fastmail.com', 'fastmail.fm'],
    imap: tls('imap.fastmail.com', 993),
    smtp: tls('smtp.fastmail.com', 465),
    password: 'Fastmail needs an app password here, not your usual one',
    help: 'https://app.fastmail.com/settings/security/apps',
  },
  /* Its addresses are on people's own domains, so nobody's address says so. Servers and passwords: namecheap.com/support, articles 1179 and 10816, read 2026-12-31. */
  privateemail: {
    name: 'Namecheap Private Email',
    domains: ['privateemail.com'],
    imap: tls('mail.privateemail.com', 993),
    smtp: tls('mail.privateemail.com', 465),
    password: 'Private Email keeps two passwords: one for its website, and an App Password for every other app. Make one in its Settings, under Connect Third-Party Apps, and check that IMAP and SMTP are on there',
    help: 'https://www.namecheap.com/support/knowledgebase/article.aspx/10816/2178/how-to-use-app-passwords-for-private-email/',
  },
};

/** Microsoft's own mail turned passwords off for other apps. Saying so beats a refusal nobody can read. */
const MICROSOFT = new Set(['outlook', 'hotmail', 'live', 'msn', 'passport']);
export const MICROSOFT_MAIL = 'Microsoft doesn’t let other apps read Outlook mail with a password any more, so Outlook, Hotmail and Live addresses can’t be added here yet';

export function isMicrosoftMail(addressOrHost: string): boolean {
  const parts = addressOrHost.slice(addressOrHost.lastIndexOf('@') + 1).trim().toLowerCase().split('.');
  if (parts.slice(-2).join('.') === 'office365.com') return true;
  // outlook.com, smtp.live.com and hotmail.co.uk, and not a company with a part of its site called live.
  const country = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3;
  return MICROSOFT.has(parts.at(country ? -3 : -2) ?? '');
}

/** Which preset an address belongs to. A company's own domain is `other`: the person says who runs it. */
export function mailKindOf(address: string): MailKind {
  const domain = address.slice(address.lastIndexOf('@') + 1).trim().toLowerCase();
  for (const [kind, preset] of Object.entries(MAIL_PRESETS)) if (preset.domains.includes(domain)) return kind as MailKind;
  return 'other';
}

/** The provider a mail server belongs to, when it is one of these. */
export function mailKindOfHost(host: string): MailKind {
  const at = host.trim().toLowerCase();
  for (const [kind, preset] of Object.entries(MAIL_PRESETS)) if (at === preset.imap.host || at === preset.smtp.host || preset.domains.some((d) => at.endsWith(`.${d}`))) return kind as MailKind;
  return 'other';
}

export interface MailAccount {
  id: string;
  kind: MailKind;
  /** The person's name, as others see it on what they send. */
  name: string;
  address: string;
  /** `password`: the server stopped taking it, and nothing is tried again until there is a new one. */
  state: 'on' | 'offline' | 'password';
  message: string | null;
}

export interface MailAccountInput {
  kind: MailKind;
  name: string;
  address: string;
  /** Goes to the vault. Never comes back. */
  password: string;
  /** Only for `other`: the login, when it isn't the address. */
  username?: string;
  imap?: MailServer;
  smtp?: MailServer;
}

export interface MailAddress {
  name: string;
  address: string;
}

/** The mailboxes every account has, whatever its server calls them. */
export type MailBoxId = 'inbox' | 'flagged' | 'drafts' | 'sent' | 'archive' | 'trash';

export interface MailFolders {
  unread: number;
  flagged: number;
  drafts: number;
  /** The person's own folders, by their path on the server. */
  others: Array<{ path: string; name: string }>;
}

/** One conversation in a list, as its newest message. */
export interface MailRow {
  /** Its newest message here. */
  id: string;
  /** What its messages share. The same on every page of a list. */
  thread: string;
  /** Every message of it on this page. */
  ids: string[];
  from: MailAddress;
  to: MailAddress[];
  subject: string;
  preview: string;
  at: string;
  unread: boolean;
  flagged: boolean;
  attachments: boolean;
  /** An agent has something to do with it. */
  mark?: MailMark;
  /** Written while there was no internet: it goes by itself when there is. */
  waits?: boolean;
}

export interface MailPage {
  rows: MailRow[];
  /** Send it back as `before` for older ones. Null: that is all of it. */
  next: string | null;
}

export interface MailAttachment {
  /** Where it is in the message. */
  part: string;
  name: string;
  type: string;
  size: number;
}

export interface MailMessage {
  id: string;
  /** The person wrote it. */
  mine: boolean;
  draft: boolean;
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: MailAddress[];
  subject: string;
  at: string;
  text: string;
  /** Cleaned of anything that runs or loads, for a sealed frame. Null when the plain words say it all. */
  html: string | null;
  /** It has pictures on the internet that were left out. Loading one tells its sender it was opened. */
  blocked: boolean;
  attachments: MailAttachment[];
}

export interface MailThread {
  subject: string;
  /** Oldest first. */
  messages: MailMessage[];
}

export interface MailFile {
  name: string;
  type: string;
  base64: string;
}

export interface MailOutgoing {
  /** As typed: "Priya Nair <priya@acme.example>, tom@acme.example". */
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  /** The message this answers, so it lands in the same conversation. */
  answers?: string;
  files?: MailFile[];
  /** Attachments of a message already on the server: a forward's, or a draft's own. */
  carry?: Array<{ id: string; part: string }>;
  /** Files on this computer, by path. */
  local?: string[];
  /** The saved draft this replaces, or was sent from. */
  draftId?: string;
}

/** All of an email's new files together. Most servers refuse more than this once it is encoded. */
export const MAIL_FILES_MAX = 18 * 1024 * 1024;

/* ---------------- rules: which emails go to which agent ---------------- */

export const MAIL_RULE_WHEN = {
  invoice: 'Has an invoice attached',
  question: 'Asks a question',
  deal: 'From someone in a deal',
  new: 'From someone new',
  date: 'Has a date or a meeting',
  news: 'Is a newsletter',
} as const;
export type MailRuleWhen = keyof typeof MAIL_RULE_WHEN;

/** What a rule is called until the person names it otherwise. */
export const MAIL_RULE_NAMES: Record<MailRuleWhen, string> = {
  invoice: 'Invoices',
  question: 'Questions',
  deal: 'Deals',
  new: 'New people',
  date: 'Dates and meetings',
  news: 'Newsletters',
};

export interface MailRule {
  id: string;
  name: string;
  when: MailRuleWhen;
  botId: string;
  /** Kept for when the agent is in another workspace, or gone. */
  botName: string;
  then: 'stay' | 'archive';
  on: boolean;
}

export interface MailRuleInput {
  /** Absent for a new one. */
  id?: string;
  when: MailRuleWhen;
  botId: string;
  then: 'stay' | 'archive';
  on?: boolean;
}

export interface MailRules {
  rules: MailRule[];
  /** How many emails here fit each, by its id. */
  counts: Record<string, number>;
}

/** What an agent did with a conversation a rule gave it. */
export interface MailMark {
  botId: string;
  botName: string;
  /** `with`: it is reading it. `asks`: its answer waits for a yes. `sent`: the person said yes to its answer. */
  state: 'with' | 'handled' | 'asks' | 'sent';
  approvalId: string | null;
  /** What the email wants, in the agent's one sentence. */
  sum: string | null;
  /** How many emails it read to write its answer. */
  read: number;
  threadId: string | null;
}
