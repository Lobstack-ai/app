import { LobMascot } from '../../components/avatars.js';
import { href } from '../router.js';

/**
 * Log In: the first screen of a phone with no account on it.
 *
 * In P7 every button lands on Home with the sample account. The real Log In,
 * Sign in with Apple and account creation are native and website calls (the
 * Phase 2 spec, §4) and arrive with them; the words here are the app's own,
 * "Log In", as the desktop says it.
 */
export function LogInScreen(): JSX.Element {
  return (
    <div className="ph-login">
      <div className="ph-login__hero">
        <LobMascot size={208} expression="happy" label="Lob, the Lobstack mascot" className="ph-login__lob" />
        <h1 className="ph-login__title">Your agents, everywhere</h1>
        <p className="ph-login__lede">
          The same agents, conversations and approvals on your phone and your computer. Start on one, finish on the
          other.
        </p>
      </div>
      <div className="ph-login__actions">
        <a className="btn btn--primary ph-btn-xl" href={href({ name: 'home' })}>
          Log In
        </a>
        <a className="btn ph-btn-lg" href={href({ name: 'home' })}>
          <AppleMark />
          Continue with Apple
        </a>
        <p className="ph-login__new">
          New to Lobstack? <a href={href({ name: 'home' })}>Create an account</a>
        </p>
      </div>
    </div>
  );
}

/** Apple's mark, for Sign in with Apple only (App Store rule 4.8 asks for it beside other logins). */
function AppleMark(): JSX.Element {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.53 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.24 2.73 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.88-2.33-3.5zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.07 1.96-.49 2.56-1.21z" />
    </svg>
  );
}
