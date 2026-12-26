import { setupKept } from '../desktop/setup/kept.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { composeReport, type ReportBase, type ReportPayload } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ReportDialog, ReportView, localReportBase, type ReportViewProps } from './ReportDialog.js';
import { Broken } from './ErrorBoundary.js';

/**
 * "Send report", the window's half.
 *
 *   nothing without the button   opening the dialog, preparing a report,
 *                                typing a note, copying and cancelling send
 *                                nothing; `report.send` has one caller, and it
 *                                is the Send button.
 *   what shows is what goes      the preview is the payload's body, verbatim.
 *   plain and empty by default   the reply-to box starts empty; the buttons
 *                                are Send, Copy instead and Cancel.
 *
 * There is no DOM in this suite, so interaction is proved two ways: through
 * the Actions a click calls, and by reading the one call site (lessons 28).
 */

const BASE: ReportBase = {
  appVersion: '0.9.2',
  os: 'darwin 24.1.0 arm64',
  engine: 'lobstack',
  kind: 'run',
  what: 'A run failed',
  message: 'stripe: 401 restricted key missing rak_read on payouts',
  stack: null,
  log: ['{"level":"error","msg":"run failed"}'],
};

function view(over: Partial<ReportViewProps> = {}): string {
  const payload = over.payload === undefined ? composeReport(BASE) : over.payload;
  return renderToStaticMarkup(
    <ReportView
      prepared={{ base: BASE, canSend: true, local: false }}
      payload={payload}
      note=""
      contact=""
      phase={{ kind: 'review' }}
      copied={null}
      onNote={() => undefined}
      onContact={() => undefined}
      onClose={() => undefined}
      onCopy={() => undefined}
      onSend={() => undefined}
      {...over}
    />,
  );
}

const decode = (html: string): string =>
  html
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function runtime(): { store: Store; actions: Actions; transport: FixtureTransport } {
  const store = new Store();
  const transport = new FixtureTransport();
  return { store, actions: new Actions(store, transport), transport };
}

const tick = (ms = 60): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('the review dialog', () => {
  it('shows the exact body that will be sent, and nothing in its place', () => {
    const payload = composeReport(BASE, { note: 'Asked for payouts.', contact: 'dana@example.com' });
    const html = view({ payload, note: 'Asked for payouts.', contact: 'dana@example.com' });
    const pre = /<pre class="rpt__text"[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1];
    expect(pre).toBeDefined();
    expect(decode(pre!)).toBe(payload.body);
  });

  it('has Send, Copy instead and Cancel, an empty reply-to box, and says nothing goes until Send', () => {
    const html = view();
    expect(html).toContain('>Send<');
    expect(html).toContain('>Copy instead<');
    expect(html).toContain('>Cancel<');
    expect(html).toMatch(/<input[^>]*type="email"[^>]*value=""/);
    expect(html).toContain('Nothing leaves this computer unless you press Send.');
    expect(html).toContain('What were you doing?');
  });

  it('turns Send off when there is nowhere to send, and says to copy', () => {
    const local = view({ prepared: { base: BASE, canSend: false, local: true } });
    expect(local).toMatch(/<button[^>]*disabled=""[^>]*>Send<\/button>/);
    expect(local).toContain('Copy it instead');
    const unconfigured = view({ prepared: { base: BASE, canSend: false, local: false } });
    expect(unconfigured).toContain('nowhere to send reports');
  });

  it('holds Send while the reply-to is not an address, rather than dropping it quietly', () => {
    const html = view({ contact: 'dana at example', payload: composeReport(BASE, { contact: 'dana at example' }) });
    expect(html).toContain('doesn’t look like an email address');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send<\/button>/);
  });

  it('shows the reference once sent, and the reason when not', () => {
    const sent = view({ phase: { kind: 'sent', id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' } });
    expect(sent).toContain('Sent — reference');
    expect(sent).toContain('5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70');
    const failed = view({ phase: { kind: 'failed', message: 'Could not reach www.lobstack.ai (fetch failed).' } });
    expect(failed).toContain('Not sent. Could not reach www.lobstack.ai (fetch failed).');
    expect(failed).toContain('You can copy it instead.');
    expect(failed).toContain('>Copy instead<');
  });
});

describe('nothing is sent without the Send button', () => {
  it('opening the dialog, preparing and composing send nothing', async () => {
    const { store, actions, transport } = runtime();
    await tick(10);
    store.openReport({ kind: 'run', what: 'A run failed', message: 'boom' });
    renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ReportDialog context={store.getSnapshot().report!} onClose={() => undefined} />
      </RuntimeProvider>,
    );
    const prepared = await actions.prepareReport({ kind: 'run', what: 'A run failed', message: 'boom' });
    expect(prepared?.canSend).toBe(true);
    composeReport(prepared!.base, { note: 'typing a note', contact: 'me@example.com' });
    store.closeReport();
    await tick();
    expect(transport.reportSendCalls).toBe(0);
    expect(transport.sentReports).toEqual([]);
  });

  it('a crash from last time is offered, not sent', async () => {
    const { store, actions, transport } = runtime();
    const real = transport.request.bind(transport);
    transport.request = (async (method: string, params: unknown) => {
      const out = await real(method as never, params as never);
      if (method === 'system.bootstrap') {
        return { ...(out as object), previousCrash: { at: '2026-09-29T09:57:12.000Z', message: 'Error: x', stack: null } };
      }
      return out;
    }) as typeof transport.request;
    await tick(10);
    await actions.boot();
    const toast = store.getSnapshot().toasts.find((t) => t.action?.label === 'Send report');
    expect(toast?.message).toMatch(/stopped unexpectedly/);
    expect(transport.reportSendCalls).toBe(0);

    // Its button opens the dialog, and that is all it does.
    toast!.action!.run();
    expect(store.getSnapshot().report).toMatchObject({ kind: 'daemon', message: 'Error: x' });
    await tick();
    expect(transport.reportSendCalls).toBe(0);

    // A reconnect does not offer the same crash twice.
    await actions.boot();
    expect(store.getSnapshot().toasts.filter((t) => t.action?.label === 'Send report')).toHaveLength(1);
  });

  it('Send sends exactly the composed payload, once', async () => {
    const { actions, transport } = runtime();
    await tick(10);
    const prepared = await actions.prepareReport({ kind: 'run', what: 'A run failed', message: 'boom' });
    const payload: ReportPayload = composeReport(prepared!.base, { note: 'n' });
    const result = await actions.sendReport(payload);
    expect(result).toEqual({ ok: true, id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' });
    expect(transport.sentReports).toEqual([payload]);
    expect(Object.keys(transport.sentReports[0]!).sort()).toEqual([
      'appVersion',
      'body',
      'contact',
      'engine',
      'kind',
      'message',
      'os',
      'v',
    ]);
  });

  /*
   * The wiring (lessons 28). `report.send` is named in exactly one place in
   * the window, `Actions.sendReport`; that is called from exactly one place,
   * the dialog's `send`; and `send` is bound to exactly one control, the
   * Send button.
   */
  it('has one path to report.send, and it starts at the Send button', () => {
    const src = (p: string): string => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
    const app = src('../state/app.tsx');
    expect(app.match(/'report\.send'/g)).toHaveLength(1);
    /* And one that needs the switch in setup, which starts off. */
    expect(app.match(/this\.sendReport\(/g)).toHaveLength(1);
    expect(app.match(/#sendCrash\(\);/g)).toHaveLength(1);
    expect(app).toContain('if (setupKept.get().crash) return void this.#sendCrash();');
    expect(setupKept.get().crash).toBe(false);
    const dialog = src('./ReportDialog.tsx');
    expect(dialog.match(/actions\.sendReport\(/g)).toHaveLength(1);
    expect(dialog.match(/void send\(\)/g)).toHaveLength(1);
    expect(dialog.match(/onClick=\{onSend\}/g)).toHaveLength(1);
    expect(dialog).toMatch(/onClick=\{onSend\}[\s\S]{0,200}'Send'/);
    for (const other of ['../App.tsx', './RunCard.tsx', './Drawer.tsx', '../views/Settings.tsx', './ErrorBoundary.tsx']) {
      expect(src(other), other).not.toMatch(/sendReport|report\.send/);
    }
  });
});

describe('when the daemon is the thing that failed', () => {
  it('builds the report from what the window has, cleaned the same way', () => {
    const output = [
      'Error: listen EADDRINUSE 127.0.0.1:8787',
      `    at /Users/dana/Applications/Lobstack.app/daemon.mjs:1:1 token=${'ghp_'}${'x'.repeat(36)}`,
      'mailed dana@northwind.com',
    ].join('\n');
    const base = localReportBase(
      { kind: 'daemon', what: 'The workspace did not start', message: 'unreachable' },
      { daemonVersion: null, engine: '' },
      output,
    );
    const text = base.log.join('\n');
    expect(text).not.toContain('/Users/dana');
    expect(text).not.toContain('ghp_x');
    expect(text).not.toContain('dana@northwind.com');
    expect(text).toContain('EADDRINUSE');
    expect(base.engine).toBe('unknown');
    expect(base.appVersion).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('says why there is no log, when there is none', () => {
    const base = localReportBase({ kind: 'daemon', what: 'x', message: 'y' }, { daemonVersion: '0.9.2', engine: 'lobstack' }, null);
    expect(composeReport(base).body).toContain('background service is not running');
  });
});

describe('the error boundary screen', () => {
  it('says what broke in plain words and offers Reload, Copy details and a report', () => {
    const { store, actions, transport } = runtime();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Broken error={new TypeError("Cannot read properties of undefined (reading 'name')")} componentStack="" />
      </RuntimeProvider>,
    );
    expect(html).toContain('Something on this screen stopped working');
    expect(html).toContain('Your agents and conversations are safe.');
    expect(html).toContain('>Reload<');
    expect(html).toContain('>Copy details<');
    expect(html).toContain('>Still stuck? Send a report<');
    expect(transport.reportSendCalls).toBe(0);
  });
});
