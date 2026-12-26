import type { DevicesList, DeviceView } from '@harness/core';
import { useAppState } from '../state/app.js';
import { useDevices, useOverview } from '../phone/hooks.js';
import { deviceLine, isOnline } from '../phone/words.js';
import { computersOf, jobsNow, saying } from './data.js';
import type { Glyph } from './glyphs.js';
import { useExtras, useNav } from './nav.js';
import { Btn, Dot, Li, Screen, Unreachable, useHalf } from './parts.js';
import { Av, Ic, m } from './m.js';

/** Computers: where your agents run, who is on each, and the way to everything that lives there. */

export function deviceIcon(d: Pick<DeviceView, 'platform' | 'name'>): Glyph {
  return d.platform === 'cloud' ? 'cloud' : /lobstack computer/i.test(d.name) ? 'box' : 'laptop';
}

/** "Online · runs your agents", "Last seen 4 days ago". */
export function deviceSays(d: DeviceView): string {
  return d.current ? 'Online · this computer' : deviceLine(d);
}

export function Computers(): JSX.Element {
  return <ComputersView devices={useDevices()} />;
}

/** How many of its agents a computer lists. */
const AGENTS = 6;

export function ComputersView({ devices }: { devices: DevicesList | null }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const extras = useExtras();
  const half = useHalf();
  const jobs = jobsNow(useOverview()?.working ?? []);
  const { list, known, here } = computersOf(devices, extras.phone);
  const bots = state.bots.filter((b) => !b.archived);
  const says = bots.map((b) => ({ bot: b, now: saying(state, b, jobs.get(b.id)) })).sort((a, b) => rank(a.now) - rank(b.now));
  const up = state.status === 'open';
  /* Every agent is on the computer that answers; the others are only known by when they were last seen. */
  const home = list.find((d) => d.name === here);
  const count = bots.length === 1 ? '1 agent' : `${bots.length} agents`;

  const agents = (
    <>
      <div className={m('c-ags')}>
        {says.slice(0, AGENTS).map(({ bot, now }) => (
          <div key={bot.id} className={m('row')} style={{ gap: 10 }}>
            <Av id={bot.id} name={bot.name} s={24} />
            <span className={m('grow')} style={{ fontSize: 14 }}>
              {bot.name}
            </span>
            <span className={m('muted')} style={{ fontSize: 13 }}>
              {now.words.split(' · ')[0]}
            </span>
          </div>
        ))}
      </div>
      {says.length > AGENTS ? (
        <div className={m('faint')} style={{ fontSize: 12 }}>
          And {says.length - AGENTS} more
        </div>
      ) : null}
    </>
  );
  const card = (key: string, icon: Glyph, name: string, line: string, on: boolean, full: boolean, note: string | null): JSX.Element => (
    <div key={key} className={m('card')} style={{ marginBottom: 10 }}>
      <div className={m('li')}>
        <span style={{ color: 'var(--t2)' }}>
          <Ic i={icon} s={24} />
        </span>
        <span className={m('grow two')}>
          <b style={{ fontWeight: 500 }}>{name}</b>
          <small>{line}</small>
        </span>
        <Dot color={on ? 'var(--ok)' : 'var(--t3)'} />
      </div>
      {(full && says.length > 0) || note ? (
        <div style={{ padding: '4px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {full && says.length > 0 ? agents : null}
          {note ? (
            <div className={m('faint')} style={{ fontSize: 12 }}>
              {note}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <Screen id="computers">
      <h1 className={m('h1')}>Computers</h1>
      <p className={m('sub')}>{extras.phone ? 'Where your agents run. The phone never runs them itself' : 'Where your agents run'}</p>
      <Unreachable line="Its agents pick up where they were when it’s back" />
      {known
        ? list.map((d) => {
            const on = d.current || isOnline(d);
            const main = d === home;
            return card(d.id, deviceIcon(d), d.name, main && on ? `Online · ${count}` : deviceSays(d), on, main, d.appVersion ? `Lobstack ${d.appVersion}` : null);
          })
        : card('here', 'laptop', here, up ? `Online · ${count}` : 'Not answering', up, true, null)}
      <div className={m('card')} style={{ marginTop: 6 }}>
        <Li icon="store" title="Store" note="Add agents, apps and skills to a computer" onClick={() => nav.go({ name: 'store' })} />
        {(extras.more ?? []).map((x) => (
          <Li key={x.name} icon={x.icon} title={x.name} note={x.line} onClick={x.run} />
        ))}
        <Li icon="plus" title="Add a computer" note="Log in on it with the same account" onClick={() => half.show('Add a computer', <AddComputer email={state.account?.account?.email ?? null} />)} />
      </div>
    </Screen>
  );
}

const rank = (now: ReturnType<typeof saying>): number => (now.color === 'var(--amber)' ? 0 : now.busy ? 1 : 2);

function AddComputer({ email }: { email: string | null }): JSX.Element {
  const half = useHalf();
  return (
    <>
      <b style={{ fontSize: 18 }}>Add a Computer</b>
      <p className={m('muted')} style={{ fontSize: 14, lineHeight: '20px', margin: '4px 0 16px' }}>
        Get Lobstack on the other computer and log in{email ? ` as ${email}` : ' with the same account'}. It shows up here by itself
      </p>
      <Btn kind="white" onClick={half.hide}>
        Done
      </Btn>
    </>
  );
}
