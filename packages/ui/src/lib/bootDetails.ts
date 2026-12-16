import { redactForReport } from '@harness/core';

/*
 * "Copy details" on a screen that is a dead end (approved design, 2026-12-15;
 * the same pattern as runtime sign-in's Copy details): one block of plain
 * text a person can paste into an email or a chat, with what failed, where,
 * and what the background service said on its way out. Cleaned the way a
 * report is (core report.ts `redactForReport`): keys, tokens, addresses and
 * the home folder never leave in it.
 */

export interface BootDetailsInput {
  /** The screen's own heading: "Lobstack couldn't start". */
  title: string;
  /** What the window knows went wrong, in a sentence. */
  what: string;
  /** The address it dialled. Never carries a token (the token rides in a header). */
  url?: string | null;
  /** The tail of what the background service printed (the shell's `daemon_info`). */
  output?: string | null;
  /** Where its logs are. */
  logDir?: string | null;
  /** The app's version, when known. */
  version?: string | null;
  /** The system, as the window can see it. */
  system?: string | null;
  /** The heading over `output`. Default: what the background service said. */
  outputLabel?: string;
}

/** The system, as a window can see it without the background service. */
export function windowSystem(): string | null {
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  return nav?.userAgentData?.platform || nav?.platform || null;
}

/** The most of the service's own words a copy carries: the end, where the reason is. */
export const BOOT_DETAILS_LINES = 60;

export function bootDetails(input: BootDetailsInput): string {
  const clean = (t: string): string => redactForReport(t);
  const lines = [input.title];
  if (input.version) lines.push(`App version: ${input.version}`);
  if (input.system) lines.push(`System: ${input.system}`);
  lines.push(`What happened: ${clean(input.what)}`);
  if (input.url) lines.push(`Address: ${clean(input.url.replace(/[?#].*$/, ''))}`);
  if (input.logDir) lines.push(`Logs: ${clean(input.logDir)}`);
  const said = (input.output ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-BOOT_DETAILS_LINES)
    .map(clean);
  lines.push('', `— ${input.outputLabel ?? 'What the background service said'} —`, ...(said.length ? said : ['(nothing)']));
  return lines.join('\n');
}
