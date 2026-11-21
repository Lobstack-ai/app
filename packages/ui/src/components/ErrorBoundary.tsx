import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import type { ReportContext } from '@harness/core';
import { ReportDialog } from './ReportDialog.js';
import { LobstackMark } from './LobstackMark.js';

/**
 * The window's last line of defence.
 *
 * Before this, a render that threw left React with nothing to draw and the
 * window went blank: no message, no button, nothing a person could send. Now
 * it says what happened in plain words, offers to reload, and offers "Send
 * report" -- which opens the same review dialog as everywhere else, so nothing
 * is sent unless they read it and press Send.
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

/** The screen instead of the app. Exported for its test. */
export function Broken({ error, componentStack }: { error: Error; componentStack: string }): JSX.Element {
  const [report, setReport] = useState<ReportContext | null>(null);
  const stack = [error.stack ?? '', componentStack.trim() ? `Component stack:${componentStack}` : '']
    .filter(Boolean)
    .join('\n\n');

  return (
    <div className="app app--booting">
      <div className="boot">
        <LobstackMark size={48} />
        <p className="boot__text">Something on this screen stopped working.</p>
        <p className="boot__detail">
          Reloading the window usually fixes it. Your agents and threads are kept by the workspace, not by this
          window, so they are not affected.
        </p>
        {/* The plain sentence first; the error is for the report, folded away. */}
        <details className="boot__details">
          <summary>Details</summary>
          <pre className="boot__output">{error.message || error.name}</pre>
        </details>
        <div className="boot__actions">
          <button type="button" className="btn btn--primary" onClick={() => globalThis.location?.reload()}>
            Reload
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setReport({
                kind: 'screen',
                what: 'The window stopped working',
                message: `${error.name}: ${error.message}`,
                stack: stack || null,
              })
            }
          >
            Send report
          </button>
        </div>
      </div>
      {report ? <ReportDialog context={report} onClose={() => setReport(null)} /> : null}
    </div>
  );
}
