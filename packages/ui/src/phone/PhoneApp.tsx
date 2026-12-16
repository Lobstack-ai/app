import { useAppState, useActions } from '../state/app.js';
import { Bot, FilledIcons, Home, Library, Shield } from '../components/Icon.js';
import { href, tabOf, useRoute, type Route, type TabName } from './router.js';
import { LogInScreen } from './screens/LogIn.js';
import { HomeScreen } from './screens/Home.js';
import { ConversationScreen } from './screens/Conversation.js';
import { ApprovalsScreen } from './screens/Approvals.js';
import { ApprovalScreen } from './screens/Approval.js';
import { ReceiptScreen } from './screens/Receipt.js';
import { LockScreen } from './screens/LockScreen.js';
import { AgentsScreen } from './screens/Agents.js';
import { LibraryScreen } from './screens/Library.js';
import { DevicesScreen } from './screens/Devices.js';

/**
 * The phone shell: one screen at a time, the tab bar under the four that have
 * a tab, and the app's toasts above it.
 *
 * Safe areas come from the system (`env(safe-area-inset-*)`, phone.css);
 * `?frame=iphone` stands in an iPhone 15's insets in a browser, so a desktop
 * preview and the screenshots look as the phone will.
 */
export function PhoneApp(): JSX.Element {
  const route = useRoute();
  const tab = tabOf(route);
  return (
    <div className={`ph${tab ? ' ph--tabs' : ''}${route.name === 'lock' ? ' ph--lock' : ''}`} data-screen={route.name}>
      <Screen route={route} />
      {tab ? <TabBar current={tab} /> : null}
      <Toasts />
    </div>
  );
}

export function Screen({ route }: { route: Route }): JSX.Element {
  switch (route.name) {
    case 'login':
      return <LogInScreen />;
    case 'home':
      return <HomeScreen />;
    case 'thread':
      return <ConversationScreen threadId={route.id} sheet={route.sheet ?? null} />;
    case 'approvals':
      return <ApprovalsScreen />;
    case 'approval':
      return <ApprovalScreen approvalId={route.id} />;
    case 'receipt':
      return <ReceiptScreen runId={route.id} />;
    case 'lock':
      return <LockScreen />;
    case 'agents':
      return <AgentsScreen />;
    case 'library':
      return <LibraryScreen />;
    case 'devices':
      return <DevicesScreen />;
  }
}

const TAB_ITEMS: Array<{ name: TabName; label: string; Icon: (p: { size?: number }) => JSX.Element }> = [
  { name: 'home', label: 'Home', Icon: Home },
  { name: 'approvals', label: 'Approvals', Icon: Shield },
  { name: 'agents', label: 'Agents', Icon: Bot },
  { name: 'library', label: 'Library', Icon: Library },
];

export function TabBar({ current }: { current: TabName }): JSX.Element {
  const state = useAppState();
  const waiting = state.pendingApprovals.length;
  return (
    <nav className="ph-tabs" aria-label="Main">
      {TAB_ITEMS.map(({ name, label, Icon }) => {
        const badge = name === 'approvals' && waiting > 0 ? waiting : null;
        return (
          <a
            key={name}
            className="ph-tab"
            href={href({ name } as Route)}
            aria-current={current === name ? 'page' : undefined}
            aria-label={badge ? `${label}, ${badge} waiting` : label}
          >
            <span className="ph-tab__icon">
              <FilledIcons on={current === name}>
                <Icon size={22} />
              </FilledIcons>
              {badge ? (
                <span className="ph-tab__badge" aria-hidden="true">
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </span>
            <span className="ph-tab__label" aria-hidden="true">
              {label}
            </span>
          </a>
        );
      })}
    </nav>
  );
}

function Toasts(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (state.toasts.length === 0) return null;
  return (
    <div className="ph-toasts" role="status" aria-live="polite">
      {state.toasts.slice(-2).map((t) => (
        <button key={t.id} type="button" className={`ph-toast is-${t.level}`} onClick={() => actions.store.dismissToast(t.id)}>
          {t.message}
        </button>
      ))}
    </div>
  );
}
