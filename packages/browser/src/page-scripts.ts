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
      } else if (el.hasAttribute('data-lobstack-fill')) {
        // A field the app typed a saved login into (pageMarkLoginFields).
        // Withheld whatever its type is NOW: a page's "show password" button
        // turns the field into type=text, and the value would read straight out.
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

/* ------------------------------------------------------------------ */
/* Saved logins                                                        */
/* ------------------------------------------------------------------ */

/** What `pageMarkLoginFields` found. Counts and words only: never a value. */
export interface LoginFields {
  /** A password field was marked `<nonce>-p`. */
  password: boolean;
  /** A user name or email field was marked `<nonce>-u`. */
  username: boolean;
  /** Why nothing can be filled here, in a sentence for the agent. */
  refusal: string | null;
}

/**
 * Find the sign-in form in THIS document (the top frame: the caller runs it
 * on the main frame only, so a cross-origin iframe is never reached) and mark
 * its fields with `data-lobstack-fill="<nonce>-p"` / `"<nonce>-u"`.
 *
 *   - The password goes only into a visible, enabled `input[type=password]`.
 *     Two of them, or one marked `autocomplete="new-password"`, is a sign-up
 *     or change-password form, and nothing is filled.
 *   - The user name goes into the text, email or tel field that comes before
 *     that password field in its form -- the one marked
 *     `autocomplete=username` or `email` first, then one named like a user
 *     name, then the nearest.
 *   - No password field, but a lone user name field (the first step of a
 *     two-step sign-in): only that is marked.
 *
 * The mark stays on the element after the fill, and `pageDescribeElements`
 * withholds the value of anything carrying it.
 *
 * Runs in the page. Self-contained by necessity; see the module comment.
 */
export function pageMarkLoginFields(nonce: string): LoginFields {
  const visible = (el: HTMLElement): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  };
  const usable = (el: HTMLInputElement): boolean => !el.disabled && !el.readOnly && visible(el);
  const textish = (el: HTMLInputElement): boolean => ['text', 'email', 'tel', ''].includes((el.getAttribute('type') ?? 'text').toLowerCase());
  const nameRe = /user|e-?mail|login|account|identifier|\bid\b|phone/i;
  const fingerprint = (el: HTMLInputElement): string =>
    [el.name, el.id, el.getAttribute('placeholder') ?? '', el.getAttribute('aria-label') ?? '', el.autocomplete].join(' ');

  const inputs = Array.from(document.querySelectorAll('input')) as HTMLInputElement[];
  const passwords = inputs.filter((el) => el.type.toLowerCase() === 'password' && usable(el));
  if (passwords.length > 1) {
    return { password: false, username: false, refusal: 'This page has more than one password box, so it looks like a sign-up or change-password form. A saved login is only typed into a sign-in form.' };
  }
  const password = passwords[0] ?? null;
  if (password && /new-password/i.test(password.autocomplete)) {
    return { password: false, username: false, refusal: 'The password box on this page is for a NEW password (a sign-up or change-password form). A saved login is only typed into a sign-in form.' };
  }

  const scope: ParentNode = password?.form ?? document;
  const before = (Array.from(scope.querySelectorAll('input')) as HTMLInputElement[]).filter(
    (el) => textish(el) && usable(el) && (!password || (el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
  );
  const user =
    before.find((el) => /username|email/i.test(el.autocomplete)) ??
    before.find((el) => nameRe.test(fingerprint(el))) ??
    (password ? before[before.length - 1] : null) ??
    null;

  if (!password && !user) {
    return { password: false, username: false, refusal: 'There is no sign-in form on this page: no password box, and no user name or email box. Open the sign-in page first.' };
  }
  if (password) password.setAttribute('data-lobstack-fill', `${nonce}-p`);
  if (user) user.setAttribute('data-lobstack-fill', `${nonce}-u`);
  return { password: password !== null, username: user !== null, refusal: null };
}

/* ------------------------------------------------------------------ */
/* Saved cards and bank accounts (checkout.ts)                          */
/* ------------------------------------------------------------------ */

/** The fields a checkout fill knows how to fill. */
export type PaymentRole =
  | 'cardNumber' | 'cardName' | 'cardExp' | 'cardExpMonth' | 'cardExpYear' | 'cardCvc' | 'postcode'
  | 'bankHolder' | 'bankRouting' | 'bankAccount' | 'bankAccountConfirm' | 'bankIban' | 'bankSwift';

/**
 * Find the card or bank fields in THIS document and mark each with
 * `data-lobstack-fill="<nonce>-<role>"`. Returns the roles marked, and for
 * each two-digit-year or select field what it takes. Values are never read.
 *
 * The browser autofill names come first (`autocomplete="cc-number"` and the
 * rest are what a checkout built to be filled uses); then the field's name,
 * id, placeholder and label. One field per role: the first visible, enabled
 * one. The mark stays, and `pageDescribeElements` withholds what it holds.
 *
 * Runs in the page. Self-contained by necessity; see the module comment.
 */
export function pageMarkPaymentFields(arg: { nonce: string; kind: 'card' | 'bank' }): { roles: string[]; shortYear: boolean } {
  const { nonce, kind } = arg;
  const visible = (el: HTMLElement): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  };
  const labelOf = (el: HTMLElement): string => {
    const id = el.getAttribute('id');
    const forLabel = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent ?? '' : '';
    const wrapping = el.closest('label')?.textContent ?? '';
    return [
      el.getAttribute('name') ?? '',
      id ?? '',
      el.getAttribute('placeholder') ?? '',
      el.getAttribute('aria-label') ?? '',
      el.getAttribute('data-elements-stable-field-name') ?? '',
      forLabel,
      wrapping,
    ].join(' ');
  };
  const fields = (Array.from(document.querySelectorAll('input, select')) as Array<HTMLInputElement | HTMLSelectElement>).filter((el) => {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (el instanceof HTMLInputElement && ['hidden', 'submit', 'button', 'checkbox', 'radio', 'password', 'file', 'image', 'reset'].includes(type)) return false;
    return !el.disabled && !(el instanceof HTMLInputElement && el.readOnly) && visible(el);
  });

  const rules: Array<{ role: string; ac: RegExp; words: RegExp; not?: RegExp }> =
    kind === 'card'
      ? [
          { role: 'cardNumber', ac: /cc-number/, words: /card.?(number|no\b|num)|cardnumber|ccnum|cc-?number|\bpan\b|credit.?card|debit.?card/i },
          { role: 'cardName', ac: /cc-name/, words: /name.?on.?card|card.?holder|cardholder|holder.?name/i },
          { role: 'cardExpMonth', ac: /cc-exp-month/, words: /exp\w*.?month|\bmonth\b|\bmm\b(?!\s*\/)/i, not: /mm\s*\/\s*yy/i },
          { role: 'cardExpYear', ac: /cc-exp-year/, words: /exp\w*.?year|\byear\b|\byy(yy)?\b(?!\s*\/)/i, not: /\/\s*yy/i },
          { role: 'cardExp', ac: /^cc-exp$/, words: /expir|exp.?date|mm\s*\/\s*yy|valid.?thru/i },
          { role: 'cardCvc', ac: /cc-csc/, words: /cvc|cvv|csc|security.?code|card.?code|verification/i },
          { role: 'postcode', ac: /postal-code/, words: /\bzip\b|zip.?code|postal|post.?code|postcode/i },
        ]
      : [
          { role: 'bankHolder', ac: /^$/, words: /account.?holder|name.?on.?(the.?)?account|account.?name|beneficiary/i },
          { role: 'bankRouting', ac: /^$/, words: /routing|\baba\b|sort.?code|\bbsb\b|transit/i },
          { role: 'bankAccountConfirm', ac: /^$/, words: /(confirm|re-?enter|repeat|verify).{0,12}account/i },
          { role: 'bankAccount', ac: /^$/, words: /account.?(number|no\b|num)|\bacct\b|account$/i, not: /routing|holder|name|iban|confirm|re-?enter|repeat|verify/i },
          { role: 'bankIban', ac: /^$/, words: /\biban\b/i },
          { role: 'bankSwift', ac: /^$/, words: /swift|\bbic\b/i },
        ];

  const taken = new Set<Element>();
  const roles: string[] = [];
  let shortYear = false;
  for (const rule of rules) {
    const ac = (el: Element): string => (el.getAttribute('autocomplete') ?? '').toLowerCase().trim();
    const byAc = rule.ac.source !== '^$' ? fields.find((el) => !taken.has(el) && rule.ac.test(ac(el))) : undefined;
    const byWords =
      byAc ??
      fields.find((el) => {
        if (taken.has(el)) return false;
        /* A field the autofill names as something else is that thing. */
        if (/^cc-|postal-code/.test(ac(el)) && !rule.ac.test(ac(el))) return false;
        const words = labelOf(el as HTMLElement);
        return rule.words.test(words) && !(rule.not && rule.not.test(words));
      });
    if (!byWords) continue;
    taken.add(byWords);
    byWords.setAttribute('data-lobstack-fill', `${nonce}-${rule.role}`);
    roles.push(rule.role);
    if (rule.role === 'cardExpYear' && byWords instanceof HTMLInputElement) {
      const max = Number(byWords.getAttribute('maxlength') ?? '0');
      shortYear = max === 2 || /\byy\b/i.test(byWords.getAttribute('placeholder') ?? '');
    }
  }
  return { roles, shortYear };
}
