import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FixtureTransport } from '../../client/fixtures.js';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { widgets, type WidgetId } from '../prefs.js';
import { BODY, flipWidget, freePlace, moreWidgets, WIDGET_KINDS, WIDGETS } from './Widgets.js';

const IDS = Object.keys(WIDGETS) as WidgetId[];
async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, transport, actions };
}

describe('widgets', () => {
  it('each have a place in the Store and something to show', async () => {
    const b = await booted();
    expect(new Set(IDS.map((id) => WIDGETS[id].kind))).toEqual(new Set(WIDGET_KINDS));
    for (const id of IDS) {
      const html = renderToStaticMarkup(<RuntimeProvider runtime={b}>{BODY[id]()}</RuntimeProvider>);
      expect(html.length, id).toBeGreaterThan(30);
    }
  });
  it('go on where nothing else is, come off, and can be put back', async () => {
    const { store, actions } = await booted();
    const screen = { w: 1920, h: 1000 };
    widgets.set({ list: [] });
    for (const id of ['month', 'ask', 'spend', 'next', 'mail'] as const) flipWidget(id, actions, screen);
    const { list } = widgets.get();
    expect(list.map((w) => w.id)).toEqual(['month', 'ask', 'spend', 'next', 'mail']);
    for (const a of list)
      for (const b of list) {
        if (a === b) continue;
        const [A, B] = [WIDGETS[a.id], WIDGETS[b.id]];
        expect(a.x + A.w <= b.x || b.x + B.w <= a.x || a.y + A.h <= b.y || b.y + B.h <= a.y, `${a.id} and ${b.id}`).toBe(true);
      }
    flipWidget('spend', actions, screen);
    expect(widgets.get().list.some((w) => w.id === 'spend')).toBe(false);
    store.getSnapshot().toasts.at(-1)?.action?.run();
    expect(widgets.get().list.some((w) => w.id === 'spend')).toBe(true);
    expect(freePlace('clock', widgets.get().list, screen).x).toBeGreaterThan(0);
    widgets.set({ list: [] });
  });
  it('come from the Store', async () => {
    const { store, actions } = await booted();
    moreWidgets(actions);
    expect(store.getSnapshot().apps).toMatchObject({ shelf: 'looks', sub: 'Widgets' });
  });
});
