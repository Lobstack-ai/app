import { useCallback, useEffect, useState } from 'react';
import { botRuntime, formatUsd, OWN_ACCOUNT_COST, paidLine, type Approval, type Id, type RunDetail, type RunTimeline } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, teamChannelOf } from '../../state/store.js';
import { RuntimeMark } from '../../components/RuntimeList.js';
import { Check, Cross } from '../../components/Icon.js';
import { displayChannelName } from '../../lib/channel.js';
import { changedLine, clockOf, decisionLine, longDuration, receiptPageSteps } from '../../lib/receiptPage.js';
import { runRuntime, workMark, workName, workPlan, workspaceRuntime } from '../../lib/runtimes.js';
import { BarHeader } from '../parts.js';

/**
 * A run's receipt on the phone (the updated phone design, 2026-12-15): what
 * the agent did, what it changed, and who said yes. The same reads and the
 * same words as the desktop's receipt (views/RunView.tsx, lib/receiptPage.ts):
 * `run.timeline` and `run.get`, the summary first -- the agent, what it ran
 * on, what it changed, what it cost and how long it took -- then the steps,
 * with who answered under the one that asked.
 */
export function ReceiptScreen({ runId }: { runId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [timeline, setTimeline] = useState<RunTimeline | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const [t, d] = await Promise.all([actions.ask('run.timeline', { runId }), actions.ask('run.get', { runId })]);
    if (t) setTimeline(t);
    else setMissing(true);
    if (d) setDetail(d);
  }, [actions, runId]);

  useEffect(() => {
    if (!state.ready) return undefined;
    void load();
    const again = (): void => void load();
    const offs = [
      actions.listen('run.updated', (d) => d.run.id === runId && again()),
      actions.listen('approval.resolved', (d) => d.approval.runId === runId && again()),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, load, runId, state.ready]);

  const from = timeline ? { name: 'thread' as const, id: timeline.threadId } : { name: 'home' as const };
  return (
    <div className="ph-receipt">
      <BarHeader from={from}>
        <span className="ph-bar__spacer" aria-hidden="true" />
        {timeline ? <ShareButton t={timeline} detail={detail} /> : null}
      </BarHeader>
      {missing ? (
        <p className="ph-empty">That receipt is not here. It may be in another workspace.</p>
      ) : !timeline ? (
        <p className="ph-empty">Reading the receipt…</p>
      ) : (
        <ReceiptView t={timeline} detail={detail} />
      )}
    </div>
  );
}

/** What a receipt says, worked out once for the page and for Share. */
function useReceipt(t: RunTimeline, detail: RunDetail | null): {
  title: string;
  intro: string;
  facts: Array<[string, string]>;
  runtime: string | null;
} {
  const state = useAppState();
  const own = workspaceRuntime(state.engine, state.provider);
  const steps = detail?.steps ?? [];
  const bot = botById(state, t.botId);
  const runtime = runRuntime(steps, bot ? botRuntime(bot) : null, detail?.run.route);
  const plan = workPlan(runtime, own);
  const team = teamChannelOf(state, t.botId, state.thread?.id === t.threadId ? state.thread.channelId : null);
  const paid = paidLine(t.approvals ?? []);
  const cost = plan ? `On your ${plan === OWN_ACCOUNT_COST ? 'own account' : plan}` : formatUsd(t.totalUsd);
  return {
    title: t.threadTitle?.trim() || (detail?.run.prompt.split('\n')[0] ?? '').trim() || `${t.botName}’s run`,
    intro: `What ${t.botName} did, what it changed, and who said yes.`,
    runtime,
    facts: [
      ['Agent', team ? `${t.botName} · ${displayChannelName(team.name)}` : t.botName],
      ['Ran on', workName(runtime, state.models, own)],
      ['Changed', changedLine(steps, detail?.toolCalls ?? [])],
      ...(paid ? ([['Paid', paid]] as Array<[string, string]>) : []),
      [paid ? 'Agent cost' : 'Cost', cost],
      ['Time', t.endedAt ? longDuration(t.wallMs) : 'Still going'],
    ],
  };
}

export function ReceiptView({ t, detail }: { t: RunTimeline; detail: RunDetail | null }): JSX.Element {
  const state = useAppState();
  const own = workspaceRuntime(state.engine, state.provider);
  const r = useReceipt(t, detail);
  const shown = receiptPageSteps(detail?.steps ?? [], detail?.toolCalls ?? [], t.approvals ?? []);
  return (
    <main className="ph-receipt__body">
      <header className="ph-receipt__head">
        <p className="ph-receipt__label">Receipt</p>
        <h1 className="ph-receipt__title">{r.title}</h1>
        <p className="ph-receipt__intro">{r.intro}</p>
      </header>
      {t.error ? <p className="ph-receipt__error">{t.error}</p> : null}
      <dl className="ph-facts">
        {r.facts.map(([k, v]) => (
          <div key={k} className="ph-facts__row">
            <dt>{k}</dt>
            <dd>
              {k === 'Ran on' ? (
                <span className="ph-receipt__ran">
                  <RuntimeMark mark={workMark(r.runtime, state.models, own)} size={18} />
                  {v}
                </span>
              ) : (
                v
              )}
            </dd>
          </div>
        ))}
      </dl>
      {shown.length === 0 ? (
        <p className="ph-empty">{detail ? 'It answered straight away, without any steps.' : 'Reading the steps…'}</p>
      ) : (
        <ol className="ph-receipt__steps" aria-label="What it did">
          {shown.map((s) => {
            const said = s.approval ? saidOnPhone(s.approval) : null;
            return (
              <li key={s.id} className={`ph-receipt__step${s.failed ? ' is-failed' : ''}`}>
                <span className="ph-receipt__check" aria-hidden="true">
                  {s.failed ? <Cross size={12} /> : <Check size={12} />}
                </span>
                <span className="ph-receipt__what">
                  <span className="ph-receipt__step-title">{s.title}</span>
                  {s.detail ? <span className="ph-receipt__detail">{s.detail}</span> : null}
                  {said ? <span className={`ph-receipt__said${said.yes ? ' is-yes' : ''}`}>{said.text}</span> : null}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </main>
  );
}

/** "Approved on this phone · 2:41 PM" when this phone said it, else the desktop receipt's own line. */
export function saidOnPhone(a: Approval): { text: string; yes: boolean } {
  if (a.decidedVia === 'phone' && (a.state === 'granted' || a.state === 'denied')) {
    const at = a.decidedAt ? ` · ${clockOf(a.decidedAt)}` : '';
    return { text: `${a.state === 'granted' ? 'Approved' : 'Turned down'} on this phone${at}`, yes: a.state === 'granted' };
  }
  return decisionLine(a);
}

/** Share: the phone's own share sheet with the receipt in words, or a copy when there is none. */
function ShareButton({ t, detail }: { t: RunTimeline; detail: RunDetail | null }): JSX.Element {
  const actions = useActions();
  const r = useReceipt(t, detail);
  const text = [`Receipt: ${r.title}`, r.intro, ...r.facts.map(([k, v]) => `${k}: ${v}`)].join('\n');
  const share = async (): Promise<void> => {
    const nav = globalThis.navigator as Navigator | undefined;
    try {
      if (nav?.share) {
        await nav.share({ title: `Receipt — ${r.title}`, text });
        return;
      }
      await nav?.clipboard?.writeText(text);
      actions.store.toast('info', 'Copied the receipt.');
    } catch {
      /* Closing the share sheet is not a failure. */
    }
  };
  return (
    <button type="button" className="btn ph-receipt__share" onClick={() => void share()}>
      Share
    </button>
  );
}
