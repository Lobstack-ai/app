import { useState } from 'react';
import { BOT_TEMPLATES, pickByRules, type Bot } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { RuntimeMark } from '../components/RuntimeList.js';
import { APPROVAL_POLICIES, leashWords } from '../lib/policy.js';
import { workChoices, workspaceRuntime } from '../lib/runtimes.js';
import { freeName, topJobs, type StarterJob } from '../lib/starterJobs.js';
import { BLANK, jobDraft, makeAgent, type Draft } from '../views/FirstBot.js';
import { useComputers } from './data.js';
import { useNav } from './nav.js';
import { Btn, Picker, Sec, SheetTop, useHalf } from './parts.js';
import { Ic, m } from './m.js';

/**
 * A new agent, by saying what it should do: your words, then what it will be
 * (change anything), then it is on. Nothing is made before the second step's
 * button.
 */

const STEPS = 3;

const letters = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('') || '?';

/** A name for a job in someone's own words: the written-up agent it is most like, or a plain one. */
export function nameFor(text: string, taken: readonly string[]): string {
  const like = pickByRules(text, BOT_TEMPLATES.map((t) => ({ id: t.id, name: t.name, role: t.role, systemPrompt: t.systemPrompt, apps: [] })));
  return freeName(BOT_TEMPLATES.find((t) => t.id === like?.botId)?.name ?? 'Helper', taken);
}

export function draftFor(text: string, name: string): Draft {
  const words = text.trim();
  return { ...BLANK, name, role: words.length > 140 ? `${words.slice(0, 139)}…` : words, systemPrompt: `Your job, in the words of the person you work for:\n\n${words}` };
}

export function NewAgent(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const half = useHalf();
  const { here } = useComputers();
  const [at, setAt] = useState(0);
  const [text, setText] = useState('');
  const [job, setJob] = useState<StarterJob | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [runtime, setRuntime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Bot | null>(null);
  const names = state.bots.map((b) => b.name);
  const own = workspaceRuntime(state.engine, state.provider);
  const choices = workChoices(state.models, own, runtime);
  const model = choices.find((c) => c.runtime === runtime) ?? choices[0];
  const taken = names.some((n) => n.trim().toLowerCase() === draft.name.trim().toLowerCase());

  const next = (): void => {
    setDraft(job ? jobDraft(job, state.skills, state.connectors, names) : draftFor(text, nameFor(text, names)));
    setAt(1);
  };
  const make = async (): Promise<void> => {
    if (busy || taken || !draft.name.trim()) return;
    setBusy(true);
    const bot = await makeAgent(actions, draft, { open: false });
    if (bot && runtime !== null) await actions.updateBot(bot.id, { runtime });
    setBusy(false);
    if (!bot) return;
    setMade(bot);
    setAt(2);
  };
  const patch = (p: Partial<Draft>): void => setDraft((d) => ({ ...d, ...p }));
  const close = (): void => {
    nav.close();
    if (made) nav.go({ name: 'agents' });
  };

  let body: JSX.Element;
  let foot: JSX.Element;
  if (at === 0) {
    body = (
      <>
        <h1 className={m('h1')} style={{ fontSize: 28, marginTop: 4 }}>
          New Agent
        </h1>
        <p className={m('sub')}>Say what it should do, like you’d tell a person</p>
        <div className={m('na-box')}>
          <textarea
            id="m-na-in"
            rows={4}
            value={text}
            placeholder="What should it do?"
            aria-label="What should it do?"
            onChange={(e) => {
              setJob(null);
              setText(e.target.value);
            }}
          />
        </div>
        <Sec title="Or Start from One of These" />
        <div className={m('na-ex')}>
          {topJobs().map((j) => (
            <button
              key={j.id}
              type="button"
              className={m('card na-e')}
              aria-pressed={job?.id === j.id}
              onClick={() => {
                setJob(j);
                setText(`${j.ask}. ${j.blurb}`);
              }}
            >
              {j.ask}
              <small className={m('muted')} style={{ display: 'block', fontSize: 13 }}>
                {j.blurb}
              </small>
            </button>
          ))}
        </div>
      </>
    );
    foot = (
      <Btn kind="white" disabled={!text.trim()} onClick={next}>
        Continue
      </Btn>
    );
  } else if (at === 1) {
    body = (
      <>
        <h1 className={m('h1')} style={{ fontSize: 28, marginTop: 4 }}>
          Here’s Your Agent
        </h1>
        <p className={m('sub')}>Change anything before it starts</p>
        <div className={m('card na-who')}>
          <span className={m('na-av')}>{letters(draft.name)}</span>
          <span className={m('two grow')}>
            <input value={draft.name} aria-label="Name" maxLength={60} onChange={(e) => patch({ name: e.target.value })} />
            <small className={m(taken ? 'tr-mv' : 'muted')}>{taken ? 'You already have an agent with that name' : text.trim()}</small>
          </span>
        </div>
        <div className={m('card')}>
          <div className={m('kv')}>
            <span>Runs on</span>
            <span>{here}</span>
          </div>
          <button
            type="button"
            className={m('kv na-row')}
            onClick={() =>
              half.show(
                'Which model it thinks with',
                <Picker
                  title="Which Model It Thinks With"
                  line="Each agent can use a different one"
                  options={choices.map((c) => ({ key: c.runtime ?? '', label: c.name, note: c.needsSetup ? 'Set it up on your computer first' : c.line, lead: <RuntimeMark mark={c.mark} size={30} /> }))}
                  value={runtime ?? ''}
                  onPick={(key) => {
                    const c = choices.find((x) => (x.runtime ?? '') === key);
                    if (c?.needsSetup) actions.store.toast('info', `Set up ${c.name} first, in Settings`);
                    else setRuntime(c?.runtime ?? null);
                  }}
                />,
              )
            }
          >
            <span>Thinks with</span>
            <span className={m('na-m')}>
              {model ? <RuntimeMark mark={model.mark} size={20} /> : null}
              {model?.name}
              <Ic i="chev" s={14} />
            </span>
          </button>
        </div>
        <Sec title="What It Can Do Alone" />
        <div className={m('card')}>
          <button
            type="button"
            className={m('li')}
            onClick={() =>
              half.show(
                'When it asks',
                <Picker title="When It Asks" line="Paying, deleting and sending as you always ask" options={APPROVAL_POLICIES.map((p) => ({ key: p.value, label: p.label, note: p.blurb }))} value={draft.approvalPolicy} onPick={(v) => patch({ approvalPolicy: v as Draft['approvalPolicy'] })} />,
              )
            }
          >
            <span className={m('grow two')}>
              <span>Changing things</span>
              <small>{leashWords(draft.approvalPolicy)}</small>
            </span>
            <span className={m('ag-v')}>
              <Ic i="chev" s={16} />
            </span>
          </button>
          <div className={m('li')}>
            <span className={m('grow two')}>
              <span>Paying, deleting, sending as you</span>
              <small>Always asks, whatever you pick</small>
            </span>
            <span className={m('pill')} style={{ fontSize: 12 }}>
              Asks you
            </span>
          </div>
        </div>
      </>
    );
    foot = (
      <Btn kind="white" disabled={busy || taken || !draft.name.trim()} onClick={() => void make()}>
        {busy ? 'Starting…' : `Start ${draft.name.trim() || 'It'}`}
      </Btn>
    );
  } else {
    const name = made?.name ?? draft.name;
    body = (
      <div className={m('na-done')}>
        <span className={m('mo-ok')}>
          <Ic i="check" s={34} />
        </span>
        <h1 className={m('h1')} style={{ fontSize: 28, textAlign: 'center' }}>
          {name} Is On
        </h1>
        <p className={m('sub')} style={{ textAlign: 'center' }}>
          It runs on {here}. It {leashWords(draft.approvalPolicy).replace(/^./, (c) => c.toLowerCase())}, and anything it asks shows in Today
        </p>
      </div>
    );
    foot = (
      <>
        <Btn kind="white" onClick={() => made && void nav.talk(made.id, job?.firstTask)}>
          Talk to {name}
        </Btn>
        <Btn onClick={close}>Done</Btn>
      </>
    );
  }

  return (
    <>
      <SheetTop
        back={at === 1 ? 'Back' : 'Agents'}
        onBack={at === 1 ? () => setAt(0) : close}
        end={
          <>
            {at < 2 ? (
              <div className={m('na-dots')} aria-label={`Step ${at + 1} of ${STEPS}`}>
                {Array.from({ length: STEPS }, (_, i) => (
                  <i key={i} className={m(i <= at && 'on')} />
                ))}
              </div>
            ) : (
              <span />
            )}
            <span style={{ width: 60 }} />
          </>
        }
      />
      <div className={m('sh-body')}>{body}</div>
      <div className={m('sh-foot')}>{foot}</div>
    </>
  );
}
