import { useCallback, useEffect, useState } from 'react';
import { cleanDeviceName, platformLabel, type DeviceView, type DevicesList } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { Globe, Monitor, PhoneIcon, Spinner } from '../../components/Icon.js';
import { Confirm } from '../../components/Menu.js';
import { PhoneTab } from '../PhoneApprovals.js';
import { formatRelative } from '../../lib/format.js';
import { AgentActivityGroup } from './AgentActivity.js';
import { Group, Pill, Row, SectionHead } from './ui.js';

/*
 * Settings › Devices (Phase 0, accounts and devices): the computers and phones
 * logged in to this person's Lobstack account, from lobstack.ai, and under
 * them phone approvals -- pairing a phone, how long a card waits -- which
 * were under Computer until the app sweep (2026-12-13). Rename one,
 * or log it out -- which revokes its key on the site, so it has to log in
 * again. Logging out this computer is the same as Log Out.
 *
 * Nothing here is stored in the window: the list is asked for when the part
 * opens, and the daemon asks the site. Offline, it says so and offers Retry;
 * the rest of the app does not notice.
 */

export function DevicesSection({ initial }: { initial?: DevicesList } = {}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  /* `undefined` is still asking. */
  const [list, setList] = useState<DevicesList | undefined>(initial);
  const [loading, setLoading] = useState(false);
  const signedIn = state.provider?.lobstack.hasKey ?? false;
  const accountKey = `${signedIn}:${state.account?.account?.deviceId ?? ''}`;

  const load = useCallback((): void => {
    setLoading(true);
    void actions
      .listDevices()
      .then(setList)
      .finally(() => setLoading(false));
  }, [actions]);

  useEffect(() => {
    if (initial) return;
    load();
    // The list follows the sign-in: Log In, Log Out, or a key revoked elsewhere.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey]);

  return (
    <>
      <SectionHead title="Devices" />
      <DevicesGroup list={list} loading={loading} onRetry={load} onChanged={setList} />
      <AgentActivityGroup />
      <PhoneTab />
    </>
  );
}

/** The group itself, with its state handed in. Rendered on its own by the tests. */
export function DevicesGroup({
  list,
  loading = false,
  onRetry,
  onChanged,
  confirming: initialConfirming = null,
}: {
  list: DevicesList | undefined;
  loading?: boolean;
  onRetry: () => void;
  onChanged: (next: DevicesList) => void;
  /** For a test: the device whose Log Out is being confirmed. */
  confirming?: string | null;
}): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const isAdmin = !state.access || state.access.you.role === 'admin';
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState<string | null>(initialConfirming);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (list === undefined) {
    return (
      <Group label="Your devices">
        <p className="sx-empty">
          <Spinner size={12} /> Loading…
        </p>
      </Group>
    );
  }

  if (list.status === 'signed-out') {
    return (
      <Group label="Your devices">
        <Row
          name="Not logged in"
          hint="Log In with Lobstack, in General, to see the computers and phones on your account"
          control={<Pill onClick={() => actions.store.openSettings('general')}>Go to General</Pill>}
        />
      </Group>
    );
  }

  if (list.status !== 'ready') {
    return (
      <Group label="Your devices">
        <Row
          name={list.status === 'offline' ? 'Can’t reach Lobstack right now' : 'Your devices aren’t available yet'}
          hint={list.status === 'offline' ? 'Everything else keeps working on this computer.' : 'Lobstack will list them here soon.'}
          control={
            <Pill busy={loading} disabled={loading} onClick={onRetry}>
              Retry
            </Pill>
          }
        />
      </Group>
    );
  }

  const replace = (device: DeviceView): void =>
    onChanged({ ...list, devices: list.devices.map((d) => (d.id === device.id ? { ...d, name: device.name } : d)) });

  const save = (device: DeviceView): void => {
    const cleaned = cleanDeviceName(draft);
    if (!cleaned.ok) {
      setError(cleaned.error);
      return;
    }
    if (cleaned.name === device.name) {
      setRenaming(null);
      return;
    }
    setBusy(true);
    setError(null);
    void actions
      .renameDevice(device.id, cleaned.name)
      .then((r) => {
        if (!r.ok) {
          setError(r.message);
          return;
        }
        replace(r.device);
        setRenaming(null);
      })
      .finally(() => setBusy(false));
  };

  const revoke = (device: DeviceView): void => {
    setBusy(true);
    setError(null);
    void actions
      .revokeDevice(device.id)
      .then((r) => {
        if (!r.ok) {
          setError(r.message);
          return;
        }
        setConfirming(null);
        if (r.signedOut) {
          actions.store.toast('info', 'Logged out on this computer.');
          onChanged({ status: 'signed-out', devices: [] });
        } else {
          actions.store.toast('info', `${device.name} is logged out.`);
          onChanged({ ...list, devices: list.devices.filter((d) => d.id !== device.id) });
        }
      })
      .finally(() => setBusy(false));
  };

  // This computer first, then the most recently seen.
  const devices = [...list.devices].sort(
    (a, b) => Number(b.current) - Number(a.current) || (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''),
  );

  return (
    <Group label="Your devices" note="Log out a device you no longer use. It will need to log in again.">
      {devices.map((d) =>
        confirming === d.id ? (
          <div key={d.id} className="sx-card__msg">
            <Confirm
              text={
                <>
                  Log out <strong>{d.name}</strong>? It will need to log in again.
                </>
              }
              confirmLabel="Log Out"
              working={busy}
              onCancel={() => setConfirming(null)}
              onConfirm={() => revoke(d)}
            />
          </div>
        ) : (
          <Row
            key={d.id}
            name={d.name}
            hint={deviceLine(d)}
            lead={<KindIcon device={d} />}
            control={
              isAdmin && renaming !== d.id ? (
                <>
                  <Pill
                    disabled={busy}
                    label={`Rename ${d.name}`}
                    onClick={() => {
                      setRenaming(d.id);
                      setDraft(d.name);
                      setError(null);
                    }}
                  >
                    Rename
                  </Pill>
                  <Pill
                    disabled={busy}
                    label={`Log out ${d.name}`}
                    onClick={() => {
                      setConfirming(d.id);
                      setError(null);
                    }}
                  >
                    Log Out
                  </Pill>
                </>
              ) : null
            }
          >
            {renaming === d.id ? (
              <div className="sx-form">
                <label className="stack">
                  <span className="label">Name</span>
                  <input
                    className="field field--short"
                    value={draft}
                    maxLength={80}
                    autoFocus
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setDraft(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') save(d);
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                  />
                </label>
                <div className="sx-form__actions">
                  <Pill primary busy={busy} disabled={!draft.trim()} onClick={() => save(d)}>
                    Save
                  </Pill>
                  <Pill onClick={() => setRenaming(null)}>Cancel</Pill>
                </div>
              </div>
            ) : null}
          </Row>
        ),
      )}
      {devices.length === 0 ? <p className="sx-empty">No devices yet.</p> : null}
      {error ? (
        <p className="hint err sx-card__msg" role="alert">
          {error}
        </p>
      ) : null}
    </Group>
  );
}

/** "macOS · This computer", "iOS · Last seen 3 hr ago". */
export function deviceLine(d: DeviceView, now = Date.now()): string {
  const platform = platformLabel(d.platform);
  if (d.current) return `${platform} · This computer`;
  return d.lastSeenAt ? `${platform} · Last seen ${formatRelative(d.lastSeenAt, now)}` : platform;
}

function KindIcon({ device }: { device: DeviceView }): JSX.Element {
  if (device.kind === 'phone') return <PhoneIcon size={15} />;
  if (device.kind === 'desktop') return <Monitor size={15} />;
  return <Globe size={15} />;
}
