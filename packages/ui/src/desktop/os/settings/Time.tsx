import { useActions } from '../../../state/app.js';
import { localeNow, writeFor } from '../../../lib/region.js';
import { G, p } from '../../p.js';
import { Pick } from '../../parts.js';
import { regionPrefs } from '../../prefs.js';
import { useMinute } from '../../shell/Bar.js';
import { Srow } from './rows.js';

/** Time and Language. */

const LANGS: ReadonlyArray<readonly [tag: string, name: string]> = [
  ['en-US', 'English'],
  ['es-ES', 'Español'],
  ['pt-BR', 'Português (Brasil)'],
  ['fr-FR', 'Français'],
  ['de-DE', 'Deutsch'],
  ['zh-Hans', '简体中文'],
  ['zh-Hant', '繁體中文'],
  ['ja-JP', '日本語'],
  ['ko-KR', '한국어'],
  ['hi-IN', 'हिन्दी'],
  ['ar-AE', 'العربية'],
];
const REGIONS = ['US', 'CA', 'MX', 'BR', 'GB', 'ES', 'PT', 'FR', 'DE', 'CH', 'IN', 'CN', 'TW', 'HK', 'JP', 'KR', 'SG', 'AE', 'AU'] as const;
const nameOf = (type: 'region' | 'language', code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type }).of(code) ?? code;
  } catch {
    return code;
  }
};
/** Where this computer says it is. */
const own = ((): string => {
  try {
    return new Intl.Locale(navigator.language).region ?? 'US';
  } catch {
    return 'US';
  }
})();

export function Time(): JSX.Element {
  const actions = useActions();
  const { region, week } = regionPrefs.use();
  const now = useMinute();
  const pickRegion = (v: string): void => {
    const to = v === own ? '' : v;
    // First, so the dates below are already written its way.
    writeFor(to);
    regionPrefs.set({ region: to });
  };
  const usd = (n: number): string => new Intl.NumberFormat(localeNow(), { style: 'currency', currency: 'USD' }).format(n);
  const looks: ReadonlyArray<readonly [string, string]> = [
    ['Date', now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })],
    ['Short date', now.toLocaleDateString()],
    ['Time', now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })],
    ['Number', (1_234_567.89).toLocaleString()],
    ['Spending limit', `${usd(500)} a run`],
    ['An invoice in dollars', usd(1240)],
  ];
  return (
    <>
      <p className={p('muted')} style={{ margin: '0 0 12px' }}>
        The language LobstackOS speaks, and how dates and money look where you are. Agents answer in the language you write to them in
      </p>
      <div className={p('lg-grid')} role="group" aria-label="Language">
        {LANGS.map(([tag, name], i) => (
          <button key={tag} type="button" className={p('lg-o', i === 0 && 'on')} aria-pressed={i === 0} lang={tag} onClick={() => i > 0 && actions.store.toast('info', `LobstackOS speaks only English so far. Agents already understand ${nameOf('language', tag.split('-')[0]!)}`)}>
            <b>{name}</b>
            <small className={p('muted')} dir="ltr">
              {i === 0 ? 'English' : nameOf('language', tag)}
            </small>
            {i === 0 ? <G i="check" s={14} /> : null}
          </button>
        ))}
      </div>
      <Srow note="Sets dates, times and numbers" end={<Pick label="Region" value={region || own} options={[...new Set([own, ...REGIONS])].map((c) => [c, nameOf('region', c)] as const)} onPick={pickRegion} />}>
        Region
      </Srow>
      <Srow
        end={
          <Pick
            label="First day of the week"
            value={week}
            options={[
              ['auto', 'From Region'],
              ['mon', 'Monday'],
              ['sun', 'Sunday'],
            ]}
            onPick={(v) => {
              regionPrefs.set({ week: v });
              actions.store.toast('info', `Calendar weeks start on ${v === 'auto' ? 'the region’s day' : v === 'mon' ? 'Monday' : 'Sunday'}`);
            }}
          />
        }
      >
        First day of the week
      </Srow>
      <Srow note="From this computer. Automations run in it" end={<span className={p('muted')}>{Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')}</span>}>
        Time zone
      </Srow>
      <div className={p('lg-ex')}>
        <b>How Things Look</b>
        {looks.map(([name, v]) => (
          <div key={name} className={p('crow')}>
            <span className={p('grow')}>{name}</span>
            <span className={p('muted sm num')} dir="auto">
              {v}
            </span>
          </div>
        ))}
        <small className={p('muted')}>An invoice keeps its own currency. Your limits and totals are in US dollars, which is what models are charged in</small>
      </div>
    </>
  );
}
