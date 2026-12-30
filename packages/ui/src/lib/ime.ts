/**
 * Whether a key belongs to an input method still composing (Japanese,
 * Chinese, Korean and others): Enter there picks a candidate and Escape
 * cancels the composition, so neither may also save, close or stop anything.
 * WebKit reports some of these keys with `isComposing` false and keyCode 229,
 * so both are checked. Takes a React event or a DOM one.
 */
export function imeComposing(e: { nativeEvent?: { isComposing?: boolean }; isComposing?: boolean; keyCode?: number }): boolean {
  return e.isComposing === true || e.nativeEvent?.isComposing === true || e.keyCode === 229;
}
