/** What of an input this needs. */
type Box = Pick<HTMLInputElement, 'select' | 'addEventListener' | 'removeEventListener'>;

/**
 * Selects everything in an address box as it is focused, so typing replaces it.
 *
 * Again on the next frame, because a click's mouse-up would otherwise drop the
 * selection. But not once something has been typed: a first letter that came
 * before that frame was selected too, and the second letter replaced it, so
 * "https://example.com" went to a search for "ttps://example.com".
 */
export function selectOnFocus(box: Box, frame: (then: () => void) => unknown = requestAnimationFrame): void {
  let typed = false;
  const type = (): void => void (typed = true);
  box.addEventListener('input', type);
  const select = (): void => {
    if (!typed) box.select();
  };
  /* After React has put the whole address where the short one was. */
  queueMicrotask(select);
  frame(() => {
    box.removeEventListener('input', type);
    select();
  });
}
