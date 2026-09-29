import { useEffect, useState } from 'react';
import { shellDaemonInfo } from '../lib/platform.js';
import { useActions } from '../state/app.js';

/**
 * Why the daemon is not answering, in its own words.
 *
 * The shell redirects the daemon's stdout and stderr into
 * `<dataDir>/logs/daemon-output.log` on every launch, and hands the tail of it
 * back through `daemon_info`. Until now exactly one screen read that: the boot
 * screen, which is only rendered before the first successful bootstrap. So a
 * daemon that came up, served the window, and then died was the one case where
 * the shell held a full explanation and nothing displayed it -- the rail said
 * "Can't reach the daemon", the user pressed retry, and that was the whole of
 * the product's account of itself.
 *
 * This is that explanation, as a component, so both screens can show it.
 *
 * `null` in a browser tab, where there is no shell, no spawned daemon and
 * therefore nothing here we would know.
 */
export function DaemonWhy({ compact = false }: { compact?: boolean }): JSX.Element | null {
  const [logDir, setLogDir] = useState<string | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const [inShell, setInShell] = useState(false);
  const [asked, setAsked] = useState(false);
  const actions = useActions();

  useEffect(() => {
    let live = true;
    void shellDaemonInfo().then((info) => {
      if (!live) return;
      setInShell(Boolean(info));
      setLogDir(info?.logDir ?? null);
      setOutput(info?.lastOutput ?? null);
      setAsked(true);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!asked || !inShell) return null;

  if (compact) {
    // In the rail, where the app is still on screen behind it. Closed by
    // default: the user asked for a retry button, not for a stack trace.
    if (!output && !logDir) return null;
    return (
      <details className="rail-why">
        <summary className="rail-why__summary">Why?</summary>
        {output ? <pre className="boot__output">{output}</pre> : null}
        {logDir ? <code className="boot__path">{logDir}</code> : null}
        {/* Opens the review dialog; the dialog's Send is the only thing that sends. */}
        <button
          type="button"
          className="linkish rail-why__report"
          onClick={() =>
            actions.store.openReport({
              kind: 'daemon',
              what: 'The background service stopped while the app was open',
              message: 'The window lost its connection to the background service.',
            })
          }
        >
          Send report
        </button>
      </details>
    );
  }

  return (
    <>
      {output ? (
        <>
          <p className="boot__detail">This is what it said on the way out.</p>
          <pre className="boot__output">{output}</pre>
        </>
      ) : (
        <p className="boot__detail">
          It stopped without saying anything, which usually means it never got far enough to try.
        </p>
      )}
      {logDir ? <code className="boot__path">{logDir}</code> : null}
    </>
  );
}

/** True once we know this window is inside the desktop shell. */
export function useInShell(): boolean {
  const [inShell, setInShell] = useState(false);
  useEffect(() => {
    let live = true;
    void shellDaemonInfo().then((info) => {
      if (live) setInShell(Boolean(info));
    });
    return () => {
      live = false;
    };
  }, []);
  return inShell;
}
