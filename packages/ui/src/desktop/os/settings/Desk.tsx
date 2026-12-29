import { Fragment } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { useItems } from '../../items.js';
import { G, p } from '../../p.js';
import { Btn, stage } from '../../parts.js';
import { FIRST_PLACED, placed, usePlaced } from '../../placed.js';
import { deskCells, deskPrefs, widgets, type Size } from '../../prefs.js';
import { flipWidget, moreWidgets, WIDGETS } from '../../shell/Widgets.js';
import { Scard, Seg, Sh3, Srow, Trow } from './rows.js';

/** Personalization › Desktop and Dock. */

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
      <Scard>
        {list.map(({ id }) => (
          <Srow
            key={id}
            note={WIDGETS[id].note}
            end={
              <Btn aria-label={`Remove ${WIDGETS[id].name}`} onClick={() => flipWidget(id, actions, { w: stage().clientWidth, h: stage().clientHeight })}>
                Remove
              </Btn>
            }
          >
            {WIDGETS[id].name}
          </Srow>
        ))}
        <Srow
          note={list.length ? 'Drag one on the desktop to move it' : 'None on your desktop yet'}
          end={
            <Btn kind="white" onClick={() => moreWidgets(actions)}>
              Find Widgets
            </Btn>
          }
        >
          {`${Object.keys(WIDGETS).length} to pick from in the Store`}
        </Srow>
      </Scard>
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
