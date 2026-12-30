import type { EventName, EventPayloads } from '@harness/core';
import { log } from './logger.js';

type Handler = (data: unknown) => void;

/**
 * Fan-out for server events. One instance per daemon; every connected client
 * subscribes to all of it. Deliberately tiny -- the WebSocket layer decides
 * what to forward, this only decides what happened.
 */
export class EventBus {
  private handlers = new Set<(event: EventName, data: unknown) => void>();

  emit<E extends EventName>(event: E, data: EventPayloads[E]): void {
    for (const h of this.handlers) {
      try {
        h(event, data);
      } catch (err) {
        log().error('bus', 'handler threw', { err });
      }
    }
  }

  onAny(handler: (event: EventName, data: unknown) => void): () => void {
    this.handlers.add(handler as (e: EventName, d: unknown) => void);
    return () => this.handlers.delete(handler as (e: EventName, d: unknown) => void);
  }

  get size(): number {
    return this.handlers.size;
  }
}

/*
 * Events that come from account sync (accountSync/sources.ts) rather than
 * from work done here: a run that ran on another computer, an agent edited
 * on another one. The window shows them like any other; automation does not
 * act on them (a run_failed trigger, spend, learning, notices), because that
 * work is the other computer's. Marked on the payload object, so the wire
 * format and EventPayloads stay as they are.
 */
const fromSync = new WeakSet<object>();

/** Mark a payload as coming from account sync. Returns it. */
export function markFromSync<T extends object>(payload: T): T {
  fromSync.add(payload);
  return payload;
}

/** True for a payload account sync emitted. Listeners that start work skip these. */
export function isFromSync(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && fromSync.has(payload);
}

export type { Handler };
