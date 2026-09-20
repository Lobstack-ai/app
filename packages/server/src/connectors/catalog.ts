import type { ConnectorCatalogEntry } from '@harness/core';

/**
 * The built-in connector registry.
 *
 * MCP is the integration layer, so a "connector" here is a recipe for an MCP
 * server plus the fields the user has to fill in. Nothing is bundled; each
 * entry names a published server and runs it with npx (or points at a hosted
 * HTTP endpoint), which keeps the install small and lets a connector be
 * updated without shipping a new build of the app.
 *
 * Fields marked `secret: true` never reach the database. They go to the vault
 * and come back only when the server process is spawned.
 */
export const CONNECTOR_CATALOG: ConnectorCatalogEntry[] = [
  {
    kind: 'filesystem',
    label: 'Files',
    blurb: 'Read and write files under one folder you choose. Nothing outside it is reachable.',
    transport: 'stdio',
    fields: [
      {
        key: 'root',
        label: 'Folder',
        placeholder: '/Users/you/Documents/work',
        secret: false,
        required: true,
        help: 'The bot can only see files inside this folder.',
      },
    ],
    sampleTools: ['read_file', 'write_file', 'list_directory', 'search_files', 'move_file'],
  },
  {
    kind: 'github',
    label: 'GitHub',
    blurb: 'Issues, pull requests, code search and repository files.',
    transport: 'stdio',
    fields: [
      {
        key: 'token',
        label: 'Personal access token',
        placeholder: 'github_pat_...',
        secret: true,
        required: true,
        help:
          'Needs the repo scope (add read:org if the bot should see organisation repositories). ' +
          'Stored in your credential store, never in the workspace database.',
        link: { url: 'https://github.com/settings/tokens', label: 'Create a token on GitHub' },
      },
      {
        key: 'owner',
        label: 'Default owner',
        placeholder: 'your-org',
        secret: false,
        required: false,
      },
    ],
    sampleTools: ['search_issues', 'get_issue', 'create_issue', 'list_pull_requests', 'get_file_contents'],
  },
  {
    kind: 'postgres',
    label: 'Postgres',
    blurb: 'Query a database. Read-only unless you say otherwise.',
    transport: 'stdio',
    fields: [
      {
        key: 'connectionString',
        label: 'Connection string',
        placeholder: 'postgresql://user:password@host:5432/dbname',
        secret: true,
        required: true,
        help: 'Point this at a read replica or a role with SELECT only.',
      },
    ],
    sampleTools: ['query', 'list_schemas', 'describe_table'],
  },
  {
    kind: 'slack',
    label: 'Slack',
    blurb: 'Read channels and threads, post messages, search history.',
    transport: 'stdio',
    fields: [
      {
        key: 'botToken',
        label: 'Bot token',
        placeholder: 'xoxb-...',
        secret: true,
        required: true,
        help:
          'From a Slack app installed to your workspace. Its bot scopes are what the bot can ' +
          'do: channels:read and channels:history to read, chat:write to post, users:read to ' +
          'put names to IDs.',
        link: { url: 'https://api.slack.com/apps', label: 'Your Slack apps' },
      },
      {
        key: 'teamId',
        label: 'Workspace ID',
        placeholder: 'T01234567',
        secret: false,
        required: true,
        help: 'The T... id of the workspace the app was installed to.',
      },
    ],
    sampleTools: ['list_channels', 'post_message', 'get_thread_replies', 'search_messages'],
  },
  {
    // Labelled "Gmail and Calendar" until someone read the recipe: it runs
    // @modelcontextprotocol/server-gdrive, which is Drive. Nothing here could
    // ever have sent an email or made a calendar event, and the four sample
    // tools named below were invented to match the wrong label. A catalogue
    // that promises a capability the server does not have is worse than one
    // that omits it — the user finds out after handing over OAuth credentials.
    kind: 'google',
    label: 'Google Drive',
    blurb: 'Search Drive and read the contents of files.',
    transport: 'stdio',
    fields: [
      {
        key: 'credentialsJson',
        label: 'OAuth client credentials (JSON)',
        placeholder: '{"installed":{"client_id":"..."}}',
        secret: true,
        required: true,
        help:
          'From a Google Cloud project with the Google Drive API enabled: create an OAuth ' +
          'client ID of type Desktop app and paste the JSON it hands you.',
        link: {
          url: 'https://console.cloud.google.com/apis/credentials',
          label: 'Google Cloud credentials',
        },
      },
    ],
    sampleTools: ['search', 'read_file'],
  },
  {
    kind: 'linear',
    label: 'Linear',
    blurb: 'Issues, projects and cycles.',
    transport: 'stdio',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'lin_api_...',
        secret: true,
        required: true,
        help: 'A personal API key acts as you, with everything you can see in Linear.',
        link: { url: 'https://linear.app/settings/api', label: 'Linear API settings' },
      },
    ],
    sampleTools: ['list_issues', 'create_issue', 'update_issue', 'list_projects'],
  },
  {
    kind: 'notion',
    label: 'Notion',
    blurb: 'Search, read and update pages and databases.',
    transport: 'stdio',
    fields: [
      {
        key: 'apiKey',
        label: 'Integration token',
        placeholder: 'ntn_...',
        secret: true,
        required: true,
        help:
          'Create an internal integration, then share the pages it should reach with it — a ' +
          'Notion integration sees nothing until a page or database is connected to it.',
        link: { url: 'https://www.notion.so/my-integrations', label: 'Your Notion integrations' },
      },
    ],
    sampleTools: ['search', 'get_page', 'update_page', 'query_database'],
  },
  {
    kind: 'stripe',
    label: 'Stripe',
    blurb: 'Customers, subscriptions, invoices and payments.',
    transport: 'stdio',
    fields: [
      {
        key: 'apiKey',
        label: 'Restricted API key',
        placeholder: 'rk_live_...',
        secret: true,
        required: true,
        help:
          'Use a restricted key and give it read permissions only. A bot rarely needs write ' +
          'access to payments.',
        link: { url: 'https://dashboard.stripe.com/apikeys', label: 'Stripe API keys' },
      },
    ],
    sampleTools: ['list_customers', 'get_customer', 'list_subscriptions', 'list_invoices'],
  },
  /*
   * The three below were added together, and each one was checked by running
   * its server rather than by reading a README. Every field here is a flag or
   * an environment variable the package actually parses — a connector that
   * asks for a credential it then does not pass is worse than no connector,
   * because the failure lands on the person who filled the form in.
   *
   * All three take their credential through the environment rather than as an
   * argument. A failing stdio server echoes its own command line, and
   * `manager.probe` redacts what it can, but the safest secret is the one that
   * was never on an argv in the first place.
   */
  {
    kind: 'supabase',
    label: 'Supabase',
    blurb: 'Tables, rows, migrations and logs for one project.',
    transport: 'stdio',
    fields: [
      {
        key: 'accessToken',
        label: 'Personal access token',
        placeholder: 'sbp_...',
        secret: true,
        required: true,
        help:
          'A personal access token reaches every project in your account. The project field ' +
          'below narrows it to one, which is the setting worth getting right.',
        link: { url: 'https://supabase.com/dashboard/account/tokens', label: 'Supabase access tokens' },
      },
      {
        key: 'projectRef',
        label: 'Project ref',
        placeholder: 'abcdefghijklmnop',
        secret: false,
        required: true,
        help:
          'The twenty-character id in your project URL. Required here even though the server ' +
          'will run without it: unscoped, one bot reaches every database you own.',
      },
      {
        key: 'writes',
        label: 'Allow writes',
        placeholder: 'no',
        secret: false,
        required: false,
        help:
          'Left empty this connects read-only, which is what almost every use of it wants. ' +
          'Type yes to allow inserts, updates and migrations.',
      },
    ],
    sampleTools: ['list_tables', 'execute_sql', 'get_logs', 'list_projects'],
  },
  {
    kind: 'sentry',
    label: 'Sentry',
    blurb: 'Issues, events and stack traces from your own projects.',
    transport: 'stdio',
    fields: [
      {
        key: 'accessToken',
        label: 'User auth token',
        placeholder: 'sntryu_...',
        secret: true,
        required: true,
        help: 'A user auth token with API access. It acts as you, across the organisations you can see.',
        link: { url: 'https://sentry.io/settings/account/api/auth-tokens/', label: 'Sentry auth tokens' },
      },
      {
        key: 'host',
        label: 'Host',
        placeholder: 'sentry.io',
        secret: false,
        required: false,
        help: 'Only for self-hosted Sentry. Leave empty for sentry.io.',
      },
    ],
    sampleTools: ['find_issues', 'get_issue_details', 'search_events', 'find_organizations'],
  },
  {
    kind: 'airtable',
    label: 'Airtable',
    blurb: 'Bases, tables and records.',
    transport: 'stdio',
    fields: [
      {
        key: 'apiKey',
        label: 'Personal access token',
        placeholder: 'pat...',
        secret: true,
        required: true,
        help:
          'Create a token with schema.bases:read and data.records:read, and grant it only the ' +
          'bases a bot should reach. Add the write scopes only if you want one changing records.',
        link: { url: 'https://airtable.com/create/tokens/new', label: 'Create an Airtable token' },
      },
    ],
    sampleTools: ['list_bases', 'list_tables', 'list_records', 'search_records'],
  },
  {
    kind: 'browser',
    label: 'Browser',
    blurb:
      'A real browser the bot drives, which stays signed in. You log in once yourself, in a ' +
      'window we open for you; the session is saved on this machine and every later run reuses ' +
      'it. Bots never see or type your password. They can only visit the domains you list here.',
    transport: 'stdio',
    fields: [
      {
        key: 'allow',
        label: 'Allowed domains',
        placeholder: 'app.example.com, *.internal.corp',
        secret: false,
        required: true,
        help:
          'Comma separated. Subdomains are included. This is the only thing stopping a page ' +
          'from steering a signed-in browser somewhere else, so keep it to what the work needs. ' +
          'Use * to allow any domain, and mean it.',
      },
      {
        key: 'profile',
        label: 'Profile name',
        placeholder: 'default',
        secret: false,
        required: false,
        help:
          'Which saved browser session to use. Separate profiles keep separate logins, so a bot ' +
          'scoped to one account cannot act as another. Sign in with: pnpm --filter ' +
          '@harness/browser signin -- <url> --profile=<name>',
      },
    ],
    sampleTools: [
      'browser_navigate',
      'browser_read',
      'browser_find',
      'browser_click',
      'browser_type',
      'browser_screenshot',
      'browser_signin_required',
    ],
  },
  {
    kind: 'http-mcp',
    label: 'Any MCP server (HTTP)',
    blurb:
      'A server you already run, or a hosted one, reached over HTTP. This is how you connect ' +
      'something that is not in the list above.',
    custom: true,
    transport: 'http',
    fields: [
      {
        key: 'url',
        label: 'Server URL',
        placeholder: 'https://mcp.example.com/sse',
        secret: false,
        required: true,
        help: 'Streamable HTTP, with a fall back to SSE for servers that predate it.',
      },
      {
        key: 'authorization',
        label: 'Authorization header',
        placeholder: 'Bearer ...',
        secret: true,
        required: false,
        help: 'Sent as Authorization on every request. Leave empty if the server is open.',
      },
    ],
    sampleTools: [],
  },
  {
    kind: 'stdio-mcp',
    label: 'Any MCP server (command)',
    blurb:
      'Run a server on this machine by its command line. Hundreds are published for services ' +
      'that are not in the list above.',
    custom: true,
    transport: 'stdio',
    fields: [
      {
        key: 'command',
        label: 'Command',
        placeholder: 'npx',
        secret: false,
        required: true,
        help: 'The program to run. It runs on this machine, as you.',
        link: {
          url: 'https://github.com/modelcontextprotocol/servers',
          label: 'Published MCP servers',
        },
      },
      {
        key: 'args',
        label: 'Arguments',
        placeholder: '-y my-mcp-server --flag',
        secret: false,
        required: false,
        help: 'Space separated.',
      },
    ],
    sampleTools: [],
  },
];

export function catalogEntry(kind: string): ConnectorCatalogEntry | undefined {
  return CONNECTOR_CATALOG.find((c) => c.kind === kind);
}
