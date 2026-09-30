/**
 * What a browser tool hands back. In its own file so the web fetch rules
 * (`web.ts`) can be imported by the daemon without pulling in the session's
 * page scripts, which are written against the DOM.
 */
export interface ToolOutcome {
  text: string;
  isError?: boolean;
  image?: { data: string; mimeType: string };
}
