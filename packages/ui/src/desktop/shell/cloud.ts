import { useCallback, useEffect, useState } from 'react';
import type { CloudComputer, CloudView } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';

/** How it is, in a word or two. */
export const cloudSays = (c: CloudComputer): string =>
  c.paused === 'cap' ? 'Paused at its monthly cap' : c.paused === 'hours' ? 'Paused: your team’s hours are used up' : c.paused === 'plan' ? 'Paused: Cloud comes with the Team plan' : c.paused ? 'Paused by Lobstack' : c.state === 'new' ? 'Being set up' : c.state === 'broken' ? 'Didn’t start' : c.state === 'awake' ? 'Awake' : 'Asleep';

/** This person's cloud computer, while something on screen shows it: asked again after a login, and often while it is being made. */
export function useCloud(): { view: CloudView | null; set: (v: CloudView) => void } {
  const actions = useActions();
  const { account } = useAppState();
  const [view, setView] = useState<CloudView | null>(null);
  /* A missed look is not news: what was on screen stays, and the next look comes. */
  const look = useCallback(
    (was: CloudView | null, here: () => boolean) =>
      actions.transport.request('cloud.get', {}).then(
        (v) => here() && setView(was?.computer && v.status === 'offline' ? was : v),
        () => here() && !was && setView({ status: 'unavailable', computer: null, offer: null, openUrl: 'https://www.lobstack.ai/cloud' }),
      ),
    [actions],
  );
  const who = `${account?.status ?? ''} ${account?.account?.userId ?? ''}`;
  useEffect(() => {
    let on = true;
    void look(null, () => on);
    return () => {
      on = false;
    };
  }, [look, who]);
  const making = view?.computer?.state === 'new';
  useEffect(() => {
    if (!making) return;
    let on = true;
    const every = setInterval(() => void look(view, () => on), 3_000);
    return () => {
      on = false;
      clearInterval(every);
    };
  }, [making, view, look]);
  return { view, set: setView };
}
