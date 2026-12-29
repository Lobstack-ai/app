import { useEffect, useState, type CSSProperties } from 'react';
import { useActions, useAppearance } from '../../state/app.js';
import { prefersReducedMotion } from '../../lib/presence.js';
import { G, p } from '../p.js';
import { Btn, Pick, stage } from '../parts.js';
import { cursorPrefs, deskPrefs, easePrefs, pointerPrefs, type Accent, type CursorShape, type Pointer, type Size, type WidgetId, widgets } from '../prefs.js';
import { BODY, flipWidget, WIDGET_KINDS, widgetClass, WIDGETS } from '../shell/Widgets.js';
import { WallThumb } from '../Wall.js';
import { GALLERY, ownWall, setWall, useOwnWall, useWall, WALL_SETS, type WallSet } from '../wallpaper.js';
import { Scard, Srow, Trow } from '../os/settings/rows.js';
import { hueAt, shareOf, swatch } from './colors.js';
import { AgentCursor, charmFile, CursorArt, SHAPES } from './cursors.js';
import { QUESTS, useShelf } from './shelf.js';
import { isTheme, THEMES, wearTheme, type Theme } from './themes.js';

/** Everything a person can make their own. The Store and Settings show these same parts. */

const Row = ({ all, on, onPick, label }: { all: readonly string[]; on: string; onPick: (v: string) => void; label: string }): JSX.Element => (
  <div className={p('st-chips')} role="group" aria-label={label}>
    {all.map((c) => (
      <button key={c} type="button" className={p('st-chip', on === c && 'on')} aria-pressed={on === c} onClick={() => onPick(c)}>
        {c}
      </button>
    ))}
  </div>
);

/* ---- themes ---- */

const accentColor = (a: Accent, hue: number, dark: boolean): string => (a === 'hue' ? swatch(hue, dark) : `var(--acc-${a})`);
export function ThemeCard({ t, on, onWear }: { t: Theme; on: boolean; onWear: () => void }): JSX.Element {
  return (
    <button type="button" className="os-theme" aria-pressed={on} onClick={onWear}>
      <span className="os-theme-w">
        <WallThumb wall={t.wall} />
        <span className="os-theme-c" style={{ '--c': accentColor(t.accent, t.hue ?? 0, t.look === 'dark') } as CSSProperties}>
          <CursorArt shape={t.cursor} size={26} />
        </span>
      </span>
      <span className={p('two')}>
        <b>{t.name}</b>
        <small className={p('muted')}>{on ? 'On now' : t.line}</small>
      </span>
    </button>
  );
}
export function useWorn(): (t: Theme) => boolean {
  const wall = useWall();
  const { effective: look } = useAppearance();
  const { accent, hue } = deskPrefs.use();
  const { shape: cursor } = cursorPrefs.use();
  const { shape: pointer } = pointerPrefs.use();
  return (t) => isTheme(t, { wall, look, accent, hue, cursor, pointer });
}
export function Themes(): JSX.Element {
  const actions = useActions();
  const worn = useWorn();
  return (
    <div className="os-themes">
      {THEMES.map((t) => (
        <ThemeCard
          key={t.id}
          t={t}
          on={worn(t)}
          onWear={() => {
            wearTheme(t);
            actions.store.toast('info', `${t.name} is on`);
          }}
        />
      ))}
    </div>
  );
}

/* ---- widgets ---- */

/** As it will be, showing what is really here, over the wallpaper it will stand on. */
export function WidgetCards({ ids }: { ids: readonly WidgetId[] }): JSX.Element {
  const actions = useActions();
  const { list } = widgets.use();
  return (
    <div className="os-wids">
      {ids.map((id) => {
        const { name, note, w, h } = WIDGETS[id];
        const on = list.some((x) => x.id === id);
        return (
          <div key={id} className="os-wid">
            <div className="os-wid-p" ref={(el) => el?.setAttribute('inert', '')} aria-hidden="true">
              <WallThumb />
              <div className={widgetClass(id)} style={{ width: w, height: h, zoom: Math.min(0.92, 178 / h, 236 / w) }}>
                {BODY[id]()}
              </div>
            </div>
            <div>
              <span className={p('two grow')}>
                <b>{name}</b>
                <small className={p('muted')}>{note}</small>
              </span>
              <Btn kind={on ? 'subtle' : 'white'} aria-label={on ? `Remove ${name}` : `Add ${name}`} onClick={() => flipWidget(id, actions, { w: stage().clientWidth, h: stage().clientHeight })}>
                {on ? 'Remove' : 'Add'}
              </Btn>
            </div>
          </div>
        );
      })}
    </div>
  );
}
export const WidgetShelf = (): JSX.Element => (
  <>
    {WIDGET_KINDS.map((kind) => (
      <section key={kind} className={p('st-sec')}>
        <div className={p('st-sh')}>
          <b>{kind}</b>
        </div>
        <WidgetCards ids={(Object.keys(WIDGETS) as WidgetId[]).filter((id) => WIDGETS[id].kind === kind)} />
      </section>
    ))}
  </>
);

/* ---- wallpapers ---- */

export function Walls(): JSX.Element {
  const actions = useActions();
  const wall = useWall();
  const own = useOwnWall();
  const mine = wall === 'own';
  const [set, setSet] = useState<string>('All');
  const [busy, setBusy] = useState(false);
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
  const shown = GALLERY.filter((w) => set === 'All' || w.set === (set as WallSet));
  return (
    <>
      <Row label="Kinds of wallpaper" all={['All', ...WALL_SETS]} on={set} onPick={setSet} />
      <div className={`${p('lk-w')} os-walls`}>
        {shown.map((w) => (
          <button key={w.id} type="button" className={p(wall === w.id && 'on')} aria-pressed={wall === w.id} title={w.line} onClick={() => setWall(w.id)}>
            <WallThumb wall={w.id} />
            <span>{w.name}</span>
          </button>
        ))}
        {set === 'All' ? (
          <>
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
          </>
        ) : null}
      </div>
      {set === 'Live' ? <p className={p('muted sm')}>Drawn as you watch, and stopped while the window is hidden. With motion turned off they hold still</p> : null}
    </>
  );
}

/* ---- color ---- */

const ACCENTS: ReadonlyArray<readonly [Exclude<Accent, 'hue'>, string]> = [
  ['blue', 'Lobstack Blue'],
  ['sea', 'Sea'],
  ['clay', 'Clay'],
  ['moss', 'Moss'],
  ['stone', 'Stone'],
];
const STOPS = Array.from({ length: 25 }, (_, i) => i / 24);
export function Colors(): JSX.Element {
  const { accent, hue } = deskPrefs.use();
  const dark = useAppearance().effective !== 'light';
  return (
    <>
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
      <Srow
        note="Any color but gold, which means you said yes"
        end={
          <span className="os-hue" data-on={accent === 'hue' || undefined}>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(shareOf(hue) * 1000)}
              aria-label="Your own color"
              style={{ '--wheel': `linear-gradient(to right, ${STOPS.map((s) => swatch(hueAt(s), dark)).join(', ')})`, '--c': swatch(hue, dark) } as CSSProperties}
              onChange={(e) => deskPrefs.set({ accent: 'hue', hue: hueAt(Number(e.target.value) / 1000) })}
              onPointerDown={() => deskPrefs.set({ accent: 'hue' })}
            />
          </span>
        }
      >
        Your own color
      </Srow>
    </Scard>
    <div className="os-swatch" aria-hidden="true">
      <span className={p('btn white')}>Send</span>
      <span className={p('btn gold')}>Approve</span>
      <span className={p('st-chip on')}>Selected</span>
      <span className={p('link')}>A link</span>
      <span className={p('st-badge num')}>3</span>
      <span className={p('pbar')} style={{ width: 160 }}>
        <i style={{ width: '62%' }} />
      </span>
    </div>
    </>
  );
}

/* ---- agents' cursors ---- */

const STEPS = [
  [0.16, 0.24, 'Reading invoices.csv'],
  [0.6, 0.3, 'Checking the totals'],
  [0.4, 0.62, 'Writing the summary'],
  [0.12, 0.56, 'Asking you before it sends'],
] as const;
/** The chosen cursor at work, over your own wallpaper. A sample: nobody is really working in it. */
function CursorStage(): JSX.Element {
  const c = cursorPrefs.use();
  const { still } = easePrefs.use();
  const [n, setN] = useState(0);
  const [box, setBox] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (still || prefersReducedMotion()) return undefined;
    const t = setInterval(() => setN((x) => x + 1), 1900);
    return () => clearInterval(t);
  }, [still]);
  const [x, y, doing] = STEPS[n % STEPS.length]!;
  const r = { w: box?.clientWidth ?? 600, h: box?.clientHeight ?? 220 };
  return (
    <div className="os-cstage" ref={setBox} aria-hidden="true">
      <WallThumb />
      <AgentCursor bot={{ id: 'ledger', name: 'Ledger', avatar: 'stock:eyeshade' }} tone={0} at={{ x: r.w * x, y: r.h * y }} shape={c.shape} size={c.size} trail={c.trail} name={c.name} doing={c.doing ? doing : null} />
    </div>
  );
}
export function AgentCursors({ onShelf }: { onShelf?: () => void }): JSX.Element {
  const c = cursorPrefs.use();
  const earned = useShelf();
  const [told, setTold] = useState<string | null>(null);
  const cell = (id: CursorShape, name: string, locked: string | null): JSX.Element => (
    <button key={id} type="button" className="os-cshape" aria-pressed={c.shape === id} data-locked={locked ? '' : undefined} title={locked ? `${locked} to get it` : name} aria-label={locked ? `${name}. ${locked} to get it` : name} onClick={() => (locked ? setTold(`${locked} to get the ${name}`) : (setTold(null), cursorPrefs.set({ shape: id })))}>
      <span style={{ '--c': 'var(--av-0a)' } as CSSProperties}>
        <CursorArt shape={id} size={26} />
      </span>
    </button>
  );
  return (
    <>
      <CursorStage />
      <div className="os-cshapes" role="group" aria-label="Agent cursor">
        {SHAPES.map(([id, name]) => cell(id, name, null))}
        {QUESTS.map((q) => cell(q.id, q.name, earned.includes(q.id) ? null : q.task))}
      </div>
      <p className={p('muted sm')} role="status">
        {told ?? 'The ones from your shelf come from things you do here'}
        {onShelf ? (
          <>
            {'. '}
            <button type="button" className={p('link')} onClick={onShelf}>
              See Your Shelf
            </button>
          </>
        ) : null}
      </p>
      <Scard style={{ marginTop: 12 }}>
        <Srow
          note="See where each agent is working"
          end={
            <Pick
              label="Show agent cursors"
              value={c.show}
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
        <Srow
          end={
            <Pick
              label="Cursor size"
              value={c.size}
              options={[
                ['s', 'Small'],
                ['m', 'Medium'],
                ['l', 'Large'],
              ]}
              onPick={(size: Size) => cursorPrefs.set({ size })}
            />
          }
        >
          Size
        </Srow>
        <Trow name="Its name" note="The agent’s name, beside its cursor" on={c.name} onChange={(name) => cursorPrefs.set({ name })} />
        {c.name ? <Trow name="What it’s doing" note="The step it’s on, after its name" on={c.doing} onChange={(doing) => cursorPrefs.set({ doing })} /> : null}
        <Trow name="A tail" note="A short trail when it moves to its next step" on={c.trail} onChange={(trail) => cursorPrefs.set({ trail })} />
      </Scard>
    </>
  );
}

/* ---- your own pointer ---- */

const POINTERS: ReadonlyArray<readonly [Pointer, string]> = [
  ['system', 'This Computer’s'],
  ['ink', 'Ink'],
  ['comet', 'Comet'],
  ['pixel', 'Pixel'],
  ['ring', 'Ring'],
];
export function YourPointer(): JSX.Element {
  const { shape } = pointerPrefs.use();
  const { pointer } = easePrefs.use();
  return (
    <>
      <div className="os-ptrs" role="group" aria-label="Your pointer">
        {POINTERS.map(([id, name]) => (
          <button key={id} type="button" className="os-ptr" aria-pressed={shape === id} data-pointer={id} onClick={() => pointerPrefs.set({ shape: id })}>
            <span aria-hidden="true">{id === 'system' ? <G i="monitor" s={20} /> : <i data-ptr={id} />}</span>
            {name}
          </button>
        ))}
      </div>
      <p className={p('muted sm')}>{pointer > 0 ? 'The larger pointer in Accessibility is on, so that one shows instead' : 'Only inside LobstackOS. Your other apps keep their own'}</p>
    </>
  );
}
export { charmFile };
