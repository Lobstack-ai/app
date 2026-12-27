import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import type { ReportContext } from '@harness/core';
import { ReportDialog } from './ReportDialog.js';
import { Recovery } from '../desktop/shell/Starting.js';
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
 * The same screen as a start that failed (BootFailure.tsx): what happened,
 * that nothing is lost, and the ways out.
 */
export function Broken({ error, componentStack }: { error: Error; componentStack: string }): JSX.Element {
  const [report, setReport] = useState<ReportContext | null>(null);
  const [copied, setCopied] = useState(false);
  const stack = [error.stack ?? '', componentStack.trim() ? `Component stack:${componentStack}` : '']
    .filter(Boolean)
    .join('\n\n');
  const message = `${error.name}: ${error.message}`;

  return (
    <Recovery
      title="Something on this screen stopped working"
      line="Loading it again usually fixes this"
      safe={[
        ['check', 'Your files, agents and receipts are safe'],
        ['check', 'Agents keep working'],
        ['lock', 'What went wrong stays here unless you send it'],
      ]}
      ways={[
        { name: 'Load It Again', note: 'What you were typing may be gone. Nothing else is', i: 'restart', run: () => globalThis.location?.reload() },
        {
          name: copied ? 'Copied' : 'Copy What Happened',
          note: 'To paste to somebody who can help. No keys, names or addresses',
          i: 'copy',
          run: () =>
            void copyText(
              bootDetails({
                title: 'Something on this screen stopped working',
                what: message,
                version: uiPackage.version,
                system: windowSystem(),
                output: stack,
                outputLabel: 'Where it happened',
              }),
            ).then(setCopied),
        },
        { name: 'Send a Report', note: 'You read it first, and nothing goes until you press Send', i: 'flag', run: () => setReport({ kind: 'screen', what: 'The window stopped working', message, stack: stack || null }) },
      ]}
      foot={<span>If it happens again, send a report</span>}
      corner={<CornerButtons />}
    >
      {report ? <ReportDialog context={report} onClose={() => setReport(null)} /> : null}
    </Recovery>
  );
}
