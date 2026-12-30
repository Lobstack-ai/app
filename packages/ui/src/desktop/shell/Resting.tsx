import { useEffect, useRef } from 'react';
import type { Rest } from '../../client/transport.js';
import { p } from '../p.js';
import { Btn } from '../parts.js';
import { DrawnLogo } from './Starting.js';

/**
 * A cloud computer that is not on screen any more, and why. Over everything,
 * like the lock screen: what is behind it may be out of date by now.
 *
 * Each way back is opening the page again. That is what the front door takes
 * for a person asking, and an open tab asking by itself for a tab.
 */
const SAYS: Record<Rest, { title: string; lead: string; button: string }> = {
  asleep: {
    title: 'Asleep',
    lead: 'Nobody used this computer for a few minutes, so it’s resting. Agents finish what they’re doing, and schedules still run on time.',
    button: 'Wake',
  },
  capped: {
    title: 'Paused at Your Spending Cap',
    lead: 'Your files and agents are safe. Raise the cap in your Lobstack account, then open this computer again.',
    button: 'Open My Account',
  },
  signed_out: {
    title: 'You’re Signed Out',
    lead: 'Your agents carry on. Log in to Lobstack to open this computer again.',
    button: 'Log In',
  },
};
export const ACCOUNT_URL = 'https://www.lobstack.ai/dashboard/computers';
/** Logs them in if it has to, then opens the computer. */
const OPEN_URL = 'https://www.lobstack.ai/cloud';

export function Resting({ why, go = (to) => (to ? globalThis.location.assign(to) : globalThis.location.reload()) }: { why: Rest; go?: (to: string | null) => void }): JSX.Element {
  const says = SAYS[why];
  const button = useRef<HTMLDivElement>(null);
  useEffect(() => button.current?.querySelector('button')?.focus(), [why]);
  return (
    <div className="lobos os-locked os-resting" role="dialog" aria-modal="true" aria-labelledby="os-resting-t" aria-describedby="os-resting-l">
      <div className="p-stage"><div className="os-rest">
        <DrawnLogo size={56} how="still" />
        <h1 id="os-resting-t">{says.title}</h1>
        <p id="os-resting-l" className={p('muted')}>{says.lead}</p>
        <div ref={button}>
          <Btn kind="white" onClick={() => go(why === 'asleep' ? null : why === 'capped' ? ACCOUNT_URL : OPEN_URL)}>{says.button}</Btn>
        </div>
      </div></div>
    </div>
  );
}
