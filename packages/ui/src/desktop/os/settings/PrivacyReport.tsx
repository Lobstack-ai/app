import { useCallback, useEffect, useState } from 'react';
import type { LeftRow, PrivacyReport as Report } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { G, p } from '../../p.js';
import { Btn, Toggle, Two } from '../../parts.js';

/** Settings › Privacy and Security › Privacy Report. Every number is counted from the receipts (server privacy.ts). */

const LINE: Record<LeftRow['kind'], (n: number) => string> = {
  model: (n) => (n === 1 ? 'Thinking, 1 time' : `Thinking, ${n} times`),
  site: (n) => (n === 1 ? 'Opened a page' : `Opened ${n} pages`),
  app: (n) => (n === 1 ? 'Used once' : `Used ${n} times`),
};
const SHOWN = 12;
const words = (tokens: number): string => (tokens >= 1000 ? `${Math.round(tokens / 1000).toLocaleString()}K tokens` : `${tokens.toLocaleString()} tokens`);

export function PrivacyReport(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [r, setR] = useState<Report | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [clearing, setClearing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      actions.transport.request('privacy.report', {}).then(
        (got) => {
          setR(got);
          setProblem(null);
        },
        (err: unknown) => setProblem(err instanceof Error ? err.message : String(err)),
      ),
    [actions],
  );
  useEffect(() => void load(), [load, state.activeWorkspaceId]);

  if (problem) {
    return (
      <div className={p('scard')}>
        <div className={p('crow')}>
          <span className={p('grow')}>{problem}</span>
          <Btn onClick={() => void load()}>Try Again</Btn>
        </div>
      </div>
    );
  }
  if (!r) return <p className={p('muted')}>Reading today’s receipts…</p>;

  const nameOf = (id: string | null): string => (id ? (botById(state, id)?.name ?? 'An agent') : 'Lobstack');
  const forget = async (botId: string): Promise<void> => {
    setBusy(true);
    try {
      const { items } = await actions.transport.request('memory.list', { scope: 'bot', scopeId: botId });
      for (const i of items) await actions.transport.request('memory.forget', { id: i.id });
      actions.store.toast('info', `${nameOf(botId)} starts fresh`);
    } catch (err) {
      actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setClearing(null);
      void load();
    }
  };
  const sums: ReadonlyArray<readonly [number, string]> = [
    [r.folders, r.folders === 1 ? 'Folder agents can see' : 'Folders agents can see'],
    [r.sites, r.sites === 1 ? 'Site agents visited' : 'Sites agents visited'],
    [r.left.length, r.left.length === 1 ? 'Time something left this computer' : 'Times something left this computer'],
    [r.screen, r.screen === 1 ? 'Time an agent used the screen' : 'Times an agent used the screen'],
  ];
  const rows = all ? r.left : r.left.slice(0, SHOWN);
  return (
    <section className={p('prv')}>
      <div className={p('sh')}>
        <b>Today</b>
        <span className={p('muted sm')}>In {state.workspace?.name?.trim() || 'this company'}. Everything here comes from receipts</span>
      </div>
      <div className={p('prv-sum')}>
        {sums.map(([n, label]) => (
          <div key={label}>
            <b className={p('num')}>{n.toLocaleString()}</b>
            <small className={p('muted')}>{label}</small>
          </div>
        ))}
      </div>
      <div className={p('crow')}>
        <Two grow note={r.modelsStayHere && !r.modelsAreHere ? 'Your agents use a model somewhere else, so their jobs wait until you pick one on this computer' : 'Jobs that need a model somewhere else don’t run. Sites, apps and commands an agent uses can still go out'}>
          Only Use Models on This Computer
        </Two>
        {r.modelsStayHere && !r.modelsAreHere ? <Btn onClick={() => actions.store.openSettings('runtime')}>Pick a Model</Btn> : null}
        <Toggle
          label="Only use models on this computer"
          on={r.modelsStayHere}
          onChange={(on) =>
            void actions.transport.request('privacy.set', { modelsStayHere: on }).then(setR, (err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err)))
          }
        />
      </div>

      <div className={p('sh')} style={{ marginTop: 18 }}>
        <b>What Left This Computer</b>
        <span className={p('muted sm')}>Press one for its receipt</span>
      </div>
      <div className={p('prv-list')}>
        {r.left.length === 0 ? <div className={p('prv-row muted')}>Nothing yet today</div> : null}
        {rows.map((x, i) => (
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

      {r.agents.length > 0 ? <div className={p('sh')} style={{ marginTop: 18 }}>
        <b>Each Agent</b>
        <span className={p('muted sm')}>What it can see, and what it remembers</span>
      </div> : null}
      <div className={p('prv-ag')}>
        {r.agents.map((a) => (
          <div key={a.botId} className={p('prv-card')}>
            <div className={p('row g8')}>
              <BotSigil id={a.botId} name={nameOf(a.botId)} size={28} />
              <b className={p('grow clip')}>{nameOf(a.botId)}</b>
            </div>
            <div className={p('prv-kv')}>
              <span className={p('muted')}>Folders it can see</span>
              <span className={p('num')}>{a.folders}</span>
            </div>
            <div className={p('prv-kv')}>
              <span className={p('muted')}>Sites today</span>
              <span className={p('num')}>{a.sites}</span>
            </div>
            <div className={p('prv-kv')}>
              <span className={p('muted')}>Memory</span>
              <span>{a.notes === 0 ? 'Empty' : a.notes === 1 ? '1 note' : `${a.notes} notes`}</span>
            </div>
            {clearing === a.botId ? (
              <>
                <small className={p('muted')}>Forget {a.notes === 1 ? 'this note' : `all ${a.notes} notes`}? You can bring them back in What Agents Remember</small>
                <div className={p('row g8')}>
                  <Btn kind="subtle sm" disabled={busy} onClick={() => void forget(a.botId)}>
                    Forget
                  </Btn>
                  <Btn kind="ghost sm" disabled={busy} onClick={() => setClearing(null)}>
                    Keep
                  </Btn>
                </div>
              </>
            ) : (
              <div className={p('row g8')}>
                <Btn kind="subtle sm" onClick={() => actions.setView({ kind: 'agent', botId: a.botId })}>
                  Open
                </Btn>
                <Btn kind="ghost sm" disabled={a.notes === 0} onClick={() => setClearing(a.botId)}>
                  Clear Memory
                </Btn>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className={p('sh')} style={{ marginTop: 18 }}>
        <b>Camera and Microphone</b>
      </div>
      <div className={p('prv-list')}>
        <div className={p('prv-row')}>
          <G i="shield" s={16} />
          <Two grow note="The microphone is only for you, while you are recording a message">
            Agents have no way to use them
          </Two>
        </div>
      </div>
    </section>
  );
}
