import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import type { Glyph } from '../glyphs.js';
import { Face, useMe } from '../os/settings/me.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { Opening } from './Workspaces.js';

/** Another place for agents to work: a company of its own on this computer, or a server of the person's. */

type Where = 'here' | 'cloud' | 'server' | 'box';
const PLACES: Record<Where, { i: Glyph; name: string; note: string; no?: string }> = {
  here: { i: 'desk', name: 'This computer', note: 'Its own agents and files' },
  cloud: { i: 'cloud', name: 'Lobstack cloud', note: 'Open it from any screen', no: 'Lobstack can’t run a computer in its cloud for you yet. Pick another place' },
  server: { i: 'term', name: 'Your own server', note: 'Linux, with Docker' },
  box: { i: 'box', name: 'A Lobstack Computer', note: 'On your desk, private', no: 'There is no Lobstack Computer on your network. Pick another place' },
};
const COMMAND = `git clone https://github.com/Lobstack-ai/app\ncd app\ncp .env.example .env    # set HARNESS_TOKEN\ndocker compose up -d`;
const STEPS = ['Making a private place for it', 'Copying agents (rules only)', 'Opening it for you'] as const;

export function Deploy({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const me = useMe();
  const from = { id: state.activeWorkspaceId, name: state.workspace?.name?.trim() || 'This computer' };
  const bots = state.bots.filter((b) => !b.archived);
  const [name, setName] = useState('');
  const [where, setWhere] = useState<Where>('here');
  const [bring, setBring] = useState<readonly Id[]>([]);
  const [step, setStep] = useState<'form' | 'review' | 'server' | 'progress' | 'done'>('form');
  const [at, setAt] = useState(0);
  const [stood, setStood] = useState(from);
  const [names, setNames] = useState<string[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const it = PLACES[where];
  const called = name.trim() || 'New environment';

  const make = async (): Promise<void> => {
    setStep('progress');
    setStood(from);
    setNames(bots.filter((b) => bring.includes(b.id)).map((b) => b.name));
    try {
      const pack = bring.length > 0 ? await actions.transport.request('pack.export', { botIds: [...bring], knowledge: false }) : null;
      const made = await actions.createWorkspace(called);
      if (!made.ok) throw new Error(made.message);
      setAt(1);
      if (pack && !(await actions.importPack(pack.text, []))) throw new Error(`${called} is ready, but its agents weren’t copied. Export them to a file and import them there`);
      setAt(2);
      setStep('done');
    } catch (err) {
      actions.store.toast('warn', err instanceof Error ? err.message : String(err));
      onClose();
    }
  };
  const back = async (): Promise<void> => {
    setOpening(stood.name);
    if (stood.id) await actions.switchWorkspace(stood.id);
    onClose();
  };
  if (opening) return createPortal(<Opening name={opening} />, stage());
  const rows = [
    ['Where', it.name],
    ['Who', me.name],
    ['Agents', bring.length > 0 ? `${bots.filter((b) => bring.includes(b.id)).map((b) => b.name).join(', ')} · rules only` : 'It starts with its own'],
    ['Cost', 'Nothing from Lobstack'],
  ] as const;
  return createPortal(
    <div
      id="deploy"
      onPointerDown={(e) => e.target === e.currentTarget && step !== 'progress' && onClose()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || step === 'progress') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className={p('dpbox enter')} role="dialog" aria-modal="true" aria-label="Deploy an environment">
        {step === 'form' ? (
          <>
            <div className={p('row')} style={{ marginBottom: 14 }}>
              <b className={p('grow')} style={{ fontSize: 18 }}>
                Deploy an Environment
              </b>
              <button type="button" className={p('tbtn')} aria-label="Close" onClick={onClose}>
                <G i="x" s={16} />
              </button>
            </div>
            <label className={p('dpl')}>
              Name
              <input id="dp-name" autoFocus value={name} maxLength={60} placeholder="New environment" onChange={(e) => setName(e.target.value)} />
            </label>
            <div className={p('dpl')}>Where it runs</div>
            <div className={p('row g8')}>
              {(Object.keys(PLACES) as Where[]).map((k) => (
                <button key={k} type="button" className={p('dpopt', where === k && 'on')} aria-pressed={where === k} onClick={() => setWhere(k)}>
                  <G i={PLACES[k].i} s={20} />
                  <b>{PLACES[k].name}</b>
                  <small className={p('muted')}>{PLACES[k].note}</small>
                </button>
              ))}
            </div>
            {it.no ? (
              <small className={p('muted')} style={{ display: 'block', marginTop: 8 }} role="status">
                {it.no}
              </small>
            ) : null}
            <div className={p('dpl')}>Who can use it</div>
            <div className={p('frow wide')}>
              <span className={p('row g8')}>
                <Face size={24} />
                {me.name}
              </span>
              <span className={p('muted sm')}>Owner</span>
            </div>
            <div className={p('dpl')}>Bring agents from {from.name}</div>
            {bots.map((b) => {
              const on = bring.includes(b.id);
              return (
                <button key={b.id} type="button" className={p('frow wide dpchk')} style={{ width: '100%' }} role="checkbox" aria-checked={on} onClick={() => setBring(on ? bring.filter((x) => x !== b.id) : [...bring, b.id])}>
                  <span className={p('row g8')}>
                    <span className={p('cb', on && 'on')}>{on ? <G i="check" s={12} /> : null}</span>
                    <BotSigil id={b.id} name={b.name} size={22} />
                    {b.name}
                  </span>
                  <span />
                </button>
              );
            })}
            <small className={p('muted')} style={{ display: 'block', marginTop: 6 }}>
              Copies their rules and settings, not their files
            </small>
            <div className={p('row g8')} style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
              <small className={p('muted grow')}>Nothing is created until you’ve looked at it</small>
              <Btn kind="ghost" onClick={onClose}>
                Cancel
              </Btn>
              <Btn kind="white" disabled={it.no !== undefined} onClick={() => setStep('review')}>
                Review and Deploy
              </Btn>
            </div>
          </>
        ) : step === 'review' ? (
          <>
            <b style={{ fontSize: 18 }}>Create {called}?</b>
            <div className={p('muted')} style={{ margin: '4px 0 14px', lineHeight: '20px' }}>
              {where === 'server' ? 'LobstackOS installs on your server. Lobstack doesn’t bill for the server.' : 'It runs on this computer, next to what is already here, and keeps to itself.'}
            </div>
            {rows.map(([a, b]) => (
              <div key={a} className={p('frow wide')}>
                <span className={p('muted')}>{a}</span>
                <span>{b}</span>
              </div>
            ))}
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              <Btn kind="ghost" onClick={() => setStep('form')}>
                Back
              </Btn>
              <span className={p('grow')} />
              <Btn kind="white" onClick={() => (where === 'server' ? setStep('server') : void make())}>
                Deploy
              </Btn>
            </div>
          </>
        ) : step === 'server' ? (
          <>
            <b style={{ fontSize: 18 }}>Run This on Your Linux Server</b>
            <div className={p('muted')} style={{ margin: '4px 0 12px', lineHeight: '20px' }}>
              It installs LobstackOS and starts it. Then open your server’s address in any browser, with the token you set
            </div>
            <pre className={p('lobcode')}>{COMMAND}</pre>
            <div className={p('row g8')} style={{ marginTop: 14 }}>
              <Btn onClick={() => void copyText(COMMAND).then((ok) => ok && actions.store.toast('info', 'Copied'))}>Copy</Btn>
              <span className={p('grow')} />
              <Btn kind="white" onClick={onClose}>
                Done
              </Btn>
            </div>
            {bring.length > 0 ? (
              <small className={p('muted')} style={{ display: 'block', marginTop: 8 }}>
                To bring your agents, use File › Export Agents to a File, then import it there
              </small>
            ) : null}
          </>
        ) : (
          <>
            <div className={p('row g12')} style={{ marginBottom: 14 }}>
              <span className={p('sico big')}>
                <G i="desk" s={20} />
              </span>
              <span className={p('two grow')}>
                <b style={{ fontSize: 16 }}>{called}</b>
                <span className={p('muted')}>{step === 'done' ? 'Ready' : 'A few seconds left'}</span>
              </span>
            </div>
            <div className={p('pbar')} style={{ height: 6, marginBottom: 12 }}>
              <i style={{ width: `${step === 'done' ? 100 : Math.round((at / STEPS.length) * 100)}%` }} />
            </div>
            {STEPS.filter((_, i) => i !== 1 || names.length > 0).map((s) => {
              const i = STEPS.indexOf(s);
              const ok = step === 'done' || i < at;
              return (
                <div key={s} className={p('dpstep', ok ? 'ok' : i === at && 'now')}>
                  <i>{ok ? <G i="check" s={12} /> : null}</i>
                  <span>{s}</span>
                </div>
              );
            })}
            {step === 'done' ? (
              <>
                <div className={p('card')} style={{ marginTop: 14 }}>
                  <b>It’s in the Top Bar Now</b>
                  <div className={p('muted sm')} style={{ marginTop: 4, lineHeight: '18px' }}>
                    You’re in it. Go back to {stood.name} any time from the same menu, or from your phone
                  </div>
                </div>
                <div className={p('row g8')} style={{ marginTop: 14 }}>
                  <span className={p('grow')} />
                  <Btn kind="ghost" onClick={() => void back()}>
                    Go Back
                  </Btn>
                  <Btn kind="white" onClick={onClose}>
                    Open It
                  </Btn>
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
    </div>,
    stage(),
  );
}
