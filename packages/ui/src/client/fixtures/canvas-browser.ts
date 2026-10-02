/**
 * Fixture answers for the canvas update's browser part. Return undefined for a
 * method this part does not answer; the fixture client falls through to its
 * own switch.
 */
import type { CanvasFixtureContext } from './canvas.js';

export function canvasBrowserFixture(_method: string, _params: Record<string, unknown>, _ctx: CanvasFixtureContext): unknown {
  return undefined;
}
