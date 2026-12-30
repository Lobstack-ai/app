import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { botTemplate, playProblem, playsFor, PLAY_STEPS_MAX, teamTemplate, type Bot, type Channel, type TeamPlay } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { teamTemplateOf } from '../../lib/channelTeam.js';
import { G, p } from '../p.js';
import { Btn, Grow, Pick, stage, Sure, Toggle } from '../parts.js';
import { checksWhat } from './jobRecord.js';
import { jobsAt } from './jobWords.js';
import { StepsEditor } from './StepsEditor.js';

/** The jobs a team knows: what each one gives you, who does it, who checks it, and where it waits for you. */

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export function playLine(play: Pick<TeamPlay, 'steps'>): string {
  const checks = play.steps.filter((s) => s.check).length;
  const yes = play.steps.filter((s) => s.ask).length;
  return [count(play.steps.length, 'step'), checks ? count(checks, 'check') : '', yes ? `your yes ${yes === 1 ? 'once' : yes === 2 ? 'twice' : `${yes} times`}` : ''].filter(Boolean).join(' · ');
}

export function Plays({ channel, members }: { channel: Channel; members: readonly Bot[] }): JSX.Element | null {
  const actions = useActions();
  const [open, setOpen] = useState<{ play: TeamPlay; edit: boolean; made: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  /* A team from before it knew any: the ones its kind has, with its own agents in them. */
  const template = teamTemplateOf(channel);
  const could = useMemo(() => {
    if (!template || channel.plays.length > 0) return [];
    const t = teamTemplate(template.id)!;
    return playsFor(t, (id) => members.find((b) => b.role.trim().toLowerCase() === roleOf(id))?.id);
  }, [template, channel.plays.length, members]);
  const keep = async (plays: TeamPlay[]): Promise<boolean> => {
    setBusy(true);
    const got = await actions.ask('channel.update', { channelId: channel.id, plays });
    setBusy(false);
    if (got) actions.store.putChannel(got);
    return Boolean(got);
  };
  const blank = (): TeamPlay => ({ id: `job-${Date.now().toString(36)}`, name: '', line: '', about: 'What is it about?', capUsd: null, steps: [{ botId: members[0]!.id, part: '', ask: false, check: false }] });
  if (members.length === 0) return null;
  return (
    <div>
      <div className={p('sh')}>
        <b>Jobs It Knows</b>
        <Grow />
        <Btn kind="ghost sm" onClick={() => setOpen({ play: blank(), edit: true, made: true })}>
          New Job
        </Btn>
      </div>
      {channel.plays.length === 0 ? (
        <div className={`${p('panel pad')} os-pl-none`}>
          <span className={p('two grow')}>
            <span>{could.length > 0 ? `${could.map((x) => x.name).join(', ')}` : 'None yet'}</span>
            <small className={p('muted')}>{could.length > 0 ? 'Jobs for a team like this one, in steps. One agent does the work and another checks it' : 'A job is a few steps that run in order. One agent does the work and another checks it'}</small>
          </span>
          {could.length > 0 ? (
            <Btn kind="white" disabled={busy} onClick={() => void keep(could)}>
              Add {could.length === 1 ? 'It' : 'Them'}
            </Btn>
          ) : null}
        </div>
      ) : (
        <div className="os-pl">
          {channel.plays.map((play) => (
            <button key={play.id} type="button" className="os-pl-1" onClick={() => setOpen({ play, edit: false, made: false })}>
              <b>{play.name}</b>
              <span>{play.line}</span>
              <span className="os-pl-f">
                <span className="os-pl-w">
                  {[...new Set(play.steps.map((s) => s.botId))].map((id) => {
                    const b = members.find((x) => x.id === id);
                    return b ? <BotSigil key={id} id={id} name={b.name} size={22} /> : null;
                  })}
                </span>
                <small>{playLine(play)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {open ? (
        <PlaySheet
          key={open.play.id}
          channel={channel}
          members={members}
          {...open}
          onKeep={(play) => keep(channel.plays.some((x) => x.id === play.id) ? channel.plays.map((x) => (x.id === play.id ? play : x)) : [...channel.plays, play])}
          onRemove={() => void keep(channel.plays.filter((x) => x.id !== open.play.id)).then((ok) => ok && setOpen(null))}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

/* A team made earlier is matched by what its agents are for, which survives a new name. */
const roleOf = (templateId: string): string => (botTemplate(templateId)?.role ?? '\u0000').trim().toLowerCase();

const CAPS: ReadonlyArray<readonly [string, string]> = [
  ['0', 'No limit'],
  ['1', '$1'],
  ['5', '$5'],
  ['10', '$10'],
  ['25', '$25'],
  ['100', '$100'],
];
let keys = 0;

function PlaySheet({ channel, members, play, edit: editing, made, onKeep, onRemove, onClose }: { channel: Channel; members: readonly Bot[]; play: TeamPlay; edit: boolean; made: boolean; onKeep: (play: TeamPlay) => Promise<boolean>; onRemove: () => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [now, setNow] = useState(play);
  const [steps, setSteps] = useState(() => play.steps.map((s) => ({ ...s, key: (keys += 1) })));
  const [edit, setEdit] = useState(editing);
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const name = (id: string): string => botById(state, id)?.name ?? 'Nobody';
  useEffect(() => (field.current ?? box.current)?.focus({ preventScroll: true }), [edit]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu') || sure) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose, sure]);
  const real = steps.filter((s) => s.part.trim());
  const gone = real.find((s) => !members.some((b) => b.id === s.botId));
  const wrong = playProblem(real) ?? (gone ? `“${gone.part}” has nobody. Pick an agent for it` : null);

  const keep = async (): Promise<void> => {
    if (busy || wrong || !now.name.trim()) return;
    setBusy(true);
    const next = { ...now, name: now.name.trim(), steps: real.map(({ botId, part, ask, check }) => ({ botId, part: part.trim(), ask, check })) };
    const ok = await onKeep(next);
    setBusy(false);
    if (!ok) return;
    setNow(next);
    setEdit(false);
  };
  const start = async (): Promise<void> => {
    if (busy || wrong || !about.trim()) return;
    setBusy(true);
    const got = await actions.ask('relay.start', { text: about.trim(), channelId: channel.id, play: now.id, steps: real.map(({ botId, part, ask, check }) => ({ botId, part: part.trim(), ask, check })), ...(now.capUsd ? { capUsd: now.capUsd } : {}) });
    setBusy(false);
    if (!got) return;
    jobsAt.put(got);
    onClose();
    void actions.openThread(got.threadId);
  };

  return createPortal(
    <div id="plan" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className={`${p('planbox')} os-ps`}
        role="dialog"
        aria-modal="true"
        aria-label={now.name || 'New job'}
        onSubmit={(e) => {
          e.preventDefault();
          void (edit ? keep() : start());
        }}
      >
        <div className={p('pb-h')}>
          <span className={p('two grow')}>
            <b>{edit ? (made ? 'New Job' : `Change ${play.name}`) : now.name}</b>
            <small className={p('muted')}>{edit ? 'Steps run in order. Each agent gets what the one before it made' : now.line}</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </Btn>
        </div>
        {edit ? (
          <div className="os-ps-n">
            <label className={p('fld')}>
              <span>Name</span>
              <input ref={field} value={now.name} maxLength={60} placeholder="Friday report" onChange={(e) => setNow({ ...now, name: e.target.value })} />
            </label>
            <label className={p('fld')}>
              <span>What you end up with</span>
              <input value={now.line} maxLength={160} placeholder="One page on how the week went" onChange={(e) => setNow({ ...now, line: e.target.value })} />
            </label>
          </div>
        ) : (
          <label className={`${p('fld')} os-ps-a`}>
            <span>{now.about || 'What is it about?'}</span>
            {/* Grows with what is pasted, and keeps its line breaks: a customer's email is not one line. */}
            <textarea
              ref={box}
              rows={3}
              value={about}
              maxLength={2000}
              onChange={(e) => setAbout(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
            />
          </label>
        )}
        <div className={p('pb-l', edit && 'ed')}>
          {edit ? (
            <StepsEditor
              list={steps}
              bots={members}
              max={PLAY_STEPS_MAX}
              onChange={setSteps}
              onNew={() => ({ key: (keys += 1), botId: members[0]!.id, part: '', ask: false, check: false })}
              under={(s, change) => {
                const at = steps.indexOf(s);
                const whose = checksWhat(steps, at);
                /* Its own work it can't check, so there is nothing to offer until another agent has the step. */
                return whose >= 0 && (s.check || steps[whose]!.botId !== s.botId) ? (
                  <div className="os-ps-c">
                    <Toggle label={`Step ${at + 1} checks ${name(steps[whose]!.botId)}’s work`} on={s.check} onChange={(check) => change({ check })} />
                    <small className={p('muted')}>{s.check && steps[whose]!.botId === s.botId ? 'Pick another agent. Nobody checks their own work' : `Checks ${name(steps[whose]!.botId)}’s work, and can send it back`}</small>
                  </div>
                ) : null;
              }}
            />
          ) : (
            steps.map((s, i) => {
              const whose = checksWhat(steps, i);
              return (
                <div key={s.key} className={p('pb-s')}>
                  <span className={p('pn')}>{i + 1}</span>
                  <BotSigil id={s.botId} name={name(s.botId)} size={28} />
                  <span className={p('two grow')}>
                    <span>{s.part}</span>
                    <small className={p('muted')}>{s.check && whose >= 0 ? `${name(s.botId)} checks ${name(steps[whose]!.botId)}’s work` : name(s.botId)}</small>
                  </span>
                  {s.ask ? <small className={p('amb')}>Waits for you</small> : null}
                </div>
              );
            })
          )}
        </div>
        <div className={p('pb-f')}>
          {edit ? (
            <>
              {made ? null : (
                <Btn kind="ghost" onClick={() => setSure(true)}>
                  Delete Job…
                </Btn>
              )}
              <small className={p(wrong && real.length > 0 ? 'amb grow' : 'muted grow')}>{real.length > 0 && wrong ? wrong.replace(/\.$/, '') : ''}</small>
              <Btn onClick={() => (made ? onClose() : (setSteps(now.steps.map((s) => ({ ...s, key: (keys += 1) }))), setEdit(false)))}>Cancel</Btn>
              <button type="submit" className={p('btn white')} disabled={busy || wrong !== null || !now.name.trim()}>
                Save Job
              </button>
            </>
          ) : (
            <>
              <span className="os-ps-l">
                <small className={p('muted')}>Spend up to</small>
                <Pick label="The most this job may spend on models" value={String(now.capUsd ?? 0)} options={CAPS.some(([v]) => Number(v) === (now.capUsd ?? 0)) ? CAPS : [...CAPS, [String(now.capUsd), `$${now.capUsd}`]]} onPick={(v) => setNow({ ...now, capUsd: Number(v) || null })} />
              </span>
              <small className={p(wrong ? 'amb grow' : 'muted grow')}>{wrong ? wrong.replace(/\.$/, '') : 'Anything that sends or pays still asks you'}</small>
              <Btn onClick={() => setEdit(true)}>Change Steps</Btn>
              <button type="submit" className={p('btn white')} disabled={busy || wrong !== null || !about.trim()}>
                Start
              </button>
            </>
          )}
        </div>
      </form>
      {sure ? (
        <Sure title={`Delete ${play.name}?`} yes="Delete Job" onClose={() => setSure(false)} onYes={onRemove}>
          The team forgets these steps. Jobs it already ran stay where they are
        </Sure>
      ) : null}
    </div>,
    stage(),
  );
}
