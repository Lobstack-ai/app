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
    category: 'other',
    auth: 'local',
    status: 'available',
    package: '@modelcontextprotocol/server-filesystem',
    examples: [
      'Summarise every PDF in my Contracts folder',
      'Find the file that mentions the Q3 budget',
      'Move last month’s screenshots into an Archive folder',
    ],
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
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help:
          'Off, a bot can read issues, pull requests and code but not open, comment on, push or ' +
          'merge anything. A bot with a repository can still push its own branch without this.',
      },
    ],
    sampleTools: ['search_issues', 'get_issue', 'create_issue', 'list_pull_requests', 'get_file_contents'],
    category: 'code',
    auth: 'token',
    status: 'available',
    package: '@modelcontextprotocol/server-github',
    examples: [
      'List the open issues labelled bug',
      'Summarise what pull request #42 changes',
      'Find where we call the payments API in our repo',
    ],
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
    category: 'data',
    auth: 'token',
    status: 'available',
    package: '@modelcontextprotocol/server-postgres',
    examples: [
      'How many people signed up last week?',
      'Describe the orders table',
      'Find customers who have never placed an order',
    ],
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
    category: 'work',
    auth: 'token',
    status: 'available',
    package: '@modelcontextprotocol/server-slack',
    examples: [
      'Summarise #launch since Monday',
      'Post the release notes in #general',
      'Find the thread where we agreed on pricing',
    ],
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
    category: 'work',
    auth: 'token',
    status: 'available',
    package: 'mcp-linear',
    legacy: true,
    examples: ['List my issues due this week', 'File a bug in the Web team', 'Move ENG-123 to In Progress'],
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
    category: 'work',
    auth: 'token',
    status: 'available',
    package: '@notionhq/notion-mcp-server',
    legacy: true,
    examples: ['Find the onboarding doc and summarise it', 'Add a page with these notes', 'Query the roadmap database'],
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
    category: 'sales',
    auth: 'token',
    status: 'available',
    package: '@stripe/mcp',
    legacy: true,
    examples: ['List this month’s invoices', 'Find the customer with this email', 'Which subscriptions renew this week?'],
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
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, a bot can only read. On, it can insert, update and run migrations.',
      },
    ],
    sampleTools: ['list_tables', 'execute_sql', 'get_logs', 'list_projects'],
    category: 'data',
    auth: 'token',
    status: 'available',
    package: '@supabase/mcp-server-supabase',
    legacy: true,
    examples: ['List the tables in this project', 'Count today’s new rows in profiles', 'Show the last hour of API errors'],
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
    category: 'code',
    auth: 'token',
    status: 'available',
    package: '@sentry/mcp-server',
    legacy: true,
    examples: ['What are the top unresolved issues?', 'Explain the stack trace in this issue', 'Find events for this user'],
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
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, a bot can read but not merge, push or create projects (65 tools instead of 118).',
      },
    ],
    sampleTools: ['search_repositories', 'get_merge_request', 'list_issues', 'get_file_contents'],
    category: 'code',
    auth: 'token',
    status: 'available',
    package: '@zereight/mcp-gitlab',
    examples: [
      'List the merge requests waiting on my review',
      'Summarise the failing pipeline on main',
      'Open an issue for this bug',
    ],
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
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, the server offers no insert, update, delete or drop tool at all.',
      },
    ],
    sampleTools: ['find', 'aggregate', 'list-collections', 'collection-schema'],
    category: 'data',
    auth: 'token',
    status: 'available',
    package: 'mongodb-mcp-server',
    examples: [
      'How many orders came in yesterday?',
      'Show me the shape of the users collection',
      'Explain why this query is slow',
    ],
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
    category: 'data',
    auth: 'token',
    status: 'available',
    package: 'airtable-mcp-server',
    legacy: true,
    examples: ['List the records in the Leads table', 'Find the row for Acme', 'Which bases can you see?'],
  },
  /*
   * HOSTED SERVERS, SIGNED IN TO WITH A BUTTON.
   *
   * Everything below with `auth: 'signin'` and a `url` is a vendor's own MCP
   * server, reached over HTTPS and signed in to with standard MCP sign-in
   * (OAuth 2.1, dynamic client registration, PKCE -- see mcpAuth.ts). None of
   * them needs a token pasted, and none needs Node on the machine.
   *
   * Each one was checked live before it went in, and the check is in the repo:
   * `scripts/probe-mcp-servers.mjs --register` registers a client exactly as
   * the app does and follows the authorization URL to the vendor's login page.
   * The results, and the vendors that refused, are in docs/connector-probe.md.
   *
   * The hosted Linear, Notion, Supabase, Sentry, Stripe and Airtable replace
   * the local packages above, which stay (marked `legacy`) only so rows added
   * before this still open and run. A new kind rather than a changed one,
   * because a kind is also the server name every approval and every routine's
   * tool allowlist was written against.
   */
  {
    kind: 'linear-hosted',
    label: 'Linear',
    blurb: 'Issues, projects and cycles. Sign in with Linear; nothing to paste.',
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    fields: [],
    sampleTools: ['list_issues', 'get_issue', 'create_issue', 'update_issue', 'list_projects'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['List my issues due this week', 'File a bug in the Web team from this report', 'Move ENG-123 to In Progress'],
  },
  {
    kind: 'notion-hosted',
    label: 'Notion',
    blurb: 'Search, read and write pages and databases. Sign in with Notion and pick what it can see.',
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    fields: [],
    sampleTools: ['notion-search', 'notion-fetch', 'notion-create-pages', 'notion-update-page'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['Find the onboarding doc and summarise it', 'Turn these meeting notes into a Notion page', 'Update the status on the roadmap page'],
  },
  {
    kind: 'atlassian',
    label: 'Jira and Confluence',
    blurb: 'Atlassian’s own server: Jira issues and Confluence pages, as you, after you sign in.',
    transport: 'http',
    url: 'https://mcp.atlassian.com/v1/mcp',
    fields: [],
    sampleTools: ['searchJiraIssuesUsingJql', 'getJiraIssue', 'createJiraIssue', 'getConfluencePage', 'searchConfluenceUsingCql'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['List my open Jira issues in this sprint', 'Create a Jira ticket for this bug', 'Summarise the Confluence page on our release process'],
  },
  {
    kind: 'monday',
    label: 'monday.com',
    blurb: 'Boards, items and updates on monday.com.',
    transport: 'http',
    url: 'https://mcp.monday.com/mcp',
    fields: [],
    sampleTools: ['get_board_schema', 'get_board_items_by_name', 'create_item', 'change_item_column_values', 'create_update'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['Add “Launch video” to the Marketing board', 'Mark the “Pricing page” item as Done', 'Post an update on this item with today’s progress'],
  },
  {
    kind: 'todoist',
    label: 'Todoist',
    blurb: 'Your tasks and projects in Todoist, through Doist’s own server.',
    transport: 'http',
    url: 'https://ai.todoist.net/mcp',
    fields: [],
    sampleTools: ['find-tasks', 'find-tasks-by-date', 'add-tasks', 'complete-tasks', 'find-projects'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['What’s on my list for today?', 'Add “Send the invoice” for Friday', 'Complete every task tagged errands'],
  },
  {
    kind: 'zapier',
    label: 'Zapier',
    blurb:
      'Gmail, Google Calendar, Google Drive and thousands more apps, through the actions you switch on in ' +
      'Zapier’s MCP settings. The quickest way to reach Google today.',
    transport: 'http',
    url: 'https://mcp.zapier.com/api/v1/connect',
    fields: [],
    // Zapier's tools are the actions you enable, so there is no fixed list.
    sampleTools: [],
    category: 'work',
    auth: 'signin',
    status: 'available',
    examples: ['Draft a reply to Dana’s last email in Gmail', 'Put a call with Sam on my calendar tomorrow at 3pm', 'Save this summary as a doc in Google Drive'],
  },
  {
    kind: 'miro',
    label: 'Miro',
    blurb: 'Read Miro boards and draw on them: diagrams, docs and tables from what you give it.',
    transport: 'http',
    url: 'https://mcp.miro.com/',
    fields: [],
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'available',
    examples: ['Summarise the sticky notes on this board', 'Draw this process as a flowchart on a board', 'Turn this outline into a doc on the board'],
  },
  {
    kind: 'webflow',
    label: 'Webflow',
    blurb: 'Sites, pages and CMS collections in Webflow.',
    transport: 'http',
    url: 'https://mcp.webflow.com/mcp',
    fields: [],
    sampleTools: ['data_sites_tool', 'data_pages_tool', 'data_cms_tool'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    examples: ['List the posts in the Blog collection', 'Draft a new blog post in the CMS', 'Update the SEO title on the pricing page'],
  },
  {
    kind: 'figma-desktop',
    label: 'Figma (desktop app)',
    blurb:
      'The design you have selected in Figma, read by the server Figma’s own desktop app runs on this ' +
      'computer. Figma must be open, with its MCP server turned on in Preferences. Nothing to sign in to.',
    transport: 'http',
    url: 'http://127.0.0.1:3845/mcp',
    fields: [],
    sampleTools: ['get_design_context', 'get_screenshot', 'get_metadata', 'get_variable_defs'],
    category: 'design',
    auth: 'local',
    status: 'available',
    examples: ['Build this selected frame as a React component', 'List the colour and spacing variables this design uses', 'Take a screenshot of the selection and describe it'],
  },
  {
    kind: 'supabase-hosted',
    label: 'Supabase',
    blurb: 'Tables, SQL, migrations and logs for one project. Sign in with Supabase; read-only unless you allow changes.',
    transport: 'http',
    url: 'https://mcp.supabase.com/mcp',
    fields: [
      {
        key: 'projectRef',
        label: 'Project ref',
        placeholder: 'abcdefghijklmnop',
        secret: false,
        required: true,
        help:
          'The twenty-character id in your project URL. Required: without it, one bot reaches every ' +
          'project your account can see.',
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, a bot can only read. On, it can insert, update and run migrations.',
      },
    ],
    sampleTools: ['list_tables', 'execute_sql', 'apply_migration', 'get_logs', 'get_advisors'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    examples: ['List the tables in this project', 'How many rows were added to profiles today?', 'Show me the last hour of API errors'],
  },
  {
    kind: 'airtable-hosted',
    label: 'Airtable',
    blurb: 'Bases, tables and records, through Airtable’s own server. Sign in, or paste a personal access token.',
    transport: 'http',
    url: 'https://mcp.airtable.com/mcp',
    fields: [
      {
        key: 'token',
        label: 'Personal access token (instead of signing in)',
        placeholder: 'pat...',
        secret: true,
        required: false,
        help:
          'Only if you would rather not sign in. Grant it only the bases a bot should reach; when set it ' +
          'is used instead of the sign-in.',
        link: { url: 'https://airtable.com/create/tokens/new', label: 'Create an Airtable token' },
      },
    ],
    sampleTools: ['search_bases', 'list_tables_for_base', 'list_records_for_table', 'search_records', 'create_records_for_table'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    examples: ['List the records in the Leads table added this week', 'Find the row for Acme and summarise it', 'Add these three contacts to the CRM base'],
  },
  {
    kind: 'sentry-hosted',
    label: 'Sentry',
    blurb: 'Issues, events and stack traces from your projects, through Sentry’s own server.',
    transport: 'http',
    url: 'https://mcp.sentry.dev/mcp',
    fields: [],
    sampleTools: ['find_issues', 'get_issue_details', 'search_events', 'find_organizations'],
    category: 'code',
    auth: 'signin',
    status: 'available',
    examples: ['What are the top unresolved issues this week?', 'Explain the stack trace in this issue', 'Which release started this error?'],
  },
  {
    kind: 'cloudflare',
    label: 'Cloudflare',
    blurb: 'Your whole Cloudflare account — Workers, DNS, R2, D1 and the rest — through Cloudflare’s own server.',
    transport: 'http',
    url: 'https://mcp.cloudflare.com/mcp',
    fields: [],
    sampleTools: ['search', 'execute', 'docs'],
    category: 'code',
    auth: 'signin',
    status: 'available',
    examples: ['List my Workers and when each was last deployed', 'Show the DNS records for example.com', 'How do I bind a D1 database to a Worker?'],
  },
  {
    kind: 'stripe-hosted',
    label: 'Stripe',
    blurb: 'Customers, payments, invoices and subscriptions, through Stripe’s own server. Sign in, or paste a restricted key.',
    transport: 'http',
    url: 'https://mcp.stripe.com',
    fields: [
      {
        key: 'token',
        label: 'Restricted API key (instead of signing in)',
        placeholder: 'rk_live_...',
        secret: true,
        required: false,
        help:
          'Only if you would rather not sign in. A restricted key with read permissions is the safest way ' +
          'to let a bot near payments; when set it is used instead of the sign-in.',
        link: { url: 'https://dashboard.stripe.com/apikeys', label: 'Stripe API keys' },
      },
    ],
    sampleTools: ['list_customers', 'list_invoices', 'list_subscriptions', 'retrieve_balance', 'create_payment_link'],
    category: 'sales',
    auth: 'signin',
    status: 'available',
    examples: ['List this month’s unpaid invoices', 'Find the customer with this email and their subscriptions', 'Create a payment link for the Pro plan'],
  },
  {
    kind: 'intercom',
    label: 'Intercom',
    blurb: 'Conversations and contacts in your Intercom workspace, read-only.',
    transport: 'http',
    url: 'https://mcp.intercom.com/mcp',
    fields: [],
    sampleTools: ['search_conversations', 'get_conversation', 'search_contacts', 'get_contact'],
    category: 'sales',
    auth: 'signin',
    status: 'available',
    examples: ['Summarise today’s open conversations', 'Find every conversation with this customer', 'What plan is this contact’s company on?'],
  },
  {
    kind: 'brave-search',
    label: 'Brave Search',
    blurb: 'Search the web, news, images and places, with Brave’s own index.',
    transport: 'stdio',
    package: '@brave/brave-search-mcp-server',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'BSA...',
        secret: true,
        required: true,
        help: 'From the Brave Search API dashboard. The free plan is enough to start.',
        link: { url: 'https://api-dashboard.search.brave.com/app/keys', label: 'Brave Search API keys' },
      },
    ],
    sampleTools: ['brave_web_search', 'brave_news_search', 'brave_local_search', 'brave_image_search'],
    category: 'search',
    auth: 'token',
    status: 'available',
    examples: ['Search the web for this week’s news on our competitors', 'Find three coffee shops near the office', 'What are people saying about the new release?'],
  },
  /*
   * WAITING ON THE VENDOR.
   *
   * Listed so nobody wonders whether they are coming, and refused by
   * `connector.add` with the note below, because each needs something only
   * the vendor (or Brandon, on the vendor's site) can do. Their recipes are
   * written already: the day the note clears, `status` flips and that is the
   * whole change.
   *
   * Gmail, Calendar, Drive and Canva sign in through the lobstack.ai relay
   * (core/oauth.ts). Their Sign in button stays hidden until the relay says
   * it has an app for them -- the same rule every relay provider follows.
   */
  {
    kind: 'gmail',
    label: 'Gmail',
    blurb: 'Search, read, label and draft email, through Google’s own Gmail server.',
    transport: 'http',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    fields: [],
    sampleTools: ['search_threads', 'get_thread', 'create_draft', 'list_labels', 'label_thread'],
    category: 'work',
    auth: 'signin',
    status: 'requested',
    pendingNote:
      'Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, ' +
      'Zapier reaches Gmail.',
    examples: ['Summarise the unread email from this week', 'Draft a reply to Dana’s last message', 'Label everything from our accountant as Finance'],
  },
  {
    kind: 'google-calendar',
    label: 'Google Calendar',
    blurb: 'Your calendars and events, through Google’s own Calendar server.',
    transport: 'http',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    fields: [],
    sampleTools: ['list_events', 'search_events', 'suggest_time', 'create_event', 'update_event'],
    category: 'work',
    auth: 'signin',
    status: 'requested',
    pendingNote:
      'Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, ' +
      'Zapier reaches Google Calendar.',
    examples: ['What’s on my calendar tomorrow?', 'Find a free hour with Sam next week', 'Move Friday’s standup to 10am'],
  },
  {
    kind: 'google-drive',
    label: 'Google Drive',
    blurb: 'Search, read and create files in Drive, through Google’s own Drive server.',
    transport: 'http',
    url: 'https://drivemcp.googleapis.com/mcp/v1',
    fields: [],
    sampleTools: ['search_files', 'read_file_content', 'list_recent_files', 'create_file', 'get_file_metadata'],
    category: 'work',
    auth: 'signin',
    status: 'requested',
    pendingNote:
      'Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, ' +
      'Zapier reaches Google Drive.',
    examples: ['Find the Q3 plan in Drive and summarise it', 'What did I edit this week?', 'Save these notes as a new doc'],
  },
  {
    kind: 'canva',
    label: 'Canva',
    blurb: 'Search, create and export designs in Canva.',
    transport: 'http',
    url: 'https://mcp.canva.com/mcp',
    fields: [],
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'requested',
    pendingNote: 'Canva only lets registered apps sign in to its MCP server. Waiting on Canva to register Lobstack.',
    examples: ['Find my presentation about the launch', 'Make an Instagram post from this announcement', 'Export this design as a PDF'],
  },
  {
    kind: 'figma',
    label: 'Figma',
    blurb: 'Figma’s hosted server: any file you can open, without the desktop app.',
    transport: 'http',
    url: 'https://mcp.figma.com/mcp',
    fields: [],
    sampleTools: ['get_design_context', 'get_screenshot', 'get_metadata', 'get_variable_defs'],
    category: 'design',
    auth: 'signin',
    status: 'requested',
    pendingNote:
      'Figma’s hosted server accepts approved clients only, and refuses Lobstack’s registration today. ' +
      'Figma (desktop app) works now.',
    examples: ['Build this frame as a React component', 'List the variables this file uses', 'Describe the layout of this page'],
  },
  {
    kind: 'vercel',
    label: 'Vercel',
    blurb: 'Projects, deployments and logs on Vercel, through Vercel’s own server.',
    transport: 'http',
    url: 'https://mcp.vercel.com',
    fields: [],
    sampleTools: ['list_projects', 'list_deployments', 'get_deployment', 'get_runtime_logs'],
    category: 'code',
    auth: 'signin',
    status: 'requested',
    pendingNote: 'Vercel connects approved AI clients only. Waiting on Vercel to approve Lobstack.',
    examples: ['Did the last deploy of the site succeed?', 'Show the errors from the last hour', 'List the preview deployments for this branch'],
  },
  {
    kind: 'dropbox',
    label: 'Dropbox',
    blurb: 'Search and read the files in your Dropbox.',
    transport: 'http',
    url: 'https://mcp.dropbox.com/mcp',
    fields: [],
    sampleTools: [],
    category: 'work',
    auth: 'signin',
    status: 'requested',
    pendingNote: 'Dropbox lets pre-registered partners sign in only. Waiting on Dropbox to register Lobstack.',
    examples: ['Find the signed contract for Acme', 'Summarise the PDFs in the Research folder', 'What changed in Shared this week?'],
  },
  {
    /*
     * RETIRED: built into every bot. Web search, page reading and a browser
     * are no longer a connector anybody adds -- see `builtinBrowserSpec` in
     * manager.ts. Kept, as `legacy`, so a row added before still opens and
     * runs; `builtIn` is what lets the app say "Built in now -- you can
     * remove this" on it, and what makes `connector.add` refuse a new one.
     * Signing a bot in to a site moved to the bot's own profile.
     */
    kind: 'browser',
    label: 'Browser',
    blurb:
      'Built into every bot now: bots search, read and browse the web without a connector. ' +
      'To sign a bot in to a website, open its profile and press “Sign in to a website”.',
    legacy: true,
    builtIn: true,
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
          'Separate names keep separate logins. Each bot also gets its own browser under this ' +
          'name, so signing one bot in never signs in another. When a bot meets a login page it ' +
          'stops and tells you how to sign it in.',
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
    category: 'search',
    auth: 'local',
    status: 'available',
    examples: [
      'Check our dashboard and tell me yesterday’s numbers',
      'Download this month’s invoice from the billing page',
      'Read the latest post on our company intranet',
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
    category: 'other',
    auth: 'none',
    status: 'available',
    examples: [
      'Connect a server your team runs',
      'Use a hosted MCP server that is not listed here',
      'Try a server you are building',
    ],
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
    category: 'other',
    auth: 'local',
    status: 'available',
    examples: [
      'Run any published MCP server by its command',
      'Use a server that only runs on this computer',
      'Try a server you are building',
    ],
  },
];

export function catalogEntry(kind: string): ConnectorCatalogEntry | undefined {
  return CONNECTOR_CATALOG.find((c) => c.kind === kind);
}

/**
 * What the library offers: everything but the legacy kinds, which exist only
 * so rows added before their replacement still open.
 */
export function offeredCatalog(): ConnectorCatalogEntry[] {
  return CONNECTOR_CATALOG.filter((c) => !c.legacy);
}
