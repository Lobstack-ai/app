import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLOUD_HOST, type CloudView, type Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import { openUrl } from '../../lib/openUrl.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { LogIn } from '../os/settings/LogIn.js';
import { Btn, Link, stage } from '../parts.js';
import { cloudSays, useCloud } from './cloud.js';
import { Opening } from './Workspaces.js';

/** Another place for agents to work: a company of its own on this computer, a computer in Lobstack Cloud, or a server of the person's. */

type Where = 'here' | 'server' | 'cloud' | 'box';
/** `soon`: not built yet, and it says so instead of being offered. */
const PLACES: Record<Where, { i: Glyph; name: string; note: string; soon?: true }> = {
  here: { i: 'desk', name: 'This Computer', note: 'Ready in a few seconds. Agents work while it’s on' },
  server: { i: 'term', name: 'Your Own Server', note: 'Linux with Docker. Agents work day and night' },
  cloud: { i: 'cloud', name: 'Lobstack Cloud', note: 'Hosted for you. Agents work while this one is off' },
  box: { i: 'box', name: 'Lobstack Computer', note: 'A small computer on your desk', soon: true },
};
/** The same places, from a cloud computer: here is the cloud, and it doesn't stop when the person's own computer does. */
const FROM_CLOUD: typeof PLACES = {
  ...PLACES,
  here: { i: 'cloud', name: 'This Cloud Computer', note: 'Ready in a few seconds. Agents work day and night' },
  cloud: { i: 'cloud', name: 'Another Cloud Computer', note: 'One of its own, hosted for you' },
};
const COMMAND = `git clone https://github.com/Lobstack-ai/app\ncd app\ncp .env.example .env    # set HARNESS_TOKEN\ndocker compose up -d`;
const STEPS = ['Making a private place for it', 'Copying agents', 'Opening it for you'] as const;
const usd = (n: number): string => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
/** Why the cloud can't be picked now. Null: it can. */
const cloudWhy = (c: CloudView | null): string | null => (c === null ? 'Checking' : c.status === 'offline' ? 'You’re offline' : c.status === 'plan' ? 'Comes with the Team plan' : c.status === 'unavailable' ? 'Not open to you yet' : null);

export function Deploy({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const from = { id: state.activeWorkspaceId, name: state.workspace?.name?.trim() || (state.inCloud ? 'Cloud computer' : 'This computer') };
  const bots = state.bots.filter((b) => !b.archived);
  const [name, setName] = useState('');
  const [where, setWhere] = useState<Where>('here');
  const [bring, setBring] = useState<readonly Id[]>([]);
  const [step, setStep] = useState<'form' | 'progress' | 'done' | 'cloud'>('form');
  const [at, setAt] = useState(0);
  const [stood, setStood] = useState(from);
  const [copying, setCopying] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const cloud = useCloud();
  const mine = cloud.view?.computer ?? null;
  const offer = cloud.view?.offer ?? null;
  const loggedOut = cloud.view?.status === 'signed-out' || cloud.view?.status === 'again';
  const [sending, setSending] = useState(false);
  const [agreed, setAgreed] = useState(false);
  /* It went offline while it was picked: nothing below would work. */
  const cloudGone = where === 'cloud' && step === 'form' && !sending && cloud.view !== null && cloudWhy(cloud.view) !== null;
  useEffect(() => {
    if (cloudGone) setWhere('here');
  }, [cloudGone]);
  const called = name.trim();
  const taken = where === 'here' && state.workspaces.some((w) => w.name.trim().toLowerCase() === called.toLowerCase()) && step === 'form';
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
  const makeCloud = async (): Promise<void> => {
    if (!called || sending || !offer || !agreed) return;
    setSending(true);
    setWrong(null);
    try {
      cloud.set(await actions.transport.request('cloud.create', { name: called, botIds: [...bring], agreed }));
      setStep('cloud');
    } catch (err) {
      setWrong((err instanceof Error ? err.message : String(err)).replace(/\.$/, ''));
    }
    setSending(false);
  };
  const openCloud = (): void => {
    const to = cloud.view?.openUrl;
    if (!to) return;
    void openUrl(to).then(onClose, () => actions.store.toast('error', `Your browser didn’t open. Go to ${to.replace(/^https:\/\/(www\.)?/, '')} yourself`));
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
            else if (where === 'cloud') void makeCloud();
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
              const it = (state.inCloud ? FROM_CLOUD : PLACES)[k];
              const why = k === 'cloud' ? (cloudWhy(cloud.view) ?? (state.inCloud && mine ? 'One each for now' : null)) : it.soon ? 'Not ready yet' : null;
              return (
                <button key={k} type="button" role="radio" aria-checked={where === k} disabled={why !== null || sending} onClick={() => setWhere(k)}>
                  <G i={it.i} s={20} />
                  <span className={p('two grow')}>
                    <span>{it.name}</span>
                    <small className={p('muted')}>{it.note}</small>
                  </span>
                  {why !== null ? <small className={p('muted')}>{why}</small> : <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          {where === 'cloud' && loggedOut ? (
            <div className="dep-cloud">
              <div className="dep-lr">
                <span className={p('two grow')}>
                  <span>Log in to Lobstack first</span>
                  <small className={p('muted')}>Your cloud computer belongs to your Lobstack account</small>
                </span>
                <LogIn />
              </div>
              <LogIn panel again />
            </div>
          ) : where === 'cloud' && mine ? (
            <div className="dep-cloud">
              <div className="dep-lr">
                <span className={p('two grow')}>
                  <span>{mine.name}</span>
                  <small className={p('muted')}>{cloudSays(mine)}</small>
                </span>
              </div>
              <small className={`${p('muted')} dep-n`}>You can have one cloud computer for now. To delete it or change its spending cap, open the Console</small>
            </div>
          ) : where !== 'server' ? (
            <>
              <label className="dep-l">
                Name
                <input id="dp-name" autoFocus value={name} maxLength={60} placeholder="A company, a client, home" autoComplete="off" disabled={sending} aria-invalid={taken || undefined} onChange={(e) => setName(e.target.value)} />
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
                        <button key={b.id} type="button" className={p('ws-ag', on && 'on')} aria-pressed={on} disabled={sending} onClick={() => setBring(on ? bring.filter((x) => x !== b.id) : [...bring, b.id])}>
                          <BotSigil id={b.id} name={b.name} size={22} />
                          <span>{b.name}</span>
                          {on ? <G i="check" s={14} /> : null}
                        </button>
                      );
                    })}
                  </div>
                  <small className={`${p('muted')} dep-n`}>Their rules and settings come along. Their files and memory stay in {from.name}{where === 'cloud' ? ', and so do their connections, like email' : ''}</small>
                </>
              ) : null}
              {where === 'cloud' ? (
                <label className="dep-ok">
                  <input type="checkbox" checked={agreed} disabled={sending} onChange={(e) => setAgreed(e.target.checked)} />
                  <span>
                    I agree that {CLOUD_HOST.name} hosts this computer and everything on it for Lobstack, in {CLOUD_HOST.where}
                  </span>
                </label>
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
            <small className={p('muted grow')}>{where === 'here'
                ? 'Free. Only you can use it until you share it'
                : where === 'server'
                  ? 'Lobstack doesn’t charge for your server'
                  : offer
                    ? offer.includedHours !== null
                      ? `Your team shares ${offer.includedHours} awake hours a month. After that, ${usd(offer.pricePerHour)} an hour from your credit. It sleeps when nobody needs it, and stops at ${Math.round(offer.capUsd / offer.pricePerHour)} hours a month`
                      : `${usd(offer.pricePerHour)} for each hour it’s awake. It sleeps when nobody needs it, and stops at ${usd(offer.capUsd)} a month. You aren’t charged while we test it`
                    : ''}
            </small>
            {where === 'cloud' && mine ? (
              mine.paused || mine.state === 'broken' ? (
                <Btn kind="white" onClick={() => void openUrl(consoleOf(cloud.view)).then(onClose, () => undefined)}>
                  Open the Console
                </Btn>
              ) : mine.state === 'new' ? (
                <Btn kind="white" onClick={() => setStep('cloud')}>
                  See Its Progress
                </Btn>
              ) : (
                <Btn kind="white" onClick={openCloud}>
                  Open
                </Btn>
              )
            ) : where === 'here' || (where === 'cloud' && !loggedOut) ? (
              <>
                <Btn kind="ghost" onClick={onClose}>
                  Cancel
                </Btn>
                <button type="submit" className={p('btn white')} disabled={!called || taken || sending || (where === 'cloud' && !agreed)}>
                  {sending ? 'Sending…' : 'Deploy'}
                </button>
              </>
            ) : (
              <Btn kind={where === 'cloud' ? 'ghost' : 'white'} onClick={onClose}>
                {where === 'cloud' ? 'Cancel' : 'Done'}
              </Btn>
            )}
          </div>
        </form>
      ) : step === 'cloud' ? (
        <CloudStep view={cloud.view} onOpen={openCloud} onClose={onClose} />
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

const consoleOf = (v: CloudView | null): string => (v?.openUrl ?? 'https://www.lobstack.ai/cloud').replace(/\/cloud$/, '/dashboard/computers');

/** It is made on lobstack.ai, so this can be shut and nothing stops. */
function CloudStep({ view, onOpen, onClose }: { view: CloudView | null; onOpen: () => void; onClose: () => void }): JSX.Element {
  const c = view?.computer ?? null;
  const wrong = c?.state === 'broken' ? 'It didn’t start. Lobstack keeps it, so you can look at it in the Console' : null;
  const ready = c !== null && c.state !== 'new' && !wrong;
  const steps = ['Lobstack has everything it needs', 'Starting your computer'];
  return (
    <div className={`${p('dpbox enter')} dep`} role="dialog" aria-modal="true" aria-label={c?.name ?? 'Your cloud computer'}>
      <div className="dep-top" role="status">
        <span className={p('two grow')}>
          <b>{c?.name ?? 'Your cloud computer'}</b>
          <span className={p('muted')}>{ready ? 'Ready' : wrong ? 'Not started' : 'Getting it ready. This takes about a minute'}</span>
        </span>
      </div>
      <div style={{ marginTop: 14 }}>
        {steps.map((s, i) => (
          <div key={s} className={p('dpstep', ready || i === 0 ? 'ok' : 'now')}>
            <i>{ready || i === 0 ? <G i="check" s={12} /> : null}</i>
            <span>{s}</span>
          </div>
        ))}
      </div>
      {wrong ? (
        <p className={p('errt')} role="alert">
          {wrong}
        </p>
      ) : (
        <small className={`${p('muted')} dep-n`}>{ready ? 'It opens in your browser, already logged in. From any other screen, go to lobstack.ai/cloud' : 'You can close this. It carries on, and you’ll find it in the top bar'}</small>
      )}
      <div className="dep-ft">
        <span className={p('grow')} />
        <Btn kind="ghost" onClick={onClose}>
          Close
        </Btn>
        {wrong ? (
          <Btn kind="white" onClick={() => void openUrl(consoleOf(view)).then(onClose, () => undefined)}>
            Open the Console
          </Btn>
        ) : (
          <Btn kind="white" disabled={!ready} onClick={onOpen}>
            Open
          </Btn>
        )}
      </div>
    </div>
  );
}
