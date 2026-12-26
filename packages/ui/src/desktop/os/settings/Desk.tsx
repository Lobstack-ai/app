import { Fragment } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import type { Glyph } from '../../glyphs.js';
import { useItems } from '../../items.js';
import { G, p } from '../../p.js';
import { Btn, stage } from '../../parts.js';
import { FIRST_PLACED, placed, usePlaced } from '../../placed.js';
import { deskCells, deskPrefs, widgets, type Size, type WidgetId } from '../../prefs.js';
import { freePlace, WIDGETS } from '../../shell/Widgets.js';
import { Scard, Seg, Sh3, Srow, Trow } from './rows.js';

/** Personalization › Desktop and Dock. */

const ICON: Record<WidgetId, { i?: Glyph; d?: string }> = {
  clock: { d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2' },
  today: { d: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4' },
  waiting: { i: 'check' },
  agents: { i: 'user' },
  money: { i: 'coin' },
  note: { d: 'M5 4h14v11l-5 5H5zM14 20v-5h5' },
};
const SIZES: ReadonlyArray<readonly [Size, string]> = [
  ['s', 'Small'],
  ['m', 'Medium'],
  ['l', 'Large'],
];

export function Desk(): JSX.Element {
  const actions = useActions();
  const company = useAppState().activeWorkspaceId ?? '';
  const { item } = useItems();
  const { dock } = usePlaced(company);
  const look = deskPrefs.use();
  const { list } = widgets.use();
  const flip = (id: WidgetId): void => {
    const was = widgets.get().list;
    const there = was.some((w) => w.id === id);
    const s = stage();
    widgets.set({ list: there ? was.filter((w) => w.id !== id) : [...was, { id, ...freePlace(id, was, { w: s.clientWidth, h: s.clientHeight }) }] });
    actions.store.toast('info', `${WIDGETS[id].name} is ${there ? 'off' : 'on'} the desktop`, { label: 'Undo', run: () => widgets.set({ list: was }) });
  };
  const reset = (): void => {
    const [a, b, c, d] = [deskPrefs.get(), widgets.get(), deskCells.get(), placed.get(company)];
    deskPrefs.reset();
    widgets.set({ list: [] });
    deskCells.reset();
    placed.set(company, { ...FIRST_PLACED, hid: d.hid });
    actions.store.toast('info', 'The desktop and dock are back to how they came', {
      label: 'Undo',
      run: () => {
        deskPrefs.set(a);
        widgets.set(b);
        deskCells.set(c);
        placed.set(company, d);
      },
    });
  };
  return (
    <>
      <Sh3>Widgets</Sh3>
      <div className={p('dw-pick')}>
        {(Object.keys(WIDGETS) as WidgetId[]).map((id) => {
          const on = list.some((w) => w.id === id);
          return (
            <button key={id} type="button" className={p(on && 'on')} aria-pressed={on} onClick={() => flip(id)}>
              <span className={p('dw-th')}>
                <G {...ICON[id]} s={22} />
              </span>
              <span className={p('two grow')}>
                <span>{WIDGETS[id].name}</span>
                <small className={p('muted')}>{WIDGETS[id].note}</small>
              </span>
              <small className={p('dw-s')}>{on ? 'Added' : 'Add'}</small>
            </button>
          );
        })}
      </div>
      <Sh3>Icons</Sh3>
      <Scard>
        <Trow name="Show icons on the desktop" on={look.icons} onChange={(icons) => deskPrefs.set({ icons })} />
        <Srow
          end={
            <Seg
              label="Icon size"
              value={look.size}
              options={SIZES}
              onPick={(size) => {
                deskPrefs.set({ size });
                deskCells.reset();
              }}
            />
          }
        >
          Size
        </Srow>
        <Trow name="Names under icons" on={look.names} onChange={(names) => deskPrefs.set({ names })} />
        <Trow name="Keep icons in order" note="New ones take the next free place" on={look.inOrder} onChange={(inOrder) => deskPrefs.set({ inOrder })} />
        <Trow name="This Computer" on={look.computer} onChange={(computer) => deskPrefs.set({ computer })} />
        <Trow name="Home" on={look.home} onChange={(home) => deskPrefs.set({ home })} />
        <Trow name="Trash" on={look.trash} onChange={(trash) => deskPrefs.set({ trash })} />
      </Scard>
      <Sh3>Dock</Sh3>
      <Scard>
        <Srow end={<Seg label="Dock size" value={look.dockSize} options={SIZES} onPick={(dockSize) => deskPrefs.set({ dockSize })} />}>Size</Srow>
        <Trow name="Hide the dock until I need it" note="Move the pointer to the bottom edge to bring it back" on={look.dockHide} onChange={(dockHide) => deskPrefs.set({ dockHide })} />
        <Trow name="Agents in the dock" on={look.dockAgents} onChange={(dockAgents) => deskPrefs.set({ dockAgents })} />
        <Srow
          note="Drag to change the order. Drag one out to remove it"
          end={
            <span className={p('sd-dk')}>
              {dock.map((key) => (
                <Fragment key={key}>{item(key)?.icon(24, 6)}</Fragment>
              ))}
            </span>
          }
        >
          Apps in the dock
        </Srow>
      </Scard>
      <Btn style={{ marginTop: 16 }} onClick={reset}>
        Put Everything Back
      </Btn>
    </>
  );
}
