import type { ToolCall } from '@harness/core';
import './command.css';

/**
 * What a command did, rendered as a terminal rather than as JSON.
 *
 * WHY THIS EXISTS
 *
 * A tool call's result is a JSON blob, and the generic renderer prints it
 * pretty-printed. For every other tool that is right — the result IS data. For
 * `shell` it is unreadable: a failing test suite arrives as one string with
 * `\n` between every line, quoted, indented inside an object, with the stack
 * trace the person actually needs wrapped into a single 4,000-character line.
 *
 * A failing test run is the most important thing a bot will ever show a person.
 * It gets the terminal it was written for: the command with a prompt, the exit
 * code where the eye looks for it, and the output in a monospace block with its
 * newlines intact.
 *
 * WHAT IS NOT TRUNCATED
 *
 * Nothing, here. The daemon has already kept the head and the tail of anything
 * enormous and said in the middle how much it dropped. Shortening it a second
 * time in the client would cut the half that says what went wrong, and the
 * block scrolls, which is what a terminal does.
 */

export interface ShellResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  command: string;
  branch?: string;
  stdout: string;
  stderr: string;
  truncated?: boolean;
  note?: string;
  /**
   * What network the command actually had. Three answers, kept apart.
   *
   * `allowlist` -- it ran with no network stack and one proxied route out to the
   * hosts this repo permits. `open` -- no allowlist is configured, so it reached
   * the network exactly as the signed-in user does. `unavailable` -- an allowlist
   * IS configured and could not be enforced, because `netjail` needs bubblewrap
   * and this is Windows, macOS, or a Linux without it.
   *
   * The third is the one worth rendering. It is the case where a person believes
   * they have a boundary and does not, and until now it appeared only in a code
   * comment.
   */
  network?: 'open' | 'allowlist' | 'unavailable';
}

/**
 * Is this the shell tool, and did it answer in the shape we render?
 *
 * Checked on the parsed result rather than on the tool name alone: a tool
 * called `shell` on somebody's MCP server is not this, and rendering its result
 * as a terminal would be a confident lie about what ran.
 */
export function shellResultOf(call: ToolCall | undefined): ShellResult | null {
  if (!call || call.tool !== 'shell' || !call.resultJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(call.resultJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const r = parsed as Partial<ShellResult>;
  if (typeof r.command !== 'string') return null;
  if (typeof r.stdout !== 'string' && typeof r.stderr !== 'string') return null;
  return {
    ok: r.ok === true,
    exitCode: typeof r.exitCode === 'number' ? r.exitCode : null,
    timedOut: r.timedOut === true,
    command: r.command,
    ...(typeof r.branch === 'string' ? { branch: r.branch } : {}),
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr : '',
    ...(r.truncated === true ? { truncated: true } : {}),
    ...(typeof r.note === 'string' ? { note: r.note } : {}),
    ...(r.network === 'open' || r.network === 'allowlist' || r.network === 'unavailable'
      ? { network: r.network }
      : {}),
  };
}

function Status({ result }: { result: ShellResult }): JSX.Element {
  if (result.timedOut) {
    return <span className="cmdout__status cmdout__status--bad">timed out</span>;
  }
  if (result.ok) {
    return <span className="cmdout__status cmdout__status--ok">exit 0</span>;
  }
  return (
    <span className="cmdout__status cmdout__status--bad">
      exit {result.exitCode ?? '—'}
    </span>
  );
}

export function CommandOutput({ result }: { result: ShellResult }): JSX.Element {
  const empty = !result.stdout.trim() && !result.stderr.trim();

  return (
    <div className={`cmdout${result.ok ? '' : ' cmdout--failed'}`}>
      <div className="cmdout__head">
        <pre className="cmdout__cmd">
          <span className="cmdout__prompt" aria-hidden="true">
            $
          </span>
          {result.command}
        </pre>
        <Status result={result} />
      </div>

      {result.branch || result.network ? (
        <p className="cmdout__where">
          {result.branch ? `on ${result.branch}` : null}
          {result.branch && result.network ? ' · ' : null}
          {/*
            SAID ONLY WHEN IT CHANGES THE ANSWER.

            `allowlist` is the configured state working, and announcing it on
            every command would make the line noise people stop reading -- which
            is exactly what would then happen to the line below it.

            `unavailable` is the one that matters: an allowlist is configured and
            could not be built, so the command had the machine's whole network.
            That is most installs, because bubblewrap is Linux and this product's
            biggest platform is Windows. Saying it here, next to the command that
            ran, is the difference between an honest limitation and a claim in a
            comment nobody reads.
          */}
          {result.network === 'unavailable' ? (
            <span className="cmdout__nojail">
              no network jail on this machine — the command had full network access
            </span>
          ) : null}
          {result.network === 'open' ? (
            <span className="cmdout__nojail">no network allowlist set for this repository</span>
          ) : null}
        </p>
      ) : null}

      {empty ? (
        <p className="cmdout__empty">No output.</p>
      ) : (
        <>
          {result.stdout.trim() ? (
            <pre className="cmdout__stream">{result.stdout.replace(/\n+$/, '')}</pre>
          ) : null}
          {/*
            stderr is marked, not merged. A build that printed a warning to
            stderr and succeeded reads very differently from one that failed,
            and a person scanning for the failure needs to see which stream a
            line came from.
          */}
          {result.stderr.trim() ? (
            <pre className="cmdout__stream cmdout__stream--err">
              {result.stderr.replace(/\n+$/, '')}
            </pre>
          ) : null}
        </>
      )}

      {result.truncated ? (
        <p className="cmdout__note">
          The middle of this output was cut. Both ends are here.
        </p>
      ) : null}
      {result.note ? <p className="cmdout__note">{result.note}</p> : null}
    </div>
  );
}
