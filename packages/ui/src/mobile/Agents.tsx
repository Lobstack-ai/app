import { useEffect, useState } from 'react';
import { botRuntime, type Bot, type BotWalletView, type LedgerRun, type SpendingRules } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, presenceFor } from '../state/store.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { RuntimeMark } from '../components/RuntimeList.js';
import { chooseWork } from '../components/WhoDoesTheWork.js';
import { cronToEnglish, describeWhen } from '../lib/cron.js';
import { APPROVAL_POLICIES, leashWords } from '../lib/policy.js';
import { workChoices, workMark, workspaceRuntime } from '../lib/runtimes.js';
import { useOverview } from '../phone/hooks.js';
import { jobName, jobsNow, plainUsd, SAID, saidOf, saying, usd, useComputers, useJobs, useModelName, whenShort } from './data.js';
import { backWord, useExtras, useNav } from './nav.js';
import { Back, Btn, Li, More, Picker, Screen, Sec, Setting, Toggle, Unreachable, useHalf, WaitCard, Who, type Choice } from './parts.js';
import { Av, Ic, m } from './m.js';

/** Agents: everyone who works for you and what each is doing; tap one to talk, (i) for all about it. */
export function Agents(): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const jobs = jobsNow(useOverview()?.working ?? []);
  const bots = state.bots.filter((b) => !b.archived);
  const make = (): void => nav.open({ name: 'new' });
  return (
    <Screen id="agents">
      <div className={m('h1 h1r')}>
        <h1 className="mob-plain">Agents</h1>
        <button type="button" className={m('pill')} style={{ color: 'var(--blue)' }} onClick={make}>
          <Ic i="plus" s={16} />
          New Agent
        </button>
      </div>
      <p className={m('sub')}>They run on your computers. You can talk to any of them from here</p>
      <Unreachable line="They pick up where they were when it’s back" />
      {bots.length > 0 ? (
        <div className={m('card')}>
          {bots.map((b) => {
            const now = saying(state, b, jobs.get(b.id));
            return (
              <div key={b.id} className={m('li ag-li')}>
                <button type="button" className={m('ag-go')} onClick={() => void nav.talk(b.id)}>
                  <Who id={b.id} name={b.name} s={40} color={now.color} />
                  <span className={m('grow two')}>
                    <b style={{ fontWeight: 500 }}>{b.name}</b>
                    <small className={m('clip')}>{now.words}</small>
                  </span>
                </button>
                <button type="button" className={m('ibtn')} aria-label={`About ${b.name}`} onClick={() => nav.go({ name: 'agent', id: b.id })}>
                  <Ic i="info" s={22} />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
      <Sec title="Make One by Saying What It Should Do" />
      <div className={m('card')} style={{ padding: 14 }}>
        <div className={m('muted')} style={{ fontSize: 14 }}>
          “Make an agent that chases invoices over 30 days late and asks me before each reminder”
        </div>
        <Btn kind="sm" style={{ marginTop: 12 }} onClick={make}>
          Start
        </Btn>
      </div>
      <div className={m('card')} style={{ marginTop: 10 }}>
        <Li icon="store" title="Get one from the Store" note="It installs on your computer" onClick={() => nav.go({ name: 'store' })} />
      </div>
    </Screen>
  );
}

/* ---------------------------------------------------------------- */
/* One agent                                                         */
/* ---------------------------------------------------------------- */

const steps = (now: number, all: readonly number[], most = Number.POSITIVE_INFINITY): number[] => [...new Set([...all.filter((n) => n <= most), now])].sort((a, b) => a - b);

export function AgentPage({ botId }: { botId: string }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const bot = botById(state, botId);
  const back = nav.from.name === 'chat' && state.thread?.botId === botId ? 'Chat' : backWord(nav.from);
  if (!bot) {
    return (
      <Screen id="agent" pad={48}>
        <Back onClick={nav.back}>{back}</Back>
        <p className={m('sub')}>That agent isn’t here any more</p>
      </Screen>
    );
  }
  return <One key={bot.id} bot={bot} back={back} />;
}

function One({ bot, back }: { bot: Bot; back: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const extras = useExtras();
  const half = useHalf();
  const { here } = useComputers();
  const model = useModelName(bot);
  const overview = useOverview();
  const [wallet, setWallet] = useState<BotWalletView | null>(null);
  const { runs, records } = useJobs(3, bot.id);
  const now = saying(state, bot, jobsNow(overview?.working ?? []).get(bot.id));
  const mine = (overview?.working ?? []).filter((r) => r.run.botId === bot.id);
  const waiting = state.pendingApprovals.filter((a) => a.botId === bot.id);
  const own = workspaceRuntime(state.engine, state.provider);
  const runtime = botRuntime(bot);
  const apps = bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined);
  const autos = state.routines.filter((r) => r.botId === bot.id);
  const repo = bot.repoId ? state.repos.find((r) => r.id === bot.repoId) : undefined;
  const rules = wallet?.wallet?.rules;
  const edit = extras.editAgent;

  useEffect(() => {
    let live = true;
    actions.transport.request('wallet.get', { botId: bot.id }).then(
      (w) => live && setWallet(w),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, bot.id]);

  const pick = (title: string, line: string, options: readonly Choice[], value: string, onPick: (key: string) => void): void => half.show(title, <Picker title={title} line={line} options={options} value={value} onPick={onPick} />);
  const setRules = (patch: Partial<SpendingRules>): void => {
    if (rules) void actions.ask('wallet.setRules', { botId: bot.id, rules: { ...rules, ...patch } }).then((w) => w && setWallet(w));
  };
  const money = rules
    ? {
        day: () =>
          pick(`${bot.name}’s Budget Each Day`, 'It can never spend more than this in a day', steps(rules.dailyUsd, [5, 20, 50, 100, 250, 500]).map((n) => ({ key: String(n), label: plainUsd(n) })), String(rules.dailyUsd), (v) =>
            setRules({ dailyUsd: Number(v), perPaymentUsd: Math.min(rules.perPaymentUsd, Number(v)), autoApproveUsd: Math.min(rules.autoApproveUsd, Number(v)) }),
          ),
        each: () =>
          pick('Most for One Payment', 'Even after you approve', steps(rules.perPaymentUsd, [1, 5, 20, 50, 100], rules.dailyUsd).map((n) => ({ key: String(n), label: plainUsd(n) })), String(rules.perPaymentUsd), (v) =>
            setRules({ perPaymentUsd: Number(v), autoApproveUsd: Math.min(rules.autoApproveUsd, Number(v)) }),
          ),
        auto: () =>
          pick(
            `Auto Approve for ${bot.name}`,
            'Payments this small go through without asking you',
            steps(rules.autoApproveUsd, [0, 0.1, 1, 5], rules.perPaymentUsd).map((n) => ({ key: String(n), label: n === 0 ? 'Off' : `Up to ${usd(n)} each`, note: n === 0 ? 'It asks before every payment' : undefined })),
            String(rules.autoApproveUsd),
            (v) => setRules({ autoApproveUsd: Number(v) }),
          ),
      }
    : null;
  const choices = workChoices(state.models, own, runtime);
  const pickModel = (): void =>
    pick(
      `${bot.name}’s Model`,
      'Each agent can use a different one',
      choices.map((c) => ({ key: c.runtime ?? '', label: c.name, note: c.needsSetup ? 'Set it up on your computer first' : c.line, lead: <RuntimeMark mark={c.mark} size={30} /> })),
      runtime ?? '',
      (key) => {
        const c = choices.find((x) => (x.runtime ?? '') === key);
        if (!c) return;
        if (c.needsSetup && extras.phone) actions.store.toast('info', `Set up ${c.name} on your computer first, in Settings`);
        else void chooseWork(actions, bot, c);
      },
    );
  const pickLeash = (): void =>
    pick(`When ${bot.name} Asks`, 'Paying, deleting and sending as you always ask', APPROVAL_POLICIES.map((p) => ({ key: p.value, label: p.label, note: p.blurb })), bot.approvalPolicy, (v) => void actions.updateBot(bot.id, { approvalPolicy: v as Bot['approvalPolicy'] }));

  return (
    <Screen id="agent" place={`agent:${bot.id}`} pad={48}>
      <Back onClick={nav.back}>{back}</Back>
      <Unreachable line="It picks up where it was when it’s back" />
      <div className={m('ag-hd')}>
        <Av id={bot.id} name={bot.name} s={72} />
        <b>{bot.name}</b>
        <small>{now.words}</small>
      </div>
      <div className={m('row')} style={{ gap: 10 }}>
        <Btn kind="white" onClick={() => void nav.talk(bot.id)}>
          Message
        </Btn>
        {mine.length > 0 ? <Btn onClick={() => void Promise.all(mine.map((r) => actions.interrupt(r.run.id)))}>Stop</Btn> : edit ? <Btn onClick={() => edit(bot)}>Edit</Btn> : null}
      </div>
      {waiting.length > 0 ? <Sec title="Waiting for You" /> : null}
      {waiting.map((a) => (
        <WaitCard key={a.id} approval={a} />
      ))}

      <Sec title="Money" end={rules ? <More onClick={() => nav.go({ name: 'wallet' })}>Wallet</More> : undefined} />
      <div className={m('card')}>
        {rules && wallet && money ? (
          <>
            <Setting title="Budget each day" note={<span className={m('num')}>{usd(Math.max(0, rules.dailyUsd - wallet.spent.todayUsd))} left today</span>} value={<span className={m('num')}>{plainUsd(rules.dailyUsd)}</span>} onClick={money.day} />
            <Setting title="Most for one payment" note="Even after you approve" value={<span className={m('num')}>{plainUsd(rules.perPaymentUsd)}</span>} onClick={money.each} />
            <Setting title="Auto approve" note={rules.autoApproveUsd > 0 ? 'Small payments go through by themselves' : 'It asks before every payment'} value={<span className={m('num')}>{rules.autoApproveUsd > 0 ? `Up to ${usd(rules.autoApproveUsd)}` : 'Off'}</span>} onClick={money.auto} />
          </>
        ) : (
          <Setting title="Budget each day" note={`${bot.name} has no wallet, so it can’t spend from one`} value="None" onClick={edit ? () => edit(bot, 'wallet') : undefined} />
        )}
      </div>

      <Sec title="Apps" />
      <div className={m('card')}>
        {apps.length === 0 ? <div className={m('li muted')}>{bot.name} doesn’t use any apps yet</div> : null}
        {apps.map((c) => (
          <Setting key={c.id} lead={<ConnectorTile kind={c.kind} size={32} />} title={c.label} value={bot.approvalPolicy === 'auto' ? 'On' : 'Asks to change'} onClick={edit ? () => edit(bot, 'approvals') : undefined} />
        ))}
      </div>

      <Sec title="On Its Computer" />
      <div className={m('card')}>
        <Setting title="When it asks" note={leashWords(bot.approvalPolicy)} value={null} onClick={pickLeash} />
        {repo ? <Setting title="Code" note="The folder it works in" value={repo.name} /> : null}
      </div>
      <p className={m('sub')} style={{ margin: '8px 4px 0' }}>
        Paying someone new, deleting and sending as you always ask
      </p>

      <Sec title="How It Runs" end={edit ? <More onClick={() => edit(bot)}>Edit</More> : undefined} />
      <div className={m('card')}>
        <Setting lead={<RuntimeMark mark={workMark(runtime, state.models, own)} size={32} />} title={model} note="The model it thinks with" value={null} onClick={pickModel} />
        <div className={m('li')}>
          <span style={{ width: 32, display: 'grid', placeItems: 'center', color: 'var(--t2)' }}>
            <Ic i="laptop" s={22} />
          </span>
          <span className={m('grow two')}>
            <span>{here}</span>
            <small>Where it works</small>
          </span>
        </div>
      </div>

      {autos.length > 0 ? (
        <>
          <Sec title="Automations" />
          <div className={m('card')}>
            {autos.map((r) => (
              <div key={r.id} className={m('li')}>
                <span className={m('grow two')}>
                  <span>{r.name}</span>
                  <small>{!r.enabled ? 'Off' : r.nextRunAt ? `Next: ${describeWhen(new Date(r.nextRunAt))}` : r.scheduleCron ? cronToEnglish(r.scheduleCron) : 'When you start it'}</small>
                </span>
                <Toggle label={r.name} on={r.enabled} onChange={(enabled) => void actions.updateRoutine(r.id, { enabled })} />
              </div>
            ))}
          </div>
        </>
      ) : null}

      {runs && runs.length > 0 ? (
        <>
          <Sec title="Recent Receipts" end={<More onClick={() => nav.go({ name: 'receipts' })}>All</More>} />
          <div className={m('card')}>
            {runs.map((r) => (
              <JobRow key={r.runId} run={r} said={saidOf(records.get(r.runId))} face={false} />
            ))}
          </div>
        </>
      ) : null}
      {presenceFor(state, bot.id).spendMtdUsd > 0 ? (
        <p className={m('sub')} style={{ margin: '12px 4px 0' }}>
          {usd(presenceFor(state, bot.id).spendMtdUsd)} on models this month
        </p>
      ) : null}
    </Screen>
  );
}

/** One finished job, as a row that opens its receipt. */
export function JobRow({ run, said, face = true }: { run: LedgerRun; said: ReturnType<typeof saidOf>; face?: boolean }): JSX.Element {
  const nav = useNav();
  return (
    <button type="button" className={m('li')} onClick={() => nav.open({ name: 'receipt', id: run.runId })}>
      {face ? <Av id={run.botId} name={run.botName} s={30} /> : null}
      <span className={m('grow two')}>
        <span className={m('clip')} style={{ fontSize: face ? 14 : 15 }}>
          {jobName(run)}
        </span>
        <small>
          {said ? (
            <>
              <span className={m('st', SAID[said][1])}>{SAID[said][0]}</span> ·{' '}
            </>
          ) : null}
          <span className={m('num')}>{whenShort(run.endedAt ?? run.startedAt)}</span>
        </small>
      </span>
      <Ic i="chev" s={16} />
    </button>
  );
}
