import type { Actions } from '../../state/app.js';
import type { PageId } from '../os/settings/pages.js';

/** Open Settings at one of its pages, from anywhere on the desktop. */
export const goSettings = (actions: Actions, page: PageId): void => actions.store.set({ settings: { section: 'general', anchor: page } });
