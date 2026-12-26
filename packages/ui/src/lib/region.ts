/**
 * The region picked in Settings › Time and Language. Dates, times and numbers
 * all over the app are written with "whatever is usual here"; this is where
 * here is. Money keeps its own currency, wherever it is written.
 */
type Write = (locales?: Intl.LocalesArgument, options?: object) => string;
let here: string | undefined;
let done = false;

export const localeNow = (): string | undefined => here;
export function writeFor(region: string): void {
  here = region ? `en-${region}` : undefined;
  if (done) return;
  done = true;
  const none = (l: unknown): boolean => l === undefined || (Array.isArray(l) && l.length === 0);
  const wrap = (proto: object, names: readonly string[]): void => {
    for (const name of names) {
      const own = (proto as Record<string, Write>)[name]!;
      Object.defineProperty(proto, name, {
        configurable: true,
        writable: true,
        value(this: unknown, locales?: Intl.LocalesArgument, options?: object): string {
          return own.call(this, none(locales) ? here : locales, options);
        },
      });
    }
  };
  wrap(Date.prototype, ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']);
  wrap(Number.prototype, ['toLocaleString']);
}
