/**
 * Put text into the composer from somewhere else on the screen.
 *
 * A window event rather than store state: the composer's text is local to it
 * on purpose (see its `drafts` comment -- never sent, never shared), and a
 * starter prompt is a one-shot nudge, not state anybody needs to read back.
 */
const EVENT = 'lob:composer-fill';

export function fillComposer(text: string): void {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: text }));
}

export function onComposerFill(handler: (text: string) => void): () => void {
  const listener = (e: Event): void => {
    const text = (e as CustomEvent<string>).detail;
    if (typeof text === 'string') handler(text);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
