import { useEffect, useState } from 'react';
import type { RepeatMade, RepeatOffer } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { formatCents } from '../../lib/format.js';
import { p } from '../p.js';
import { Btn } from '../parts.js';
import { AstacAsk } from './AstacAsk.js';

/**
 * An agent that has done a job the same way again and again offers to make it
 * a program, under the last time it did it. Once for each kind of job: an
 * answer either way is remembered. Trying it changes nothing.
 */

const list = (steps: readonly string[]): string => (steps.length < 3 ? steps.join(', then ') : `${steps.slice(0, -1).join(', ')}, then ${steps.at(-1)}`);
/** "InvoiceLog" is Invoice Log to a person. */
const spaced = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
const took = (s: number): string => (s < 90 ? `${Math.max(1, Math.round(s))} seconds` : `${Math.round(s / 60)} minutes`);
type Made = Extract<RepeatMade, { ok: true }>;

function howItDid(m: Made, name: string): string {
  const runs = m.runs === 1 ? 'your last run' : `your last ${m.runs} runs`;
  const rest = [m.different ? `${m.different} differently` : '', m.unknown ? `${m.unknown} can’t be told` : ''].filter(Boolean).join(', ');
  return `On ${runs} it did the same as ${name} in ${m.same === m.runs ? 'all of them' : m.same}${rest ? `, and ${rest}` : ''}`;
}

export function Repeats({ runId }: { runId: string }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const [offer, setOffer] = useState<RepeatOffer | null>(null);
  const [made, setMade] = useState<RepeatMade | null>(null);
  const [busy, setBusy] = useState<'try' | 'install' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    /* Somebody who doesn't own this computer isn't asked. */
    void actions.transport.request('repeats.offer', { runId }).then((r) => on && setOffer(r.offer), () => undefined);
    return () => {
      on = false;
    };
  }, [actions, runId]);
  if (!offer) return null;
  const name = botById(state, offer.botId)?.name ?? 'This agent';
  const no = (): void => {
    setOffer(null);
    void actions.ask('repeats.no', { runId });
  };
  const tryIt = async (): Promise<void> => {
    setBusy('try');
    const r = await actions.ask('repeats.try', { runId });
    setBusy(null);
    if (r) setMade(r);
  };
  const install = async (m: Made): Promise<void> => {
    setBusy('install');
    const r = await actions.ask('repeats.install', { runId, program: m.program, card: m.card });
    setBusy(null);
    if (r) setDone(r.bot.name);
  };
  if (done)
    return (
      <div className={p('card')} role="status">
        <b className={p('apr-t')}>{spaced(done)} is ready</b>
        <div>{name} hands it this job from now on, and does it itself again if you remove it</div>
      </div>
    );
  if (made?.ok)
    return (
      <div className={p('card apr')} role="group" aria-label={`Make ${spaced(made.name)}?`}>
        <div className="lob-does">Make {spaced(made.name)}?</div>
        <div className={`${p('pbk-sum')} lob-first`}>
          <b>On Past Runs</b>
          <p>{howItDid(made, name)}</p>
          {made.differs.length > 0 ? (
            <details className={p('mn-wd')} style={{ margin: 0 }}>
              <summary>See What Was Different</summary>
              <div className="lob-plain">{made.differs.join('\n')}</div>
            </details>
          ) : null}
        </div>
        <div className={p('pbk-sum')}>
          <b>What It Would Save</b>
          <p>
            About {made.usd >= 0.005 ? `${formatCents(made.usd)} and ` : ''}
            {took(made.seconds)} each time, from your own receipts
          </p>
        </div>
        <AstacAsk detail={made.card} bare />
        <div className={`${p('row g8 apr-f')} lob-after`}>
          <button type="button" className={p('btn gold')} disabled={busy !== null} onClick={() => void install(made)}>
            {busy === 'install' ? 'Installing…' : 'Install'}
          </button>
          <Btn kind="ghost" disabled={busy !== null} onClick={no}>
            Not Now
          </Btn>
        </div>
      </div>
    );
  return (
    <div className={p('card')} role="group" aria-label={`${name} keeps doing this job`}>
      <div>
        I’ve done this {offer.times} times now, the same way each time: {list(offer.steps)}
      </div>
      <div style={{ marginTop: 8 }}>{made ? made.problem : 'I can make it a program. It would do exactly these steps, without asking a model each time'}</div>
      <div className={p('row g8')} style={{ marginTop: 14 }}>
        <Btn disabled={busy !== null} onClick={() => void tryIt()}>
          {busy ? 'Trying It…' : made ? 'Try Again' : 'Try It on Past Runs'}
        </Btn>
        <Btn kind="ghost" disabled={busy !== null} onClick={no}>
          Not This One
        </Btn>
      </div>
      <div className={p('sm muted')} style={{ marginTop: 10 }}>
        Trying it changes nothing. {name}’s model writes it, which can take a few minutes
      </div>
    </div>
  );
}
