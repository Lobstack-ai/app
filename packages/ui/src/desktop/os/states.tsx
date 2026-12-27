import type { ReactNode } from 'react';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import './mail.css';

/**
 * Empty, first use, offline and broken, as the design draws them:
 * never take away what is still here (a strip over it), a full page only when
 * there is nothing to show, and always one next step.
 */

/** A strip over what is still here. */
export const Strip = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }): JSX.Element => (
  <div className={p('sx-bar')} role="status">
    <i />
    <span className={p('grow')}>
      <b>{title}</b> <span className={p('muted')}>{children}</span>
    </span>
    {action}
  </div>
);
/**
 * Everything but the sidebar, with a strip above it when there is one. The
 * same elements either way: what is half typed under it stays when the
 * internet goes.
 */
export const Under = ({ strip, children }: { strip: ReactNode; children: ReactNode }): JSX.Element => (
  <div className={strip ? p('sx-wrap') : 'os-bare'}>
    {strip}
    <div key="under" className={strip ? p('sx-row') : 'os-bare'}>
      {children}
    </div>
  </div>
);

/** Nothing in a list. */
export const None = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): JSX.Element => (
  <div className={p('sx-none')}>
    <b>{title}</b>
    <span className={p('muted')}>{children}</span>
    {action ? <div className={p('sx-a')}>{action}</div> : null}
  </div>
);

/** A whole page: what is so, and what is next. */
export const Page = ({ title, first = false, children, more }: { title: string; /** Ways to put something here. */ first?: boolean; children: ReactNode; more?: ReactNode }): JSX.Element => (
  <div className={p('sx-pg', first && 'first')}>
    <div className={p('sx-in')}>
      <h2>{title}</h2>
      <p>{children}</p>
      {more}
    </div>
  </div>
);
export const Rows = ({ children }: { children: ReactNode }): JSX.Element => <div className={p('gl')}>{children}</div>;
export const Row = ({ icon, i, title, note, children }: { icon?: ReactNode; i?: Glyph; title: string; note: string; children: ReactNode }): JSX.Element => (
  <div className={p('gl-r')}>
    {icon ?? (
      <span className={p('sico')}>
        <G i={i ?? 'mail'} s={16} />
      </span>
    )}
    <span className={p('two grow')}>
      <span>{title}</span>
      <small className={p('muted')}>{note}</small>
    </span>
    {children}
  </div>
);
