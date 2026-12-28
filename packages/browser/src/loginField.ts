import type { LoginSpot } from './person.api.js';

/**
 * The log-in form the person is in: which box, and where. The boxes are found
 * by the rule that fills them (page-scripts.ts), so what is offered can be
 * typed. A sign-up form, or one that changes a password, is neither.
 */
export function loginField(): LoginSpot {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  const shown = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  };
  const passwords = [...document.querySelectorAll('input')].filter((i) => i.type === 'password' && shown(i));
  const nothing: LoginSpot = { kind: null, box: null, asking: passwords.length > 0 };
  if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly || !shown(el)) return nothing;
  if (passwords.length > 1 || passwords.some((i) => /new-password/i.test(i.autocomplete))) return nothing;
  const r = el.getBoundingClientRect();
  const box = { x: r.left, y: r.top, w: r.width, h: r.height };
  if (el.type === 'password') return { kind: 'password', box, asking: true };
  if (!/^(text|email|tel)$/.test(el.type)) return nothing;
  const said = [el.name, el.id, el.placeholder, el.getAttribute('aria-label') ?? '', el.autocomplete].join(' ');
  const names = /user|e-?mail|login|account|identifier|phone/i.test(said);
  const form = passwords[0]?.form;
  const beside = passwords[0] !== undefined && (form ? el.form === form : true) && (names || el.compareDocumentPosition(passwords[0]) === Node.DOCUMENT_POSITION_FOLLOWING);
  return beside || /\busername\b/i.test(el.autocomplete) ? { kind: 'username', box, asking: passwords.length > 0 } : nothing;
}
