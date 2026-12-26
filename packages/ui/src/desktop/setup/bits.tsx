import type { ReactNode } from 'react';
import { G, p } from '../p.js';

export const Tick = (): JSX.Element => (
  <i className={p('ob-tick')}>
    <G d="M5 12l5 5L20 7" s={14} w={2.2} />
  </i>
);
export function Opt({ on, onClick, disabled = false, children }: { on: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }): JSX.Element {
  return (
    <button type="button" className={p('ob-opt', on && 'on')} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {children}
      <Tick />
    </button>
  );
}
