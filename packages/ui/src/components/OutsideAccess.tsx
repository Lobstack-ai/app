import { useEffect, useState } from 'react';
import type { OutsideAccessView } from '@harness/core';
import { useActions } from '../state/app.js';
import { copyText } from '../lib/clipboard.js';
import { formatRelative } from '../lib/format.js';
import { OUTSIDE_APPS, OUTSIDE_APP_LABEL, outsideSetup, type OutsideApp } from '../lib/outsideConfig.js';
import { Select } from './Select.js';
import './outsideAccess.css';

/**
 * "Use from another app" (server outsideMcp.ts): let an agent running outside
 * Lobstack -- Claude Code, Codex, OpenClaw, Cursor -- work as this one, with
 * its apps and memory, its approvals here and its steps in Activity. Acts at
 * once, like Keys above it, not with the profile's Save changes.
 */
export function OutsideAccess({ botId, name }: { botId: string; name: string }): JSX.Element | null {
  const actions = useActions();
  const [view, setView] = useState<OutsideAccessView | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [app, setApp] = useState<OutsideApp>('claude-code');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    setKey(null);
    void actions.ask('outsideAccess.get', { botId }).then((v) => live && v && setView(v));
    return () => {
      live = false;
    };
  }, [actions, botId]);

  if (!view) return null;

  const make = async (): Promise<void> => {
    setBusy(true);
    const made = await actions.ask('outsideAccess.create', { botId });
    setBusy(false);
    if (made) {
      const { key: fresh, ...rest } = made;
      setView(rest);
      setKey(fresh);
    }
  };
  const turnOff = async (): Promise<void> => {
    setBusy(true);
    const off = await actions.ask('outsideAccess.revoke', { botId });
    setBusy(false);
    if (off) setView(off);
    setKey(null);
  };
  const copy = async (text: string): Promise<void> => {
    if (await copyText(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <OutsideAccessPanel
      botId={botId}
      name={name}
      view={view}
      shownKey={key}
      app={app}
      onApp={setApp}
      busy={busy}
      copied={copied}
      onMake={() => void make()}
      onTurnOff={() => void turnOff()}
      onCopy={(text) => void copy(text)}
    />
  );
}

/** What the section shows, given what the daemon said: no state of its own, so a test can render each case. */
export function OutsideAccessPanel({
  botId,
  name,
  view,
  shownKey: key,
  app,
  onApp: setApp,
  busy,
  copied,
  onMake,
  onTurnOff,
  onCopy,
}: {
  botId: string;
  name: string;
  view: OutsideAccessView;
  /** The key, only right after it was made. */
  shownKey: string | null;
  app: OutsideApp;
  onApp: (app: OutsideApp) => void;
  busy: boolean;
  copied: boolean;
  onMake: () => void;
  onTurnOff: () => void;
  onCopy: (text: string) => void;
}): JSX.Element {
  const intro = (
    <p className="drawer__prose">
      Let an agent on this computer, like Claude Code or Codex, work as {name}: with {name}’s apps and memory. It asks you
      here before it changes anything, and every step shows up in Activity.
    </p>
  );

  if (!view.available || !view.command || !view.script) {
    return (
      <>
        {intro}
        <p className="oa__warn">Lobstack couldn’t open the way in for other apps this time. Restart Lobstack to try again.</p>
      </>
    );
  }

  if (!view.on) {
    return (
      <>
        {intro}
        {view.lastUsedAt ? <p className="hint">Off. Last used {formatRelative(view.lastUsedAt)} by {view.lastClient ?? 'another app'}.</p> : null}
        <div className="row-gap">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={onMake}>
            Make a key
          </button>
        </div>
      </>
    );
  }

  const setup = outsideSetup(app, { agentId: botId, agentName: name, command: view.command, script: view.script, key });
  return (
    <>
      {intro}
      <p className="oa__status">
        <span className="state state--ok">
          <span className="state__dot" aria-hidden="true" />
          On
        </span>
        <span className="hint">
          {' '}
          Key ending {view.hint}, made {formatRelative(view.createdAt)}.{' '}
          {view.lastUsedAt ? `Last used ${formatRelative(view.lastUsedAt)} by ${view.lastClient ?? 'another app'}.` : 'Not used yet.'}
        </span>
      </p>

      <label className="stack">
        <span className="label">Set it up in</span>
        <Select<OutsideApp>
          value={app}
          onChange={setApp}
          options={OUTSIDE_APPS.map((a) => ({ value: a, label: OUTSIDE_APP_LABEL[a] }))}
          ariaLabel="The app to set it up in"
        />
      </label>
      <p className="hint">{setup.where}</p>
      <div className="code-block oa__block">
        <div className="code-block__bar">
          <span className="code-block__lang">{setup.lang}</span>
          <button type="button" className={`code-block__copy${copied ? ' is-copied' : ''}`} onClick={() => onCopy(setup.text)}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="code oa__code">{setup.text}</pre>
      </div>
      {key ? (
        <p className="oa__warn">Copy it now. Lobstack keeps only a fingerprint of this key, so it can’t show it again.</p>
      ) : (
        <p className="hint">The key was shown once, when it was made. Make a new one to see it again; the old one stops working.</p>
      )}
      <div className="row-gap">
        <button type="button" className="btn" disabled={busy} onClick={onMake}>
          Make a new key
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onTurnOff}>
          Turn off
        </button>
      </div>
    </>
  );
}
