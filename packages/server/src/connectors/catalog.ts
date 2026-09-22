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
      {
        key: 'writes',
        label: 'Allow writes',
        placeholder: 'no',
        secret: false,
        required: false,
        help:
          'Left empty this connects read-only, same as GitLab and MongoDB below: no opening ' +
          'issues, no pushing, no merging. Type yes to allow those. Reasonable to leave this on ' +
          'no now that a bot can push from its own worktree and open the PR through M1 instead.',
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
  /*
   * GOOGLE DRIVE IS NOT HERE ANY MORE, AND THAT IS THE FIX.
   *
   * It was labelled "Gmail and Calendar" until someone read the recipe and
   * found it running @modelcontextprotocol/server-gdrive, which is Drive; the
   * label was corrected then. Running the server shows the entry was wrong in
   * a second, worse way that a label cannot fix.
   *
   * The form asked for OAuth client JSON and the recipe handed it over as
   * `GOOGLE_CREDENTIALS_JSON`. That variable is read by nothing. The package
   * reads `GDRIVE_OAUTH_PATH` (a path to that JSON on disk) and
   * `GDRIVE_CREDENTIALS_PATH` (a path to the TOKEN file its own
   * `npx ... gdrive auth` run writes after an interactive browser sign-in),
   * and with no token file it prints "Credentials not found. Please run with
   * 'auth' argument first." and exits before the MCP handshake. Pressing Test
   * on this connector has never once succeeded.
   *
   * So it cannot be repaired by renaming a variable or writing the JSON to a
   * file: a working Drive connector needs an OAuth sign-in flow the app does
   * not have, against a package npm marks deprecated. Both halves of that are
   * decisions rather than fixes — whose OAuth client, and which Drive scopes
   * Google will verify it for — so the honest move is to stop offering it.
   *
   * The RECIPE stays (see manager.ts) so anyone who already added one is told
   * what happened instead of "No recipe for connector kind google".
   */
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
  /*
   * GitLab and MongoDB were added together, and both were run before they were
   * written down. What was watched, rather than read:
   *
   *   - the credential arrives through the environment and the server accepts
   *     it there (both start and answer `tools/list`);
   *   - the read-only setting is not decoration. GitLab offers 65 tools with
   *     GITLAB_READ_ONLY_MODE=true and 118 without — `merge_merge_request`,
   *     `create_or_update_file`, `push_files` and `create_group` among the
   *     difference. MongoDB offers 18 with MDB_MCP_READ_ONLY=true and 27
   *     without, the nine being `insert-many`, `update-many`, `delete-many`,
   *     `create-collection`, `create-index`, `drop-collection`, `drop-index`,
   *     `drop-database` and `rename-collection`.
   *
   * A read-only default is worth having only when it removes the tools, and
   * this is how we know it does: a bot cannot be talked into calling a tool it
   * was never offered.
   */
  {
    kind: 'gitlab',
    label: 'GitLab',
    blurb: 'Issues, merge requests, pipelines and repository files.',
    transport: 'stdio',
    fields: [
      {
        key: 'token',
        label: 'Personal access token',
        placeholder: 'glpat-...',
        secret: true,
        required: true,
        help:
          'Needs the read_api scope, or api if you allow writes below. It acts as you, across ' +
          'every project you can see, until you narrow it with the field at the bottom.',
        link: {
          url: 'https://gitlab.com/-/user_settings/personal_access_tokens',
          label: 'Create a GitLab token',
        },
      },
      {
        key: 'apiUrl',
        label: 'API URL',
        placeholder: 'https://gitlab.example.com/api/v4',
        secret: false,
        required: false,
        help: 'Only for self-hosted GitLab. Leave empty for gitlab.com.',
      },
      {
        key: 'projects',
        label: 'Only these projects',
        placeholder: '42, my-group/my-repo',
        secret: false,
        required: false,
        help:
          'Comma separated ids or paths. Left empty the bot reaches every project the token ' +
          'can, which for a personal token is usually all of them.',
      },
      {
        key: 'writes',
        label: 'Allow writes',
        placeholder: 'no',
        secret: false,
        required: false,
        help:
          'Left empty this connects read-only and the server offers 65 tools instead of 118 — ' +
          'no merging, no pushing, no creating projects. Type yes to allow those.',
      },
    ],
    sampleTools: ['search_repositories', 'get_merge_request', 'list_issues', 'get_file_contents'],
  },
  {
    kind: 'mongodb',
    label: 'MongoDB',
    blurb: 'Query collections, read schemas and explain queries on one cluster.',
    transport: 'stdio',
    fields: [
      {
        key: 'connectionString',
        label: 'Connection string',
        placeholder: 'mongodb+srv://user:password@cluster.example.mongodb.net/',
        secret: true,
        required: true,
        help:
          'Give it a database user with only the roles a bot needs — the connection string is ' +
          'the whole of the permission, and this app cannot narrow it for you.',
        link: {
          url: 'https://www.mongodb.com/docs/manual/reference/connection-string/',
          label: 'Connection string format',
        },
      },
      {
        key: 'writes',
        label: 'Allow writes',
        placeholder: 'no',
        secret: false,
        required: false,
        help:
          'Left empty this connects read-only and the server offers no insert, update, delete ' +
          'or drop tool at all. Type yes to allow those.',
      },
    ],
    sampleTools: ['find', 'aggregate', 'list-collections', 'collection-schema'],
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
