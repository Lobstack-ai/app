import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LeftRow, NexShareView, PrivacyReport } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { saveBytesAs } from '../../../lib/attachmentUrl.js';
import { NEVER_SHARED_ITEMS, SHARED_ITEMS, sharedWords, waitingLine } from '../../../lib/settingsWords.js';
import { doing } from '../../agentsNow.js';
import { clipPrefs, clips, setClips } from '../../clips.js';
import { G, Mark, p } from '../../p.js';
import { Btn, stage } from '../../parts.js';
import { saverPrefs } from '../../prefs.js';
import { AgentActivity } from './Activity.js';
import { PAGES, type PageId } from './pages.js';
import { Ask, errorText, Scard, Sh3, Srow, Trow, useGo, Waiting } from './rows.js';
import { Over } from './sheets.js';

/** Privacy and Security. Every number is counted from the receipts (server privacy.ts). */

const LINE: Record<LeftRow['kind'], (n: number) => string> = {
  model: (n) => (n === 1 ? 'Thinking, 1 time' : `Thinking, ${n} times`),
  site: (n) => (n === 1 ? 'Opened a page' : `Opened ${n} pages`),
  app: (n) => (n === 1 ? 'Used once' : `Used ${n} times`),
};
const SHOWN = 12;
const words = (tokens: number): string => (tokens >= 1000 ? `${Math.round(tokens / 1000).toLocaleString()}K tokens` : `${tokens.toLocaleString()} tokens`);
const small = (items: readonly string[]): string => items.map((t) => t[0]!.toLowerCase() + t.slice(1)).join(', ');

export function Privacy(): JSX.Element {
  const go = useGo();
  const saver = saverPrefs.use();
  const clip = clipPrefs.use();
  const actions = useActions();
  const [lost, setLost] = useState(false);
  return (
    <>
      <Report />
      <div className={p('sc-list')} style={{ margin: '16px 0' }}>
        {(['permissions', 'memory', 'vault'] as PageId[]).map((id) => (
          <button key={id} type="button" className={p('sc-row big')} onClick={() => go(id)}>
            <G i={PAGES[id].i!} s={20} />
            <span className={p('two grow')}>
              <span>{PAGES[id].name}</span>
              <small className={p('muted')}>{PAGES[id].sub}</small>
            </span>
            <G i="chev_r" s={14} />
          </button>
        ))}
      </div>
      <Scard>
        <button type="button" className={p('crow')} onClick={() => actions.setView({ kind: 'receipts' })}>
          <span className={p('grow')}>Receipts</span>
          <span className={p('muted sm')}>Kept on this computer</span>
          <G i="chev_r" s={14} />
        </button>
        <Srow end={<span className={p('muted sm')}>Encrypted before they leave</span>}>Shared receipts</Srow>
        <Trow name="Hide details on the lock screen" note="Shows “2 approvals” but not what they are" on={saver.hideDetails} onChange={(hideDetails) => saverPrefs.set({ hideDetails })} />
        <Better />
        <AgentActivity />
      </Scard>
      <Sh3>Clipboard</Sh3>
      <Scard>
        <Trow
          name="Keep what I copy"
          note="The last 30 things, on this computer only. Passwords are never kept. Agents can’t see it unless you give them something from it. Press Ctrl Shift V to see it"
          on={clip.on}
          onChange={(on) => {
            clipPrefs.set({ on });
            if (!on && clips().length > 0) setClips([]);
            actions.store.toast('info', on ? 'What you copy is kept from now on' : 'Off, and the history is gone');
          }}
        />
      </Scard>
      <Sh3>If This Computer Is Lost</Sh3>
      <Scard>
        <Trow name="Find it from my phone" note="See where it was last online, play a sound, lock it or erase it" on={false} onChange={() => actions.store.toast('info', 'The phone app can’t do this yet. Your computer’s own Find My Device can')} />
        <Srow note="Your message and how to reach you. Nothing else" end={<Btn onClick={() => setLost(true)}>Preview</Btn>}>
          What someone finding it sees
        </Srow>
      </Scard>
      {lost ? <Lost onClose={() => setLost(false)} /> : null}
    </>
  );
}

function Report(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [r, setR] = useState<PrivacyReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [clearing, setClearing] = useState<{ botId: string; notes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      actions.transport.request('privacy.report', {}).then(
        (got) => {
          setR(got);
          setProblem(null);
        },
        (err: unknown) => setProblem(errorText(err)),
      ),
    [actions],
  );
  useEffect(() => void load(), [load, state.activeWorkspaceId]);
  if (!r) return <Waiting problem={problem} again={load} words="Reading today’s receipts…" />;
  const nameOf = (id: string | null): string => (id ? (botById(state, id)?.name ?? 'An agent') : 'Lobstack');
  const forget = async (): Promise<void> => {
    if (!clearing) return;
    setBusy(true);
    try {
      const { items } = await actions.transport.request('memory.list', { scope: 'bot', scopeId: clearing.botId });
      for (const i of items) await actions.transport.request('memory.forget', { id: i.id });
      actions.store.toast('info', `${nameOf(clearing.botId)} starts fresh`);
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
    setBusy(false);
    setClearing(null);
    void load();
  };
  /* Everything of the person's, in one file they keep. */
  const everything = async (): Promise<void> => {
    setBusy(true);
    try {
      const t = actions.transport;
      const [agents, talk, memory, receipts] = await Promise.all([t.request('pack.export', { knowledge: true }), t.request('history.export', { format: 'json' }), t.request('memory.export', {}), t.request('runs.ledger', { limit: 5000 })]);
      const body = { savedAt: new Date().toISOString(), company: state.workspace?.name ?? null, agents: JSON.parse(agents.text) as unknown, conversations: JSON.parse(talk.content) as unknown, memory: JSON.parse(memory.json) as unknown, receipts: receipts.runs };
      if (await saveBytesAs(`My LobstackOS data ${new Date().toISOString().slice(0, 10)}.json`, new TextEncoder().encode(JSON.stringify(body, null, 2)), 'application/json')) actions.store.toast('info', 'Your agents, conversations, notes and receipts are saved in one file');
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
    setBusy(false);
  };
  const sums: ReadonlyArray<readonly [number, string]> = [
    [r.folders, r.folders === 1 ? 'Folder agents can see' : 'Folders agents can see'],
    [r.sites, r.sites === 1 ? 'Site agents visited' : 'Sites agents visited'],
    [r.left.length, r.left.length === 1 ? 'Time something left this computer' : 'Times something left this computer'],
    [0, 'Times an agent used your camera or mic'],
  ];
  return (
    <section className={p('prv')} id="sx-report">
      <div className={p('sh')}>
        <b>Privacy Report</b>
        <span className={p('muted sm')}>Today on this computer. Everything here comes from receipts</span>
      </div>
      <div className={p('prv-sum')}>
        {sums.map(([n, label]) => (
          <div key={label}>
            <b className={p('num')}>{n.toLocaleString()}</b>
            <small className={p('muted')}>{label}</small>
          </div>
        ))}
      </div>
      <Scard>
        <Trow
          name="Keep Everything on This Computer"
          note={r.modelsStayHere && !r.modelsAreHere ? 'Your agents use a model somewhere else, so their jobs wait until you pick one on this computer' : 'Agents only use models here. Jobs that need the cloud don’t run. Sites and apps an agent uses can still go out'}
          on={r.modelsStayHere}
          onChange={(on) => void actions.transport.request('privacy.set', { modelsStayHere: on }).then(setR, (err: unknown) => actions.store.toast('warn', errorText(err)))}
        />
        {r.modelsStayHere && !r.modelsAreHere ? <Srow end={<Btn onClick={() => actions.store.openSettings('runtime')}>Pick a Model</Btn>}>No model on this computer yet</Srow> : null}
      </Scard>
      <div className={p('sh')} style={{ marginTop: 18 }}>
        <b>What Left This Computer</b>
        <span className={p('muted sm')}>Encrypted on the way. The receipt says where it went</span>
      </div>
      <div className={p('prv-list')}>
        {r.left.length === 0 ? <div className={p('prv-row muted')}>Nothing yet today</div> : null}
        {(all ? r.left : r.left.slice(0, SHOWN)).map((x, i) => (
          <button key={i} type="button" className={p('prv-row')} disabled={!x.runId} onClick={() => x.runId && actions.setView({ kind: 'run', runId: x.runId })}>
            <span className={p('mono muted num')}>{new Date(x.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
            {x.botId ? <BotSigil id={x.botId} name={nameOf(x.botId)} size={20} /> : <G i="chip" s={18} />}
            <span className={p('two grow')}>
              <span className={p('clip')}>{x.where}</span>
              <small className={p('muted clip')}>
                {nameOf(x.botId)} · {LINE[x.kind](x.times)}
              </small>
            </span>
            {x.tokens !== null ? <span className={p('muted num sm')}>{words(x.tokens)}</span> : null}
            <G i="lock" s={13} />
          </button>
        ))}
        {!all && r.left.length > SHOWN ? (
          <div className={p('prv-row')}>
            <button type="button" className={p('link')} onClick={() => setAll(true)}>
              Show All {r.left.length}
            </button>
          </div>
        ) : null}
      </div>
      {r.agents.length > 0 ? (
        <div className={p('sh')} style={{ marginTop: 18 }}>
          <b>Each Agent</b>
          <span className={p('muted sm')}>What it can see, and what it remembers</span>
        </div>
      ) : null}
      <div className={p('prv-ag')}>
        {r.agents.map((a) => {
          const bot = botById(state, a.botId);
          return (
            <div key={a.botId} className={p('prv-card')}>
              <div className={p('row g8')}>
                <BotSigil id={a.botId} name={nameOf(a.botId)} size={28} />
                <b className={p('grow clip')}>{nameOf(a.botId)}</b>
                {bot ? <small className={p('muted')}>{doing(state, bot).words}</small> : null}
              </div>
              {(
                [
                  ['Folders it can see', String(a.folders)],
                  ['Sites today', String(a.sites)],
                  ['Memory', a.notes === 0 ? 'Empty' : a.notes === 1 ? '1 note' : `${a.notes} notes`],
                ] as const
              ).map(([name, v]) => (
                <div key={name} className={p('prv-kv')}>
                  <span className={p('muted')}>{name}</span>
                  <span className={p('num')}>{v}</span>
                </div>
              ))}
              <div className={p('row g6')}>
                <Btn kind="subtle sm" onClick={() => actions.setView({ kind: 'receipts' })}>
                  Receipts
                </Btn>
                <Btn kind="ghost sm" disabled={a.notes === 0} onClick={() => setClearing({ botId: a.botId, notes: a.notes })}>
                  Clear Memory
                </Btn>
              </div>
            </div>
          );
        })}
      </div>
      <div className={p('sh')} style={{ marginTop: 18 }}>
        <b>Camera, Microphone and Screen</b>
      </div>
      <div className={p('prv-list')}>
        {r.screen > 0 ? (
          <div className={p('prv-row')}>
            <G i="monitor" s={16} />
            <span className={p('two grow')}>
              <span>Agents used the screen {r.screen === 1 ? 'once' : `${r.screen} times`}</span>
              <small className={p('muted')}>Today, each after your yes. Every step is in What Agents Can Do</small>
            </span>
          </div>
        ) : null}
        <div className={p('prv-row')}>
          <G i="shield" s={16} />
          <span className={p('two grow')}>
            <span>Agents · Never used your camera or microphone</span>
            <small className={p('muted')}>They have no way to. The microphone is only for you, while you record a message</small>
          </span>
        </div>
      </div>
      <div className={p('row g8')} style={{ marginTop: 16 }}>
        <Btn kind="subtle" disabled={busy} onClick={() => void everything()}>
          <G i="dl" s={14} />
          <span style={{ marginLeft: 6 }}>Export My Data</span>
        </Btn>
      </div>
      {clearing ? (
        <Over
          title={`Clear what ${nameOf(clearing.botId)} remembers?`}
          onClose={() => setClearing(null)}
          foot={
            <>
              <Btn kind="subtle" disabled={busy} onClick={() => setClearing(null)}>
                Keep It
              </Btn>
              <Btn kind="white" disabled={busy} onClick={() => void forget()}>
                Clear Memory
              </Btn>
            </>
          }
        >
          <p className={p('muted')}>
            {clearing.notes === 1 ? 'The 1 note' : `The ${clearing.notes} notes`} it kept to do its work. Its receipts stay, and its files don’t change. You can bring a note back in What Agents Remember
          </p>
        </Over>
      ) : null}
    </section>
  );
}

/** Off unless it is turned on. What went is a press away, and can be deleted. */
function Better(): JSX.Element | null {
  const actions = useActions();
  const [v, setV] = useState<NexShareView | null>(null);
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => void actions.ask('nexShare.get', {}).then((got) => got && setV(got)), [actions]);
  if (!v) return null;
  const wait = waitingLine(v);
  const wipe = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.ask('nexShare.delete', {});
    setBusy(false);
    setSure(false);
    if (r) setV(r);
    actions.store.toast(r?.deleted ? 'info' : 'warn', r?.deleted ? 'Off, and what was shared is deleted' : 'Lobstack couldn’t be reached, so nothing is deleted yet. Sharing is off');
  };
  return (
    <>
      <Trow name="Help Make Lobstack Better" note="Off unless you turn it on. Nothing is shared without it" on={v.on} onChange={(on) => void actions.ask('nexShare.set', { on }).then((got) => got && setV(got))} />
      <Srow
        note={[`Shared: ${small(SHARED_ITEMS)}`, `Never: ${small(NEVER_SHARED_ITEMS)}`, 'Sent as weekly totals. It isn’t kept with your account, but because Lobstack bills these runs, it could match them to you', wait?.replace(/\.$/, '') ?? ''].filter(Boolean).join('. ')}
        end={
          <Btn kind="ghost" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'See What Went'}
          </Btn>
        }
      >
        What that means
      </Srow>
      {open ? (
        <>
          {v.shared.length === 0 ? <div className={p('crow muted sm')}>Nothing has been shared from this computer</div> : null}
          {v.shared.map(({ row }) => (
            <Srow key={row.rowId} note={sharedWords(row).note} end={<small className={p('muted num')}>{row.runs === 1 ? '1 job' : `${row.runs} jobs`}</small>}>
              {sharedWords(row).name}
            </Srow>
          ))}
          {v.shared.length > 0 && !sure ? <Srow end={<Btn onClick={() => setSure(true)}>Delete It…</Btn>}>Stop, and delete what was shared</Srow> : null}
          {sure ? (
            <Ask title="Delete everything that was shared?" yes="Delete" busy={busy} onNo={() => setSure(false)} onYes={() => void wipe()}>
              This turns sharing off and asks Lobstack to delete every row. It can’t be undone
            </Ask>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function Lost({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useAppState();
  return createPortal(
    <div id="lostscr" role="dialog" aria-label="This computer is lost" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <Mark size={56} />
      <h1>This computer is lost. Please contact me.</h1>
      <b className={p('num')}>{state.account?.account?.email ?? 'Your email shows here'}</b>
      <p>Locked by its owner. Agents are stopped, and nothing on it can be opened</p>
      <Btn kind="white" autoFocus onClick={onClose}>
        End Preview
      </Btn>
    </div>,
    stage(),
  );
}
