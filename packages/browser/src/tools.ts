/**
 * The MCP surface.
 *
 * The tools are thin: every one of them is a name, a schema, an honest
 * `readOnlyHint`, and a call into `BrowserSession`. Keeping them thin is the
 * point -- the behaviour worth testing lives in the session, and the tests can
 * reach it without standing up a transport.
 *
 * `readOnlyHint` is not decoration. The harness reads the runtime's own
 * read-only flag to decide whether a tool call needs a human's approval
 * (`packages/core/src/runtime.ts`, `PermissionAsk.readOnly`), and it never
 * guesses that flag from a tool's name. So the map below is a security
 * boundary: mark a mutating tool read-only here and it silently stops being
 * approved. A test asserts the whole map for exactly that reason.
 *
 * Navigation counts as read-only, deliberately. Reading a page changes nothing
 * in the world, and stopping a bot to approve every hop would make the
 * connector unusable -- the control on navigation is the domain policy, which
 * is enforced whether or not anyone is watching.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { BrowserSession, ToolOutcome } from './session.js';
import { webFetch, webSearch } from './web.js';
import { TOOL_READ_ONLY, type ToolName } from './toolTable.js';

export { TOOL_NAMES, TOOL_READ_ONLY, type ToolName } from './toolTable.js';

/** Annotations as the SDK wants them, derived from the one table above. */
export function annotationsFor(name: ToolName, title: string) {
  const readOnly = TOOL_READ_ONLY[name];
  return {
    title,
    readOnlyHint: readOnly,
    // Nothing here deletes anything of the user's; the worst a mutating call
    // does is press a button on a page the operator allowed.
    destructiveHint: false,
    idempotentHint: false,
    // Every one of these reaches the open web.
    openWorldHint: true,
  };
}

/** Turn a session outcome into the content blocks MCP expects. */
export function toCallToolResult(outcome: ToolOutcome): CallToolResult {
  const content: CallToolResult['content'] = [{ type: 'text', text: outcome.text }];
  if (outcome.image) {
    content.push({
      type: 'image',
      data: outcome.image.data,
      mimeType: outcome.image.mimeType,
    });
  }
  return outcome.isError ? { content, isError: true } : { content };
}

export interface RegisterOptions {
  /** Shown in `browser_signin_required` so the human runs the right command. */
  profile: string;
  /** Shown in tool descriptions so the model knows where it may go. */
  policyDescription: string;
  /** How `web_search` and `web_fetch` reach the web. See web.ts. */
  web?: {
    /** The Gateway's search endpoint and key, when the bot runs on Lobstack. */
    searchUrl?: string | undefined;
    apiKey?: string | undefined;
    /** The results page the browser fallback loads; `{query}` is replaced. */
    fallbackUrl?: string | undefined;
    /** Let web_fetch reach loopback and private addresses. Tests only. */
    allowPrivate?: boolean;
  };
}

export function registerTools(
  server: McpServer,
  session: BrowserSession,
  options: RegisterOptions,
): void {
  const wrap = (run: () => Promise<ToolOutcome> | ToolOutcome) => async (): Promise<CallToolResult> =>
    toCallToolResult(await run());

  const scope = `This browser may only visit: ${options.policyDescription}.`;

  /* ---------------- read-only ---------------- */

  const web = options.web ?? {};

  server.registerTool(
    'web_search',
    {
      title: 'Search the web',
      description:
        `Search the web and get back a list of results, each with its title, URL and a snippet. ` +
        `Start research here, then read the promising results with web_fetch. Cite the URL of ` +
        `anything you use.`,
      inputSchema: {
        query: z.string().min(1).describe('What to search for, as you would type it into a search engine.'),
        count: z.number().int().min(1).max(10).optional().describe('How many results, 1 to 10. Default 5.'),
      },
      annotations: annotationsFor('web_search', 'Search the web'),
    },
    ({ query, count }) =>
      wrap(() =>
        webSearch(query, count, {
          gatewayUrl: web.searchUrl,
          apiKey: web.apiKey,
          ...(web.fallbackUrl ? { fallbackUrl: web.fallbackUrl } : {}),
          browse: (url) => session.searchPageHtml(url),
        }),
      )(),
  );

  server.registerTool(
    'web_fetch',
    {
      title: 'Read a web page',
      description:
        `Fetch one URL and return it as readable text: the main content of an HTML page with its ` +
        `links kept as [text](url), JSON pretty-printed, plain text as it is. Fast and cheap -- ` +
        `prefer it to browser_navigate for reading. It sends no cookies, so for a page that needs ` +
        `a login, or one built entirely by a script, use browser_navigate instead. Only public ` +
        `internet addresses; up to 2 MB.`,
      inputSchema: {
        url: z.string().min(1).describe('Absolute http(s) URL. A bare host is treated as https.'),
      },
      annotations: annotationsFor('web_fetch', 'Read a web page'),
    },
    ({ url }) =>
      wrap(() =>
        webFetch(url, {
          allowPrivate: web.allowPrivate ?? false,
          policyCheck: (u) => {
            const decision = session.policy.allows(u);
            return decision.ok ? null : decision.reason;
          },
        }),
      )(),
  );

  server.registerTool(
    'browser_navigate',
    {
      title: 'Open a page',
      description:
        `Open a URL in the active tab and return the page title with the start of its text. ` +
        `${scope} A URL outside that list is refused, and so is a redirect to one.`,
      inputSchema: {
        url: z
          .string()
          .min(1)
          .describe('Absolute URL. A bare host is treated as https.'),
      },
      annotations: annotationsFor('browser_navigate', 'Open a page'),
    },
    ({ url }) => wrap(() => session.navigate(url))(),
  );

  server.registerTool(
    'browser_read',
    {
      title: 'Read the page',
      description:
        `Return the page, or one element of it, as readable text -- scripts, styles, ` +
        `navigation chrome and form values removed. Long pages are truncated and say so. ` +
        `Prefer this over a screenshot: it costs a fraction as much and you can quote it.`,
      inputSchema: {
        selector: z
          .string()
          .optional()
          .describe('Optional CSS selector to read just one part of the page.'),
      },
      annotations: annotationsFor('browser_read', 'Read the page'),
    },
    ({ selector }) => wrap(() => session.read(selector))(),
  );

  server.registerTool(
    'browser_find',
    {
      title: 'Find things to click',
      description:
        `List the interactive elements matching a description, as a numbered list like ` +
        `[3] button "Save changes". Pass those numbers to browser_click, browser_type and ` +
        `browser_select. Use "*" to list everything. The numbers stop being valid once the ` +
        `page navigates -- run this again after any navigation.`,
      inputSchema: {
        text: z
          .string()
          .describe('What to look for: label text, a role like "button", or "*" for all.'),
      },
      annotations: annotationsFor('browser_find', 'Find things to click'),
    },
    ({ text }) => wrap(() => session.find(text))(),
  );

  server.registerTool(
    'browser_screenshot',
    {
      title: 'Screenshot',
      description:
        `Return an image of the current page. Use it when layout matters or when ` +
        `browser_read comes back empty; it is far more expensive than reading text.`,
      inputSchema: {
        fullPage: z
          .boolean()
          .optional()
          .describe('Capture the whole scrollable page rather than the viewport.'),
      },
      annotations: annotationsFor('browser_screenshot', 'Screenshot'),
    },
    ({ fullPage }) => wrap(() => session.screenshot(fullPage ?? false))(),
  );

  server.registerTool(
    'browser_tabs',
    {
      title: 'List tabs',
      description: 'List the open tabs with their titles and URLs. "*" marks the active one.',
      annotations: annotationsFor('browser_tabs', 'List tabs'),
    },
    wrap(() => session.tabs()),
  );

  server.registerTool(
    'browser_current',
    {
      title: 'Where am I',
      description: 'The active tab\'s URL and title. Cheap; use it to confirm where you are.',
      annotations: annotationsFor('browser_current', 'Where am I'),
    },
    wrap(() => session.current()),
  );

  server.registerTool(
    'browser_signin_required',
    {
      title: 'Report a login wall',
      description:
        `Call this when a page needs a sign-in you do not have, then STOP and report back. ` +
        `It does not log you in: it returns the command a human runs to sign in themselves, ` +
        `once, after which this browser stays signed in for every later run. Never ask ` +
        `anyone for a password and never type one.`,
      inputSchema: {
        url: z.string().min(1).describe('The URL that demanded a sign-in.'),
      },
      annotations: annotationsFor('browser_signin_required', 'Report a login wall'),
    },
    ({ url }) => wrap(() => session.signinRequired(url, options.profile))(),
  );

  /* ---------------- mutating ---------------- */

  server.registerTool(
    'browser_click',
    {
      title: 'Click',
      description:
        'Click the element with the given number from browser_find. Returns where the page ' +
        'ended up afterwards.',
      inputSchema: {
        ref: z.number().int().positive().describe('An element number from browser_find.'),
      },
      annotations: annotationsFor('browser_click', 'Click'),
    },
    ({ ref }) => wrap(() => session.click(ref))(),
  );

  server.registerTool(
    'browser_type',
    {
      title: 'Type into a field',
      description:
        `Replace the contents of a field with some text, optionally pressing Enter. ` +
        `Password and credential fields are refused -- use browser_signin_required instead.`,
      inputSchema: {
        ref: z.number().int().positive().describe('An element number from browser_find.'),
        text: z.string().describe('The text to put in the field.'),
        submit: z.boolean().optional().describe('Press Enter afterwards.'),
      },
      annotations: annotationsFor('browser_type', 'Type into a field'),
    },
    ({ ref, text, submit }) => wrap(() => session.type(ref, text, submit ?? false))(),
  );

  server.registerTool(
    'browser_select',
    {
      title: 'Choose from a dropdown',
      description: 'Choose an option in a select element, by its visible label or its value.',
      inputSchema: {
        ref: z.number().int().positive().describe('An element number from browser_find.'),
        value: z.string().describe('The option label or value to choose.'),
      },
      annotations: annotationsFor('browser_select', 'Choose from a dropdown'),
    },
    ({ ref, value }) => wrap(() => session.select(ref, value))(),
  );

  server.registerTool(
    'browser_back',
    {
      title: 'Go back',
      description: 'Go back one entry in the active tab\'s history.',
      annotations: annotationsFor('browser_back', 'Go back'),
    },
    wrap(() => session.back()),
  );

  server.registerTool(
    'browser_reload',
    {
      title: 'Reload',
      description: 'Reload the active tab.',
      annotations: annotationsFor('browser_reload', 'Reload'),
    },
    wrap(() => session.reload()),
  );

  server.registerTool(
    'browser_new_tab',
    {
      title: 'Open a tab',
      description: 'Open a new tab, optionally at a URL, and make it the active one.',
      inputSchema: {
        url: z.string().optional().describe('Optional URL to open in the new tab.'),
      },
      annotations: annotationsFor('browser_new_tab', 'Open a tab'),
    },
    ({ url }) => wrap(() => session.newTab(url))(),
  );

  server.registerTool(
    'browser_close_tab',
    {
      title: 'Close a tab',
      description:
        'Close a tab by its number from browser_tabs. Closing the last tab leaves a blank one.',
      inputSchema: {
        index: z.number().int().min(0).describe('A tab number from browser_tabs.'),
      },
      annotations: annotationsFor('browser_close_tab', 'Close a tab'),
    },
    ({ index }) => wrap(() => session.closeTab(index))(),
  );
}
