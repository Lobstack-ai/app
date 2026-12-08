import type { DevicesList, DeviceView } from '@harness/core';
import { isOutsideAgentModel } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { Monitor, PhoneIcon, Globe } from '../../components/Icon.js';
import { useDevices } from '../hooks.js';
import { BarHeader, Group, Row } from '../parts.js';
import { deviceLine, isOnline } from '../words.js';

/**
 * Settings · Devices: the devices on the account, where agents run, and Add a
 * computer. The list is `devices.list`, as Settings › Devices on the desktop
 * reads it; on the phone this phone is the current one.
 *
 * Every agent runs on a computer in v1 -- the phone reads, the computer runs
 * (the Phase 2 spec, §0) -- so "Where agents run" says that, agent by agent,
 * rather than promising a cloud that is not there yet. Adding a computer is a
 * sync flow (A7); until it ships the button says how to do it instead.
 */
export function DevicesScreen(): JSX.Element {
  const devices = useDevices();
  return <DevicesView devices={devices} />;
}

export function DevicesView({ devices }: { devices: DevicesList | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const email = state.account?.account?.email ?? null;
  const list = devices?.devices ?? [];
  const agents = state.bots.filter((b) => !b.archived && !isOutsideAgentModel(b.modelPolicy?.primary));
  return (
    <div className="ph-devices">
      <BarHeader from={{ name: 'home' }}>
        <h1 className="ph-bar__title">Devices</h1>
      </BarHeader>
      <main className="ph-pad">
        <section className="ph-stack" aria-labelledby="on-account">
          <h2 className="ph-section ph-section--quiet" id="on-account">
            On your account{email ? ` · ${email}` : ''}
          </h2>
          {devices === null ? (
            <p className="ph-empty">Loading…</p>
          ) : devices.status !== 'ready' ? (
            <p className="ph-empty">{devices.status === 'offline' ? 'Lobstack can’t be reached right now.' : 'Log In to see your devices.'}</p>
          ) : (
            <Group label="Devices">
              {list.map((d) => (
                <Row
                  key={d.id}
                  lead={<DeviceGlyph device={d} />}
                  title={d.name}
                  sub={deviceLine(d)}
                  trail={<span className={`ph-dot${d.current || isOnline(d) ? ' is-on' : ''}`} aria-label={d.current || isOnline(d) ? 'Online' : 'Offline'} />}
                />
              ))}
            </Group>
          )}
        </section>

        <section className="ph-stack" aria-labelledby="where-run">
          <h2 className="ph-section ph-section--quiet" id="where-run">
            Where agents run
          </h2>
          <Group label="Where agents run">
            {agents.slice(0, 4).map((b) => (
              <Row key={b.id} lead={<BotSigil id={b.id} name={b.name} size={32} />} title={b.name} trail="Your computer" />
            ))}
            {agents.length > 4 ? <Row title={`and ${agents.length - 4} more agents`} trail="Your computer" /> : null}
          </Group>
          <p className="ph-foot">
            Agents run on your computers (Mac, Windows or Linux), where your files and apps are. This phone shows what they
            do and answers what they ask.
          </p>
        </section>

        <button
          type="button"
          className="btn ph-btn-lg ph-wide"
          onClick={() => actions.store.toast('info', 'To add a computer, Log In to Lobstack on it with the same account.')}
        >
          Add a computer
        </button>
      </main>
    </div>
  );
}

function DeviceGlyph({ device }: { device: DeviceView }): JSX.Element {
  const Glyph = device.kind === 'phone' ? PhoneIcon : device.kind === 'desktop' ? Monitor : Globe;
  return (
    <span className="ph-device-glyph">
      <Glyph size={20} />
    </span>
  );
}
