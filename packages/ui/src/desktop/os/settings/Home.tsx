import { useEffect, useState, type ReactNode } from 'react';
import type { DeviceView, MoneySpending } from '@harness/core';
import { useActions, useAppState, useAppearance } from '../../../state/app.js';
import { useUpdateNotice } from '../../../components/UpdateBanner.js';
import { formatRelative } from '../../../lib/format.js';
import { zoomLevel } from '../../../lib/zoom.js';
import type { Glyph } from '../../glyphs.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { BrandTile } from '../../Brand.js';
import { useMachine } from '../../machine.js';
import { modelOf, planWords, usedOf, useModels } from '../../models.js';
import { askWindow } from '../../windowAsk.js';
import { G, p } from '../../p.js';
import { Btn, Link } from '../../parts.js';
import { useOnline } from '../../shell/Bar.js';
import { WallThumb } from '../../Wall.js';
import { setWall, useWall, WALLS } from '../../wallpaper.js';
import { BODY, EXT, type PageId } from './pages.js';
import { useRename } from './Rename.js';
import { useAsk, useGo } from './rows.js';
import { usd } from './Spending.js';

/** Settings › Home: this computer, the settings people change most, your plans, devices and today's spending. */

function Row({ i, d, end, out = false, onClick, children }: { i?: Glyph; d?: string; end?: string | undefined; /** Opens somewhere else. */ out?: boolean; onClick: () => void; children: string }): JSX.Element {
  return (
    <button type="button" className={p('sc-row')} onClick={onClick}>
      <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={18} />
      <span className={p('grow')}>{children}</span>
      {end ? <small className={p('muted')}>{end}</small> : null}
      {out ? <G d={EXT} s={14} /> : <G i="chev_r" s={14} />}
    </button>
  );
}
const Card = ({ title, note, children, foot }: { title: string; note?: string; children: ReactNode; foot: ReactNode }): JSX.Element => (
  <div className={p('scard2')}>
    <div className={p('sc-h')}>
      <b>{title}</b>
      {note ? <small className={p('muted')}>{note}</small> : null}
    </div>
    {children}
    <div className={p('sc-f')}>{foot}</div>
  </div>
);
function Stat({ i, name, children, onClick }: { i: Glyph; name: string; children: string; onClick: () => void }): JSX.Element {
  return (
    <button type="button" className={p('sh-st')} onClick={onClick}>
      <G i={i} s={20} />
      <span className={p('two')}>
        <b>{name}</b>
        <small className={p('muted')}>{children}</small>
      </span>
    </button>
  );
}

const DEVICE: Record<DeviceView['kind'], Glyph> = { phone: 'phone2', cloud: 'box', desktop: 'monitor', browser: 'globe' };

export function HomePage(): JSX.Element {
  const go = useGo() as (id: PageId) => void;
  const state = useAppState();
  const actions = useActions();
  const online = useOnline();
  const machine = useMachine();
  const v = useModels();
  const update = useUpdateNotice();
  const wall = useWall();
  const { effective } = useAppearance();
  const about = useAsk('machine.about', {});
  const { got } = about;
  const rename = useRename(got?.name, (name) => got && about.put({ ...got, name }));
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [money, setMoney] = useState<MoneySpending | null>(null);
  useEffect(() => {
    let live = true;
    void actions.listDevices().then((r) => live && setDevices(r.devices.filter((x) => !x.current && x.kind !== 'browser')));
    actions.transport.request('money.spending', {}).then(
      (m) => live && setMoney(m),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions]);

  const wifi = machine?.wifi;
  const plans = v?.plans.filter((x) => x.by !== null) ?? [];
  const scale = Math.round(zoomLevel() * 100);
  return (
    <>
      <div className={p('sh-hero')}>
        <span className={p('sh-pc')}>
          <img src={`/desktop/drift-${effective === 'light' ? 'light' : 'dark'}.webp`} alt="" />
        </span>
        <span className={p('two grow')}>
          {rename.form ?? (
            <>
              <b>{got?.name ?? (state.inCloud ? 'Cloud Computer' : 'This Computer')}</b>
              <small className={p('muted')}>
                {state.inCloud ? 'Cloud computer · ' : ''}
                LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''}
                {got ? ` · ${got.memoryGb} GB memory` : ''}
              </small>
              {got ? <Link onClick={rename.start}>Rename</Link> : null}
            </>
          )}
        </span>
        {rename.form ? null : (
          <>
            <Stat i={online ? 'wifi' : 'wifioff'} name={wifi?.on && wifi.ssid ? wifi.ssid : online ? 'Internet' : 'Not connected'} onClick={() => go('network')}>
              {online ? 'Connected' : wifi && !wifi.on ? 'Wi-Fi off' : 'No internet'}
            </Stat>
            <Stat i="dl" name="LobstackOS Update" onClick={() => go('update')}>
              {update ? `${update} is ready` : 'Up to date'}
            </Stat>
          </>
        )}
      </div>
      <div className={p('sh-grid')}>
        <div className={p('sh-col')}>
          <div className={p('scard2')}>
            <div className={p('sc-h')}>
              <b>Recommended Settings</b>
              <small className={p('muted')}>The ones people change most</small>
            </div>
            <Row i="chip" end={v ? modelOf(v, v.default).name : undefined} onClick={() => go('models')}>
              Default model
            </Row>
            <Row i="monitor" end={`${scale}%${machine?.brightness ? ` · brightness ${machine.brightness.level}%` : ''}`} onClick={() => go('display')}>
              Display
            </Row>
            <Row d={BODY} end="Text size, captions, contrast" onClick={() => go('accessibility')}>
              Accessibility
            </Row>
            <Row i="shield" out onClick={() => askWindow('agents', 'access')}>
              What agents can touch
            </Row>
          </div>
          <Card title="Your Plans" note="AI plans you already pay for" foot={<Btn onClick={() => go('models')}>Manage Plans</Btn>}>
            {plans.map((x) => {
              const w = planWords(x.id);
              const used = usedOf(x);
              return (
                <div key={x.id} className={p('sc-row static')}>
                  <CompanyLogo id={w.brand} name={w.name} size={28} />
                  <span className={p('two grow')}>
                    <span>
                      {w.name}
                      {x.credits ? ` $${x.credits.capUsd} a month` : x.plan ? ` ${x.plan}` : ''}
                    </span>
                    {used === null ? null : (
                      <span className={p('pbar sm')}>
                        <i style={{ width: `${used * 100}%` }} />
                      </span>
                    )}
                  </span>
                  <small className={p('muted num')}>{used === null ? 'Connected' : `${Math.round(used * 100)}% used`}</small>
                </div>
              );
            })}
            {plans.length === 0 ? <div className={p('sc-row static muted')}>{v?.models.some((m) => m.maker === 'local') ? 'No plans yet. Agents use the model on this computer' : 'No plans yet'}</div> : null}
          </Card>
        </div>
        <div className={p('sh-col')}>
          <Card
            title="Devices"
            note="Everything that can approve for you"
            foot={
              <>
                <Link onClick={() => go('devices')}>View All Devices</Link>
                <Btn onClick={() => go('devices')}>Add a Device</Btn>
              </>
            }
          >
            {devices.slice(0, 3).map((x) => (
              <button key={x.id} type="button" className={p('sc-row')} onClick={() => go('devices')}>
                <G i={DEVICE[x.kind]} s={18} />
                <span className={p('two grow')}>
                  <span>{x.name}</span>
                  <small className={p('muted')}>{x.lastSeenAt ? `Last here ${formatRelative(x.lastSeenAt)}` : x.kind === 'phone' ? 'Can approve for you' : 'On your account'}</small>
                </span>
                <G i="chev_r" s={14} />
              </button>
            ))}
            {devices.length === 0 ? <div className={p('sc-row static muted')}>Only this computer so far</div> : null}
          </Card>
          <Card title="Spending Today" note="Across every agent" foot={<Btn onClick={() => go('spending')}>Change Limits</Btn>}>
            <div className={p('sc-big')}>
              <b className={p('num')}>{usd(money?.todayUsd ?? 0)}</b>
              {money ? <small className={p('muted')}>of your {usd(money.limitUsd, 0)} daily limit</small> : null}
            </div>
            <div className={p('pbar')}>
              <i style={{ width: `${money && money.limitUsd > 0 ? Math.min(100, (money.todayUsd / money.limitUsd) * 100) : 0}%` }} />
            </div>
          </Card>
          <Card title="Personalize" foot={<Link onClick={() => go('look')}>More Personalization</Link>}>
            <div className={p('sh-walls')}>
              {WALLS.slice(0, 4).map(([id, name]) => (
                <button key={id} type="button" className={p('sh-wall', wall === id && 'on')} title={name} aria-label={name} aria-pressed={wall === id} onClick={() => setWall(id)}>
                  <WallThumb wall={id} />
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
