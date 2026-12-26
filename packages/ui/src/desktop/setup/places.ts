/** Languages and regions, as setup lists them. */

export interface Lang {
  tag: string;
  name: string;
  /** In English, for whoever set this to the wrong one. */
  en: string;
  region: string;
  /** Hello, as it is said. */
  hello: string;
}
export const LANGS: readonly Lang[] = [
  { tag: 'en', name: 'English', en: 'English', region: 'US', hello: 'Hello' },
  { tag: 'de', name: 'Deutsch', en: 'German', region: 'DE', hello: 'Hallo' },
  { tag: 'ar', name: 'العربية', en: 'Arabic', region: 'AE', hello: 'مرحبا' },
  { tag: 'es', name: 'Español', en: 'Spanish', region: 'ES', hello: 'Hola' },
  { tag: 'pt', name: 'Português (Brasil)', en: 'Portuguese', region: 'BR', hello: 'Olá' },
  { tag: 'fr', name: 'Français', en: 'French', region: 'FR', hello: 'Bonjour' },
  { tag: 'zh', name: '简体中文', en: 'Chinese, Simplified', region: 'CN', hello: '你好' },
  { tag: 'zh-Hant', name: '繁體中文', en: 'Chinese, Traditional', region: 'TW', hello: '你好' },
  { tag: 'ja', name: '日本語', en: 'Japanese', region: 'JP', hello: 'こんにちは' },
  { tag: 'ko', name: '한국어', en: 'Korean', region: 'KR', hello: '안녕하세요' },
  { tag: 'hi', name: 'हिन्दी', en: 'Hindi', region: 'IN', hello: 'नमस्ते' },
];
/** The order they are said in, on the first screen. */
export const HELLOS: ReadonlyArray<readonly [word: string, tag: string]> = ['en', 'es', 'pt', 'fr', 'de', 'zh', 'ja', 'ko', 'hi', 'ar'].map((t) => [LANGS.find((l) => l.tag === t)!.hello, t] as const);

export const REGIONS: ReadonlyArray<readonly [code: string, name: string, money: string]> = [
  ['US', 'United States', 'USD'],
  ['CA', 'Canada', 'CAD'],
  ['MX', 'Mexico', 'MXN'],
  ['BR', 'Brazil', 'BRL'],
  ['GB', 'United Kingdom', 'GBP'],
  ['ES', 'Spain', 'EUR'],
  ['PT', 'Portugal', 'EUR'],
  ['FR', 'France', 'EUR'],
  ['DE', 'Germany', 'EUR'],
  ['CH', 'Switzerland', 'CHF'],
  ['IN', 'India', 'INR'],
  ['CN', 'China mainland', 'CNY'],
  ['TW', 'Taiwan', 'TWD'],
  ['HK', 'Hong Kong', 'HKD'],
  ['JP', 'Japan', 'JPY'],
  ['KR', 'South Korea', 'KRW'],
  ['SG', 'Singapore', 'SGD'],
  ['AE', 'United Arab Emirates', 'AED'],
  ['AU', 'Australia', 'AUD'],
];
/** Where this computer says it is, when that is one of these. */
export const ownRegion = (): string => {
  try {
    const r = new Intl.Locale(navigator.language).region ?? 'US';
    return REGIONS.some(([c]) => c === r) ? r : 'US';
  } catch {
    return 'US';
  }
};
/** The language and the region as one: how a German in Switzerland writes a date. */
export const localeOf = (lang: string, region: string): string => `${lang}-${region}`;

/** "America/Chicago" is in Chicago's time zone. Null for a zone named after nowhere ("Etc/UTC"). */
export function cityOf(zone: string): string | null {
  const last = zone.includes('/') && !zone.startsWith('Etc/') ? zone.split('/').at(-1)! : '';
  return last ? last.replace(/_/g, ' ') : null;
}
