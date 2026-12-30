/**
 * The tool names and the read-only table, on their own.
 *
 * Separate from tools.ts so the daemon can read the table -- to exempt the
 * built-in web tools' read-only half from a routine's allowlist -- without
 * importing the MCP server, zod and the session along with it.
 */

export const TOOL_NAMES = [
  'web_search',
  'web_fetch',
  'browser_navigate',
  'browser_read',
  'browser_find',
  'browser_screenshot',
  'browser_tabs',
  'browser_current',
  'browser_signin_required',
  'browser_click',
  'browser_type',
  'browser_select',
  'browser_back',
  'browser_reload',
  'browser_new_tab',
  'browser_close_tab',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * The read-only truth for every tool. Exported so the harness, the catalog and
 * the tests all read the same table rather than three opinions of it.
 */
export const TOOL_READ_ONLY: Record<ToolName, boolean> = {
  // A GET and a results page. Neither sends a cookie or changes anything.
  web_search: true,
  web_fetch: true,
  browser_navigate: true,
  browser_read: true,
  browser_find: true,
  browser_screenshot: true,
  browser_tabs: true,
  browser_current: true,
  browser_signin_required: true,

  browser_click: false,
  browser_type: false,
  browser_select: false,
  browser_back: false,
  browser_reload: false,
  browser_new_tab: false,
  browser_close_tab: false,
};

