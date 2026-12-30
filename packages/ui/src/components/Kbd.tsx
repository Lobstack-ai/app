import { isMacPlatform, shortcutLabel, type ShortcutId } from '../lib/shortcuts.js';

/**
 * A key, or a chord, as a small grey cap.
 *
 * Pattern: ReUI c-kbd-1 (https://reui.io/r/c-kbd-1.json) -- "⌘K", "Ctrl + B".
 * The cap itself is the global `kbd` rule in base.css; this only decides what
 * it says, so a Mac reads ⌘ and everything else reads Ctrl.
 */
export function Kbd({ shortcut, className }: { shortcut: ShortcutId | 'palette' | 'terminal'; className?: string }): JSX.Element {
  return <kbd className={className ? `kbd ${className}` : 'kbd'}>{shortcutLabel(shortcut, isMacPlatform())}</kbd>;
}

/** A tooltip's text with its shortcut beside it. */
export function TipWithKey({ label, shortcut }: { label: string; shortcut: ShortcutId | 'palette' | 'terminal' }): JSX.Element {
  return (
    <span className="tip-key">
      {label}
      <Kbd shortcut={shortcut} />
    </span>
  );
}
