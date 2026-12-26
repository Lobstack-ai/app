import { PhoneLogIn } from '../mobile/FirstRun.js';
import { Mobile } from '../mobile/Mobile.js';
import { m } from '../mobile/m.js';
import type { Extras } from '../mobile/nav.js';
import { go, useHashNav, useRoute, type Route } from './router.js';
import { LockScreen } from './LockScreen.js';

/**
 * The paired phone: LobstackOS at phone size (mobile/), as the approved phone
 * design draws it, with the phone's own way of moving about. The same screens
 * a narrow window shows on a computer, without what only a computer can do.
 *
 * Safe areas come from the system (`env(safe-area-inset-*)`, mobile.css);
 * `?frame=iphone` stands in an iPhone's in a browser, so a preview and the
 * pictures look as the phone will.
 */
const PHONE: Extras = { phone: true };

export function PhoneApp(): JSX.Element {
  const route = useRoute();
  if (route.name === 'login' || route.name === 'lock') {
    return (
      <div className="mob" data-screen={route.name}>
        <div className={m('scr')}>{route.name === 'lock' ? <LockScreen /> : <PhoneLogIn onIn={() => go({ name: 'today' })} />}</div>
      </div>
    );
  }
  return <Inside route={route} />;
}

function Inside({ route }: { route: Route }): JSX.Element {
  return <Mobile nav={useHashNav(route)} extras={PHONE} />;
}
