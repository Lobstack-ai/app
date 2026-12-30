import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Base first: component stylesheets are imported by the components below, and
// CSS is emitted in import order, so anything imported after this would win a
// same-specificity tie against the shared primitives.
// Faces before anything that sets a font-family, so the first paint has them.
import './styles/fonts.css';
import './styles/base.css';
import { App } from './App.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { RuntimeProvider, applyTheme, createRuntime, readTheme } from './state/app.js';
import { daemonUrlFromShell, isDesktopShell } from './lib/platform.js';
import { installExternalLinks } from './lib/openUrl.js';
import { watchFullScreen } from './desktop/fullScreen.js';
import { watchFirstPaint } from './lib/launchMarks.js';

applyTheme(readTheme());
watchFullScreen();
// When the window first draws, for the launch time in Settings › Updates. Stays on this computer.
watchFirstPaint();

// A `target="_blank"` link does nothing in a webview; open web links in Lobstack's browser.
if (isDesktopShell()) installExternalLinks();

// Inside the desktop shell the daemon's address comes from the shell itself,
// so a packaged app on a busy machine (or, later, a remote runner) does not
// have to assume localhost:8787. In a browser this resolves to null instantly
// and the ordinary resolution order applies.
// The shell also hands over the socket's token, which it made for this launch.
const fromShell = await daemonUrlFromShell();
const runtime = createRuntime(fromShell ? { url: fromShell.url, token: fromShell.token } : undefined);
const host = document.getElementById('root');
if (!host) throw new Error('#root is missing from index.html');

createRoot(host).render(
  <StrictMode>
    <RuntimeProvider runtime={runtime}>
      {/* Inside the provider, so its Send report can reach the daemon. */}
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </RuntimeProvider>
  </StrictMode>,
);
