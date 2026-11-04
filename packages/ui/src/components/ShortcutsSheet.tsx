import { useSyncExternalStore } from 'react';
import { accelLabel, buildMenus, type MenuItemSpec } from '../lib/menu.js';
import { isMacPlatform } from '../lib/shortcuts.js';
import { navSheet, type SheetRow } from '../lib/keyboardNav.js';
import { approvalSheet } from '../lib/approvalKeys.js';
import { shortcutsSheet } from '../lib/shortcutsSheet.js';
import { SharedModal } from './SharedModal.js';
import { useSimple } from '../state/app.js';

/** Menu items the sheet leaves out in Simple mode: the terminal is Advanced's (UX 15). */
export const ADVANCED_ONLY_ITEMS: ReadonlySet<string> = new Set(['view.terminal', 'view.newTerminal']);

/**
 * Help → Keyboard Shortcuts.
 *
 * Read off the menu model rather than written out again, so a key added to a
 * menu is listed here without anyone remembering to. Grouped by the menu it
 * lives in, which is also where a person will look for it next time.
 */
export function ShortcutsSheet(): JSX.Element | null {
  const open = useSyncExternalStore(shortcutsSheet.subscribe, shortcutsSheet.isOpen, shortcutsSheet.isOpen);
  const simple = useSimple();
  if (!open) return null;
  const mac = isMacPlatform();
  const menus = buildMenus({
    mac,
    version: null,
    workspaces: [],
    activeWorkspaceId: '',
    theme: 'system',
    signedIn: false,
    inThread: true,
    railCollapsed: false,
    desktop: true,
  });

  // A key is listed once, under the first menu that has it: Settings is in
  // both Lobstack and Go, Close Window in File and Window, ⌘K in Edit and View.
  const seen = new Set<string>();
  const rows = (items: MenuItemSpec[]): Array<[string, string]> =>
    items.flatMap((i): Array<[string, string]> => {
      if ((i.kind !== 'item' && i.kind !== 'role') || !i.accel) return [];
      if (simple && i.kind === 'item' && ADVANCED_ONLY_ITEMS.has(i.id)) return [];
      const keys = accelLabel(i.accel, mac);
      if (seen.has(keys)) return [];
      seen.add(keys);
      return [[i.label.replace(/…$/, ''), keys]];
    });

  /*
   * Groups that are not in any menu: keys a menu accelerator would take from
   * a text box (UX 22's Alt+arrows), and the Approvals page's own letters
   * (UX 23), listed after the menus'.
   */
  const extra: Array<{ id: string; label: string; rows: SheetRow[] }> = [
    { id: 'moving', label: 'Moving around', rows: navSheet(mac) },
    { id: 'approvals', label: 'On the Approvals page', rows: approvalSheet() },
  ];

  return (
    <SharedModal
      title="Keyboard Shortcuts"
      labelId="shortcuts-title"
      onClose={() => shortcutsSheet.close()}
      footer={
        <button type="button" className="btn btn--primary" onClick={() => shortcutsSheet.close()}>
          Done
        </button>
      }
    >
      <div className="kbs">
        {menus.map((m) => {
          const list = rows(m.items);
          if (list.length === 0) return null;
          return (
            <section key={m.id} className="kbs__group">
              <h3 className="kbs__title">{m.label}</h3>
              <ul className="kbs__list">
                {list.map(([label, keys]) => (
                  <li key={`${m.id}-${label}`} className="kbs__row">
                    <span>{label}</span>
                    <kbd className="kbd">{keys}</kbd>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {extra.map((g) => (
          <section key={g.id} className="kbs__group">
            <h3 className="kbs__title">{g.label}</h3>
            <ul className="kbs__list">
              {g.rows.map((r) => (
                <li key={`${g.id}-${r.label}`} className="kbs__row">
                  <span>{r.label}</span>
                  <kbd className="kbd">{r.keys}</kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </SharedModal>
  );
}
