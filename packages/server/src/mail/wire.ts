/**
 * The two connections a mail account needs: IMAP to read, SMTP to send.
 *
 * A password only ever travels encrypted. A server that offers no encryption
 * is refused, unless it is this computer itself (a mail bridge, a test).
 */

import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import { ErrorCodes, ProtocolError, type MailServer } from '@harness/core';

export interface MailLogin {
  user: string;
  password: string;
}

/** The part of ImapFlow the service uses. Tests bring their own. */
export type ImapClient = Pick<
  ImapFlow,
  | 'connect' | 'logout' | 'close' | 'list' | 'status' | 'search' | 'fetchAll' | 'fetchOne' | 'download' | 'append' | 'mailboxCreate' | 'mailboxOpen'
  | 'messageFlagsAdd' | 'messageFlagsRemove' | 'messageMove' | 'messageDelete' | 'getMailboxLock' | 'noop' | 'on' | 'usable' | 'mailbox'
>;

export interface MailWire {
  imap(server: MailServer, login: MailLogin, opts?: { watch?: boolean }): ImapClient;
  /** Log in to the sending server and leave. */
  smtpCheck(server: MailServer, login: MailLogin): Promise<void>;
  smtpSend(server: MailServer, login: MailLogin, envelope: { from: string; to: string[] }, raw: Buffer): Promise<void>;
}

const HERE = /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\])$/i;

export function checkedServer(server: MailServer | undefined, what: string): MailServer {
  const host = typeof server?.host === 'string' ? server.host.trim() : '';
  const port = Number(server?.port);
  if (!/^[a-z0-9.:[\]-]{1,253}$/i.test(host)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Type the ${what} server’s name, like mail.example.com`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `The ${what} server’s port is a number, like ${what === 'incoming' ? 993 : 465}`);
  const security = server?.security === 'none' || server?.security === 'starttls' ? server.security : 'tls';
  if (security === 'none' && !HERE.test(host)) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That would send your password without encryption, so it isn’t allowed. Use SSL/TLS or STARTTLS');
  }
  return { host, port, security };
}

const CONNECT_MS = 20_000;

export const realWire: MailWire = {
  imap(server, login, opts = {}) {
    const options: ImapFlowOptions = {
      host: server.host,
      port: server.port,
      secure: server.security === 'tls',
      // STARTTLS or nothing: never quietly the password in the clear.
      ...(server.security === 'starttls' ? { doSTARTTLS: true } : server.security === 'none' ? { doSTARTTLS: false } : {}),
      auth: { user: login.user, pass: login.password },
      logger: false,
      clientInfo: { name: 'LobstackOS' },
      connectionTimeout: CONNECT_MS,
      greetingTimeout: CONNECT_MS,
      // A watching connection is quiet for minutes at a time on purpose.
      ...(opts.watch ? { maxIdleTime: 9 * 60_000 } : { disableAutoIdle: true }),
    } as ImapFlowOptions;
    return new ImapFlow(options);
  },
  async smtpCheck(server, login) {
    const t = transport(server, login);
    try {
      await t.verify();
    } finally {
      t.close();
    }
  },
  async smtpSend(server, login, envelope, raw) {
    const t = transport(server, login);
    try {
      await t.sendMail({ envelope, raw });
    } finally {
      t.close();
    }
  },
};

function transport(server: MailServer, login: MailLogin): ReturnType<typeof nodemailer.createTransport> {
  return nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.security === 'tls',
    requireTLS: server.security === 'starttls',
    ignoreTLS: server.security === 'none',
    auth: { user: login.user, pass: login.password },
    logger: false,
    connectionTimeout: CONNECT_MS,
    greetingTimeout: CONNECT_MS,
    socketTimeout: 120_000,
    // What is attached is bytes already in hand. Never a path or an address.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

/**
 * The message as it will travel, and who it goes to. People in Bcc are only
 * ever told to the server: a finished message that names them would tell
 * everybody else.
 */
export async function composed(mail: SendMailOptions, bcc: ReadonlyArray<{ address: string }> = []): Promise<{ raw: Buffer; to: string[]; messageId: string }> {
  const made = await nodemailer
    .createTransport({ streamTransport: true, buffer: true, newline: 'windows', disableFileAccess: true, disableUrlAccess: true })
    .sendMail({ ...mail, bcc: undefined });
  return { raw: made.message as Buffer, to: [...new Set([...((made.envelope.to as string[]) ?? []), ...bcc.map((b) => b.address)])], messageId: made.messageId };
}

export const isRefusedLogin = (err: unknown): boolean => {
  const e = err as { authenticationFailed?: boolean; code?: string; responseCode?: number } | null;
  return e?.authenticationFailed === true || e?.code === 'EAUTH' || e?.responseCode === 535;
};

/** The server was never reached, so nothing can have gone through. A send that broke halfway is not this. */
export const neverReached = (err: unknown): boolean => {
  const e = err as { code?: string; command?: string } | null;
  const code = e?.code ?? '';
  return /^(ENOTFOUND|EAI_AGAIN|EDNS|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ENETDOWN)$/.test(code) || (e?.command === 'CONN' && /^(ETIMEDOUT|ECONNECTION|ESOCKET|ECONNRESET)$/.test(code));
};

/** What went wrong, in words, with nothing a server said repeated. */
export function mailTrouble(err: unknown, server: MailServer, side: 'incoming' | 'outgoing'): string {
  const e = err as { code?: string; message?: string; tlsFailed?: boolean; responseCode?: number } | null;
  const code = e?.code ?? '';
  const where = `${server.host} (port ${server.port})`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EDNS') return `There is no server called ${server.host}, or this computer is offline`;
  if (code === 'ECONNREFUSED') return `${where} isn’t answering. Check the port`;
  if (/CERT|SELF_SIGNED|UNABLE_TO/.test(code) || /certificate/i.test(e?.message ?? '')) return `${server.host} can’t prove it is who it says it is, so nothing was sent to it`;
  if (code === 'ETLS' || e?.tlsFailed || /wrong version number|STARTTLS/i.test(e?.message ?? '')) return `${where} doesn’t offer the kind of encryption chosen. Try the other one`;
  if (/TIMEOUT|ETIMEDOUT|ESOCKET|ECONNECTION|EConnectionClosed|NoConnection|ECONNRESET|EPIPE|EHOSTUNREACH|ENETUNREACH/i.test(code)) return `${where} didn’t answer in time`;
  return `The ${side} mail server couldn’t do that`;
}
