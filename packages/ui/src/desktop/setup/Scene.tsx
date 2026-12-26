import type { ReactNode } from 'react';
import { BOT_TEMPLATES, templateAvatar } from '@harness/core';
import { BotSigil } from '../../components/Sigil.js';
import { AppIcon, G, p } from '../p.js';
import { REGIONS, localeOf } from './places.js';
import type { StepId, Who } from './plan.js';
import { paint } from '../os/settings/me.js';

/** The left side: a live look at what your answer changes. */

export interface SceneFacts {
  lang: string;
  region: string;
  online: boolean;
  who: Who;
  name: string;
  /** Your picture, at any size. */
  me: (size: number) => ReactNode;
  account: boolean;
  others: readonly string[];
  pinSet: boolean;
  leaves: ReadonlyArray<readonly [what: string, when: string]>;
  /** What thinks: the model here, and the plans that are connected. */
  local: string | null;
  plans: readonly string[];
  picks: ReadonlyArray<{ id: string; tile: ReactNode; agent: boolean }>;
  lastPick: string | null;
  limit: number;
}

/** The hour the design draws every clock at. */
const HOUR = new Date(2026, 11, 24, 9, 41);
const usd = (n: number): string => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

const People = ({ list, sub }: { list: ReadonlyArray<readonly [face: ReactNode, name: string]>; sub: string }): JSX.Element => (
  <div className={p('sc-lock')}>
    <b className={p('num')}>9:41</b>
    <div className={p('sc-av', list.length === 1 && 'one')}>
      {list.map(([face, name], i) => (
        <span key={i}>
          {face}
          <small>{name}</small>
        </span>
      ))}
    </div>
    {sub ? <p>{sub}</p> : null}
  </div>
);
const Blank = ({ color, size = 56 }: { color: number; size?: number }): JSX.Element => (
  <span className={p('ob-av')} style={{ width: size, height: size, background: paint(color) }}>
    <G i="user" s={Math.round(size * 0.42)} w={1.4} />
  </span>
);
const Row = ({ left, right, k }: { left: ReactNode; right: string; k?: 'y' | 'a' }): JSX.Element => (
  <li className={p(k)}>
    <span>{left}</span>
    <em>
      {k === 'y' ? <G i="check" s={14} w={2} /> : null}
      {right}
    </em>
  </li>
);

export function Scene({ step, f }: { step: StepId; f: SceneFacts }): JSX.Element | null {
  switch (step) {
    case 'lang': {
      const at = localeOf(f.lang, f.region);
      const money = REGIONS.find(([c]) => c === f.region)?.[2] ?? 'USD';
      return (
        <div className={p('sc-clock')} dir={f.lang === 'ar' ? 'rtl' : 'ltr'}>
          <small>{HOUR.toLocaleDateString(at, { weekday: 'long', day: 'numeric', month: 'long' })}</small>
          <b className={p('num')}>{HOUR.toLocaleTimeString(at, { hour: 'numeric', minute: '2-digit' })}</b>
          <small className={p('num')}>{new Intl.NumberFormat(at, { style: 'currency', currency: money }).format(1240)}</small>
        </div>
      );
    }
    case 'net':
      return (
        <ul className={p('sc-l')}>
          <Row left="Agents on this computer" right="Work" k="y" />
          <Row left="Files and apps you have" right="Work" k="y" />
          <Row left="Your AI plans" right={f.online ? 'Work' : 'Wait'} {...(f.online ? { k: 'y' as const } : {})} />
          <Row left="The Store and updates" right={f.online ? 'Work' : 'Wait'} {...(f.online ? { k: 'y' as const } : {})} />
        </ul>
      );
    case 'who':
      if (f.who === 'family') return <People list={[[<Blank key="y" color={0} />, 'You'], [<Blank key="p" color={1} />, 'Partner'], [<Blank key="c" color={3} />, 'Child']]} sub="Everyone has their own agents and files" />;
      return <People list={[[<Blank key="y" color={f.who === 'work' ? 5 : 0} size={72} />, 'You']]} sub={f.who === 'work' ? 'Your company can set some of the rules' : 'Everything here is yours'} />;
    case 'acct':
    case 'code':
    case 'restore':
      return <People list={[[f.me(88), f.name.trim() || 'Your name']]} sub={f.account ? 'Also on your phone and other computers' : 'Only on this computer'} />;
    case 'people':
      return (
        <People
          list={[[f.me(56), f.name.trim().split(/\s+/)[0] || 'You'] as const, ...f.others.slice(0, 4).map((n, i) => [<Letters key={n} name={n} color={i + 1} size={56} />, n.split(/\s+/)[0]!] as const)]}
          sub={f.others.length ? '' : 'Add someone and they show up here'}
        />
      );
    case 'secure':
    case 'forgot': {
      const ledger = BOT_TEMPLATES.find((t) => t.id === 'ledger')!;
      return (
        <div className={p('sc-c')}>
          <div className={p('sc-ch')}>
            <BotSigil id={ledger.id} name={ledger.name} size={28} avatar={templateAvatar(ledger.id)} />
            <span>{ledger.name} wants to pay</span>
          </div>
          <b className={p('sc-m num')}>$240.00</b>
          <div className={p('sc-kv')}>
            <span>To</span>
            <span>Fly.io</span>
          </div>
          {f.pinSet ? (
            <div className={p('sc-ok')}>
              <G i="check" s={15} w={2} />
              You approved
            </div>
          ) : (
            <div className={p('sc-go')}>Approve with PIN</div>
          )}
        </div>
      );
    }
    case 'priv': {
      const n = f.leaves.length;
      return (
        <>
          <div className={p('sc-n')}>
            <b className={p('num')}>{n || 'Nothing'}</b>
            <small>{n === 1 ? 'thing leaves this computer on its own' : n ? 'things leave this computer on their own' : 'leaves this computer on its own'}</small>
          </div>
          {n ? (
            <ul className={p('sc-l')}>
              {f.leaves.map(([what, when]) => (
                <Row key={what} left={what} right={when} />
              ))}
            </ul>
          ) : null}
        </>
      );
    }
    case 'models': {
      const [a, c = a] = f.plans;
      const q = f.local;
      const any = q || a ? ({ k: 'y' } as const) : {};
      return (
        <>
          <ul className={p('sc-l')}>
            <Row left="Sort today’s email" right={q ?? a ?? 'Nothing yet'} {...any} />
            <Row left="Write the Acme proposal" right={a ?? q ?? 'Nothing yet'} {...any} />
            <Row left="Fix a failing test" right={c ?? q ?? 'Nothing yet'} {...any} />
          </ul>
          <p className={p('sc-p')}>{q && a ? 'Lobstack picks the right one for each job' : q ? 'Private and free. A plan helps with harder work' : a ? 'Everything goes to your plan' : 'Agents need one of these to think'}</p>
        </>
      );
    }
    case 'store': {
      const tile = (x: SceneFacts['picks'][number]): JSX.Element => (
        <span key={x.id} className={p(f.lastPick === x.id && 'nw')}>
          {x.tile}
        </span>
      );
      const agents = f.picks.filter((x) => x.agent);
      return (
        <>
          <div className={p('sc-dock')}>
            {['lobstack', 'files', 'mail'].map((n) => (
              <AppIcon key={n} src={`/desktop/${n}.webp`} size={40} />
            ))}
            {f.picks.filter((x) => !x.agent).slice(0, 10).map(tile)}
            {agents.length ? (
              <>
                <i />
                {agents.map(tile)}
              </>
            ) : null}
          </div>
          <p className={p('sc-p')}>{f.picks.length ? `${f.picks.length} to add when you finish` : 'What you pick is here when you finish'}</p>
        </>
      );
    }
    case 'rules': {
      const row = (who: string, n: number): JSX.Element => (
        <Row left={<>{who}, <span className={p('num')}>{usd(n)}</span></>} right={n <= f.limit ? 'Agents can pay' : 'Asks you'} k={n <= f.limit ? 'y' : 'a'} />
      );
      return (
        <ul className={p('sc-l')}>
          {row('Hetzner', 28.4)}
          {row('Fly.io', 240)}
          {row('Oakline Fencing', 900)}
          <Row left={<>Someone new, <span className={p('num')}>{usd(12)}</span></>} right="Asks you" k="a" />
        </ul>
      );
    }
    default:
      return null;
  }
}

/** Somebody without a picture: their letters on one of the six colors. */
export function Letters({ name, color, size }: { name: string; color: number; size: number }): JSX.Element {
  const letters = name.trim().split(/\s+/).map((w) => [...w][0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
  return (
    <span className={p('ob-av')} style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: paint(color) }} aria-hidden="true">
      {letters}
    </span>
  );
}
