/** Open or closed: the Help → Keyboard Shortcuts sheet. A store of one flag. */
type Listener = () => void;

class ShortcutsSheet {
  private openNow = false;
  private listeners = new Set<Listener>();
  isOpen = (): boolean => this.openNow;
  open(): void {
    this.set(true);
  }
  close(): void {
    this.set(false);
  }
  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private set(v: boolean): void {
    if (this.openNow === v) return;
    this.openNow = v;
    for (const l of this.listeners) l();
  }
}

export const shortcutsSheet = new ShortcutsSheet();
