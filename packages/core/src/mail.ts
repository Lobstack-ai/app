/**
 * The person's own email, for the Mail app. Owner only: see
 * server/src/rpcMail.ts. Nothing here is a tool an agent has.
 *
 * Mail stays on the mail server. The daemon keeps the account's name and
 * servers in a file and the password in the vault; messages are read when
 * asked for and never written to disk here, except an attachment the person
 * saves.
 */

export type MailKind = 'gmail' | 'icloud' | 'yahoo' | 'fastmail' | 'other';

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
  /** The saved draft this replaces, or was sent from. */
  draftId?: string;
}

/** All of an email's new files together. Most servers refuse more than this once it is encoded. */
export const MAIL_FILES_MAX = 18 * 1024 * 1024;
