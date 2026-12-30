import { useAppState } from '../../../state/app.js';
import { p } from '../../p.js';
import { mePrefs } from '../../prefs.js';
import { lettersOf } from '../../shell/Launch.js';

/** Who is using this computer: the account's name, or the one typed here, and a picture or a color. */
export function useMe(): { name: string; email: string | null; letters: string; /** Under the name, wherever it is. */ line: string; /** There is a login here that lobstack.ai no longer takes. */ again: boolean } {
  const state = useAppState();
  const { name } = mePrefs.use();
  const account = state.account?.account ?? null;
  const is = name || account?.name || account?.email || state.workspace?.name?.trim() || 'This Computer';
  const again = state.account?.status === 'again';
  const inside = state.provider?.lobstack.hasKey === true;
  return { name: is, email: account?.email ?? null, letters: lettersOf(is), again, line: again ? 'Log in to Lobstack again' : (account?.email ?? (inside ? 'Logged in to Lobstack' : 'Not logged in')) };
}

export const COLORS = 6;
/** One of the design's six colors for a person. */
export const paint = (color: number): string => `linear-gradient(160deg, var(--av-${color % COLORS}a), var(--av-${color % COLORS}b))`;

export function Face({ size, letters, color, photo }: { size: number; letters?: string; color?: number; photo?: string }): JSX.Element {
  const me = useMe();
  const mine = mePrefs.use();
  const pic = photo ?? (letters === undefined ? mine.photo : '');
  return (
    <span className={p('ob-av')} aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: pic ? `center / cover url("${pic}")` : paint(color ?? mine.color) }}>
      {pic ? '' : (letters ?? me.letters)}
    </span>
  );
}
