/**
 * A tool call, in words: "Read a file", "Ran a command", "Sent an email with
 * Resend" -- for simple mode, where `filesystem/read_file` and
 * `resend/send-email` are noise between a person and what happened.
 *
 * Two tenses, because the same call is described twice: a step in a run has
 * happened ("Sent an email"), an approval card is asking ("Send an email").
 *
 * A short table for the calls everybody meets, then a fallback that works on
 * any `server/tool_name`: the first word is read as a verb if it is one we
 * know, the rest as its object, and the server is named after "with" when it
 * is an app rather than the agent's own machinery. An unknown verb says
 * "Used Higgsfield: jobs wait" -- plain, and still true. Nothing here is used
 * to decide anything; it is only what is shown.
 */

import { baseName, localReadLabel } from '@harness/core';
import { outsideAgentOfServer, outsideMcpTool, outsideStepLabel } from './outsideSteps.js';

export type Tense = 'past' | 'ask';

/** Servers that are the agent's own machinery, not an app a person connected. */
const OWN = new Set(['builtin', 'filesystem', 'harness', 'lobstack', 'local', 'shell', 'memory', 'files']);

/**
 * Servers that relay other apps' tools under one name (`zapier/gmail_send_email`).
 * Their first word is the app; the rest is the tool.
 */
const HUBS = new Set(['zapier', 'pipedream', 'composio', 'make', 'n8n', 'rube']);

/** App names that, at the front of a tool name, are the app rather than a verb. */
const APP_WORDS = new Set([
  'gmail', 'slack', 'notion', 'github', 'gitlab', 'linear', 'jira', 'asana', 'trello', 'airtable', 'hubspot',
  'salesforce', 'stripe', 'outlook', 'teams', 'dropbox', 'intercom', 'zendesk', 'shopify', 'discord', 'telegram',
  'whatsapp', 'twilio', 'calendly', 'figma', 'attio', 'google', 'gcal', 'gdrive', 'sheets', 'docs', 'drive',
]);

/** Apps named in two words, as they lead a relayed tool's name (`google_calendar_find_events`). */
const TWO_WORD_APPS = new Set(['google_calendar', 'google_drive', 'google_sheets', 'google_docs', 'google_meet', 'microsoft_teams']);

/** Words in a tool's name that say nothing to a person: `create_detailed_event` is creating an event. */
const FILLER = new Set(['detailed', 'quick', 'new', 'simple']);

/** Well-known app names, spelled the way their makers spell them. */
const APP_NAMES: Record<string, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gmail: 'Gmail',
  hubspot: 'HubSpot',
  linkedin: 'LinkedIn',
  openai: 'OpenAI',
  youtube: 'YouTube',
  clickup: 'ClickUp',
  sendgrid: 'SendGrid',
  posthog: 'PostHog',
  google_drive: 'Google Drive',
  'google-drive': 'Google Drive',
  googledrive: 'Google Drive',
  gcal: 'Google Calendar',
  x402: 'x402',
};

/** Whole calls with a better sentence than the fallback would make. Keyed by tool name alone. */
const WHOLE: Record<string, [ask: string, past: string]> = {
  shell: ['Run a command', 'Ran a command'],
  bash: ['Run a command', 'Ran a command'],
  run_command: ['Run a command', 'Ran a command'],
  exec: ['Run a command', 'Ran a command'],
  read_file: ['Read a file', 'Read a file'],
  write_file: ['Write a file', 'Wrote a file'],
  edit_file: ['Edit a file', 'Edited a file'],
  apply_patch: ['Change files', 'Changed files'],
  list_files: ['List files', 'Listed files'],
  list_library_files: ['Look through the files', 'Looked through the files'],
  read_library_file: ['Read a file', 'Read a file'],
  read_local_file: ['Read a file on your computer', 'Read a file on your computer'],
  save_local_file: ['Save a file on your computer', 'Saved a file on your computer'],
  list_local_folder: ['Look in a folder on your computer', 'Looked in a folder on your computer'],
  list_directory: ['List a folder', 'Listed a folder'],
  grep: ['Search the files', 'Searched the files'],
  glob: ['Find files', 'Found files'],
  fetch: ['Read a web page', 'Read a web page'],
  web_fetch: ['Read a web page', 'Read a web page'],
  fetch_url: ['Read a web page', 'Read a web page'],
  web_search: ['Search the web', 'Searched the web'],
  search: ['Search', 'Searched'],
  remember: ['Remember something', 'Remembered something'],
  remember_about_person: ['Remember something about you', 'Remembered something about you'],
  recall: ['Look in its notes', 'Looked in its notes'],
  send_email: ['Send an email', 'Sent an email'],
  send_message: ['Send a message', 'Sent a message'],
  post_message: ['Post a message', 'Posted a message'],
  post_to_channel: ['Post in a channel', 'Posted in a channel'],
  read_channel: ['Read the team’s conversations', 'Read the team’s conversations'],
  query_table: ['Look in a table', 'Looked in a table'],
  click: ['Click on the page', 'Clicked on the page'],
  type: ['Type on the page', 'Typed on the page'],
  screenshot: ['Take a screenshot', 'Took a screenshot'],
  navigate: ['Open a page', 'Opened a page'],
  open_app: ['Open an app', 'Opened an app'],
  get_me: ['Look up your account', 'Looked up your account'],
  /* In-chat setup (SetupCard.tsx): the agent asks; the person connects or adds. */
  astac_guide: ['Read the Astac guide', 'Read the Astac guide'],
  check_astac_program: ['Check an Astac program', 'Checked an Astac program'],
  install_astac_program: ['Install an Astac agent', 'Installed an Astac agent'],
  replace_file: ['Write a file', 'Wrote a file'],
  delete_file: ['Delete a file', 'Deleted a file'],
  save_file: ['Save a new file', 'Saved a new file'],
  make_image: ['Make a picture', 'Made a picture'],
  make_video: ['Make a video', 'Made a video'],
  request_connector: ['Ask for an app', 'Asked for an app'],
  list_connectors: ['Check its apps', 'Checked its apps'],
  attach_skill: ['Add a skill', 'Added a skill'],
  update_brief: ['Update the team notes', 'Updated the team notes'],
  /* A team's own moves (agent channels): said as what a teammate does. */
  split_work: ['Share out the work', 'Shared out the work'],
  ask_teammate: ['Ask a teammate', 'Asked a teammate'],
  ask_human: ['Ask you', 'Asked you'],
  list_skills: ['Look for a skill', 'Looked for a skill'],
};

/** Verbs: [ask, past]. Anything not here is not read as a verb. */
const VERBS: Record<string, [string, string]> = {
  add: ['Add', 'Added'],
  append: ['Add to', 'Added to'],
  apply: ['Apply', 'Applied'],
  archive: ['Archive', 'Archived'],
  assign: ['Assign', 'Assigned'],
  book: ['Book', 'Booked'],
  cancel: ['Cancel', 'Cancelled'],
  charge: ['Charge', 'Charged'],
  check: ['Check', 'Checked'],
  click: ['Click', 'Clicked'],
  close: ['Close', 'Closed'],
  comment: ['Comment on', 'Commented on'],
  copy: ['Copy', 'Copied'],
  count: ['Count', 'Counted'],
  create: ['Create', 'Created'],
  delete: ['Delete', 'Deleted'],
  download: ['Download', 'Downloaded'],
  draft: ['Draft', 'Drafted'],
  edit: ['Edit', 'Edited'],
  export: ['Export', 'Exported'],
  fetch: ['Fetch', 'Fetched'],
  find: ['Find', 'Found'],
  forward: ['Forward', 'Forwarded'],
  generate: ['Make', 'Made'],
  get: ['Look up', 'Looked up'],
  import: ['Import', 'Imported'],
  invite: ['Invite', 'Invited'],
  label: ['Label', 'Labelled'],
  list: ['List', 'Listed'],
  lookup: ['Look up', 'Looked up'],
  mark: ['Mark', 'Marked'],
  merge: ['Merge', 'Merged'],
  move: ['Move', 'Moved'],
  open: ['Open', 'Opened'],
  pay: ['Pay', 'Paid'],
  post: ['Post', 'Posted'],
  publish: ['Publish', 'Published'],
  query: ['Look up', 'Looked up'],
  read: ['Read', 'Read'],
  refund: ['Refund', 'Refunded'],
  remove: ['Remove', 'Removed'],
  rename: ['Rename', 'Renamed'],
  reply: ['Reply to', 'Replied to'],
  run: ['Run', 'Ran'],
  save: ['Save', 'Saved'],
  schedule: ['Schedule', 'Scheduled'],
  search: ['Search', 'Searched'],
  send: ['Send', 'Sent'],
  set: ['Set', 'Set'],
  share: ['Share', 'Shared'],
  submit: ['Submit', 'Submitted'],
  summarize: ['Summarise', 'Summarised'],
  summarise: ['Summarise', 'Summarised'],
  sync: ['Sync', 'Synced'],
  tag: ['Tag', 'Tagged'],
  transfer: ['Transfer', 'Transferred'],
  trash: ['Bin', 'Binned'],
  type: ['Type', 'Typed'],
  update: ['Update', 'Updated'],
  upload: ['Upload', 'Uploaded'],
  view: ['Look at', 'Looked at'],
  wait: ['Wait for', 'Waited for'],
  write: ['Write', 'Wrote'],
};

/** Object words that read better with an article: "Sent an email", not "Sent email". */
const COUNTABLE = new Set([
  'email', 'message', 'file', 'branch', 'issue', 'ticket', 'event', 'page', 'document', 'doc', 'comment', 'invoice',
  'refund', 'payment', 'contact', 'deal', 'task', 'note', 'record', 'row', 'table', 'channel', 'meeting', 'draft',
  'reply', 'image', 'video', 'link', 'list', 'folder', 'label', 'customer', 'charge', 'thread', 'post', 'report',
  'spreadsheet', 'sheet', 'card', 'board', 'project', 'company', 'person', 'lead', 'order', 'product', 'job',
  'pull', 'commit', 'release', 'repository', 'repo', 'review', 'chat', 'calendar', 'subscription', 'payout',
  'workflow', 'run', 'database', 'query', 'screenshot', 'app', 'command', 'tab', 'session', 'account', 'user',
]);

/* A vowel sound: "an issue", but "a user", "a unit", "a one-off". */
const VOWEL = /^(?!u[bcfhklmnrst][aeiou]|uni|use|usu|one)[aeiou]/i;

function words(tool: string): string[] {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_\-.:]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

/** "github" → "GitHub", "stripe-hosted" → "Stripe", "google_drive" → "Google Drive". */
export function appName(server: string): string {
  const base = server.toLowerCase().replace(/[-_](hosted|mcp|server|local)$/, '');
  if (APP_NAMES[base]) return APP_NAMES[base]!;
  return words(base)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** "latest release" reads as "the latest release". */
const DEFINITE = new Set(['latest', 'last', 'current', 'next', 'recent', 'first']);

/** Verbs that do something through an app ("with Gmail"); the rest happen in it ("in Notion"). */
const THROUGH = new Set(['send', 'forward', 'reply', 'pay', 'charge', 'generate', 'transfer', 'refund', 'book', 'invite', 'share']);

/**
 * Whether a word reads as a plural: "runs", "issues", "branches" -- not
 * "status", "address", "analysis", whose -s is their own.
 */
function plural(word: string): boolean {
  return word.length > 2 && word.endsWith('s') && !/(ss|us|is)$/.test(word);
}

function withArticle(object: string[]): string {
  if (object.length === 0) return '';
  const head = object[0]!;
  if (DEFINITE.has(head)) return `the ${object.join(' ')}`;
  /*
   * "pull request", "email" -> a countable singular gets an article; plurals
   * and mass nouns do not. A compound's number is its LAST word: "workflow
   * runs" is plural though "workflow" is countable ("Listed workflow runs",
   * not "Listed a workflow runs").
   */
  if (COUNTABLE.has(head) && !object.some(plural)) {
    return `${VOWEL.test(head) ? 'an' : 'a'} ${object.join(' ')}`;
  }
  return object.join(' ');
}

/**
 * The sentence for one call. `server` may be empty or 'builtin'.
 */
/** Web search services whose name means nothing to the person reading. */
const SEARCH_PROVIDERS = new Set(['tavily', 'exa', 'brave', 'brave-search', 'serper', 'serpapi', 'firecrawl']);

export function humanTool(server: string | null | undefined, tool: string, tense: Tense = 'past'): string {
  let srv = (server ?? '').trim();
  let name = tool.trim();
  // `zapier/google_calendar_create_event`: a two-word app at the front.
  const pair = words(name).slice(0, 2).join('_');
  if (TWO_WORD_APPS.has(pair) && words(name).length > 2) {
    srv = pair;
    name = words(name).slice(2).join('_');
  }
  // `zapier/gmail_send_email` is Gmail's send_email, relayed: say Gmail.
  const lead = words(name)[0];
  if (lead && (HUBS.has(srv.toLowerCase()) || (APP_WORDS.has(lead) && srv.toLowerCase() !== lead)) && APP_WORDS.has(lead) && words(name).length > 1) {
    srv = lead;
    name = words(name).slice(1).join('_');
  }
  // A tool that repeats its server's name: `browser/browser_click`.
  const lowered = srv.toLowerCase();
  // A web search provider is plumbing: say what it did, not whose search it
  // was ("Searched the web", never "Searched Tavily").
  if (SEARCH_PROVIDERS.has(lowered) && /search/.test(name.toLowerCase())) {
    return tense === 'ask' ? 'Search the web' : 'Searched the web';
  }
  if (lowered && name.toLowerCase().startsWith(`${lowered}_`)) name = name.slice(lowered.length + 1);
  const key = words(name).join('_');
  const own = !srv || OWN.has(lowered);
  const browser = lowered === 'browser';
  const first = words(name)[0] ?? '';
  const prep = THROUGH.has(first) || WHOLE[words(name).join('_')]?.[0].startsWith('Send') ? 'with' : 'in';
  const suffix = own ? '' : browser ? ' in the browser' : ` ${prep} ${appName(srv)}`;

  // "fetch" and "search" on an app mean that app, not the web: those fall through to the verb rules.
  const webOnly = key === 'fetch' || key === 'web_fetch' || key === 'fetch_url' || key === 'search';
  const whole = webOnly && !own && !browser ? undefined : WHOLE[key];
  if (whole) {
    const text = tense === 'ask' ? whole[0] : whole[1];
    // "Clicked on the page in the browser" says the browser twice.
    return browser ? text : `${text}${suffix}`;
  }

  const parts = words(name);
  const verb = parts[0] ? VERBS[parts[0]] : undefined;
  if (verb) {
    const object = parts.slice(1).filter((w, _i, all) => !(FILLER.has(w) && all.length > 1));
    const obj = withArticle(object);
    // "Reply to", "Comment on", "Wait for" need an object; without one the
    // preposition dangles ("Reply to with Gmail"), so it goes.
    const verbText = tense === 'ask' ? verb[0] : verb[1];
    const said = obj ? verbText : verbText.replace(/ (to|on|for|at)$/, '');
    // A bare verb on an app reads as the app: "Searched Notion", "Read from Notion".
    if (!obj && !own && !browser) {
      const app = appName(srv);
      if (parts[0] === 'search') return `${said} ${app}`;
      if (['fetch', 'get', 'read', 'query', 'lookup', 'view'].includes(parts[0]!)) {
        return `${tense === 'ask' ? 'Read from' : 'Read from'} ${app}`;
      }
    }
    return `${said}${obj ? ` ${obj}` : ''}${suffix}`;
  }
  // No verb we know: say which app, and the tool's own words.
  const plain = parts.join(' ') || name;
  if (own) return tense === 'ask' ? `Use ${plain}` : `Used ${plain}`;
  return `${tense === 'ask' ? 'Use' : 'Used'} ${browser ? 'the browser' : appName(srv)}: ${plain}`;
}

/** `server/tool` (or `server.tool`) as one string, split; null when it is not that shape. */
export function splitToolId(id: string): { server: string; tool: string } | null {
  const m = /^([A-Za-z0-9][\w-]*)[/.]([A-Za-z0-9*][\w*-]*)$/.exec(id.trim());
  return m ? { server: m[1]!, tool: m[2]! } : null;
}

/**
 * `update_brief`, said by what it did: the same tool notes a decision, adds a
 * question or settles one, and "Updated brief" would hide which (agent
 * channels, step 3). Read from the call's arguments.
 */
function briefStep(argsJson: string | undefined): string {
  let a: { add?: { kind?: unknown }; resolve?: unknown } = {};
  try {
    a = (JSON.parse(argsJson ?? '{}') ?? {}) as typeof a;
  } catch {
    /* Unreadable arguments: the plain sentence below. */
  }
  const kind = a.add?.kind;
  if (kind === 'decision') return 'Noted a decision for the team';
  if (kind === 'fact') return 'Noted a fact for the team';
  if (kind === 'question') return 'Added an open question';
  if (typeof a.resolve === 'string') return 'Marked a question answered';
  return 'Updated the team notes';
}

/**
 * "Read “Q3 review”": the file by the name a person sees in the Library. The
 * result's title (or name) once the read is back; before that, what the agent
 * asked for, unless that is an id, which says nothing to a person.
 */
function libraryReadStep(argsJson: string | undefined, resultJson: string | null | undefined): string {
  const parse = (j: string | null | undefined): Record<string, unknown> => {
    try {
      const v = JSON.parse(j ?? '{}') as unknown;
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const r = parse(resultJson);
  const asked = parse(argsJson).file;
  const pick = [r.title, r.name, asked].find((v): v is string => typeof v === 'string' && v.trim() !== '' && !/^(art|att)_[A-Za-z0-9]+$/.test(v.trim()));
  if (!pick) return 'Read a file';
  const name = pick.replace(/\s+/g, ' ').trim();
  return `Read “${name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name}”`;
}

/**
 * A file read from the computer (server localFiles.ts): "Read “Q3 plan.docx”
 * from Documents", from what the result says, else the path asked for; a
 * folder looked in: "Looked in Desktop".
 */
function localStep(tool: string, argsJson: string | undefined, resultJson: string | null | undefined): string {
  const parse = (j: string | null | undefined): Record<string, unknown> => {
    try {
      const v = JSON.parse(j ?? '{}') as unknown;
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const r = parse(resultJson);
  const asked = typeof parse(argsJson).path === 'string' ? (parse(argsJson).path as string) : '';
  const place = typeof r.place === 'string' ? r.place : null;
  if (tool === 'list_local_folder') {
    const where = typeof r.path === 'string' && r.path !== '~' ? r.path : place ?? asked.replace(/^~[\\/]?/, '');
    return where ? `Looked in ${where}` : 'Looked in a folder on your computer';
  }
  const name = typeof r.name === 'string' ? r.name : baseName(asked);
  if (tool === 'save_local_file') return name ? `Saved “${name}”${place ? ` in ${place}` : ''}` : 'Saved a file on your computer';
  return name ? localReadLabel(name, place) : 'Read a file on your computer';
}

/**
 * What a step says in simple mode. A step's summary is the raw `server/tool`
 * when the runtime wrote it (orchestrator.ts) -- that one is humanised -- and
 * a sentence when a person or a plan wrote it, which is kept.
 */
export function stepLabel(
  summary: string,
  call?: { server: string; tool: string; argsJson?: string; resultJson?: string | null } | null,
): string {
  /* The daemon marks how a step ended on its summary ("… — failed"); the receipt says that in its own words. */
  const raw = summary.trim().replace(/ — (?:failed|not done \(dry run\))$/, '');
  if (call && (raw === `${call.server}/${call.tool}` || raw === call.tool || raw === '')) {
    // An outside agent's own call (`acp:claude-code/Write`): said as every other step is.
    if (outsideAgentOfServer(call.server)) {
      const own = outsideMcpTool(call);
      return own ? humanTool(own.server, own.tool, 'past') : (outsideStepLabel(call) ?? humanTool('', call.tool, 'past'));
    }
    if (call.tool === 'update_brief' && OWN.has(call.server.toLowerCase())) return briefStep(call.argsJson);
    if (call.tool === 'read_library_file' && OWN.has(call.server.toLowerCase())) return libraryReadStep(call.argsJson, call.resultJson);
    if ((call.tool === 'read_local_file' || call.tool === 'list_local_folder' || call.tool === 'save_local_file') && OWN.has(call.server.toLowerCase())) return localStep(call.tool, call.argsJson, call.resultJson);
    return humanTool(call.server, call.tool, 'past');
  }
  const id = splitToolId(raw);
  return id ? humanTool(id.server, id.tool, 'past') : summary;
}
