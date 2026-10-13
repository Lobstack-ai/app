import { networkReason } from '../builtin/tool.js';

/*
 * The few Telegram Bot API calls approvals need, behind one seam so tests run
 * against a fake (the sandbox has no internet) and so there is one place that
 * keeps the token out of every error. Telegram puts the token in the URL path
 * and a failed fetch can quote its URL, so no message here is built from
 * anything but our words and Telegram's `description`, with the token scrubbed.
 */

export interface TelegramBotApi {
  call<T = unknown>(method: string, body: Record<string, unknown>, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T>;
}

export class TelegramApiError extends Error {
  /** Telegram's `error_code`, or 0 when Telegram was not reached. */
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'TelegramApiError';
    this.code = code;
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function telegramBotApi(token: string, fetchImpl: typeof fetch = fetch): TelegramBotApi {
  const scrub = (text: string): string => (token ? text.split(token).join('[token]') : text);
  return {
    async call<T>(method: string, body: Record<string, unknown>, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
      const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const signals = [AbortSignal.timeout(timeoutMs), ...(opts.signal ? [opts.signal] : [])];
      let res: Response;
      try {
        res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any(signals),
        });
      } catch (err) {
        throw new TelegramApiError(0, `Couldn’t reach Telegram: ${networkReason(err, timeoutMs)}.`);
      }
      let json: { ok?: boolean; result?: unknown; description?: string; error_code?: number } = {};
      try {
        json = (await res.json()) as typeof json;
      } catch {
        throw new TelegramApiError(res.status, `Telegram answered HTTP ${res.status} with something that was not JSON.`);
      }
      if (json.ok === true) return json.result as T;
      throw new TelegramApiError(json.error_code ?? res.status, scrub(String(json.description ?? `HTTP ${res.status}`)).slice(0, 200));
    },
  };
}
