import { useCallback, useEffect, useState } from 'react';
import { perfSummary, type PerfSnapshot } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { updateReport } from '../../../components/ReportDialog.js';
import { updateNotice, useUpdateNotice } from '../../../components/UpdateBanner.js';
import { checkForUpdate, codeSigning, isDesktopShell, runUpdate, updateChannel, waitForBridge, type UpdateChannel, type UpdateState } from '../../../lib/platform.js';
import { LICENSES_HREF, shareHint } from '../../../lib/settingsWords.js';
import { kept } from '../../kept.js';
import { AppIcon, G, p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import { EXT } from './pages.js';
import { errorText, Scard, Sh3, Srow, Trow } from './rows.js';

/** LobstackOS Update. Nothing installs without a press: an app that replaces itself while somebody is approving something isn't helping. */

export const useUpdateReady = (): boolean => useUpdateNotice() !== null;
/** Each version this computer has run, with the day it first did. */
const seen = kept('harness.versions', { list: [] as { v: string; at: string }[] });

/** What a release says changed, as lines: its own bullets, without their marks. */
export function changes(notes: string | undefined): string[] {
  return (notes ?? '')
    .split('\n')
    .filter((l) => /^\s*[-*•]\s+/.test(l))
    .map((l) => l.replace(/^\s*[-*•]\s+/, '').replace(/[*_`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim())
    .filter(Boolean)
    .slice(0, 8);
}

export function Update(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const desktop = isDesktopShell();
  const waiting = useUpdateNotice();
  const [channel, setChannel] = useState<UpdateChannel | null>(desktop ? null : 'browser');
  const [now, setNow] = useState<UpdateState>({ kind: 'idle' });
  const [next, setNext] = useState<{ version: string; notes?: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const version = state.daemonVersion ?? '';
  const { list } = seen.use();
  useEffect(() => {
    if (desktop) void updateChannel().then(setChannel);
  }, [desktop]);
  useEffect(() => {
    if (version && !list.some((x) => x.v === version)) seen.set({ list: [{ v: version, at: new Date().toISOString() }, ...list].slice(0, 12) });
  }, [version, list]);
  const look = useCallback(async (): Promise<void> => {
    setNow({ kind: 'checking' });
    const got = await checkForUpdate();
    setNext(got);
    if (got) updateNotice.set(got.version);
    setChecked(true);
    setNow({ kind: got ? 'idle' : 'current' });
  }, []);
  useEffect(() => {
    if (channel === 'ready') void look();
  }, [channel, look]);
  const install = (): void => void runUpdate(setNow);
  const busy = now.kind === 'downloading' || now.kind === 'installing';
  const to = next?.version ?? waiting;
  const lines = changes(next?.notes);
  const head = ((): { title: string; note: string; act?: JSX.Element; bad?: boolean } => {
    if (channel === 'browser') return { title: `LobstackOS${version ? ` ${version}` : ''}`, note: 'The app installs its own updates. This window is a web browser' };
    if (channel === 'unconfigured') return { title: `LobstackOS${version ? ` ${version}` : ''}`, note: 'This one can’t update itself. Get a newer one from lobstack.ai' };
    if (now.kind === 'downloading') return { title: `Downloading LobstackOS${to ? ` ${to}` : ''}`, note: 'You can keep working' };
    if (now.kind === 'installing') return { title: `Installing LobstackOS${to ? ` ${to}` : ''}`, note: 'Almost there' };
    if (now.kind === 'restart') return { title: 'It’s installed', note: 'Close LobstackOS and open it again to finish. Agents pick up where they were' };
    if (now.kind === 'failed' && now.phase !== 'checking')
      return {
        title: `LobstackOS${to ? ` ${to}` : ''} didn’t install`,
        note: `You’re still on ${version}, and nothing was lost. ${now.message}`,
        bad: true,
        act: (
          <>
            <Btn onClick={() => actions.store.openReport(updateReport(now))}>Send a Report</Btn>
            <Btn kind="white" onClick={install}>
              Try Again
            </Btn>
          </>
        ),
      };
    if (to && now.kind !== 'checking')
      return {
        title: `LobstackOS ${to}`,
        note: 'Ready to install',
        act: (
          <Btn kind="white" onClick={install}>
            Update Now
          </Btn>
        ),
      };
    return {
      title: now.kind === 'current' ? 'You’re up to date' : `LobstackOS${version ? ` ${version}` : ''}`,
      note: now.kind === 'current' ? `LobstackOS ${version}. Checked just now` : now.kind === 'checking' ? 'Looking for a new one…' : 'Nothing installs until you say so',
      act: (
        <Btn disabled={now.kind === 'checking' || channel === null} onClick={() => void look()}>
          {now.kind === 'checking' ? 'Checking…' : checked ? 'Check Again' : 'Check for Updates'}
        </Btn>
      ),
    };
  })();
  return (
    <>
      <div className={p('up-h', head.bad && 'bad')}>
        <AppIcon src="/desktop/lobstack.webp" size={56} radius={15} />
        <div className={p('two grow')}>
          <b>{head.title}</b>
          <span className={p('muted')}>{head.note}</span>
          {busy ? (
            <span className={p('row g8')}>
              <span className={p('spin')} />
            </span>
          ) : null}
        </div>
        {head.act ? <div className={p('row g8')}>{head.act}</div> : null}
      </div>
      {to ? (
        <>
          {lines.length > 0 ? (
            <>
              <Sh3>What Changes</Sh3>
              <ul className={p('up-n')}>
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </>
          ) : null}
          <div className={p('up-ag')}>
            <G i="shield" s={18} />
            <span className={p('two')}>
              <b>For your agents: your rules stay as they are</b>
              <small className={p('muted')}>An update can’t give an agent more than you allowed. Anything new asks you first</small>
            </span>
          </div>
        </>
      ) : null}
      <Sh3>How Updates Install</Sh3>
      <Scard>
        <Trow name="Install by themselves" note="Not yet. LobstackOS tells you when there is one, and installs it when you press Update Now" on={false} onChange={() => actions.store.toast('info', 'Updates wait for your press, so one never starts in the middle of your work')} />
        <Srow end={<Pick label="When updates install" value="now" options={[['now', 'When I Press Update Now']]} onPick={() => undefined} />}>Time</Srow>
        <Trow name="Wait for agents to finish" note="Agents stop at a safe step when LobstackOS closes, and carry on after" on onChange={() => actions.store.toast('info', 'LobstackOS only restarts when you close it, so you choose when agents stop')} />
      </Scard>
      <Sh3>Everything Else</Sh3>
      <Scard>
        <button type="button" className={p('crow')} onClick={() => actions.setView({ kind: 'apps' })}>
          <span className={p('two grow')}>
            <span>Apps, agents and models</span>
            <small>Updated in the Store</small>
          </span>
          <G d={EXT} s={14} />
        </button>
        <Srow note="Your computer’s own updates bring those" end={<span className={p('muted')}>From your system</span>}>
          Drivers
        </Srow>
      </Scard>
      <Sh3>History</Sh3>
      <Scard>
        {list.map((x) => (
          <Srow key={x.v} note={`Here since ${new Date(x.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}>
            <span className={p('num')}>
              LobstackOS {x.v} {x.v === version ? <small className={p('muted')}>on this computer</small> : null}
            </span>
          </Srow>
        ))}
      </Scard>
      <Reports />
      <Speed />
      <About />
    </>
  );
}

/** Nothing is sent unless the person sends it. */
export function Reports(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const crash = state.previousCrash;
  const f = state.firstAnswer;
  useEffect(() => void actions.refreshFirstAnswer(), [actions]);
  return (
    <>
      <Sh3>If Something Went Wrong</Sh3>
      <Scard>
        {crash ? (
          <Srow
            note={`${new Date(crash.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, and started again`}
            end={
              <>
                <Btn kind="ghost" onClick={() => void actions.dismissCrash()}>
                  Dismiss
                </Btn>
                <Btn onClick={() => actions.openCrashReport()}>Report It…</Btn>
              </>
            }
          >
            LobstackOS stopped unexpectedly
          </Srow>
        ) : null}
        <Srow note="You read it first. Nothing goes until you press Send" end={<Btn onClick={() => actions.store.openReport({ kind: 'other', what: 'A problem reported from Settings', message: '' })}>Send a Report…</Btn>}>
          Tell us about a problem
        </Srow>
        {f?.share.sentAt ? <Srow note={shareHint(f).replace(/\.$/, '')}>How long your first answer took</Srow> : f?.share.available && f.firstAnswerAt ? <Trow name="Share how long your first answer took" note={shareHint(f).replace(/\.$/, '')} on={f.share.on} onChange={(on) => void actions.answerFirstAnswer(on)} /> : null}
      </Scard>
    </>
  );
}

export function Speed({ initial = null }: { initial?: PerfSnapshot | null }): JSX.Element | null {
  const actions = useActions();
  const [snap, setSnap] = useState(initial);
  useEffect(() => void actions.perfSnapshot().then(setSnap), [actions]);
  const s = snap ? perfSummary(snap) : null;
  if (!s || (!s.startup && !s.memory)) return null;
  return (
    <>
      <Sh3>Speed and Memory</Sh3>
      <Scard>
        {s.startup ? <Srow note={s.startupHint ?? undefined}>{s.startup}</Srow> : null}
        {s.memory ? <Srow note={s.memoryHint ?? undefined}>{s.memory}</Srow> : null}
        <div className={p('crow muted sm')}>Measured on this computer, and sent nowhere</div>
      </Scard>
    </>
  );
}

function About(): JSX.Element {
  const actions = useActions();
  const [why, setWhy] = useState(false);
  const notices = async (): Promise<void> => {
    try {
      const invoke = (await waitForBridge())?.invoke;
      if (typeof invoke !== 'function') {
        globalThis.open?.(LICENSES_HREF, '_blank', 'noopener,noreferrer');
        return;
      }
      const res = await fetch(LICENSES_HREF);
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('html')) throw new Error('This one has no list of notices in it');
      await invoke('open_artifact', { name: 'THIRD_PARTY_LICENSES.txt', data: Array.from(new Uint8Array(await res.arrayBuffer())) });
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
  };
  return (
    <>
      <p className={p('muted sm')}>
        <Link onClick={() => void notices()}>Open-Source Notices</Link>
        {isDesktopShell() && codeSigning() === 'unsigned' ? (
          <>
            {' · '}
            <Link onClick={() => setWhy(!why)}>Why Your Computer Warned You</Link>
          </>
        ) : null}
      </p>
      {why ? <p className={p('muted')}>Windows and macOS warn about any app whose maker hasn’t been checked by a certificate company yet. That check isn’t done for LobstackOS, so they warn. It says who made the app, not what it does</p> : null}
    </>
  );
}
