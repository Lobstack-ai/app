import { useActions } from '../../../state/app.js';
import { deskApp } from '../../apps.js';
import { openSystemSettings } from '../../machine.js';
import { AppIcon, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { appPrefs } from '../../prefs.js';
import type { AppId } from '../../windows.js';
import { Scard, Sh3, Srow, Tog } from './rows.js';

/** System › Apps and Startup. */

const AT_START: readonly AppId[] = ['lobstack', 'mail', 'calendar', 'files', 'browser', 'code'];

export function Apps(): JSX.Element {
  const actions = useActions();
  const { web, start } = appPrefs.use();
  const only = (name: string): JSX.Element => <span className={p('muted')}>{name}</span>;
  return (
    <>
      <Sh3>Open With</Sh3>
      <Scard>
        <Srow
          end={
            <Pick
              label="Web pages open in"
              value={web}
              options={[
                ['browser', 'Browser'],
                ['yours', 'My Own Browser'],
              ]}
              onPick={(v) => {
                appPrefs.set({ web: v });
                actions.store.toast('info', `${v === 'browser' ? 'Browser' : 'Your own browser'} opens those now`);
              }}
            />
          }
        >
          Web pages
        </Srow>
        <Srow end={only('Mail')}>Email links</Srow>
        <Srow end={only('Files')}>PDF files</Srow>
        <Srow end={only('Lobstack Code')}>Code files</Srow>
        <Srow end={<Btn kind="ghost" onClick={() => void openSystemSettings(actions, 'apps')}>Open Settings</Btn>} note="Your system decides, with every other kind of file">
          Music and video
        </Srow>
      </Scard>
      <p className={p('muted sm')}>Agents always use the Browser that came with LobstackOS, so your own logins stay out of their reach</p>
      <Sh3>Open When You Log In</Sh3>
      <Scard>
        {AT_START.map((id) => {
          const app = deskApp(id);
          const on = start.includes(id);
          return (
            <Srow key={id} end={<Tog on={on} label={app.name} onChange={(to) => appPrefs.set({ start: to ? [...start, id] : start.filter((x) => x !== id) })} />}>
              <span className={p('row g12')}>
                <AppIcon src={app.icon} size={28} radius={7} />
                <span>{app.name}</span>
              </span>
            </Srow>
          );
        })}
      </Scard>
    </>
  );
}
