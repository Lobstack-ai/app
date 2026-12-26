import { type ReactNode } from 'react';
import { useActions, useAppState, useAppearance } from '../../../state/app.js';
import type { SettingsSection } from '../../../lib/settingsSections.js';
import { useOwnRuntime } from '../../../components/WhoDoesTheWork.js';
import { formatCents } from '../../../lib/format.js';
import { workName } from '../../../lib/runtimes.js';
import { zoomLevel } from '../../../lib/zoom.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn, Link, Two } from '../../parts.js';
import { useOnline } from '../../shell/Bar.js';
import { WallThumb } from '../../Wall.js';
import { setWall, useWall, WALLS } from '../../wall.js';
import { BODY, PALETTE, type PageId } from './pages.js';
import { useGo } from './rows.js';

/** Settings › Home, as it was. The design's own Home replaces this file. */

type PartId = PageId;

/** A row that opens a page. */
function Row({ i, d, name, note, end, onClick, big = true }: { i?: Glyph; d?: string; name: string; note?: string | undefined; end?: string | undefined; onClick: () => void; big?: boolean }): JSX.Element {
  return (
    <button type="button" className={p('sc-row', big && 'big')} onClick={onClick}>
      <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={big ? 20 : 18} />
      {note ? (
        <Two grow note={note}>
          {name}
        </Two>
      ) : (
        <span className={p('grow')}>{name}</span>
      )}
      {end ? <small className={p('muted')}>{end}</small> : null}
      <G i="chev_r" s={14} />
    </button>
  );
}

const Card = ({ title, note, children, foot }: { title: string; note?: string; children: ReactNode; foot?: ReactNode }): JSX.Element => (
  <div className={p('scard2')}>
    <div className={p('sc-h')}>
      <b>{title}</b>
      {note ? <small className={p('muted')}>{note}</small> : null}
    </div>
    {children}
    {foot ? <div className={p('sc-f')}>{foot}</div> : null}
  </div>
);

export function HomePage(): JSX.Element {
  const goPart = useGo() as (id: PartId) => void;
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const online = useOnline();
  const { theme } = useAppearance();
  const month = state.spend?.totalUsd;
  const wall = useWall();
  const to = (section: SettingsSection) => (): void => actions.store.openSettings(section);
  return (
    <>
      <div className={p('sh-hero')}>
        <span className={p('sh-pc')}>
          <img src="/desktop/drift-dark.webp" alt="" />
        </span>
        <span className={p('two grow')}>
          <b>{state.workspace?.name?.trim() || 'This Computer'}</b>
          <small className={p('muted')}>LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''}</small>
        </span>
        <button type="button" className={p('sh-st')} onClick={() => goPart('network')}>
          <G i={online ? 'wifi' : 'wifioff'} s={20} />
          <span className={p('two')}>
            <b>Internet</b>
            <small className={p('muted')}>{online ? 'Connected' : 'Not connected'}</small>
          </span>
        </button>
        <button type="button" className={p('sh-st')} onClick={() => goPart('update')}>
          <G i="dl" s={20} />
          <span className={p('two')}>
            <b>LobstackOS Update</b>
            <small className={p('muted')}>Check for a new one</small>
          </span>
        </button>
      </div>
      <div className={p('sh-grid')}>
        <div className={p('sh-col')}>
          <Card title="Recommended Settings" note="The ones people change most">
            <Row big={false} i="chip" name="What new jobs think with" end={workName(null, state.models, own)} onClick={to('runtime')} />
            <Row big={false} d={PALETTE} name="Theme" end={theme === 'system' ? 'Matches this computer' : theme === 'dark' ? 'Dark' : 'Light'} onClick={() => goPart('personalization')} />
            <Row big={false} d={BODY} name="Accessibility" end={`Text at ${Math.round(zoomLevel() * 100)}%`} onClick={() => goPart('accessibility')} />
            <Row big={false} i="shield" name="What agents can do" onClick={to('permissions')} />
          </Card>
          <Card title="Your Plans" note="AI plans you already pay for" foot={<Btn onClick={to('runtime')}>Manage Plans</Btn>}>
            <div className={p('sc-row static')}>
              <G i="chip" s={18} />
              <Two grow note="Used for every agent that doesn’t have its own">
                {workName(null, state.models, own)}
              </Two>
            </div>
          </Card>
        </div>
        <div className={p('sh-col')}>
          <Card
            title="Devices"
            note="Everything that can approve for you"
            foot={
              <>
                <Link onClick={() => goPart('devices')}>View All Devices</Link>
                <Btn onClick={() => goPart('devices')}>Add a Device</Btn>
              </>
            }
          >
            <Row big={false} i="desk" name="This computer" note="Where your agents run" onClick={() => goPart('devices')} />
          </Card>
          <Card title="Models This Month" note="Across every agent" foot={<Btn onClick={() => goPart('spending')}>See Spending</Btn>}>
            <div className={p('sc-big')}>
              <b className={p('num')}>{month === undefined ? '…' : formatCents(month)}</b>
            </div>
          </Card>
          <Card title="Personalize" foot={<Link onClick={() => goPart('personalization')}>More Personalization</Link>}>
            <Walls now={wall} />
          </Card>
        </div>
      </div>
    </>
  );
}

function Walls({ now }: { now: string }): JSX.Element {
  return (
    <div className={p('sh-walls')}>
      {WALLS.map(([id, name]) => (
        <button key={id} type="button" className={p('sh-wall', now === id && 'on')} title={name} aria-label={name} aria-pressed={now === id} onClick={() => setWall(id)}>
          <WallThumb wall={id} />
        </button>
      ))}
    </div>
  );
}
