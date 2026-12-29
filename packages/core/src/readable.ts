/** Text without its %XX. With a stray % in it, it is left the way it was written: `decodeURIComponent` would throw. */
export function readable(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
