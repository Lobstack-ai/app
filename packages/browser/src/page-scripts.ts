/**
 * The code that runs inside Chromium.
 *
 * Playwright serialises these functions to source and evaluates them in the
 * page, which imposes one rule with no exceptions: **they may not reference
 * anything outside their own body.** No imports, no module-level constants, no
 * helpers from elsewhere in this package. That is why the secret-detecting
 * regex is written out twice -- once here for the copy that must run in the
 * page, once in `redaction.ts` for the copy the tests and the Node side use.
 * Sharing it would compile fine and then fail at runtime with
 * "ReferenceError: SECRET_RE is not defined", which is a worse trade than a
 * duplicated regex with a comment on it.
 *
 * Keeping the secret check *in the page* is deliberate as well: a password's
 * value then never crosses the CDP boundary at all, so it cannot end up in a
 * transcript, a log line, or a crash report.
 */

/** One described element, as `browser_find` sees it before it is numbered. */
export interface DescribedElement {
  /** Index in the page's full interactive-element list. Becomes the ref. */
  index: number;
  tag: string;
  /** ARIA role, explicit or inferred from the tag. */
  role: string;
  /** Best available human label. May be empty for a genuinely unlabelled control. */
  label: string;
  /** The control's value, or null when it is absent, secret, or a password. */
  value: string | null;
  /** True when the value was withheld rather than absent. */
  valueWithheld: boolean;
  /** A card, bank or expiry field (PAYMENT_FIELD_RE). A bot never types into one. */
  paymentField?: boolean;
  visible: boolean;
  disabled: boolean;
}

/**
 * The elements a model can meaningfully act on. Kept as one string so the
 * same list is used to build refs and to describe them.
 */
export const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="textbox"]',
  '[role="searchbox"]',
].join(', ');

/* ------------------------------------------------------------------ */
/* Readable text                                                       */
/* ------------------------------------------------------------------ */

/**
 * Extract the readable text of the page, or of one element.
 *
 * Not `innerText` and definitely not `innerHTML`: a model paying by the token
 * to read a page should get the prose, not the markup, the analytics bundle,
 * or the forty-link footer. Scripts, styles and chrome are dropped; block
 * elements become line breaks so lists and paragraphs survive.
 *
 * Form values are never included -- a page with the user's session token in a
 * hidden field is common, and `browser_read` is the tool a bot calls most.
 *
 * Runs in the page. Self-contained by necessity; see the module comment.
 */
export function pageExtractText(options: { selector: string | null }): {
  found: boolean;
  text: string;
} {
  const root: Element | null = options.selector
    ? document.querySelector(options.selector)
    : document.body;
  if (!root) return { found: false, text: '' };

  // Never carries prose. Dropped wherever it appears.
  const noise = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'SVG',
    'CANVAS',
    'IFRAME',
    'OBJECT',
    'EMBED',
    'AUDIO',
    'VIDEO',
    'MAP',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'LINK',
    'META',
  ]);

  // Site furniture. Dropped only for a whole-page read: when the caller has
  // named a selector they have said what they want, and second-guessing them
  // would make the tool useless on exactly the pages it is needed for.
  const furniture = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE', 'DIALOG']);
  const dropFurniture = !options.selector;

  const blocks = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT',
    'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3',
    'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
    'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL',
  ]);

  const out: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out.push(node.nodeValue ?? '');
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (noise.has(tag)) return;
    if (dropFurniture && furniture.has(tag) && el !== root) return;
    if (el.getAttribute('aria-hidden') === 'true') return;
    if (el.hasAttribute('hidden')) return;

    // getComputedStyle is the only reliable way to catch `display: none` that
    // came from a stylesheet rather than an attribute, which is how most of
    // the hidden-but-present junk on a real page is hidden.
    let style: CSSStyleDeclaration | null = null;
    try {
      style = window.getComputedStyle(el);
    } catch {
      style = null;
    }
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return;

    const isBlock = blocks.has(tag);
    if (isBlock) out.push('\n');
    for (const child of Array.from(el.childNodes)) walk(child);
    if (isBlock) out.push('\n');
  };

  walk(root);
  return { found: true, text: out.join('') };
}

/* ------------------------------------------------------------------ */
/* Element description                                                 */
/* ------------------------------------------------------------------ */

/**
 * Describe a batch of elements for `browser_find`.
 *
 * Takes the handles Playwright already resolved rather than re-querying, so
 * the numbering the model is given is the numbering of the handles we hold --
 * there is no window in which the two lists could drift apart.
 *
 * Runs in the page. Self-contained by necessity; see the module comment.
 */
export function pageDescribeElements(elements: Element[]): DescribedElement[] {
  // Must stay in step with SECRET_FIELD_RE in redaction.ts. Duplicated because
  // this function is serialised into the page and cannot close over anything.
  const secretRe =
    /pass(word|phrase|code)?|secret|token|otp|mfa|2fa|auth|credential|session|cookie|cvv|cvc|\bpin\b|\bssn\b|(^|[^a-z])(api[-_ ]?)?key([^a-z]|$)/i;
  // Must stay in step with PAYMENT_FIELD_RE in redaction.ts, for the same reason.
  const paymentRe =
    /cc-(number|exp|csc|name|type)|card.?(number|no\b|num)|credit.?card|debit.?card|\bexpir|security.?code|\biban\b|routing.?(number|no)|account.?(number|no\b)|sort.?code|\bbic\b|swift/i;

  const text = (value: string | null | undefined): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim().toLowerCase();
    const tag = el.tagName.toUpperCase();
    if (tag === 'A') return 'link';
    if (tag === 'BUTTON') return 'button';
    if (tag === 'SELECT') return 'select';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'SUMMARY') return 'summary';
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'password') return 'password';
      if (type === 'file') return 'file';
      return type === 'text' ? 'textbox' : type;
    }
    return 'element';
  };

  const labelOf = (el: Element): string => {
    const aria = text(el.getAttribute('aria-label'));
    if (aria) return aria;

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts: string[] = [];
      for (const id of labelledBy.split(/\s+/)) {
        const target = id ? document.getElementById(id) : null;
        if (target) parts.push(target.textContent ?? '');
      }
      const joined = text(parts.join(' '));
      if (joined) return joined;
    }

    const id = el.getAttribute('id');
    if (id) {
      let associated: Element | null = null;
      try {
        associated = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      } catch {
        associated = null;
      }
      const viaLabel = text(associated?.textContent ?? '');
      if (viaLabel) return viaLabel;
    }

    const wrapping = el.closest('label');
    if (wrapping) {
      const viaWrapping = text(wrapping.textContent ?? '');
      if (viaWrapping) return viaWrapping;
    }

    const own = text(el.textContent ?? '');
    if (own) return own;

    for (const attribute of ['placeholder', 'title', 'alt', 'name']) {
      const value = text(el.getAttribute(attribute));
      if (value) return value;
    }
    return '';
  };

  const visibleOf = (el: Element): boolean => {
    if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return false;
    if (el.getClientRects().length === 0) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      if (Number(style.opacity) === 0) return false;
    } catch {
      // A detached element cannot be styled; treat it as invisible.
      return false;
    }
    return true;
  };

  return elements.map((el, index) => {
    const tag = el.tagName.toLowerCase();
    const role = roleOf(el);
    const label = labelOf(el);

    let value: string | null = null;
    let valueWithheld = false;
    let paymentField = false;

    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      const type = el instanceof HTMLInputElement ? el.type.toLowerCase() : '';
      const fingerprint = [
        el.getAttribute('name') ?? '',
        el.getAttribute('id') ?? '',
        el.getAttribute('placeholder') ?? '',
        el.getAttribute('autocomplete') ?? '',
        el.getAttribute('aria-label') ?? '',
        label,
      ].join(' ');

      if (paymentRe.test(fingerprint)) {
        paymentField = true;
        valueWithheld = true;
      } else if (type === 'password' || type === 'file' || secretRe.test(fingerprint)) {
        // The value is not read at all, so it cannot leak by accident later.
        valueWithheld = true;
      } else {
        value = text(el.value);
      }
    }

    return {
      index: index + 1,
      tag,
      role,
      label,
      value,
      valueWithheld,
      paymentField,
      visible: visibleOf(el),
      disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
    };
  });
}

/* ------------------------------------------------------------------ */
/* What a person would call an element                                 */
/* ------------------------------------------------------------------ */

/**
 * The name the live view shows for an element the bot acted on: `Clicked
 * "Sign in"`, `Typed into "Search"`. Also, for a dropdown, the option now
 * chosen.
 *
 * Not `DescribedElement.label`, which falls back to an element's own text:
 * for a text area or an editable region that text IS what has been typed,
 * and the live view must never show it. Here a field is named only by what
 * labels it -- aria, a <label>, a placeholder -- and never by its contents,
 * and a <label> wrapped round the field is read without the field inside it.
 *
 * Runs in the page. Self-contained by necessity; see the module comment.
 */
export function pageActionName(el: Element): { name: string; chosen: string | null } {
  const text = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
  const tag = el.tagName.toUpperCase();
  const editable =
    tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el instanceof HTMLElement && el.isContentEditable) ||
    ['textbox', 'searchbox', 'combobox'].includes((el.getAttribute('role') ?? '').toLowerCase());

  const withoutField = (label: Element): string => {
    const copy = label.cloneNode(true) as Element;
    for (const inner of Array.from(copy.querySelectorAll('input, textarea, select, [contenteditable]'))) inner.remove();
    return text(copy.textContent);
  };

  const name = ((): string => {
    const aria = text(el.getAttribute('aria-label'));
    if (aria) return aria;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const joined = text(
        labelledBy
          .split(/\s+/)
          .map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''))
          .join(' '),
      );
      if (joined) return joined;
    }
    const id = el.getAttribute('id');
    if (id) {
      try {
        const viaFor = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (viaFor) {
          const t = withoutField(viaFor);
          if (t) return t;
        }
      } catch {
        /* an id CSS cannot escape; fall through */
      }
    }
    const wrapping = el.closest('label');
    if (wrapping) {
      const t = withoutField(wrapping);
      if (t) return t;
    }
    if (!editable) {
      const own = text(el.textContent);
      if (own) return own;
      if (tag === 'INPUT') {
        const v = text((el as HTMLInputElement).value);
        const type = ((el as HTMLInputElement).type || '').toLowerCase();
        if (v && (type === 'submit' || type === 'button' || type === 'reset')) return v;
      }
    }
    for (const attribute of ['placeholder', 'title', 'alt']) {
      const value = text(el.getAttribute(attribute));
      if (value) return value;
    }
    return '';
  })();

  const chosen = el instanceof HTMLSelectElement ? text(el.selectedOptions[0]?.textContent ?? '') || null : null;
  return { name, chosen };
}
