import type {
  EventName,
  EventPayloads,
  MethodName,
  MethodParams,
  MethodResults,
} from '@harness/core';

/**
 * The last three are a cloud computer's front door saying why it let go
 * (lobstack-cloud door.ts). None comes back by itself: a tab nobody is
 * looking at must not wake a computer that costs money to run.
 */
export type Rest = 'asleep' | 'capped' | 'signed_out';
export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'failed' | Rest;
export const isResting = (s: ConnectionStatus): s is Rest => s === 'asleep' || s === 'capped' || s === 'signed_out';

export type Unsubscribe = () => void;

/**
 * Everything the app is allowed to know about the daemon.
 *
 * The real WebSocket client and the in-memory fixture both implement exactly
 * this, which is what makes `?fixtures=1` a development mode rather than a
 * parallel codebase.
 */
export interface Transport {
  /** The address this transport is dialling. Shown when a connect hangs. */
  readonly url: string;
  request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]>;
  on<E extends EventName>(event: E, handler: (data: EventPayloads[E]) => void): Unsubscribe;
  /** Fires whenever the transport comes (back) up, including the first time. */
  onOpen(handler: () => void): Unsubscribe;
  onStatus(handler: (status: ConnectionStatus) => void): Unsubscribe;
  status(): ConnectionStatus;
  /** Let go because nobody is there. Only the real connection has a computer to rest. */
  rest?(): void;
  /** Abandon backoff and try again now. */
  retry(): void;
  close(): void;
}

export class RequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}
