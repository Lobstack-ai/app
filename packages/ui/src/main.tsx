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
import { daemonUrlFromShell } from './lib/platform.js';

applyTheme(readTheme());

// Inside the desktop shell the daemon's address comes from the shell itself,
// so a packaged app on a busy machine (or, later, a remote runner) does not
// have to assume localhost:8787. In a browser this resolves to null instantly
// and the ordinary resolution order applies.
const shellUrl = await daemonUrlFromShell();
const runtime = createRuntime(shellUrl ? { url: shellUrl } : undefined);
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
