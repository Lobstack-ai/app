/**
 * Several tool calls in one message, and the ones that depend on each other.
 *
 * A model may ask for more than one call at once, and the engines start them
 * together so their approval cards appear together. But a model that sends
 * "cancel the visit" and "tell Priya it's off" in one message wrote the second
 * before it knew what came of the first. When a setting refused the cancelling,
 * the email still went out: the 27B we test with did exactly that. The same with "which Alex?" and the email to one of
 * them.
 *
 * So a call that reaches outside the app waits for the changes before it in
 * the same message, and does not run when
 *
 *   - the model asked the person something earlier in that message, or
 *   - an earlier change with ANOTHER tool was refused, failed or never ran.
 *
 * The model is told why and decides again. Everything else runs as before:
 * reads, changes inside the app, and more calls to the same tool (one email of
 * three refused says nothing about the other two). A person who refused one
 * card and approved the next has seen both, so theirs runs.
 */

import type { LocalToolSpec, PermissionDecision } from '@harness/core';

type Outcome = 'done' | 'failed' | 'refused' | 'refused_by_person';

interface Entry {
  id: string;
  name: string;
  changes: boolean;
  asks: boolean;
  outcome: Outcome | null;
  ended: Promise<void>;
  end: () => void;
}

export const ASKED_FIRST =
  'Not run. You asked the person a question in the same message, so this waits for their answer. Do it after they reply, if it still fits.';

export function heldText(earlier: string, outcome: 'failed' | 'refused'): string {
  return (
    `Not run. ${earlier}, which you called just before this in the same message, ${outcome === 'failed' ? 'did not work' : 'was refused'}. ` +
    'Read its result, then decide again whether this is still right to do and still true.'
  );
}

/** Whether a call leaves the app: a connector's change, a command, or anything that can't be taken back. */
export function reachesOutside(local: LocalToolSpec | undefined, remote: { readOnly?: boolean } | undefined): boolean {
  if (local) return !local.readOnly && (local.irreversible === true || local.kind === 'shell');
  return remote ? remote.readOnly !== true : false;
}

export function approvedByPerson(d: PermissionDecision): boolean {
  return d.decision === 'approve_for_session' || (d.decision === 'approve_once' && d.by === 'person');
}

export function refusal(d: PermissionDecision): 'refused' | 'refused_by_person' {
  return d.decision === 'deny' && d.by === 'person' ? 'refused_by_person' : 'refused';
}

export class MessageOrder {
  private entries: Entry[] = [];

  /** A new message: nothing in the last one matters to it. */
  begin(): void {
    this.entries = [];
  }

  /** Called for every call, in the order the model wrote them, before any of them waits. */
  add(id: string, name: string, about: { changes: boolean; asks: boolean }): void {
    let end = (): void => undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    this.entries.push({ id, name, ...about, outcome: null, ended, end });
  }

  /** What became of a call. The first word counts. */
  end(id: string, outcome: Outcome): void {
    const e = this.entries.find((x) => x.id === id && x.outcome === null);
    if (!e) return;
    e.outcome = outcome;
    e.end();
  }

  /**
   * Before its card is shown: why this call won't run, if that is already
   * certain. A setting refuses at once, so one turn of the event loop is
   * enough to spare the person a card for an email that isn't true.
   */
  async known(id: string): Promise<string | null> {
    if (this.earlier(id).length > 0) await new Promise<void>((resolve) => setImmediate(resolve));
    return this.verdict(id, false);
  }

  /** Before it runs: wait for the changes before it, then why it must not run, or null. */
  async before(id: string, byPerson: boolean): Promise<string | null> {
    await Promise.all(this.earlier(id).map((e) => e.ended));
    return this.verdict(id, byPerson);
  }

  /** The changes before this call, with other tools, in the same message. */
  private earlier(id: string): Entry[] {
    const at = this.entries.findIndex((e) => e.id === id);
    const me = this.entries[at];
    return me ? this.entries.slice(0, at).filter((e) => e.changes && e.name !== me.name) : [];
  }

  private verdict(id: string, byPerson: boolean): string | null {
    const at = this.entries.findIndex((e) => e.id === id);
    if (this.entries.slice(0, Math.max(at, 0)).some((e) => e.asks)) return ASKED_FIRST;
    for (const e of this.earlier(id)) {
      if (e.outcome === 'failed') return heldText(e.name, 'failed');
      if (e.outcome === 'refused') return heldText(e.name, 'refused');
      if (e.outcome === 'refused_by_person' && !byPerson) return heldText(e.name, 'refused');
    }
    return null;
  }
}
