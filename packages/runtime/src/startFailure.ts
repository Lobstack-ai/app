/**
 * Why a stdio connector did not start, in a sentence a person can act on.
 *
 * "MCP error -32000: Connection closed" is true and useless: it says the
 * process ended before the handshake, which is every failure there is. What it
 * printed on the way out says which one -- a download npm could not make, a
 * program security software stopped, a package that is gone -- and that is
 * what this reads (#167). The raw lines are kept beside the sentence, for the
 * "Show details" under it and for a report.
 *
 * Pure, so every rule is a test.
 */

import type { StartLog } from './mcp.js';

export interface StartFailure {
  /** One or two sentences, the person's words. */
  summary: string;
  /** What actually happened, for "Show details" and a report. Empty when there is nothing more. */
  detail: string;
}

export const DOWNLOAD_BLOCKED =
  'Lobstack couldn’t download this connector. Check that npmjs.org is reachable — a VPN, firewall or proxy can block it — then test again.';
export const SECURITY_BLOCKED =
  'Your security software blocked the connector from starting. Allow Lobstack and Node, then test again.';
export const NODE_MISSING =
  'The connector couldn’t find Node to run on. Reinstall Lobstack, then test again.';
export const PACKAGE_GONE =
  'This connector’s package couldn’t be found on npm. It may have been renamed or withdrawn.';
export const TOO_SLOW =
  'It didn’t finish starting in time. The first start downloads the connector, so test again in a minute.';

/* Network failures as npm and Node print them, and a proxy asking for credentials. */
const REGISTRY =
  /\b(ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_[A-Z_]+|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN|CERT_HAS_EXPIRED)\b|\b407\b|proxy authentication|network request to https?:\/\/registry|request to https?:\/\/registry\.npmjs\.org.*failed|getaddrinfo .*registry/i;
const SECURITY =
  /\bEPERM\b|\bEACCES\b|operation not permitted|access is denied|blocked by (your )?(group policy|administrator|smart app control)|this app has been blocked|virus or potentially unwanted software/i;
const NO_NODE = /'"?node"?' is not recognized|node: (command )?not found|env: .?node.?: no such file|cannot find (the )?node/i;
/* cmd.exe's word for a program that is not there. cross-spawn runs a missing command through it in quotes, so it says '"uvx"'. */
const NOT_RECOGNIZED = /'"?([^'"]+)"?' is not recognized as an internal or external command/i;
const NO_PACKAGE = /\bE404\b|404 not found|is not in this registry|no matching version found|notarget/i;
const TIMED_OUT = /timed out|-32001|did not answer within/i;

export function describeStartFailure(raw: string, log: StartLog | null, command?: string): StartFailure {
  const tail = log?.stderrTail ?? '';
  const detail = formatStartLog(raw, log);
  const said = `${tail}\n${raw}`;

  if (log?.spawnError === 'ENOENT') {
    return { summary: `The program it runs isn’t on this computer: ${programName(command)}.`, detail };
  }
  if (log?.spawnError === 'EPERM' || log?.spawnError === 'EACCES' || SECURITY.test(tail)) {
    return { summary: SECURITY_BLOCKED, detail };
  }
  if (REGISTRY.test(said)) return { summary: DOWNLOAD_BLOCKED, detail };
  if (NO_NODE.test(tail)) return { summary: NODE_MISSING, detail };
  const missing = NOT_RECOGNIZED.exec(tail);
  if (missing) return { summary: `The program it runs isn’t on this computer: ${programName(missing[1])}.`, detail };
  if (NO_PACKAGE.test(tail)) return { summary: PACKAGE_GONE, detail };
  // The client gave up waiting. Any exit seen after that is the close we sent, not a crash.
  if (TIMED_OUT.test(raw)) return { summary: TOO_SLOW, detail };

  if (log && (log.exitCode !== null || log.signal)) {
    const how = log.signal ? `it was stopped (${log.signal})` : `exit code ${log.exitCode}`;
    const last = lastLine(tail);
    return {
      summary: `It stopped before it was ready (${how}).${last ? ` It said: ${last}` : ''}`,
      detail,
    };
  }
  return { summary: raw, detail };
}

/** The raw facts, in the order a person debugging it reads them. */
export function formatStartLog(raw: string, log: StartLog | null): string {
  if (!log) return '';
  const lines: string[] = [];
  if (log.spawnError) lines.push(`Could not start: ${log.spawnError}`);
  if (log.exitCode !== null) lines.push(`Exit code: ${log.exitCode}`);
  if (log.signal) lines.push(`Stopped by: ${log.signal}`);
  if (raw) lines.push(`Error: ${raw}`);
  if (log.stderrTail) lines.push('', log.stderrTail);
  return lines.join('\n').trim();
}

/** The last line worth quoting: not blank, not a stack frame, not npm's log-file pointer. */
function lastLine(tail: string): string {
  const lines = tail
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^at\s/.test(l) && !/complete log of this run can be found/i.test(l) && !/^npm (error|ERR!)\s*$/i.test(l));
  const line = lines[lines.length - 1] ?? '';
  return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}

function programName(command: string | undefined): string {
  if (!command) return 'its command';
  const parts = command.split(/[\\/]/);
  return parts[parts.length - 1] || command;
}
