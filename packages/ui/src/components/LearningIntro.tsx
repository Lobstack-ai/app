import { useState } from 'react';

/**
 * The one-time explainer at the top of a bot's Learning section: what this
 * part of the profile is, and that Keep acts by itself. Dismissed once per
 * browser; storage can be missing or throw, and then it simply shows again.
 */
const KEY = 'lob.learningIntro.dismissed';

function dismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function LearningIntro({ who, initiallyDismissed }: { who: string; initiallyDismissed?: boolean }): JSX.Element | null {
  const [hidden, setHidden] = useState(() => initiallyDismissed ?? dismissed());
  if (hidden) return null;
  const close = (): void => {
    try {
      globalThis.localStorage?.setItem(KEY, '1');
    } catch {
      /* shows again next time; nothing else depends on it */
    }
    setHidden(true);
  };
  return (
    <div className="learn-intro" role="note">
      <p className="learn-intro__text">
        Lobstack notices what you approve, change and correct. When {who} spots something worth remembering, or
        something it could stop asking you about, it suggests it here. Keep and Reject take effect when you press them,
        with no Save needed, and nothing changes until you do.
      </p>
      <button type="button" className="btn btn--sm btn--quiet" onClick={close}>
        Got it
      </button>
    </div>
  );
}
