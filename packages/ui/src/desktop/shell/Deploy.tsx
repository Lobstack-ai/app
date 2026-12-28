import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Btn, Link, stage } from '../parts.js';
import { Opening } from './Workspaces.js';

/** Another place for agents to work: a company of its own on this computer, or a server of the person's. */

type Where = 'here' | 'server' | 'cloud' | 'box';
/** `soon`: not built yet, and it says so instead of being offered. */
const PLACES: Record<Where, { i: Glyph; name: string; note: string; soon?: true }> = {
  here: { i: 'desk', name: 'This Computer', note: 'Ready in a few seconds. Agents work while it’s on' },
  server: { i: 'term', name: 'Your Own Server', note: 'Linux with Docker. Agents work day and night' },
  cloud: { i: 'cloud', name: 'Lobstack Cloud', note: 'Hosted for you, open from any screen', soon: true },
  box: { i: 'box', name: 'Lobstack Computer', note: 'A small computer on your desk', soon: true },
};
const COMMAND = `git clone https://github.com/Lobstack-ai/app\ncd app\ncp .env.example .env    # set HARNESS_TOKEN\ndocker compose up -d`;
const STEPS = ['Making a private place for it', 'Copying agents', 'Opening it for you'] as const;

export function Deploy({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const from = { id: state.activeWorkspaceId, name: state.workspace?.name?.trim() || 'This computer' };
  const bots = state.bots.filter((b) => !b.archived);
  const [name, setName] = useState('');
  const [where, setWhere] = useState<Where>('here');
  const [bring, setBring] = useState<readonly Id[]>([]);
  const [step, setStep] = useState<'form' | 'progress' | 'done'>('form');
  const [at, setAt] = useState(0);
  const [stood, setStood] = useState(from);
  const [copying, setCopying] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const called = name.trim();
  const taken = state.workspaces.some((w) => w.name.trim().toLowerCase() === called.toLowerCase()) && step === 'form';
  const all = bots.length > 0 && bots.every((b) => bring.includes(b.id));

  const make = async (): Promise<void> => {
    if (!called || taken) return;
    setStep('progress');
    setAt(0);
    setWrong(null);
    setStood(from);
    setCopying(bring.length > 0);
    let made = false;
    try {
      const pack = bring.length > 0 ? await actions.transport.request('pack.export', { botIds: [...bring], knowledge: false }) : null;
      const it = await actions.createWorkspace(called);
      if (!it.ok) throw new Error(it.message);
      made = true;
      setAt(1);
      if (pack && !(await actions.importPack(pack.text, []))) throw new Error('Its agents weren’t copied. Export them to a file in the other computer, then import them here');
      setStep('done');
    } catch (err) {
      setWrong((err instanceof Error ? err.message : String(err)).replace(/\.$/, ''));
      setStep(made ? 'done' : 'form');
    }
  };
  const back = async (): Promise<void> => {
    setOpening(stood.name);
    if (stood.id) await actions.switchWorkspace(stood.id);
    onClose();
  };
  if (opening) return createPortal(<Opening name={opening} />, stage());
  const steps = STEPS.filter((_, i) => i !== 1 || copying);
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
      {step === 'form' ? (
        <form
          className={`${p('dpbox enter')} dep`}
          role="dialog"
          aria-modal="true"
          aria-label="Deploy an environment"
          onSubmit={(e) => {
            e.preventDefault();
            if (where === 'here') void make();
          }}
        >
          <div className="dep-top">
            <span className={p('two grow')}>
              <b>Deploy an Environment</b>
              <span className={p('muted')}>Another computer for agents, with its own files and receipts</span>
            </span>
            <button type="button" className={p('tbtn')} aria-label="Close" onClick={onClose}>
              <G i="x" s={16} />
            </button>
          </div>

          <div className="dep-l" id="dep-where">
            Where it runs
          </div>
          <div className="dep-places" role="radiogroup" aria-labelledby="dep-where">
            {(Object.keys(PLACES) as Where[]).map((k) => {
              const it = PLACES[k];
              return (
                <button key={k} type="button" role="radio" aria-checked={where === k} disabled={it.soon} onClick={() => setWhere(k)}>
                  <G i={it.i} s={20} />
                  <span className={p('two grow')}>
                    <span>{it.name}</span>
                    <small className={p('muted')}>{it.note}</small>
                  </span>
                  {it.soon ? <small className={p('muted')}>Not ready yet</small> : <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {where === 'here' ? (
            <>
              <label className="dep-l">
                Name
                <input id="dp-name" autoFocus value={name} maxLength={60} placeholder="A company, a client, home" autoComplete="off" aria-invalid={taken || undefined} onChange={(e) => setName(e.target.value)} />
              </label>
              {taken ? (
                <small className={p('errt')} role="alert">
                  You already have one called {called}
                </small>
              ) : null}
              {bots.length > 0 ? (
                <>
                  <div className="dep-l dep-lr">
                    <span>Copy agents from {from.name}</span>
                    {bots.length > 1 ? <Link onClick={() => setBring(all ? [] : bots.map((b) => b.id))}>{all ? 'None' : 'All'}</Link> : null}
                  </div>
                  <div className={p('ws-ags')}>
                    {bots.map((b) => {
                      const on = bring.includes(b.id);
                      return (
                        <button key={b.id} type="button" className={p('ws-ag', on && 'on')} aria-pressed={on} onClick={() => setBring(on ? bring.filter((x) => x !== b.id) : [...bring, b.id])}>
                          <BotSigil id={b.id} name={b.name} size={22} />
                          <span>{b.name}</span>
                          {on ? <G i="check" s={14} /> : null}
                        </button>
                      );
                    })}
                  </div>
                  <small className={`${p('muted')} dep-n`}>Their rules and settings come along. Their files and memory stay in {from.name}</small>
                </>
              ) : null}
            </>
          ) : (
            <>
              <div className="dep-l dep-lr">
                <span>Run this on your server</span>
                <Link onClick={() => void copyText(COMMAND).then((ok) => ok && actions.store.toast('info', 'Copied'))}>Copy</Link>
              </div>
              <pre className={p('lobcode')}>{COMMAND}</pre>
              <small className={`${p('muted')} dep-n`}>Then open your server’s address in a browser and enter the token you set. To bring agents, use File › Export Agents to a File and import it there</small>
            </>
          )}
          {wrong ? (
            <p className={p('errt')} role="alert">
              {wrong}
            </p>
          ) : null}
          <div className="dep-ft">
            <small className={p('muted grow')}>{where === 'here' ? 'Free. Only you can use it until you share it' : 'Lobstack doesn’t charge for your server'}</small>
            {where === 'here' ? (
              <>
                <Btn kind="ghost" onClick={onClose}>
                  Cancel
                </Btn>
                <button type="submit" className={p('btn white')} disabled={!called || taken}>
                  Deploy
                </button>
              </>
            ) : (
              <Btn kind="white" onClick={onClose}>
                Done
              </Btn>
            )}
          </div>
        </form>
      ) : (
        <div className={`${p('dpbox enter')} dep`} role="dialog" aria-modal="true" aria-label={called}>
          <div className="dep-top">
            <span className={p('two grow')}>
              <b>{called}</b>
              <span className={p('muted')}>{step === 'done' ? (wrong ? 'Ready, but without your agents' : 'Ready. You’re in it now') : 'Getting it ready'}</span>
            </span>
          </div>
          <div style={{ marginTop: 14 }}>
            {steps.map((s) => {
              const i = STEPS.indexOf(s);
              const missed = step === 'done' && wrong !== null && i === 1;
              const ok = !missed && (step === 'done' || i < at);
              return (
                <div key={s} className={p('dpstep', ok ? 'ok' : (missed || i === at) && 'now')}>
                  <i>{ok ? <G i="check" s={12} /> : null}</i>
                  <span>{s}</span>
                </div>
              );
            })}
          </div>
          {step === 'done' ? (
            <>
              {wrong ? (
                <p className={p('errt')} role="alert">
                  {wrong}
                </p>
              ) : (
                <small className={`${p('muted')} dep-n`}>Move between your computers from the top bar, any time</small>
              )}
              <div className="dep-ft">
                <span className={p('grow')} />
                <Btn kind="ghost" onClick={() => void back()}>
                  Back to {stood.name}
                </Btn>
                <Btn kind="white" onClick={onClose}>
                  Stay Here
                </Btn>
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>,
    stage(),
  );
}
