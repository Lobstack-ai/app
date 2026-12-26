import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import type { ReportContext } from '@harness/core';
import { ReportDialog } from './ReportDialog.js';
import { LobstackMark } from './LobstackMark.js';
import { CornerButtons } from './TitleBar.js';
import { bootDetails, windowSystem } from '../lib/bootDetails.js';
import { copyText } from '../lib/clipboard.js';
import uiPackage from '../../package.json';

/**
 * The window's last line of defence.
 *
 * Before this, a render that threw left React with nothing to draw and the
 * window went blank: no message, no button, nothing a person could send. Now
 * it says what happened in plain words, offers to reload, Copy details, and
 * "Send a report" -- which opens the same review dialog as everywhere else, so
 * nothing is sent unless they read it and press Send.
 *
 * Deliberately plain: it renders when the app's own components have just
 * failed, so it leans on as few of them as it can.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; componentStack: string }> {
  override state: { error: Error | null; componentStack: string } = { error: null, componentStack: '' };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(_error: unknown, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? '' });
  }

  override render(): ReactNode {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;
    return <Broken error={error} componentStack={componentStack} />;
  }
}

/**
 * The screen instead of the app. Exported for its test.
 *
 * The same shape as a start that failed (BootFailure.tsx, approved design
 * 2026-12-15): what happened, that nothing is lost, the way out (Reload),
 * Copy details -- the error and where it happened, cleaned like a report --
 * and "Still stuck? Send a report".
 */
export function Broken({ error, componentStack }: { error: Error; componentStack: string }): JSX.Element {
  const [report, setReport] = useState<ReportContext | null>(null);
  const [copied, setCopied] = useState(false);
  const stack = [error.stack ?? '', componentStack.trim() ? `Component stack:${componentStack}` : '']
    .filter(Boolean)
    .join('\n\n');
  const message = `${error.name}: ${error.message}`;

  return (
    <div className="app app--booting">
      <CornerButtons />
      <div className="boot boot--failed">
        <LobstackMark size={64} className="boot__resting" />
        <div className="boot__words">
          <h1 className="boot__title">Something on this screen stopped working</h1>
          <p className="boot__lead">Your agents and conversations are safe. Reloading the window usually fixes this.</p>
        </div>
        <div className="boot__actions">
          <button type="button" className="btn btn--primary btn--tall" onClick={() => globalThis.location?.reload()}>
            Reload
          </button>
          <button
            type="button"
            className="btn btn--tall"
            onClick={() =>
              void copyText(
                bootDetails({
                  title: 'Something on this screen stopped working',
                  what: message,
                  version: uiPackage.version,
                  system: windowSystem(),
                  output: stack,
                  outputLabel: 'Where it happened',
                }),
              ).then(setCopied)
            }
          >
            {copied ? 'Copied' : 'Copy details'}
          </button>
        </div>
        <button
          type="button"
          className="linkish boot__report"
          onClick={() => setReport({ kind: 'screen', what: 'The window stopped working', message, stack: stack || null })}
        >
          Still stuck? Send a report
        </button>
      </div>
      {report ? <ReportDialog context={report} onClose={() => setReport(null)} /> : null}
    </div>
  );
}
