import { useState, type CSSProperties } from 'react';
import { applyTheme, useActions, useAppearance } from '../../../state/app.js';
import { G, p } from '../../p.js';
import { Pick } from '../../parts.js';
import { autoTheme, cursorPrefs, deskPrefs, type Accent } from '../../prefs.js';
import { WallThumb } from '../../Wall.js';
import { ownWall, setWall, useOwnWall, useWall, WALLS } from '../../wallpaper.js';
import { Scard, Sh3, Srow, Trow } from './rows.js';

/** Personalization › Theme and Wallpaper. */

const ACCENTS: ReadonlyArray<readonly [Accent, string]> = [
  ['blue', 'Lobstack Blue'],
  ['sea', 'Sea'],
  ['clay', 'Clay'],
  ['moss', 'Moss'],
  ['stone', 'Stone'],
];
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
  const { accent } = deskPrefs.use();
  const cursors = cursorPrefs.use();
  const wall = useWall();
  const mine = wall === 'own';
  const own = useOwnWall();
  const [busy, setBusy] = useState(false);
  const on = auto.on ? 'auto' : effective;
  const pick = (id: 'light' | 'dark' | 'auto') => (): void => {
    autoTheme.set({ on: id === 'auto' });
    if (id !== 'auto') applyTheme(id);
  };
  const picture = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setBusy(true);
    try {
      await ownWall(file);
      actions.store.toast('info', 'Your picture is the wallpaper. It stays on this computer');
    } catch {
      actions.store.toast('warn', 'That file isn’t a picture LobstackOS can open');
    } finally {
      setBusy(false);
    }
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
      <Scard>
        <Srow
          note="Approve is always gold, in every color"
          end={
            <span className={p('sd-accs')}>
              {ACCENTS.map(([id, name]) => (
                <button key={id} type="button" className={p(accent === id && 'on')} aria-pressed={accent === id} aria-label={name} title={name} style={{ '--c': `var(--acc-${id})` } as CSSProperties} onClick={() => deskPrefs.set({ accent: id })} />
              ))}
            </span>
          }
        >
          Buttons, links and selections
        </Srow>
      </Scard>
      <Sh3>Wallpaper</Sh3>
      <div className={p('lk-w')}>
        {WALLS.map(([id, name]) => (
          <button key={id} type="button" className={p(wall === id && 'on')} aria-pressed={wall === id} onClick={() => setWall(id)}>
            <WallThumb wall={id} />
            <span>{name}</span>
          </button>
        ))}
        {own ? (
          <button type="button" className={p(mine && 'on')} aria-pressed={mine} onClick={() => setWall('own')}>
            <WallThumb wall="own" />
            <span>Your Picture</span>
          </button>
        ) : null}
        <label className={p('lk-add')}>
          <span className={p('wthumb')}>{busy ? <span className={p('spin')} /> : <G i="plus" s={22} />}</span>
          <span>{own ? 'Pick Another' : 'Your Own Picture'}</span>
          <input
            type="file"
            accept="image/*"
            className="os-file"
            onChange={(e) => {
              void picture(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <p className={p('muted sm')}>The lock screen uses it too</p>
      <Sh3>Agent Cursors</Sh3>
      <Scard>
        <Srow
          note="See where each agent is working, with its name"
          end={
            <Pick
              label="Show agent cursors"
              value={cursors.show}
              options={[
                ['away', 'When I’m Away'],
                ['always', 'Always'],
                ['never', 'Never'],
              ]}
              onPick={(show) => cursorPrefs.set({ show })}
            />
          }
        >
          Show agent cursors
        </Srow>
      </Scard>
    </>
  );
}
