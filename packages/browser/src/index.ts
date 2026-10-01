/**
 * `@harness/browser` -- a persistent, signed-in browser that bots drive
 * through MCP.
 *
 * The public surface is small on purpose. The process entry point is
 * `./server.js`; everything exported here exists so the daemon, the catalog
 * and the tests can talk about the same names.
 */

export { parseArgs, defaultProfileDir, positionalArgs, type BrowserConfig } from './config.js';
export { DomainPolicy, type PolicyDecision } from './policy.js';
export { BrowserSession, type SessionOptions, type ToolOutcome } from './session.js';
export {
  TOOL_NAMES,
  TOOL_READ_ONLY,
  annotationsFor,
  registerTools,
  toCallToolResult,
  type ToolName,
} from './tools.js';
export {
  SECRET_FIELD_RE,
  WITHHELD,
  collapseWhitespace,
  looksSecret,
  maskValue,
  truncate,
} from './redaction.js';
export { INTERACTIVE_SELECTOR, type DescribedElement } from './page-scripts.js';
export { signin } from './signin.js';
export { LiveChannel, liveSocketPath, type LiveFrame, type LiveInput } from './live.js';
export { PAYMENT_FIELD_RE, looksLikeCardNumber } from './redaction.js';
