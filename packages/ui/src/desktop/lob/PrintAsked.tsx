import type { ReactNode } from 'react';
import { PAPER_SIZE } from '@harness/core';
import { p } from '../p.js';
import { Link } from '../parts.js';
import { lay, papersHere, type AskedPages } from '../printing.js';
import { Side } from '../shell/tools/Print.js';

/** What an agent wants on paper: its first page, beside the words. */
export function PrintAsked({ at, children }: { at: AskedPages | string | null; children: ReactNode }): JSX.Element {
  const first = at !== null && typeof at !== 'string' ? at.first : [];
  const side = first[0] ? lay(first, [0], 1, PAPER_SIZE[papersHere()[0]!], first[0].w > first[0].h)[0] : undefined;
  return (
    <div className={p('apr-b pr-ab')}>
      {side && typeof at === 'object' && at ? <Side side={side} pages={first} color={at.color} width={92} /> : <span className={p('pr-side')} style={{ width: 92, height: 119 }} />}
      <div className={p('grow')}>
        {children}
        {typeof at === 'string' ? <div className={p('sm muted')}>{at.replace(/\.$/, '')}</div> : null}
      </div>
    </div>
  );
}
/** Why it can’t go ahead, and the ways on. */
export const PrintOff = ({ name, gone, onTurnOn, onMyself }: { name: string; /** Not on this computer any more. */ gone: boolean; onTurnOn: () => void; onMyself: () => void }): JSX.Element => (
  <div className={p('apr-n')} role="status">
    <span>{gone ? 'That printer isn’t set up any more' : `${name} is off for agents`}</span>
    {gone ? (
      <Link onClick={onMyself}>Pick Another</Link>
    ) : (
      <>
        <Link onClick={onTurnOn}>Turn It On</Link>
        <Link onClick={onMyself}>Print It Myself</Link>
      </>
    )}
  </div>
);
