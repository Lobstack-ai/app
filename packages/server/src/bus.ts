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

export type { Handler };
