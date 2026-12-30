/** What the kit's apps can do, as their servers would say it. */
const text = { type: 'string' };
const takes = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
export const TOOLS = [
  { name: 'send_email', inputSchema: takes({ to: text, subject: text, text }) },
  { name: 'web_fetch', annotations: { readOnlyHint: true }, inputSchema: takes({ url: text }) },
  { name: 'search', annotations: { readOnlyHint: true }, inputSchema: takes({ query: text, limit: { type: 'integer' } }) },
  { name: 'create', inputSchema: takes({ title: text, labels: { type: 'array', items: text } }) },
];
