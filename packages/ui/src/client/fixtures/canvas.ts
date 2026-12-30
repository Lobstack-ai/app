/**
 * Fixture answers for the canvas update, one file per part so the parts can
 * be built side by side. Consulted before the fixture client's own switch.
 */
import { canvasAutoFixture } from './canvas-auto.js';
import { canvasBrowserFixture } from './canvas-browser.js';
import { canvasDesignFixture } from './canvas-design.js';
import { loginsFixture } from './logins.js';
import { credentialsFixture } from './credentials.js';

export interface CanvasFixtureContext {
  /** Send an event to the app, as the daemon would. */
  emit: (event: string, data: unknown) => void;
  /** Run something later, cancelled when the fixture client closes. */
  later: (ms: number, fn: () => void) => void;
}

export function canvasFixture(method: string, params: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  for (const part of [canvasDesignFixture, canvasBrowserFixture, canvasAutoFixture, loginsFixture, credentialsFixture]) {
    const out = part(method, params, ctx);
    if (out !== undefined) return out;
  }
  return undefined;
}
