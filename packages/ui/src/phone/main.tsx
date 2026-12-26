import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The same order as the desktop's main.tsx: faces, then the shared base, then the page around the screens; the screens bring their own (mobile/).
import '../styles/fonts.css';
import '../styles/base.css';
import './phone.css';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { RuntimeProvider, applyTheme, readTheme } from '../state/app.js';
import { PhoneApp } from './PhoneApp.js';
import { createPhoneRuntime, phoneDataAvailable } from './runtime.js';

/*
 * The phone's entry (phone.html). It imports only the phone screens and what
 * they use: no terminal, no diagrams, no PDF reader, no canvas, no code view
 * (the Phase 2 spec, §2.5 "Bundle").
 */

applyTheme(readTheme());
document.documentElement.classList.add('ph-doc');
// `?frame=iphone`: an iPhone 15's safe areas, for a browser preview and the screenshots.
if (new URLSearchParams(location.search).get('frame') === 'iphone') document.documentElement.dataset.frame = 'iphone';

const host = document.getElementById('root');
if (!host) throw new Error('#root is missing from phone.html');

if (!phoneDataAvailable()) {
  createRoot(host).render(
    <StrictMode>
      <main className="ph-soon">
        <h1>Lobstack for iPhone</h1>
        <p>
          Sync with your computer arrives in a later build. To see the screens with sample data, open{' '}
          <a href="?fixtures=1">phone.html?fixtures=1</a>.
        </p>
      </main>
    </StrictMode>,
  );
} else {
  const runtime = createPhoneRuntime();
  createRoot(host).render(
    <StrictMode>
      <RuntimeProvider runtime={runtime}>
        <ErrorBoundary>
          <PhoneApp />
        </ErrorBoundary>
      </RuntimeProvider>
    </StrictMode>,
  );
}
