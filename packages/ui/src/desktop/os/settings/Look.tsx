import { applyTheme, useActions, useAppearance } from '../../../state/app.js';
import { AgentCursors, Colors, Walls, YourPointer } from '../../custom/Customize.js';
import { p } from '../../p.js';
import { autoTheme } from '../../prefs.js';
import { Scard, Sh3, Shl, Trow } from './rows.js';

/** Personalization › Theme and Wallpaper. */

const Mini = ({ of }: { of: 'light' | 'dark' }): JSX.Element => (
  <span className={of === 'light' ? p('lkm light') : p('lkm dark')}>
    <i className={p('lkm-w')}>
      <b />
      <em />
      <em />
      <u />
    </i>
    <i className={p('lkm-d')} />
  </span>
);

export function Look(): JSX.Element {
  const actions = useActions();
  const { theme, effective } = useAppearance();
  const auto = autoTheme.use();
  const on = auto.on ? 'auto' : effective;
  const pick = (id: 'light' | 'dark' | 'auto') => (): void => {
    autoTheme.set({ on: id === 'auto' });
    if (id !== 'auto') applyTheme(id);
  };
  return (
    <>
      <Sh3>Theme</Sh3>
      <div className={p('lk-th')} role="radiogroup" aria-label="Theme">
        {(
          [
            ['light', 'Light', ''],
            ['dark', 'Dark', ''],
            ['auto', 'Auto', 'Light by day, dark at night'],
          ] as const
        ).map(([id, name, note]) => (
          <button key={id} type="button" role="radio" aria-checked={on === id} className={p(on === id && 'on')} onClick={pick(id)}>
            {id === 'auto' ? (
              <span className={p('lkm2')}>
                <Mini of="light" />
                <Mini of="dark" />
              </span>
            ) : (
              <Mini of={id} />
            )}
            <span className={p('two')}>
              <span>{name}</span>
              {note ? <small className={p('muted')}>{note}</small> : null}
            </span>
          </button>
        ))}
      </div>
      <Scard style={{ marginTop: 12 }}>
        <Trow
          name="Match this computer"
          note="Light or dark, whichever its own settings say"
          on={theme === 'system' && !auto.on}
          onChange={(to) => {
            autoTheme.set({ on: false });
            applyTheme(to ? 'system' : effective);
          }}
        />
      </Scard>
      <Sh3>Accent Color</Sh3>
      <Colors />
      <Sh3 action={<Shl onClick={() => actions.store.set({ apps: { filter: 'all', shelf: 'looks' } })}>Themes in the Store</Shl>}>Wallpaper</Sh3>
      <Walls />
      <p className={p('muted sm')}>The lock screen uses it too</p>
      <Sh3>Agent Cursors</Sh3>
      <AgentCursors />
      <Sh3>Your Pointer</Sh3>
      <YourPointer />
    </>
  );
}
