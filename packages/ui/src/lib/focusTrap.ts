/** Keeping Tab inside a dialog. */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The innermost layer Tab should stay in: a form opened over it, or itself. */
export function trapRoot(panel: HTMLElement): HTMLElement {
  const nested = panel.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
  return nested.length > 0 ? nested[nested.length - 1]! : panel;
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true',
  );
}
