import type { ConnectorCatalogEntry } from '@harness/core';

/** Stripe's server has a few general tools rather than one per thing (docs.stripe.com/mcp, 2026-12-26). `@stripe/mcp` is a way through to the same server. */
const STRIPE_TOOLS = ['stripe_api_search', 'stripe_api_details', 'stripe_api_read', 'stripe_api_write', 'get_stripe_account_info'];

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
        help: 'The agent can only see files inside this folder.',
      },
    ],
    sampleTools: ['read_file', 'write_file', 'list_directory', 'search_files', 'move_file'],
    category: 'other',
    auth: 'local',
    status: 'available',
    useCases: ['operations', 'engineering', 'legal', 'finance'],
    risk: 'writes',
    tier: 'core',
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
    blurb: 'Issues, pull requests, code search and repository files, through GitHub’s own server.',
    transport: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    fields: [
      {
        key: 'token',
        label: 'Personal access token',
        placeholder: 'github_pat_...',
        secret: true,
        required: true,
        help:
          'Needs the repo scope (add read:org if the agent should see organisation repositories). ' +
          'Encrypted on this computer, never in the workspace database.',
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
          'Off, an agent can read issues, pull requests and code but not open, comment on, push or ' +
          'merge anything. An agent with a repository can still push its own branch without this.',
      },
    ],
    sampleTools: ['search_issues', 'issue_read', 'list_pull_requests', 'get_file_contents', 'search_code'],
    category: 'code',
    auth: 'token',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'core',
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
    useCases: ['engineering', 'operations', 'finance'],
    risk: 'writes',
    tier: 'standard',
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
    category: 'messaging',
    auth: 'token',
    status: 'available',
    useCases: ['operations', 'support', 'engineering', 'sales'],
    risk: 'messages',
    tier: 'core',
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
    category: 'projects',
    auth: 'token',
    status: 'available',
    useCases: ['engineering', 'operations', 'support'],
    risk: 'writes',
    tier: 'core',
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
    useCases: ['operations', 'content', 'sales', 'people'],
    risk: 'writes',
    tier: 'core',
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
        label: 'Agent API key',
        placeholder: 'rk_live_...',
        secret: true,
        required: true,
        help:
          'On Stripe’s API keys page, choose Create secret key, then “Giving an AI agent access to operate your account”. ' +
          'Give it read permissions only. From January 11, 2027, Stripe refuses other keys here.',
        link: { url: 'https://dashboard.stripe.com/apikeys', label: 'Stripe API keys' },
      },
    ],
    sampleTools: STRIPE_TOOLS,
    category: 'payments',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    money: true,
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
          'will run without it: unscoped, one agent reaches every database you own.',
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, an agent can only read. On, it can insert, update and run migrations.',
      },
    ],
    sampleTools: ['list_tables', 'execute_sql', 'get_logs', 'list_projects'],
    category: 'data',
    auth: 'token',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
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
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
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
          'Comma separated ids or paths. Left empty the agent reaches every project the token ' +
          'can, which for a personal token is usually all of them.',
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, an agent can read but not merge, push or create projects (65 tools instead of 118).',
      },
    ],
    sampleTools: ['search_repositories', 'get_merge_request', 'list_issues', 'get_file_contents'],
    category: 'code',
    auth: 'token',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    legacy: true,
    package: '@zereight/mcp-gitlab',
    examples: [
      'List the merge requests waiting on my review',
      'Summarise the failing pipeline on main',
      'Open an issue for this bug',
    ],
  },
  /*
   * GitLab's own server on gitlab.com, signed in to with standard MCP sign-in
   * (probed 2026-10-14: DCR + PKCE, docs/connector-probe.md). GitLab accepts
   * an OAuth token with the `mcp` scope here and refuses classic personal
   * tokens, so this kind asks for exactly that scope and has no token field.
   * A group's owners must allow the MCP server for the top-level group first.
   *
   * It replaces the token kind above, which stays (`legacy`) only so rows
   * added before this still open and run. A self-managed GitLab (18.6+) serves
   * the same server at its own /api/v4/mcp: "Any MCP server (URL)" signs in
   * to it the same way.
   */
  {
    kind: 'gitlab-hosted',
    label: 'GitLab',
    blurb:
      'Issues, merge requests, pipelines and repository files on gitlab.com, through GitLab’s own server. ' +
      'Log in with GitLab; nothing to paste.',
    transport: 'http',
    url: 'https://gitlab.com/api/v4/mcp',
    fields: [],
    sampleTools: ['get_work_item', 'list_merge_requests', 'get_merge_request_diffs', 'list_pipelines', 'get_repository_file'],
    category: 'code',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    scopes: ['mcp'],
    examples: ['Which merge requests are waiting on my review?', 'Why did the last pipeline on main fail?', 'Open an issue for this bug in the web project'],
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
          'Give it a database user with only the roles an agent needs — the connection string is ' +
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
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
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
          'bases an agent should reach. Add the write scopes only if you want one changing records.',
        link: { url: 'https://airtable.com/create/tokens/new', label: 'Create an Airtable token' },
      },
    ],
    sampleTools: ['list_bases', 'list_tables', 'list_records', 'search_records'],
    category: 'data',
    auth: 'token',
    status: 'available',
    useCases: ['sales', 'operations', 'marketing'],
    risk: 'writes',
    tier: 'standard',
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
    blurb: 'Issues, projects and cycles. Log in with Linear; nothing to paste.',
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    fields: [],
    sampleTools: ['list_issues', 'get_issue', 'create_issue', 'update_issue', 'list_projects'],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations', 'support'],
    risk: 'writes',
    tier: 'core',
    examples: ['List my issues due this week', 'File a bug in the Web team from this report', 'Move ENG-123 to In Progress'],
  },
  {
    kind: 'notion-hosted',
    label: 'Notion',
    blurb: 'Search, read and write pages and databases. Log in with Notion and pick what it can see.',
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    fields: [],
    sampleTools: ['notion-search', 'notion-fetch', 'notion-create-pages', 'notion-update-page'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'content', 'sales', 'people'],
    risk: 'writes',
    tier: 'core',
    examples: ['Find the onboarding doc and summarise it', 'Turn these meeting notes into a Notion page', 'Update the status on the roadmap page'],
  },
  {
    kind: 'atlassian',
    label: 'Jira and Confluence',
    blurb: 'Atlassian’s own server: Jira issues and Confluence pages, as you, after you log in.',
    transport: 'http',
    url: 'https://mcp.atlassian.com/v1/mcp',
    fields: [],
    sampleTools: ['searchJiraIssuesUsingJql', 'getJiraIssue', 'createJiraIssue', 'getConfluencePage', 'searchConfluenceUsingCql'],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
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
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations'],
    risk: 'writes',
    tier: 'standard',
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
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations'],
    risk: 'writes',
    tier: 'standard',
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
    category: 'automation',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'sales', 'marketing', 'support'],
    risk: 'messages',
    tier: 'core',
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
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'engineering'],
    risk: 'writes',
    tier: 'standard',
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
    useCases: ['marketing', 'content'],
    risk: 'publishes',
    tier: 'standard',
    examples: ['List the posts in the Blog collection', 'Draft a new blog post in the CMS', 'Update the SEO title on the pricing page'],
  },
  {
    kind: 'figma-desktop',
    label: 'Figma (desktop app)',
    blurb:
      'The design you have selected in Figma, read by the server Figma’s own desktop app runs on this ' +
      'computer. Figma must be open, with its MCP server turned on in Preferences. Nothing to log in to.',
    transport: 'http',
    url: 'http://127.0.0.1:3845/mcp',
    fields: [],
    sampleTools: ['get_design_context', 'get_screenshot', 'get_metadata', 'get_variable_defs'],
    category: 'design',
    auth: 'local',
    status: 'available',
    useCases: ['engineering', 'marketing'],
    risk: 'reads',
    tier: 'core',
    examples: ['Build this selected frame as a React component', 'List the colour and spacing variables this design uses', 'Take a screenshot of the selection and describe it'],
  },
  {
    kind: 'supabase-hosted',
    label: 'Supabase',
    blurb: 'Tables, SQL, migrations and logs for one project. Log in with Supabase; read-only unless you allow changes.',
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
          'The twenty-character id in your project URL. Required: without it, one agent reaches every ' +
          'project your account can see.',
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, an agent can only read. On, it can insert, update and run migrations.',
      },
    ],
    sampleTools: ['list_tables', 'execute_sql', 'apply_migration', 'get_logs', 'get_advisors'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: ['List the tables in this project', 'How many rows were added to profiles today?', 'Show me the last hour of API errors'],
  },
  {
    kind: 'airtable-hosted',
    label: 'Airtable',
    blurb: 'Bases, tables and records, through Airtable’s own server. Log in, or paste a personal access token.',
    transport: 'http',
    url: 'https://mcp.airtable.com/mcp',
    fields: [
      {
        key: 'token',
        label: 'Personal access token (instead of logging in)',
        placeholder: 'pat...',
        secret: true,
        required: false,
        help:
          'Only if you would rather not log in. Grant it only the bases an agent should reach; when set it ' +
          'is used instead of the log-in.',
        link: { url: 'https://airtable.com/create/tokens/new', label: 'Create an Airtable token' },
      },
    ],
    sampleTools: ['search_bases', 'list_tables_for_base', 'list_records_for_table', 'search_records', 'create_records_for_table'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'operations', 'marketing'],
    risk: 'writes',
    tier: 'standard',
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
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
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
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: ['List my Workers and when each was last deployed', 'Show the DNS records for example.com', 'How do I bind a D1 database to a Worker?'],
  },
  {
    kind: 'stripe-hosted',
    label: 'Stripe',
    blurb: 'Customers, payments, invoices and subscriptions, through Stripe’s own server. Log in, or paste an agent key.',
    transport: 'http',
    url: 'https://mcp.stripe.com',
    fields: [
      {
        key: 'token',
        label: 'Agent API key (instead of logging in)',
        placeholder: 'rk_live_...',
        secret: true,
        required: false,
        help:
          'Better than logging in for an agent that runs on its own: Stripe ends a log-in after 14 days. On Stripe’s API keys page, ' +
          'choose Create secret key, then “Giving an AI agent access to operate your account”, with read permissions only. ' +
          'From January 11, 2027, Stripe refuses other keys here.',
        link: { url: 'https://dashboard.stripe.com/apikeys', label: 'Stripe API keys' },
      },
    ],
    sampleTools: STRIPE_TOOLS,
    category: 'payments',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    // Refunds, payment links, invoices: every change asks, every time (prompt.ts).
    money: true,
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
    category: 'crm',
    auth: 'signin',
    status: 'available',
    useCases: ['support'],
    risk: 'messages',
    tier: 'standard',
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
    useCases: ['marketing', 'sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Search the web for this week’s news on our competitors', 'Find three coffee shops near the office', 'What are people saying about the new release?'],
  },
  /*
   * THE SECOND BATCH, 2026-09-29: seven more hosted servers with standard
   * sign-in, each registered and taken to its vendor's login page by the probe
   * (docs/connector-probe.md, "the second batch").
   *
   * PayPal and Coinbase can move money, so they are `money`: every call that
   * is not read-only asks a person, even on a bot set to "Never ask", and a
   * scheduled run is refused one. Coinbase also asks for READ scopes only
   * (`scopes`), where its server lists trading and transfers too; a sign-in
   * that comes back with more is refused (mcpAuth.ts, `scopeProblem`).
   */
  {
    kind: 'aws',
    label: 'AWS',
    blurb:
      'Your AWS account through AWS’s own server: run AWS CLI commands, read the AWS docs, check what is available ' +
      'where. It acts with your own IAM permissions, and your IAM role needs the AWSMCPSignInOAuthAccessPolicy.',
    transport: 'http',
    url: 'https://aws-mcp.us-east-1.api.aws/mcp',
    fields: [],
    sampleTools: ['aws___run_script', 'aws___search_documentation', 'aws___read_documentation', 'aws___list_regions', 'aws___get_regional_availability'],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'specialist',
    examples: ['List my S3 buckets and how big each one is', 'Which EC2 instances are running in us-east-1?', 'How do I give a Lambda read access to one bucket?'],
  },
  {
    kind: 'calcom',
    label: 'Cal.com',
    blurb: 'Bookings, event types and availability in Cal.com, through Cal.com’s own server.',
    transport: 'http',
    url: 'https://mcp.cal.com/mcp',
    fields: [],
    sampleTools: ['get_bookings', 'get_availability', 'create_booking', 'reschedule_booking', 'get_event_types'],
    category: 'calendar',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'people'],
    risk: 'writes',
    tier: 'standard',
    examples: ['What meetings are booked for tomorrow?', 'When am I free on Thursday afternoon?', 'Reschedule my 3pm with Sam to Friday'],
  },
  {
    kind: 'perplexity',
    label: 'Perplexity',
    blurb:
      'Web search and cited answers from Perplexity’s API. Log in and pick your API organisation, or paste an API ' +
      'key. Usage is billed to your Perplexity API account.',
    transport: 'http',
    url: 'https://api.perplexity.ai/mcp',
    fields: [
      {
        key: 'token',
        label: 'API key (instead of logging in)',
        placeholder: 'pplx-...',
        secret: true,
        required: false,
        help:
          'Only if you would rather not log in: a key from your Perplexity API settings. When set it is used ' +
          'instead of the log-in, and calls are billed to it.',
      },
    ],
    sampleTools: ['perplexity_search', 'perplexity_ask', 'perplexity_research', 'perplexity_reason'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Research what changed in EU AI rules this year, with sources', 'Find three recent reviews of this product', 'What are people saying about our launch?'],
  },
  {
    kind: 'higgsfield',
    label: 'Higgsfield',
    blurb: 'Generate images, video and audio with Higgsfield’s models, through its own server. Needs a paid Higgsfield plan.',
    transport: 'http',
    url: 'https://mcp.higgsfield.ai/mcp',
    fields: [],
    sampleTools: ['generate_image', 'generate_video', 'generate_audio', 'upscale_image', 'show_generations'],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: ['Make a product shot of this bottle on a marble counter', 'Turn this photo into a five-second video', 'Upscale the last image you made'],
  },
  {
    kind: 'heygen',
    label: 'HeyGen',
    blurb: 'Avatar videos, voices and video translation in HeyGen, through its own server. Uses your plan’s credits.',
    transport: 'http',
    url: 'https://mcp.heygen.com/mcp/v1/',
    fields: [],
    sampleTools: ['create_video', 'list_videos', 'generate_from_template', 'create_video_translation', 'list_voices'],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: ['Make a 30-second avatar video from this script', 'Translate our launch video into Spanish', 'List the videos I made this week'],
  },
  {
    kind: 'paypal',
    label: 'PayPal',
    blurb:
      'Invoices, orders, refunds, disputes and transactions in your PayPal account, through PayPal’s own server. ' +
      'Anything that moves money asks you every time, and never runs on a schedule.',
    transport: 'http',
    url: 'https://mcp.paypal.com/mcp',
    fields: [],
    sampleTools: ['list_invoices', 'list_transactions', 'list_disputes', 'create_invoice', 'create_refund'],
    category: 'payments',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    money: true,
    examples: ['Which invoices are still unpaid?', 'List last week’s transactions over $500', 'Draft an invoice to Acme for $1,200'],
  },
  {
    kind: 'coinbase',
    label: 'Coinbase',
    blurb:
      'Your Coinbase balances, portfolios, prices and order history, read-only. Lobstack asks Coinbase for read access ' +
      'only, so an agent cannot trade, send or move anything.',
    transport: 'http',
    url: 'https://agents.coinbase.com/mcp',
    fields: [],
    sampleTools: ['coinbase_portfolios_list', 'coinbase_products_ticker', 'coinbase_orders_list', 'coinbase_orders_fills'],
    category: 'trading',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    /*
     * The READ scopes from Coinbase's own list (the server's metadata and its
     * agent guide), plus offline_access so the sign-in can be renewed instead
     * of lapsing within the hour. Never `mcp:orders:create`,
     * `mcp:orders:delete`, `mcp:trades:create`, `mcp:transfers:create` or
     * `mcp:portfolios:update`: catalog.test.ts refuses any scope not ending in
     * `:read` but offline_access.
     */
    scopes: ['mcp:accounts:read', 'mcp:portfolios:read', 'mcp:products:read', 'mcp:orders:read', 'mcp:trades:read', 'offline_access'],
    // Read scopes already stop trading; this is the second lock, in case a tool ever needs none (x402 payments).
    money: true,
    examples: ['What is my portfolio worth right now?', 'What did I buy and sell last month?', 'What is the BTC-USD price and spread?'],
  },
  /*
   * ON THIS COMPUTER: Microsoft's own Azure server, signed in with the
   * person's `az login` (or `azd auth login`). No token passes through the
   * app: the server reads the Azure CLI's sign-in itself. `--read-only`
   * unless changes are allowed -- checked by running it: the server starts
   * and lists its tools without a sign-in, and has no read-only annotations,
   * so every call asks a person anyway.
   */
  {
    kind: 'azure',
    label: 'Azure',
    blurb:
      'Your Azure subscriptions through Microsoft’s own Azure MCP server, running on this computer with your ' +
      'az login. Read-only unless you allow changes. Needs the Azure CLI, logged in.',
    transport: 'stdio',
    package: '@azure/mcp',
    fields: [
      {
        key: 'subscription',
        label: 'Subscription',
        placeholder: '00000000-0000-0000-0000-000000000000',
        secret: false,
        required: false,
        help: 'A subscription id or name. Left empty, the Azure CLI’s default subscription is used.',
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, the server offers read operations only (--read-only). On, it can create, change and delete resources.',
      },
    ],
    sampleTools: ['storage', 'monitor', 'keyvault', 'cosmos', 'compute'],
    category: 'cloud',
    auth: 'local',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'specialist',
    examples: ['List my storage accounts and their regions', 'Show the errors in this app’s logs from the last hour', 'Which of my VMs are running right now?'],
  },
  /*
   * 1Password's own Environments MCP server (2026-10-22), run by the
   * 1Password desktop app on this computer as `1password-mcp` over stdio.
   * Nothing to sign in to or paste here: each connection is approved in
   * 1Password's own prompt, and stays approved until 1Password locks.
   *
   * WHY THIS SERVER AND NOT A PASSWORD READER. 1Password says plainly that it
   * will not expose raw credentials or secrets over MCP, and that secrets
   * should not pass through a model (1password.com/blog/where-mcp-fits-and-
   * where-it-doesnt). This server agrees by construction: "the server cannot
   * return secret values stored in 1Password to the client, even if an agent
   * requests them" -- it sees Environment and variable NAMES only. Community
   * servers that hand a vault's passwords to the model are exactly what that
   * rule is about, and are not offered here.
   *
   * Read-only by default: `tools` narrows it to the four that only read.
   * "Allow changes" adds creating and renaming Environments, adding variables
   * and creating a mounted .env file, each of which still asks a person.
   *
   * LEGACY since 2026-10-30: it needs the desktop app installed, unlocked and
   * set up for MCP. `1password-vault` below replaces it and needs nothing
   * installed. Rows added before still open and run.
   */
  {
    kind: '1password',
    label: '1Password Environments (desktop app)',
    blurb:
      '1Password Environments, through 1Password’s own server in its desktop app: list Environments and their ' +
      'variable names, and add new ones. It never hands a secret value to an agent.',
    transport: 'stdio',
    fields: [
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help:
          'Off, an agent can list Environments, variable names and mounted .env files. On, it can also create and ' +
          'rename Environments, add variables and mount an .env file. Each change still asks you first.',
      },
    ],
    sampleTools: ['list_environments', 'list_variables', 'list_local_env_files', 'create_environment', 'append_variables'],
    category: 'code',
    auth: 'local',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    legacy: true,
    examples: [
      'Which variables does the Production environment have?',
      'List my 1Password Environments',
      'Which .env files are mounted from 1Password here?',
    ],
  },
  /*
   * 1Password through a SERVICE ACCOUNT (2026-10-30). Nothing to install: the
   * person makes a service account at 1password.com, grants it the vaults an
   * agent may see, and pastes its token. A small server inside the app
   * (builtin/onepassword.ts) talks to 1Password through 1Password's official
   * JavaScript SDK.
   *
   * It keeps 1Password's rule that secrets do not pass through a model: the
   * tools return titles, categories, tags, websites, field labels and op://
   * references -- never a field's value, never notes. Creating a login
   * generates the password inside the server and hands back only its
   * reference. Read-only unless "Allow changes"; nothing deletes or shares.
   */
  {
    kind: '1password-vault',
    label: '1Password',
    blurb:
      'See what is in the 1Password vaults you choose, and save new logins with a generated password. ' +
      'Agents get names and op:// references, never a secret. Nothing to install.',
    transport: 'stdio',
    fields: [
      {
        key: 'token',
        label: 'Service account token',
        placeholder: 'ops_...',
        secret: true,
        required: true,
        help:
          'In 1Password, open Developer › Service Accounts, create one, and give it read access to only the vaults an ' +
          'agent should see (add write access to save new logins). Paste the token it shows once. Encrypted on this ' +
          'computer, never in the workspace database.',
        link: { url: 'https://developer.1password.com/docs/service-accounts/get-started/', label: 'Creating a service account' },
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help:
          'Off, an agent can list vaults and items and see which fields an item has. On, it can also save a new ' +
          'login with a password 1Password generates, which it never sees. Each save asks you first.',
      },
    ],
    sampleTools: ['onepassword_list_vaults', 'onepassword_list_items', 'onepassword_describe_item', 'onepassword_create_login'],
    category: 'code',
    auth: 'token',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Which logins in the Engineering vault have not changed this year?',
      'What fields does the Stripe API item have, and what are their op:// references?',
      'Create a login for the new staging database in the Infra vault',
    ],
  },
  /*
   * WATCH-ONLY WALLETS, BUILT IN.
   *
   * The person types public addresses; a small server inside the app reads
   * balances and history for them over public JSON-RPC, with no key of any
   * kind (builtin/wallet.ts). There is no field for a seed phrase or a private
   * key and there never will be -- catalog.test.ts fails if one appears -- and
   * every tool is read-only. Nothing signs, so nothing can move.
   */
  {
    kind: 'metamask',
    label: 'MetaMask',
    blurb:
      'Watch your MetaMask addresses: ETH, POL, USDC and USDT balances on Ethereum, Base, Arbitrum, Optimism and ' +
      'Polygon. Read-only. Lobstack never asks for your seed phrase and never signs a transaction.',
    transport: 'stdio',
    fields: [
      {
        key: 'addresses',
        label: 'Addresses',
        placeholder: '0x…, 0x…',
        secret: false,
        required: true,
        help:
          'Public addresses only, separated by commas: copy them from MetaMask. Never paste your secret recovery ' +
          'phrase or a private key anywhere, here included.',
      },
    ],
    sampleTools: ['get_balances', 'list_addresses'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['What is in my wallet across all chains?', 'How much USDC do I hold on Base?', 'Did my ETH balance change since yesterday?'],
  },
  {
    kind: 'coinbase-wallet',
    label: 'Coinbase Wallet',
    blurb:
      'Watch your Coinbase Wallet addresses: ETH, POL, USDC and USDT balances on Ethereum, Base, Arbitrum, Optimism ' +
      'and Polygon. Read-only. Lobstack never asks for your recovery phrase and never signs a transaction.',
    transport: 'stdio',
    fields: [
      {
        key: 'addresses',
        label: 'Addresses',
        placeholder: '0x…, 0x…',
        secret: false,
        required: true,
        help:
          'Public addresses only, separated by commas: copy them from Coinbase Wallet. Never paste your recovery ' +
          'phrase or a private key anywhere, here included.',
      },
    ],
    sampleTools: ['get_balances', 'list_addresses'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['What is in my wallet across all chains?', 'How much USDC do I have on Base?', 'Which chain holds most of my ETH?'],
  },
  {
    kind: 'phantom',
    label: 'Phantom',
    blurb:
      'Watch your Phantom Solana addresses: SOL and token balances, and recent transactions. Read-only. Lobstack ' +
      'never asks for your recovery phrase and never signs a transaction.',
    transport: 'stdio',
    fields: [
      {
        key: 'addresses',
        label: 'Solana addresses',
        placeholder: '7xKX…, 9WzD…',
        secret: false,
        required: true,
        help:
          'Public addresses only, separated by commas: copy them from Phantom. Never paste your recovery phrase or ' +
          'a private key anywhere, here included.',
      },
    ],
    sampleTools: ['get_balances', 'get_recent_transactions', 'list_addresses'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['How much SOL and USDC do I hold?', 'Show my last five transactions', 'Which tokens are in my Phantom wallet?'],
  },
  /*
   * TELEGRAM AND DISCORD, BY BOT TOKEN, BUILT IN.
   *
   * Neither publishes an MCP server, so a small one inside the app does four
   * things each: who the bot is or where it is, read recent messages, list
   * chats or channels, and send a message -- the one write, which asks a
   * person first (builtin/messaging.ts). The bot acts as itself, only where it
   * was added. Signing in as a person is not offered: Telegram's would act in
   * every chat you are in, and automating a Discord user account breaks
   * Discord's rules.
   */
  {
    kind: 'telegram',
    label: 'Telegram',
    blurb:
      'A Telegram bot of yours: read the messages people send it and post as it. It sees only chats it is in, ' +
      'and sending asks you first.',
    transport: 'stdio',
    fields: [
      {
        key: 'botToken',
        label: 'Bot token',
        placeholder: '123456789:AA...',
        secret: true,
        required: true,
        help:
          'Message @BotFather on Telegram, send /newbot, and paste the token it gives you. The bot must not have a ' +
          'webhook set. Add it to a group to let it read there.',
        link: { url: 'https://core.telegram.org/bots/tutorial#obtain-your-bot-token', label: 'Getting a bot token' },
      },
    ],
    sampleTools: ['get_recent_messages', 'list_chats', 'send_message', 'get_me'],
    category: 'messaging',
    auth: 'token',
    status: 'available',
    useCases: ['content', 'support', 'operations'],
    risk: 'messages',
    tier: 'standard',
    examples: ['Summarise what people sent the bot today', 'Post the release notes to our announcements channel', 'Which chats has the bot heard from?'],
  },
  {
    kind: 'discord',
    label: 'Discord',
    blurb:
      'A Discord bot of yours: read channels in the servers it is in and post as it. Mentions never ping anyone, ' +
      'and sending asks you first.',
    transport: 'stdio',
    fields: [
      {
        key: 'botToken',
        label: 'Bot token',
        placeholder: 'MTA...',
        secret: true,
        required: true,
        help:
          'In the Developer Portal: New Application, then Bot, then Reset Token. Turn on the Message Content intent ' +
          'so the bot can read messages, and invite it to your server with the OAuth2 URL generator.',
        link: { url: 'https://discord.com/developers/applications', label: 'Discord Developer Portal' },
      },
    ],
    sampleTools: ['list_servers', 'list_channels', 'read_messages', 'send_message'],
    category: 'messaging',
    auth: 'token',
    status: 'available',
    useCases: ['content', 'support'],
    risk: 'messages',
    tier: 'standard',
    examples: ['Summarise #support from the last day', 'Post the changelog in #announcements', 'Which channels can the bot see?'],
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
    category: 'calendar',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales', 'support', 'operations'],
    risk: 'messages',
    tier: 'core',
    blocker: 'lobstack-app',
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
    category: 'calendar',
    auth: 'signin',
    status: 'requested',
    useCases: ['operations', 'sales', 'people'],
    risk: 'writes',
    tier: 'core',
    blocker: 'lobstack-app',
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
    useCases: ['operations', 'legal', 'finance'],
    risk: 'writes',
    tier: 'core',
    blocker: 'lobstack-app',
    pendingNote:
      'Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, ' +
      'Zapier reaches Google Drive.',
    examples: ['Find the Q3 plan in Drive and summarise it', 'What did I edit this week?', 'Save these notes as a new doc'],
  },
  /*
   * Canva's own MCP server (generally available 2026-10-27: any app may use
   * it, no approval). Sign-in goes through the lobstack.ai relay, which holds
   * Lobstack's Canva app secret; access tokens last four hours and are renewed
   * through the relay's refresh route.
   */
  {
    kind: 'canva',
    label: 'Canva',
    blurb: 'Search, create, edit and export designs in Canva, with your brand kit. Log in with Canva.',
    transport: 'http',
    url: 'https://api.canva.com/connect/v1/mcp',
    fields: [],
    sampleTools: ['search-designs', 'generate-design', 'edit-design', 'export-design', 'list-brand-kits'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'writes',
    tier: 'standard',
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
    useCases: ['engineering', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'vendor',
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
    category: 'cloud',
    auth: 'signin',
    status: 'requested',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'vendor',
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
    useCases: ['operations', 'legal'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Dropbox lets pre-registered partners log in only. Waiting on Dropbox to register Lobstack.',
    examples: ['Find the signed contract for Acme', 'Summarise the PDFs in the Research folder', 'What changed in Shared this week?'],
  },
  /*
   * Calendly registers only an https redirect, so its sign-in comes back
   * through lobstack.ai's hand-back page, which passes it on to this app's
   * loopback route (`redirect: 'https'`; mcpAuth.ts, "THE HTTPS HAND-BACK").
   * Probed with that redirect: registration accepted, and the authorize URL
   * reaches Calendly's login page (docs/connector-probe.md).
   */
  {
    kind: 'calendly',
    label: 'Calendly',
    blurb: 'Your Calendly scheduling links, event types and booked meetings, through Calendly’s own server.',
    transport: 'http',
    url: 'https://mcp.calendly.com',
    fields: [],
    sampleTools: [],
    category: 'calendar',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'writes',
    tier: 'standard',
    redirect: 'https',
    examples: ['What meetings are booked through Calendly this week?', 'Send me my 30-minute booking link', 'Who cancelled a meeting today?'],
  },
  /*
   * The second batch's waiting list. Each note is the one thing outstanding;
   * none of them is a guess (docs/connector-probe.md has what each server said).
   */
  {
    kind: 'zoom',
    label: 'Zoom',
    blurb: 'Meetings, recordings and summaries in Zoom, through Zoom’s own server.',
    transport: 'http',
    url: 'https://mcp.zoom.us/mcp/zoom/streamable',
    fields: [],
    sampleTools: [],
    category: 'calendar',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales', 'people'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote: 'Zoom lets only registered apps log in. Waiting on Lobstack’s app to be published on the Zoom Marketplace.',
    examples: ['What meetings do I have tomorrow?', 'Summarise the recording of today’s standup', 'Schedule a call with Dana on Friday at 2pm'],
  },
  {
    kind: 'x',
    label: 'X',
    blurb: 'Read and post on X, through X’s own server, with an X developer app of your own.',
    transport: 'http',
    url: 'https://api.x.com/mcp',
    fields: [],
    sampleTools: [],
    category: 'social',
    auth: 'signin',
    status: 'requested',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'X signs in only with an X developer app, and every API call is billed to that app. Waiting on support for ' +
      'bringing your own X app, so the calls are billed to you.',
    examples: ['What are people saying about us on X today?', 'Draft a post announcing the new release', 'Summarise the replies to my last post'],
  },
  {
    kind: 'meta-ads',
    label: 'Meta Ads',
    blurb: 'Campaigns, ad sets and results for your Facebook and Instagram ads, through Meta’s own server.',
    transport: 'http',
    url: 'https://mcp.facebook.com/ads',
    fields: [],
    sampleTools: [],
    category: 'marketing',
    auth: 'signin',
    status: 'requested',
    useCases: ['marketing'],
    risk: 'money',
    tier: 'specialist',
    blocker: 'vendor',
    money: true,
    pendingNote: 'Meta lets only approved apps log in to its Ads server, and refuses Lobstack’s today. Waiting on Meta’s approval.',
    examples: ['How did last week’s campaigns perform?', 'Which ad has the lowest cost per click?', 'Pause the ad set that is over budget'],
  },
  {
    kind: 'facebook-pages',
    label: 'Facebook Pages',
    blurb: 'Posts, comments and messages on the Facebook Pages you manage.',
    transport: 'http',
    fields: [],
    sampleTools: [],
    category: 'social',
    auth: 'signin',
    status: 'requested',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'Meta has no server for Pages, so this needs Lobstack’s own Meta app to pass App Review and Business ' +
      'Verification. Waiting on Meta’s approval.',
    examples: ['Summarise this week’s comments on our Page', 'Draft a post for the product launch', 'Which posts got the most engagement?'],
  },
  {
    kind: 'instagram',
    label: 'Instagram',
    blurb: 'Your Instagram business or creator account: posts, insights and publishing, through Meta’s own server.',
    transport: 'http',
    url: 'https://mcp.facebook.com/instagram',
    fields: [],
    sampleTools: [],
    category: 'social',
    auth: 'signin',
    status: 'requested',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Meta lets only approved apps log in to its Instagram server, and refuses Lobstack’s today. Waiting on Meta’s approval.',
    examples: ['Which of my posts did best this month?', 'Draft a caption for this photo', 'How many followers did I gain this week?'],
  },
  {
    kind: 'whatsapp',
    label: 'WhatsApp Business',
    blurb: 'Set up WhatsApp Business: phone numbers, message templates and webhooks, through Meta’s own server.',
    transport: 'http',
    url: 'https://mcp.facebook.com/whatsapp_business_tools',
    fields: [],
    sampleTools: [],
    category: 'messaging',
    auth: 'signin',
    status: 'requested',
    useCases: ['support', 'sales'],
    risk: 'messages',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Meta lets only approved apps log in to its WhatsApp Business server, and refuses Lobstack’s today. Waiting on Meta’s approval.',
    examples: ['Which of my message templates were approved?', 'Draft a template for order updates', 'Is our webhook set up correctly?'],
  },
  {
    kind: 'ebay',
    label: 'eBay',
    blurb: 'Your eBay listings, orders and messages as a seller.',
    transport: 'http',
    fields: [],
    sampleTools: [],
    category: 'payments',
    auth: 'signin',
    status: 'requested',
    useCases: ['finance', 'sales'],
    risk: 'writes',
    tier: 'specialist',
    blocker: 'lobstack-app',
    pendingNote: 'eBay signs in only through a registered eBay developer app. Waiting on Lobstack’s eBay app to be set up.',
    examples: ['Which of my listings sold this week?', 'Which orders still need shipping?', 'Summarise buyer messages from today'],
  },
  {
    kind: 'shopify',
    label: 'Shopify',
    blurb: 'Products, orders, customers and inventory in your Shopify store, through Shopify’s own server.',
    transport: 'http',
    url: 'https://setup.shopify.com/mcp',
    fields: [],
    sampleTools: [],
    category: 'payments',
    auth: 'signin',
    status: 'requested',
    useCases: ['finance', 'sales', 'operations'],
    risk: 'writes',
    tier: 'specialist',
    blocker: 'lobstack-app',
    pendingNote: 'Shopify lets only registered apps log in to its store server. Waiting on Shopify to approve Lobstack’s app.',
    examples: ['What sold best this week?', 'Which products are low on stock?', 'Find the order for this customer’s email'],
  },
  {
    kind: 'pen-dev',
    label: 'pen.dev',
    blurb: 'Read and edit the open design in the pen.dev app on this computer, through the server pen.dev runs.',
    transport: 'stdio',
    fields: [],
    sampleTools: [],
    category: 'design',
    auth: 'local',
    status: 'requested',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'specialist',
    blocker: 'vendor',
    pendingNote:
      'pen.dev runs its MCP server from inside its app, and the command to start it is not published for every ' +
      'platform yet. Until it is, add it with “Custom tool (command on this computer)”, using the command in pen.dev’s Settings → MCP.',
    examples: ['Describe the frames in my open design', 'Build this screen as a React component', 'Change the button colour to our brand blue'],
  },
  /*
   * THE THIRD BATCH, 2026-10-07: leads, scraping, search, CRM, banking,
   * payments, trading and onchain data. Every hosted one was registered and
   * followed to its vendor's login page by the probe (docs/connector-probe.md,
   * "the third batch"); every package was started here and its tools listed.
   * Tool names below are the ones a server listed, or the vendor's own
   * directory listing, unless a comment says otherwise.
   */
  {
    kind: 'apollo',
    label: 'Apollo.io',
    blurb:
      'Search Apollo’s people and companies, enrich contacts and save them to Apollo, through Apollo’s own server. ' +
      'Lobstack asks for search, enrichment and contact access only: no sending email, no buying domains or ' +
      'mailboxes. Enrichment uses your Apollo credits.',
    transport: 'http',
    url: 'https://mcp.apollo.io/mcp',
    fields: [],
    sampleTools: ['apollo_search_people', 'apollo_search_organizations', 'apollo_enrich_person', 'apollo_enrich_organization', 'apollo_create_contacts'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'standard',
    /*
     * Apollo's server lists 73 scopes, among them sending email now
     * (`emailer_messages_send_now`), buying mailboxes and domains
     * (`email_account_purchase_create`, `domain_purchase_create`) and phone
     * calls. These are the search, enrichment and contact ones. The probe
     * watched Apollo pass exactly this list to its consent page, and a sign-in
     * granted anything more is refused (mcpAuth.ts, `scopeProblem`) -- which is
     * why this is not `money`: the scopes that spend are never held.
     */
    scopes: [
      'read_user_profile',
      'mixed_people_api_search',
      'mixed_companies_search',
      'organizations_search',
      'people_match',
      'people_bulk_match',
      'organizations_enrich',
      'organizations_bulk_enrich',
      'organizations_job_posting',
      'contacts_search',
      'contact_read',
      'contact_write',
      'contact_update',
      'api_usage_stats_read',
      'credit_usage_stats_read',
    ],
    examples: ['Find heads of marketing at Series B fintechs in New York', 'Enrich these emails with job titles and companies', 'Save these five people as contacts in Apollo'],
  },
  {
    kind: 'clay',
    label: 'Clay',
    blurb:
      'Find companies and people and enrich them with Clay’s data providers, through Clay’s own server (clay.com). ' +
      'Every lookup spends your Clay workspace’s credits, at the same rate as inside Clay.',
    transport: 'http',
    url: 'https://api.clay.com/v3/mcp',
    fields: [],
    sampleTools: ['find-and-enrich-company', 'find-and-enrich-contacts-at-company', 'find-and-enrich-list-of-contacts', 'add-contact-data-points', 'get-credits-available'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'writes',
    tier: 'standard',
    examples: ['Find the CEO and CFO of these ten companies, with work emails', 'Enrich Acme with headcount, funding and tech stack', 'How many Clay credits do I have left?'],
  },
  {
    kind: 'scrapio',
    label: 'Scrap.io',
    blurb:
      'Search and export businesses from Google Maps in any country, through Scrap.io’s own server. Counting is ' +
      'free; exports spend your Scrap.io credits.',
    transport: 'http',
    url: 'https://scrap.io/mcp',
    fields: [],
    // Scrap.io publishes no tool list, and its server lists none without a sign-in.
    sampleTools: [],
    category: 'leads',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'specialist',
    blocker: 'unseen',
    pendingNote:
      'Scrap.io’s server accepts Lobstack’s log-in, but its tools are not published and have not been seen with ' +
      'a real account yet. Listed until a log-in shows what it offers.',
    examples: ['How many estate agents in Lyon have an email address?', 'Export Bordeaux restaurants rated above 4 with an email', 'Find businesses within 10 km of Nantes with a mobile number'],
  },
  {
    kind: 'hunter',
    label: 'Hunter',
    blurb:
      'Find and verify professional email addresses, and enrich people and companies, through Hunter’s own server. ' +
      'Log in, or paste an API key. Searches and verifications use your Hunter plan’s credits.',
    transport: 'http',
    url: 'https://mcp.hunter.io/mcp',
    fields: [
      {
        key: 'token',
        label: 'API key (instead of logging in)',
        placeholder: 'Your Hunter API key',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set it is used instead of the log-in. Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://hunter.io/api-keys', label: 'Hunter API keys' },
      },
    ],
    /*
     * Hunter does not publish the hosted server's tool list, and it lists none
     * without a key. These are the tools of Hunter's own earlier local server
     * (github.com/hunter-io/hunter-mcp, now deprecated in favour of this one),
     * the closest names verified.
     *
     * Sign-in since 2026-10-14: the server advertises standard MCP sign-in,
     * registered Lobstack and led to Hunter's own sign-in page in the probe
     * (docs/connector-probe.md). A key pasted before then still works, and is
     * used instead of the sign-in whenever it is set.
     */
    sampleTools: ['domain_search', 'email_finder', 'email_verifier', 'enrich_company'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Find the email address of Jane Doe at acme.com', 'Is sam@example.com a real, deliverable address?', 'Which people does Hunter know at stripe.com?'],
  },
  /*
   * ClimbX, an assistant for growing an X account: drafts in your own voice,
   * outlier posts to learn from, a posting calendar. Its own hosted server,
   * signed in to with standard MCP sign-in (probed 2026-10-14: DCR + PKCE,
   * consent at climbx.so/oauth/consent; climbx.so/developers/docs#mcp).
   *
   * Scopes: read and write, because drafting and scheduling are the point,
   * and `offline_access`, because ClimbX's access tokens last an hour and only
   * an offline grant can be renewed (for up to 30 days). Publishing to X is a
   * write like any other here: it stops at the approval card.
   */
  {
    kind: 'climbx',
    label: 'ClimbX',
    blurb:
      'Grow an X account: drafts in your own voice, outlier posts to learn from, scheduling and analytics, through ' +
      'ClimbX’s own server. Log in with ClimbX, or paste an API key.',
    transport: 'http',
    url: 'https://climbx.so/mcp',
    fields: [
      {
        key: 'token',
        label: 'API key (instead of logging in)',
        placeholder: 'climbx_sk_...',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set it is used instead of the log-in. Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://climbx.so/account/settings/api', label: 'ClimbX API keys' },
      },
    ],
    sampleTools: ['get_ready_posts', 'schedule_post', 'get_analytics', 'get_following_outliers', 'suggest_reply'],
    category: 'social',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    scopes: ['climbx:read', 'climbx:write', 'offline_access'],
    examples: ['What did my posts do this week?', 'Draft three posts in my voice about the launch', 'Schedule the best draft for tomorrow at 9am'],
  },
  {
    kind: 'lusha',
    label: 'Lusha',
    blurb:
      'Search and enrich B2B contacts and companies in Lusha, through Lusha’s own server. Revealing a contact uses ' +
      'your Lusha credits.',
    transport: 'http',
    // The root, not /mcp: /mcp is a 404 there.
    url: 'https://mcp.lusha.com',
    fields: [],
    sampleTools: ['contacts_search', 'companies_search', 'prospecting_contact_search', 'prospecting_contact_enrich', 'prospecting_company_enrich'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Find VPs of sales at SaaS companies in Chicago', 'Get the work email and phone for this person', 'Enrich these three companies with size and industry'],
  },
  {
    kind: 'zoominfo',
    // Hidden 2026-12-30: ZoomInfo's terms don't let us show its logo, and the Store shows no app without one.
    legacy: true,
    label: 'ZoomInfo',
    blurb:
      'Search and enrich contacts and companies with ZoomInfo’s data and intent signals, through ZoomInfo’s own ' +
      'server. Needs a ZoomInfo licence; usage counts against your plan.',
    transport: 'http',
    url: 'https://mcp.zoominfo.com/mcp',
    fields: [],
    sampleTools: ['search_contacts', 'enrich_contact', 'search_companies', 'enrich_company', 'account_research'],
    category: 'leads',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'specialist',
    blocker: 'vendor',
    pendingNote: 'ZoomInfo lets only approved vendors register, and refuses Lobstack today. Waiting on ZoomInfo’s approval.',
    examples: ['Find IT directors at hospitals in Illinois', 'Which accounts are showing intent for CRM software?', 'Enrich this contact with phone and title'],
  },
  {
    kind: 'apify',
    label: 'Apify',
    blurb:
      'Run any of Apify’s thousands of ready-made scrapers and read their results, through Apify’s own server. ' +
      'Log in, or paste an API token. Runs are billed to your Apify account.',
    transport: 'http',
    url: 'https://mcp.apify.com',
    fields: [
      {
        key: 'token',
        label: 'API token (instead of logging in)',
        placeholder: 'apify_api_...',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set it is used instead of the log-in, and runs are billed to it.',
        link: { url: 'https://console.apify.com/account/integrations', label: 'Apify API tokens' },
      },
    ],
    sampleTools: ['search-actors', 'fetch-actor-details', 'call-actor', 'get-actor-run', 'get-dataset-items'],
    category: 'scraping',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: ['Scrape the reviews for this Google Maps place', 'Find an Apify scraper for Instagram profiles', 'Get the results of my last Apify run'],
  },
  {
    kind: 'firecrawl',
    label: 'Firecrawl',
    blurb: 'Scrape pages into clean text and search the web, through Firecrawl’s own server. Usage is billed to your Firecrawl account.',
    transport: 'http',
    // The sign-in address. Its keyless sibling, /v2/mcp, is rate-limited and has no account behind it.
    url: 'https://mcp.firecrawl.dev/v2/mcp-oauth',
    fields: [],
    // Listed by the keyless endpoint, the same server; a signed-in session may offer more.
    sampleTools: ['firecrawl_scrape', 'firecrawl_search', 'firecrawl_parse'],
    category: 'scraping',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Scrape this pricing page into a table', 'Search the web for reviews of our product', 'Turn this PDF link into clean text'],
  },
  {
    kind: 'exa',
    label: 'Exa',
    blurb: 'Web search and page fetching from Exa’s search engine, through Exa’s own server. Usage is billed to your Exa account.',
    transport: 'http',
    // `?login` is Exa's signed-in address; without it the server answers keyless, with a low rate limit.
    url: 'https://mcp.exa.ai/mcp?login',
    fields: [],
    sampleTools: ['web_search_exa', 'web_fetch_exa'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Find recent papers on retrieval for coding agents', 'Find companies building AI for dental clinics', 'Fetch this article and summarise it'],
  },
  {
    kind: 'tavily',
    label: 'Tavily',
    blurb:
      'Web search, page extraction and site crawling built for agents, through Tavily’s own server. Usage is billed ' +
      'to your Tavily API credits.',
    transport: 'http',
    url: 'https://mcp.tavily.com/mcp/',
    fields: [],
    sampleTools: ['tavily_search', 'tavily_extract', 'tavily_crawl', 'tavily_map'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales'],
    risk: 'reads',
    tier: 'standard',
    examples: ['Search for this week’s news on our competitors', 'Extract the text of these three pages', 'Map every page under docs.example.com'],
  },
  {
    kind: 'attio',
    label: 'Attio',
    blurb: 'Records, notes, tasks and lists in your Attio CRM, through Attio’s own server.',
    transport: 'http',
    url: 'https://mcp.attio.com/mcp',
    fields: [],
    sampleTools: ['get-records-by-ids', 'list-attribute-definitions', 'create-record', 'create-note', 'create-task'],
    category: 'crm',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'writes',
    tier: 'standard',
    examples: ['What’s the latest note on the Acme deal?', 'Add a follow-up task for Dana next Tuesday', 'Log a note on this company from my call'],
  },
  {
    kind: 'hubspot',
    label: 'HubSpot',
    blurb: 'Contacts, companies, deals and tickets in your HubSpot CRM, through HubSpot’s own server.',
    transport: 'http',
    url: 'https://mcp.hubspot.com',
    fields: [],
    sampleTools: ['get_crm_objects', 'get_properties', 'get_organization_details', 'get_campaign_attribution_reports'],
    category: 'crm',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales', 'marketing', 'support'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'HubSpot’s server has no open registration: it signs in only through a HubSpot app with a client secret. ' +
      'Waiting on Lobstack’s HubSpot app.',
    examples: ['Which deals are closing this month?', 'Find the contact record for dana@acme.com', 'Summarise the open tickets for Acme'],
  },
  {
    kind: 'robinhood',
    label: 'Robinhood',
    blurb: 'Your Robinhood portfolio, quotes and orders for stocks, options and crypto, through Robinhood’s own server.',
    transport: 'http',
    url: 'https://agent.robinhood.com/mcp/trading',
    fields: [],
    sampleTools: ['get_portfolio', 'get_equity_positions', 'get_equity_quotes', 'get_crypto_quotes', 'get_equity_orders'],
    category: 'trading',
    auth: 'signin',
    status: 'requested',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    blocker: 'scope',
    /*
     * Registration and the authorize page work (the probe). What is missing is
     * a read-only grant: the server lists one scope, `internal`, and the same
     * sign-in that reads a portfolio can call `place_equity_order`.
     */
    pendingNote:
      'Robinhood’s server has one all-or-nothing permission and no read-only one, so any log-in would let an agent ' +
      'place trades. It also works only for US customers, through a separate Robinhood Agentic account opened ' +
      'first. Listed until Robinhood offers read-only access.',
    money: true,
    examples: ['What is my portfolio worth today?', 'What is the bid and ask on BTC right now?', 'Which of my orders filled this week?'],
  },
  {
    kind: 'mercury',
    label: 'Mercury',
    blurb:
      'Your Mercury bank accounts, transactions, recipients and statements, through Mercury’s own server. ' +
      'Read-only: Lobstack asks Mercury for read access only, so an agent cannot send money or change anything.',
    transport: 'http',
    url: 'https://mcp.mercury.com/mcp',
    fields: [],
    sampleTools: ['load_account', 'load_transaction', 'load_recipient', 'load_account_statement', 'load_accounts_card'],
    category: 'banking',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    /*
     * Mercury's server also lists `transfers:request`, `transactions:request`,
     * `transactions:update` and the category scopes. Never those: read, plus
     * offline_access so the sign-in renews. `money` is the second lock, as
     * with Coinbase.
     */
    scopes: ['read', 'offline_access'],
    money: true,
    examples: ['What is our balance across all accounts?', 'List card spend over $1,000 this month', 'Who did we pay most last quarter?'],
  },
  {
    kind: 'ramp',
    label: 'Ramp',
    blurb:
      'Spend, cards, bills, reimbursements and vendors in Ramp, through Ramp’s own server. Lobstack asks Ramp for ' +
      'read access only, so an agent cannot move funds, issue cards or approve anything.',
    transport: 'http',
    url: 'https://mcp.ramp.com/mcp',
    fields: [],
    sampleTools: ['execute_query', 'load_spend_export', 'load_cards', 'load_limits', 'load_purchase_orders'],
    category: 'banking',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    /*
     * Every `:read` scope Ramp lists, and nothing else: not `funds:write`,
     * `bank_accounts:write`, `cards:write`, `x402:write` or any other write,
     * and not `cards:read_agentic`, which reads agent card details. Ramp lists
     * no offline_access. `money` is the second lock.
     */
    scopes: [
      'bills:read',
      'cards:read',
      'departments:read',
      'entities:read',
      'limits:read',
      'locations:read',
      'memos:read',
      'purchase_orders:read',
      'reimbursements:read',
      'spend_programs:read',
      'transactions:read',
      'users:read',
      'vendors:read',
      'treasury:read',
      'accounting:read',
      'ai_spend:read',
      'tasks:read',
      'business:read',
      'trips:read',
      'statements:read',
      'workflows:read',
      'unified_requests:read',
      'sourcing:read',
      'merchants:read',
      'spend_requests:read',
      'reporting:read',
      'agent_wallet_policy:read',
      'audit_logs:read',
      'bank_accounts:read',
      'agent_account_numbers:read',
    ],
    money: true,
    examples: ['How much did we spend on software last month?', 'Which bills are due this week?', 'Who has the highest card limit?'],
  },
  {
    kind: 'square',
    label: 'Square',
    blurb:
      'Payments, orders, customers, catalog and invoices in your Square account, through Square’s own server. ' +
      'Anything that is not a read, refunds and charges included, asks you every time, and never runs on a schedule.',
    transport: 'http',
    url: 'https://mcp.squareup.com/mcp',
    fields: [],
    sampleTools: ['get_service_info', 'get_type_info', 'make_api_request'],
    category: 'payments',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    money: true,
    examples: ['What were yesterday’s sales by location?', 'Find the customer who ordered this morning', 'Which catalog items are out of stock?'],
  },
  {
    kind: 'adyen',
    label: 'Adyen',
    blurb:
      'Payments, payment links, terminals and webhooks in your Adyen account, through Adyen’s own server on this ' +
      'computer. Read-only unless you allow changes; with changes on, refunds and payment links ask you every time.',
    transport: 'stdio',
    package: '@adyen/mcp',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'AQE...',
        secret: true,
        required: true,
        help:
          'The key of a web service user made for this, with only the roles the tools need. Stored in your credential ' +
          'store, never in the workspace database.',
        link: { url: 'https://ca-test.adyen.com', label: 'Adyen Customer Area (test)' },
      },
      {
        key: 'live',
        label: 'Live account',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, it reaches your test account. On, your live one, which also needs the live URL prefix below.',
      },
      {
        key: 'livePrefix',
        label: 'Live URL prefix',
        placeholder: '1797a841fbb37ca7-AdyenDemo',
        secret: false,
        required: false,
        help: 'Only for a live account: the prefix of your live endpoints, from the Customer Area.',
        link: { url: 'https://docs.adyen.com/development-resources/live-endpoints/', label: 'Adyen live endpoints' },
      },
      {
        key: 'writes',
        label: 'Allow changes',
        input: 'toggle',
        secret: false,
        required: false,
        help:
          'Off, the server offers its read-only tools only. On, it can also create payment links, refund and cancel ' +
          'payments, and change terminals.',
      },
    ],
    sampleTools: ['list_merchant_accounts', 'get_payment_link', 'get_payment_session', 'list_terminals', 'list_all_merchant_webhooks'],
    category: 'payments',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    money: true,
    examples: ['Which merchant accounts does our company have?', 'Has the payment link I sent Acme been paid?', 'List the terminals in the Amsterdam store'],
  },
  /*
   * THE x402 BAZAAR is open: no sign-in, no key, nothing to fill in. It finds
   * APIs that charge per call over x402; calling one needs a signed payment
   * (`_meta.x402/payment`) that no bot here can make, so its proxy tool is
   * left out of the spec rather than offered to fail (manager.ts).
   */
  {
    kind: 'x402-bazaar',
    label: 'x402 Bazaar',
    blurb:
      'Find pay-per-call APIs that accept x402 payments, in Coinbase’s x402 Bazaar. Open, with nothing to log in ' +
      'to. An agent can search and check endpoints but cannot pay for or call one: that takes a payment it cannot make.',
    transport: 'http',
    url: 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/mcp',
    fields: [],
    sampleTools: ['search_resources', 'validate_endpoint'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance', 'engineering'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['Find x402 APIs for weather data under a cent a call', 'Is my endpoint set up correctly for the Bazaar?', 'Which paid APIs offer token prices on Base?'],
  },
  /*
   * ONCHAIN DATA AND COINBASE'S DEVELOPER PLATFORM, ON THIS COMPUTER. Each is
   * the vendor's own npm package, started here and its tools listed with a
   * made-up key. None of them annotates a tool read-only, so every call asks
   * a person under the default policy anyway.
   */
  {
    kind: 'coinbase-cdp',
    label: 'Coinbase Developer Platform',
    blurb:
      'Your Coinbase Developer Platform project through Coinbase’s own CDP command line: server wallet balances, ' +
      'onchain data queries, transfers and payments. It gets no wallet secret, so it cannot sign transactions; ' +
      'anything that is not a read asks you every time.',
    transport: 'stdio',
    package: '@coinbase/cdp-cli',
    fields: [
      {
        key: 'keyId',
        label: 'API key ID',
        placeholder: 'organizations/.../apiKeys/...',
        secret: true,
        required: true,
        help: 'From the CDP Portal’s API keys page. Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://portal.cdp.coinbase.com/projects/api-keys', label: 'CDP API keys' },
      },
      {
        key: 'keySecret',
        label: 'API key secret',
        placeholder: '-----BEGIN EC PRIVATE KEY----- or base64',
        secret: true,
        required: true,
        help: 'Shown once, when the key is made. Not the wallet secret: Lobstack never asks for that.',
      },
    ],
    sampleTools: ['cdp_accounts_list', 'cdp_accounts_balances', 'cdp_evm_token_balances_get', 'cdp_data_query_run', 'cdp_transfers_list'],
    category: 'crypto',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    /*
     * With only the API key it cannot sign (no CDP_WALLET_SECRET), but the
     * API key alone can still create transfers, payment-session captures and
     * refunds. So: `money`.
     */
    money: true,
    examples: ['What do my CDP server wallets hold on Base?', 'Query today’s USDC transfers to this address', 'List this month’s transfers and their status'],
  },
  {
    kind: 'alchemy',
    label: 'Alchemy',
    blurb:
      'Token prices, balances, NFTs and transaction history on Ethereum, Base, Solana and 100+ chains, from ' +
      'Alchemy’s APIs. Read-only here: it has no wallet, so it cannot send or swap. Calls use your Alchemy plan.',
    transport: 'stdio',
    package: '@alchemy/mcp-server',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'Your Alchemy API key',
        secret: true,
        required: true,
        help: 'From an app in your Alchemy dashboard. Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://dashboard.alchemy.com', label: 'Alchemy dashboard' },
      },
    ],
    sampleTools: ['fetchTokenPriceBySymbol', 'fetchTokensOwnedByMultichainAddresses', 'fetchAddressTransactionHistory', 'getNFTsForOwner', 'simulateAssetChanges'],
    category: 'crypto',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'specialist',
    legacy: true,
    examples: ['What is ETH trading at, and how did it move this week?', 'What tokens does this address hold on Base?', 'Show the last ten transfers from this wallet'],
  },
  /*
   * Alchemy's own hosted server (probed 2026-10-14: DCR + PKCE, sign-in at
   * login.alchemy.com). No key to paste, and every Alchemy API behind one
   * sign-in, after `select_app` picks which of your apps' keys to use.
   *
   * `money` because its smart-wallet tools can submit calls that were already
   * signed (`walletSendPreparedCalls`) and request swap quotes. Nothing here
   * gives an agent a key to sign with, and every such call still stops at the
   * approval card, marked as one that can move money.
   *
   * It replaces the key kind above, which stays (`legacy`) only so rows added
   * before this still open and run.
   */
  {
    kind: 'alchemy-hosted',
    label: 'Alchemy',
    blurb:
      'Prices, balances, NFTs, transfers, traces and simulations on Ethereum, Base, Solana and 100+ chains, through ' +
      'Alchemy’s own server. Log in with Alchemy; calls use your Alchemy plan.',
    transport: 'http',
    url: 'https://mcp.alchemy.com/mcp',
    fields: [],
    sampleTools: ['select_app', 'getTokenBalances', 'getAssetTransfers', 'getTokenPricesBySymbol', 'simulateAssetChanges'],
    category: 'crypto',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    money: true,
    examples: ['What tokens does this address hold on Base?', 'Show the last ten transfers from this wallet', 'Simulate this transaction and tell me what it changes'],
  },
  {
    kind: 'moralis',
    label: 'Moralis',
    blurb:
      'Wallet net worth, token balances, prices, swaps and DeFi positions across EVM chains and Solana, from ' +
      'Moralis’s APIs. Read-only. Calls use your Moralis plan.',
    transport: 'stdio',
    package: '@moralisweb3/api-mcp-server',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'Your Moralis API key',
        secret: true,
        required: true,
        help: 'Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://admin.moralis.com/api-keys', label: 'Moralis API keys' },
      },
    ],
    sampleTools: ['evm_getwalletnetworth', 'evm_getwallettokenbalancesprice', 'evm_getwallethistory', 'evm_getdefipositionssummary', 'solana_getportfolio'],
    category: 'crypto',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['What is this wallet worth across all chains?', 'Which DeFi positions does this address hold?', 'Is PEPE trending up or down this week?'],
  },
  {
    kind: 'helius',
    label: 'Helius',
    blurb:
      'Solana wallets, tokens, NFTs, transactions and webhooks, from Helius’s APIs. Lobstack runs it with no wallet, ' +
      'so it cannot sign, send, stake or buy a plan. Calls use your Helius plan’s credits.',
    transport: 'stdio',
    package: 'helius-mcp',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'Your Helius API key',
        secret: true,
        required: true,
        help: 'Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://dashboard.helius.dev', label: 'Helius dashboard' },
      },
      {
        key: 'devnet',
        label: 'Devnet',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, it reads Solana mainnet. On, devnet.',
      },
    ],
    sampleTools: ['heliusWallet', 'heliusAsset', 'heliusTransaction', 'heliusChain', 'heliusKnowledge'],
    category: 'crypto',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    /*
     * Its `heliusWrite` tool transfers and stakes, and `signup` can pay for a
     * plan from a keypair it generates. Run with HELIUS_MCP_SHARED_CREDENTIAL
     * (manager.ts) it holds no keypair and refuses all of that; `money` is the
     * second lock.
     */
    money: true,
    examples: ['What tokens and NFTs does this Solana wallet hold?', 'Explain what happened in this transaction', 'Show this wallet’s last ten transfers'],
  },
  /*
   * 2026-10-21, the fifth batch: content distribution, growth, and the site's
   * departments that had no connector (docs/connector-probe.md). Each one
   * registered a client and reached its vendor's own login or consent page --
   * Ahrefs and WordPress behind a human check, beehiiv behind a Cloudflare block
   * of the probe's network, as PayPal and Coinbase were -- so each still needs
   * one sign-in by a person before anyone calls it proven.
   */
  {
    kind: 'typefully',
    label: 'Typefully',
    blurb:
      'Write, schedule and publish posts to X, LinkedIn, Threads, Bluesky and Mastodon, through ' +
      'Typefully’s own server.',
    transport: 'http',
    url: 'https://mcp.typefully.com/mcp',
    fields: [],
    sampleTools: ['create_draft', 'update_draft', 'list_drafts', 'create_media_upload', 'create_comment'],
    category: 'social',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'core',
    examples: [
      'Draft this launch as an X thread and a LinkedIn post',
      'Schedule tomorrow’s LinkedIn post for 9am',
      'What did I post on Threads this week?',
    ],
  },
  {
    kind: 'buffer',
    label: 'Buffer',
    blurb:
      'Your Buffer channels, queue and ideas: draft, schedule and publish posts across the networks ' +
      'Buffer is connected to.',
    transport: 'http',
    url: 'https://mcp.buffer.com/mcp',
    fields: [],
    // Buffer publishes no tool list; these name what its own help page says the server does.
    sampleTools: ['list_channels', 'create_post', 'list_posts', 'list_ideas'],
    category: 'social',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'List my Buffer channels',
      'Queue this post on LinkedIn and Instagram for Friday',
      'What is scheduled for next week?',
    ],
  },
  {
    kind: 'beehiiv',
    label: 'beehiiv',
    blurb: 'Your newsletter: draft posts, read subscriber and open-rate stats, manage segments and automations.',
    transport: 'http',
    url: 'https://mcp.beehiiv.com/mcp',
    fields: [],
    sampleTools: ['list_posts', 'create_post', 'get_post_stats', 'list_subscriptions', 'add_segment_to_newsletter_list'],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'Draft this week’s issue from our release notes',
      'How did last week’s issue do on opens?',
      'How many subscribers joined this month?',
    ],
  },
  {
    kind: 'resend',
    label: 'Resend',
    blurb: 'Send email from your own domain, and manage contacts, segments and broadcasts in Resend.',
    transport: 'http',
    url: 'https://mcp.resend.com/mcp',
    fields: [],
    sampleTools: ['send-email', 'create-broadcast', 'list-contacts', 'create-contact', 'get-email-metrics'],
    category: 'calendar',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales', 'support'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Send the launch email to the beta segment',
      'Add these three people as contacts',
      'How many of yesterday’s emails bounced?',
    ],
  },
  {
    kind: 'customer-io',
    label: 'Customer.io',
    blurb: 'Segments, campaigns and lifecycle messages in Customer.io, and how they performed.',
    transport: 'http',
    url: 'https://mcp.customer.io/mcp',
    fields: [],
    sampleTools: ['cio_schema', 'cio_read_api', 'cio_write_api'],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing'],
    risk: 'messages',
    tier: 'specialist',
    examples: [
      'How did the onboarding campaign convert last month?',
      'Which segment are trial users who never logged in?',
      'Draft a win-back message for that segment',
    ],
  },
  {
    kind: 'ahrefs',
    label: 'Ahrefs',
    blurb: 'Backlinks, keywords, rankings and how often AI answers cite you, from Ahrefs.',
    transport: 'http',
    url: 'https://api.ahrefs.com/mcp/mcp',
    fields: [],
    sampleTools: ['batch-analysis', 'brand-radar-ai-responses', 'brand-radar-cited-pages', 'brand-radar-mentions-overview'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Which pages lost backlinks this month?',
      'How often do AI answers cite our site?',
      'Which keywords does a competitor rank for that we miss?',
    ],
  },
  {
    kind: 'semrush',
    label: 'Semrush',
    blurb: 'Keyword research, competitors, traffic and backlink analysis, from Semrush.',
    transport: 'http',
    url: 'https://mcp.semrush.com/v1/mcp',
    fields: [],
    sampleTools: ['keyword_research', 'domain_overview', 'competitors_research', 'backlinks_research', 'organic_research'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'What are the top keywords for “AI agent desktop app”?',
      'Who are our closest organic competitors?',
      'How much traffic did our domain get last month?',
    ],
  },
  {
    kind: 'posthog',
    label: 'PostHog',
    blurb: 'Product analytics: run queries, read insights, funnels and feature flags in PostHog.',
    transport: 'http',
    url: 'https://mcp.posthog.com/mcp',
    fields: [],
    sampleTools: ['query-run', 'insights-get-all', 'insight-get', 'insight-create-from-query', 'feature-flag-get-all'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'engineering', 'content'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'How many signups came from LinkedIn this week?',
      'Show the signup funnel for the last 30 days',
      'Which feature flags are on in production?',
    ],
  },
  {
    kind: 'mixpanel',
    label: 'Mixpanel',
    blurb: 'Events, properties and reports in your Mixpanel projects.',
    transport: 'http',
    url: 'https://mcp.mixpanel.com/mcp',
    fields: [],
    sampleTools: ['Get-Projects', 'Get-Events', 'Get-Event-Details', 'Get-Property-Names'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'engineering'],
    risk: 'writes',
    tier: 'specialist',
    examples: [
      'How many people completed onboarding yesterday?',
      'Which events fire on the pricing page?',
      'Did activation drop after last week’s release?',
    ],
  },
  {
    kind: 'datadog',
    label: 'Datadog',
    blurb: 'Logs, metrics, monitors and events from Datadog, to find what broke and when.',
    transport: 'http',
    url: 'https://mcp.datadoghq.com/api/unstable/mcp-server/mcp',
    fields: [],
    sampleTools: ['search_datadog_logs', 'get_datadog_metric', 'search_datadog_monitors', 'search_datadog_events'],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Which monitors are alerting right now?',
      'Show error logs from the API in the last hour',
      'When did p95 latency start climbing?',
    ],
  },
  {
    kind: 'fireflies',
    label: 'Fireflies',
    blurb: 'Your meeting transcripts and summaries from Fireflies.',
    transport: 'http',
    url: 'https://api.fireflies.ai/mcp',
    fields: [],
    sampleTools: ['get_transcripts', 'get_transcript', 'get_user'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'operations', 'people'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'What did Acme ask for on yesterday’s call?',
      'List this week’s calls that mention pricing',
      'Pull the action items from the board meeting',
    ],
  },
  {
    kind: 'greenhouse',
    label: 'Greenhouse',
    blurb: 'Candidates, applications, jobs, interviews and scorecards in Greenhouse.',
    transport: 'http',
    url: 'https://mcp.greenhouse.io/mcp',
    fields: [],
    sampleTools: ['add_candidate_note', 'get_candidate', 'list_applications', 'list_jobs', 'get_scorecards'],
    category: 'people',
    auth: 'signin',
    status: 'available',
    useCases: ['people'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Who is waiting on feedback for the engineer role?',
      'Summarise this candidate’s scorecards',
      'Add a note to Priya’s application',
    ],
  },
  {
    kind: 'contentful',
    label: 'Contentful',
    blurb: 'Entries, assets and content types in your Contentful space.',
    transport: 'http',
    url: 'https://mcp.contentful.com/mcp',
    fields: [],
    sampleTools: ['create_entry', 'get_entry', 'search_entries', 'publish_entry', 'archive_entry'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'specialist',
    examples: [
      'Draft a blog entry from this post',
      'Which entries are still unpublished?',
      'Publish the pricing update once I approve it',
    ],
  },
  {
    kind: 'wordpress',
    label: 'WordPress.com',
    blurb: 'Your WordPress.com sites: posts, pages, comments and stats.',
    transport: 'http',
    url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1',
    fields: [],
    sampleTools: ['user-sites', 'posts-list', 'post-create', 'site-stats', 'comments-list'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'Draft a post from these release notes',
      'Which posts got the most views last month?',
      'List comments waiting for moderation',
    ],
  },
  {
    kind: 'gong',
    label: 'Gong',
    blurb: 'Call recordings, transcripts and deal activity from Gong.',
    transport: 'http',
    url: 'https://mcp.gong.io/mcp',
    fields: [],
    sampleTools: ['list_calls', 'get_call_transcript', 'search_calls'],
    category: 'crm',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'Gong will not issue a client without a client secret, which a desktop app cannot keep. ' +
      'Waiting on Lobstack’s Gong app, logged in through lobstack.ai.',
    examples: [
      'What objections came up on this week’s calls?',
      'Summarise the last call with Acme',
      'Which deals had no call in two weeks?',
    ],
  },
  {
    kind: 'salesloft',
    label: 'Salesloft',
    blurb: 'Cadences, people, calls and deal activity from Salesloft.',
    transport: 'http',
    url: 'https://mcp.salesloft.com/mcp',
    fields: [],
    sampleTools: ['person_by_id', 'conversation_by_id', 'opportunity_by_id', 'current_user'],
    category: 'crm',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'specialist',
    blocker: 'vendor',
    pendingNote:
      'Salesloft accepts log-in redirects only on domains it has allowed, and lobstack.ai is not one yet. ' +
      'Waiting on Salesloft to allow it.',
    examples: [
      'Which cadences have the best reply rate?',
      'Summarise my last conversation with Dana',
      'What is open on the Acme opportunity?',
    ],
  },
  {
    kind: 'quickbooks',
    label: 'QuickBooks',
    blurb: 'Profit and loss, cash flow, invoices and transactions in QuickBooks Online.',
    transport: 'http',
    url: 'https://mcp.quickbooks.intuit.com/mcp',
    fields: [],
    sampleTools: ['profit-loss-quickbooks-account', 'cash-flow-quickbooks-account', 'company-info'],
    category: 'banking',
    auth: 'signin',
    status: 'requested',
    useCases: ['finance'],
    risk: 'money',
    money: true,
    tier: 'standard',
    blocker: 'vendor',
    pendingNote:
      'Intuit registers only partners it has configured, and has no configuration for Lobstack yet. ' +
      'Waiting on Intuit to add Lobstack as a partner.',
    examples: [
      'What was our profit last quarter?',
      'Which invoices are more than 30 days overdue?',
      'How does this month’s cash flow compare to last?',
    ],
  },
  /*
   * THE TEAM BATCH, 2026-10-22: CRM, support and project management.
   *
   * Each checked against the vendor's own docs and probed with
   * `scripts/probe-mcp-servers.mjs --register` (docs/connector-probe.md).
   *
   * - ClickUp: developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server
   *   (`https://mcp.clickup.com/mcp`, "We only support OAuth"; any client with
   *   OAuth 2.1 + PKCE). Registered as the app does and reached ClickUp's
   *   authorize page, so standard sign-in. Its docs name the tools by title
   *   only (developer.clickup.com/docs/mcp-tools); the real names come from
   *   the handshake, so none are guessed here. Calls count against ClickUp's
   *   per-plan daily MCP limit (100 a day on Free Forever).
   * - Asana: developers.asana.com/docs/integrating-with-asanas-mcp-server
   *   (`https://mcp.asana.com/v2/mcp`; V1 at /sse shut down 2026-08-05). No
   *   dynamic registration -- "clients must still pre-register to get a client
   *   id and client secret" -- so it waits on Lobstack's own Asana MCP app,
   *   signed in through the relay, as HubSpot and Gong do. Tool names from
   *   developers.asana.com/docs/mcp-tools-reference.
   * - Salesforce: the Salesforce DX MCP Server, Salesforce's own
   *   (`@salesforce/mcp`, github.com/salesforcecli/mcp, npm 0.30.15), on this
   *   computer with the person's Salesforce CLI login, the way Azure uses `az
   *   login`. Run with the `data` toolset only, which is `run_soql_query` plus
   *   the two core tools: read-only, because SOQL cannot change a record.
   *   Watched starting and answering tools/list with no org signed in.
   *   Salesforce's hosted servers (api.salesforce.com/platform/mcp/v1/...,
   *   developer.salesforce.com/docs/platform/hosted-mcp-servers) need an
   *   External Client App created in each customer's own org and its consumer
   *   key typed into the client; registration is refused ("invalid client
   *   credentials"), and the app has no "your own OAuth client" path yet.
   * - Zendesk: no server of its own yet. Zendesk ships an MCP *client* (action
   *   flows calling other servers, support.zendesk.com/hc/en-us/articles/10497779528730)
   *   and has announced, not published, a server for assistants. The
   *   Marketplace "MCP Server" is Swifteq's, a third party that holds the
   *   Zendesk grant itself, so it is not offered as Zendesk's.
   */
  {
    kind: 'salesforce',
    label: 'Salesforce',
    blurb: 'Accounts, contacts, opportunities and cases in Salesforce, through Salesforce’s own hosted server.',
    transport: 'http',
    fields: [],
    sampleTools: [],
    category: 'crm',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales', 'support'],
    risk: 'reads',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'Salesforce’s hosted server signs in only through an app each company sets up in its own Salesforce org. ' +
      'Waiting on Lobstack to let you use your own Salesforce app.',
    examples: [
      'Which opportunities are set to close this month?',
      'List the open cases for Acme, newest first',
      'How many leads came in from the website last week?',
    ],
  },
  {
    kind: 'zendesk',
    label: 'Zendesk',
    blurb: 'Tickets, users and help center articles in Zendesk, through Zendesk’s own server.',
    transport: 'http',
    fields: [],
    sampleTools: [],
    category: 'crm',
    auth: 'signin',
    status: 'requested',
    useCases: ['support'],
    risk: 'messages',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote:
      'Zendesk has announced its own MCP server for assistants but has not published it yet. Waiting on Zendesk.',
    examples: [
      'Summarise the urgent tickets opened today',
      'Find every ticket from this customer this month',
      'Draft a reply to ticket #4821 from our refund article',
    ],
  },
  {
    kind: 'asana',
    label: 'Asana',
    blurb: 'Tasks, projects, portfolios and status updates in Asana, through Asana’s own server.',
    transport: 'http',
    url: 'https://mcp.asana.com/v2/mcp',
    fields: [],
    sampleTools: ['get_my_tasks', 'search_tasks', 'get_task', 'create_task', 'add_comment'],
    category: 'projects',
    auth: 'signin',
    status: 'requested',
    useCases: ['operations', 'marketing', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'lobstack-app',
    pendingNote:
      'Asana’s server has no open registration: it signs in only through an Asana MCP app with a client secret. ' +
      'Waiting on Lobstack’s Asana app.',
    examples: [
      'What’s due for me in Asana this week?',
      'Add “Review launch copy” to the Website project for Friday',
      'Post a status update on the Q4 roadmap project',
    ],
  },
  {
    kind: 'clickup',
    label: 'ClickUp',
    blurb:
      'Tasks, lists, docs, comments and time tracking in ClickUp, through ClickUp’s own server. Calls count ' +
      'against your plan’s daily MCP limit.',
    transport: 'http',
    url: 'https://mcp.clickup.com/mcp',
    fields: [],
    // ClickUp's docs list the tools by title only; the handshake gives the names.
    sampleTools: [],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'engineering', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What’s assigned to me in ClickUp that’s due this week?',
      'Create a task in the Content list to draft the launch post',
      'Log two hours on the onboarding task',
    ],
  },
  /*
   * THE STORE BATCH, 2026-12-30: thirty apps people ask for, each through its
   * company's own hosted server (docs/connector-probe.md, store batch).
   *
   * Every one with a log-in answered an unauthenticated `initialize` with 401
   * and advertises open registration. NOTHING HAS BEEN REGISTERED YET: a server
   * that advertises it can still refuse us (Dropbox and Figma do). Run
   * `scripts/probe-mcp-servers.mjs --register` on these before a release; any
   * that refuses goes to `status: 'requested'` with a blocker and a note.
   *
   * Tool names are the vendor's own, from its docs; where the docs describe
   * tools without naming them, none are guessed. Coda and Hugging Face take a
   * pasted token, because neither registers an app that holds no secret.
   */
  // support.atlassian.com/trello/docs/connect-trello-to-ai-assistants-with-trello-mcp
  {
    kind: 'trello',
    label: 'Trello',
    blurb: 'Boards, lists, cards, checklists and comments in Trello. Log in with your Trello account.',
    transport: 'http',
    url: 'https://mcp.trello.com/v1',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'marketing', 'content'],
    risk: 'writes',
    tier: 'core',
    examples: [
      'What’s due on my Trello boards this week?',
      'Add a card to Ideas for the spring sale',
      'Move the logo card to Done and leave a comment',
    ],
  },
  // basecamp.com/mcp. The person picks read-only or full access as they log in.
  {
    kind: 'basecamp',
    label: 'Basecamp',
    blurb:
      'Projects, to-dos, messages, schedules and files in Basecamp. You choose read-only or full access when you log in.',
    transport: 'http',
    url: 'https://mcp.basecamp.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What’s overdue on the Website project?',
      'Add a to-do for Sam to send the invoice Friday',
      'Catch me up on the message board since Monday',
    ],
  },
  // help.ticktick.com/articles/7438129581631995904. Takes a bearer token as well as a log-in.
  {
    kind: 'ticktick',
    label: 'TickTick',
    blurb: 'Your tasks, lists, habits and calendar in TickTick. Log in, or paste an API token.',
    transport: 'http',
    url: 'https://mcp.ticktick.com',
    fields: [
      {
        key: 'token',
        label: 'API token (instead of logging in)',
        secret: true,
        required: false,
        help: 'In TickTick on the web, click your picture, then Settings, Account & Security, API Token.',
      },
    ],
    sampleTools: ['search_task', 'create_task', 'update_task', 'complete_task', 'list_projects'],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What do I have to do today?',
      'Remind me to call the bank tomorrow at 3pm',
      'Tick off everything on my shopping list',
    ],
  },
  // dev.evernote.com/mcp (in beta), /mcp/tools and /mcp/faq ("Free (Basic) accounts aren’t included").
  {
    kind: 'evernote',
    label: 'Evernote',
    blurb:
      'Find, read and write your notes, notebooks and tasks in Evernote. Needs a paid Evernote plan.',
    transport: 'http',
    url: 'https://mcp.evernote.com/mcp',
    fields: [],
    sampleTools: ['semantic_search', 'search_notes', 'get_note', 'create_note', 'create_task'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'content'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Find my notes from the kitchen remodel',
      'Save this as a note in my Recipes notebook',
      'What did I write about the Chicago trip?',
    ],
  },
  // help.coda.io/hc/en-us/articles/44722661982989 (in beta) and coda.io/resources/mcp/tools-and-endpoints.
  // A pasted token, not a log-in: its registration lists client_secret_post only, and the app registers with "none".
  {
    kind: 'coda',
    label: 'Coda',
    blurb:
      'Read and edit your Coda docs, pages and tables. Free plans get a small number of requests each week.',
    transport: 'http',
    url: 'https://coda.io/apis/mcp',
    fields: [
      {
        key: 'token',
        label: 'API token',
        secret: true,
        required: true,
        help: 'Set the restriction type to MCP, then pick read only or read and write. Encrypted on this computer.',
        link: { url: 'https://coda.io/account?openDialog=CREATE_API_TOKEN&scopeType=mcp#apiSettings', label: 'Create a token in Coda' },
      },
    ],
    sampleTools: ['search', 'page_read', 'page_create', 'table_rows_read', 'table_rows_manage'],
    category: 'work',
    auth: 'token',
    status: 'available',
    useCases: ['operations', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Summarise our team handbook',
      'Add this week’s numbers to the Metrics table',
      'Start a page with notes from today’s planning call',
    ],
  },
  // docs.granola.ai/help-center/sharing/integrations/mcp
  {
    kind: 'granola',
    label: 'Granola',
    blurb: 'Your meeting notes in Granola. The free plan covers the last 30 days; transcripts need a paid plan.',
    transport: 'http',
    url: 'https://mcp.granola.ai/mcp',
    fields: [],
    sampleTools: ['search_meetings', 'get_meetings', 'search_transcripts', 'get_meeting_transcript', 'list_meeting_folders'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'operations', 'people'],
    risk: 'writes',
    tier: 'core',
    examples: [
      'What did I promise in yesterday’s meetings?',
      'Find every call where Acme talked about price',
      'Write a follow-up from my 2pm meeting',
    ],
  },
  // developers.fathom.ai/mcp-docs and /mcp-docs/tools. Every documented tool reads.
  {
    kind: 'fathom',
    label: 'Fathom',
    blurb: 'Your recorded meetings in Fathom: summaries, action items and transcripts. It can only read.',
    transport: 'http',
    url: 'https://api.fathom.ai/mcp',
    fields: [],
    sampleTools: ['list_meetings', 'get_meeting_summary', 'get_meeting_transcript', 'find_person', 'scan_meeting_summaries'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'operations', 'people'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Summarise my meetings from this week',
      'What did the customer say about our price?',
      'Get me ready for my call with Shreya',
    ],
  },
  // support.read.ai/hc/en-us/articles/49381158409491
  // 2026-12-30: it registers us, then sends the person to http://api.read.ai/oauth/login, where nothing answers (docs/connector-probe.md).
  {
    kind: 'read-ai',
    label: 'Read AI',
    blurb: 'Your meeting reports, notes and folders in Read AI.',
    transport: 'http',
    url: 'https://api.read.ai/mcp',
    fields: [],
    sampleTools: ['list_meetings', 'get_meeting_by_id', 'search_meeting_agent', 'list_folders', 'share_meeting_report'],
    category: 'work',
    auth: 'signin',
    status: 'requested',
    useCases: ['sales', 'operations', 'people'],
    risk: 'messages',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Read AI’s own log-in page doesn’t open for apps today. Waiting on Read AI to fix it.',
    examples: [
      'What were the action items from Tuesday’s call?',
      'List last week’s meetings with the design team',
      'Put all the hiring calls in one folder',
    ],
  },
  // help.lucid.co/hc/en-us/articles/42578801807508. "Compatible with any MCP client."
  {
    kind: 'lucid',
    label: 'Lucid',
    blurb:
      'Find, read and draw diagrams in Lucidchart and Lucidspark. On a team plan, an admin turns this on first.',
    transport: 'http',
    url: 'https://mcp.lucid.app/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Draw a flowchart of how we handle a refund',
      'Find our org chart and tell me who runs support',
      'Explain the network diagram in plain words',
    ],
  },
  // help.superhuman.com/hc/en-us/articles/49810745762067
  {
    kind: 'superhuman',
    label: 'Superhuman Mail',
    blurb:
      'Search, draft and send email, and manage your calendar, in Superhuman Mail. Needs a Business plan or higher.',
    transport: 'http',
    url: 'https://mcp.mail.superhuman.com/mcp',
    fields: [],
    sampleTools: ['query_email_and_calendar', 'list_threads', 'create_or_update_draft', 'send_draft', 'get_availability'],
    category: 'calendar',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'support', 'operations'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Which emails still need a reply from me?',
      'Draft an answer to Dana’s last email',
      'Find a free hour on Thursday and add a call',
    ],
  },
  // www.jotform.com/developers/mcp/for-ai and www.jotform.com/developers/llms.txt
  {
    kind: 'jotform',
    label: 'Jotform',
    blurb: 'Make forms, read the answers, and send documents to be signed, in Jotform.',
    transport: 'http',
    url: 'https://mcp.jotform.com',
    fields: [],
    sampleTools: ['create_form', 'edit_form', 'list_submissions', 'analyze_submissions', 'send_for_signature'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'marketing', 'people'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Make a sign-up form for our open house',
      'How many people filled in the contact form today?',
      'What do people complain about most in the survey?',
    ],
  },
  // mailchimp.com/developer/mcp/guides/connect. Read is on, write and send are off, until the person turns them on at log-in.
  {
    kind: 'mailchimp',
    label: 'Mailchimp',
    blurb:
      'Your audiences, campaigns and results in Mailchimp. Changing things and sending stay off unless you allow them as you log in.',
    transport: 'http',
    url: 'https://mcp.mailchimp.com/mcp',
    fields: [],
    sampleTools: ['mailchimp_get_campaigns', 'mailchimp_get_lists', 'mailchimp_get_search_members', 'mailchimp_post_campaigns'],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'messages',
    tier: 'core',
    examples: [
      'How did last week’s newsletter do?',
      'Draft an email about our holiday hours',
      'Who hasn’t opened anything in six months?',
    ],
  },
  // developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server. Its docs name dynamic registration as supported.
  // `?read-only=true` on the address removes every tool that changes anything.
  {
    kind: 'klaviyo',
    label: 'Klaviyo',
    blurb:
      'Campaigns, flows, customer profiles and results in Klaviyo. The first time, a Klaviyo admin may need to approve it.',
    transport: 'http',
    url: 'https://mcp.klaviyo.com/mcp',
    fields: [],
    sampleTools: ['get_campaigns', 'get_campaign_report', 'get_flow_report', 'get_profiles', 'create_campaign'],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Which emails brought in the most sales this month?',
      'Is our abandoned cart flow doing better or worse?',
      'Draft a campaign for customers who bought twice',
    ],
  },
  // developer.hootsuite.com/ai-mcp/perch.md. Perch saves drafts and never publishes, so this is not `publishes`.
  // 2026-12-30: its registration address answered 403 to every try, from two networks (docs/connector-probe.md).
  {
    kind: 'hootsuite',
    label: 'Hootsuite',
    blurb:
      'Draft posts and check results across your social accounts in Hootsuite. It saves drafts only; you publish them.',
    transport: 'http',
    url: 'https://mcp.hootsuite.com/perch',
    fields: [],
    sampleTools: ['get_social_profiles', 'list_drafts', 'create_draft', 'update_draft', 'query_analytics'],
    category: 'social',
    auth: 'signin',
    status: 'requested',
    useCases: ['marketing', 'content'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Hootsuite refuses new apps like Lobstack today. Waiting on Hootsuite to let it in.',
    examples: [
      'Draft a post about our sale for every account',
      'What’s planned on the calendar for next week?',
      'Which posts did best last month?',
    ],
  },
  // developer.close.com/mcp and /mcp/tools. Scopes leave out `mcp.write_destructive`, which holds send_email, send_sms,
  // update_opportunity and every delete.
  {
    kind: 'close',
    label: 'Close',
    blurb:
      'Leads, contacts, calls and deals in Close. It can add leads, tasks and email drafts, but not send or delete.',
    transport: 'http',
    url: 'https://mcp.close.com/mcp',
    fields: [],
    sampleTools: ['find_leads', 'find_opportunities', 'fetch_meeting_transcript', 'create_lead', 'create_draft_email'],
    category: 'crm',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'writes',
    tier: 'standard',
    scopes: ['mcp.read', 'mcp.write_safe', 'offline_access'],
    examples: [
      'Which leads haven’t heard from us in two weeks?',
      'Add Acme as a lead with Dana as the contact',
      'Draft a follow-up email to everyone I called today',
    ],
  },
  // docs.helpscout.com/article/1779. "The connector is read-only."
  {
    kind: 'help-scout',
    label: 'Help Scout',
    blurb: 'Search and sum up your support conversations and reports in Help Scout. It can only read.',
    transport: 'http',
    url: 'https://mcp.helpscout.net/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'crm',
    auth: 'signin',
    status: 'available',
    useCases: ['support'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Show me the open conversations in Support',
      'What did this customer last contact us about?',
      'How happy were customers in January?',
    ],
  },
  // developers.pandadoc.com/docs/getting-started-with-mcp, /docs/mcp-tools and /docs/mcp-authentication-and-permissions
  // ("We support both client ID metadata documents and dynamic client registration").
  {
    kind: 'pandadoc',
    label: 'PandaDoc',
    blurb:
      'Write proposals, quotes and contracts, send them to be signed, and see who has signed. Works on every PandaDoc plan.',
    transport: 'http',
    url: 'https://mcp.pandadoc.com/v1/mcp',
    fields: [],
    sampleTools: ['documents_search', 'documents_create', 'documents_send', 'documents_status_get', 'documents_reminder_send'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'legal', 'operations'],
    risk: 'messages',
    tier: 'core',
    examples: [
      'Which contracts are still waiting on a signature?',
      'Make a proposal for Acme from our usual template',
      'Remind Dana to sign the agreement',
    ],
  },
  // dev.wix.com/docs/sdk/articles/use-the-wix-mcp/about-the-wix-mcp. Can deploy and publish sites, and call any site API.
  {
    kind: 'wix',
    label: 'Wix',
    blurb: 'Build and run your Wix sites: pages, store, bookings, blog and forms.',
    transport: 'http',
    url: 'https://mcp.wix.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content', 'operations'],
    risk: 'publishes',
    tier: 'core',
    examples: [
      'List my Wix sites',
      'What sold best in my store this month?',
      'Write a blog post about our new menu',
    ],
  },
  // www.framer.com/developers/mcp and /help/articles/framer-mcp. Publishes a site when asked.
  {
    kind: 'framer',
    label: 'Framer',
    blurb: 'Make pages, change layouts and update content in your Framer sites.',
    transport: 'http',
    url: 'https://mcp.framer.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'Make a pricing page that matches my site',
      'Change the homepage headline to this',
      'List the collections in my project',
    ],
  },
  // fal.ai/docs/documentation/setting-up/mcp (the address its docs give today is /mcp-relay)
  {
    kind: 'fal',
    label: 'fal',
    blurb: 'Make images, video, voices and music with over a thousand models. Uses your fal credits.',
    transport: 'http',
    url: 'https://mcp.fal.ai/mcp-relay',
    fields: [],
    sampleTools: ['search_models', 'get_pricing', 'run_model', 'submit_job', 'upload_file'],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Make a picture of a red bike on a beach',
      'What would a ten-second video cost?',
      'Turn this product photo into a short clip',
    ],
  },
  // help.runwayml.com/hc/en-us/articles/51931843164691 and runway.com/mcp.md
  {
    kind: 'runway',
    label: 'Runway',
    blurb: 'Make and edit video, images and sound with Runway. Uses your Runway credits.',
    transport: 'http',
    url: 'https://mcp.runwayml.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Make a five-second clip of waves at sunset',
      'Bring this photo to life with a slow zoom',
      'How many credits do I have left?',
    ],
  },
  // help.descript.com/api-and-mcp/mcp-custom and /developers/mcp/overview
  {
    kind: 'descript',
    label: 'Descript',
    blurb:
      'Edit video and podcasts by asking: cut clips, add captions, clean up sound. Uses your Descript minutes and credits.',
    transport: 'http',
    url: 'https://api.descript.com/v2/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Cut three short clips from my last podcast',
      'Take out the ums and clean up the sound',
      'Get me the transcript of the May interview',
    ],
  },
  // huggingface.co/docs/hub/agents-mcp and github.com/huggingface/hf-mcp-server.
  // A pasted token, not a log-in: its registration lists no "none" client, which is how the app registers.
  // `?login` matters: without it the server answers anybody, token or not.
  {
    kind: 'huggingface',
    label: 'Hugging Face',
    blurb: 'Find AI models, datasets, papers and demo apps on Hugging Face.',
    transport: 'http',
    url: 'https://huggingface.co/mcp?login',
    fields: [
      {
        key: 'token',
        label: 'Access token',
        placeholder: 'hf_...',
        secret: true,
        required: true,
        help: 'A read token is enough to search. Encrypted on this computer.',
        link: { url: 'https://huggingface.co/settings/tokens', label: 'Create a token on Hugging Face' },
      },
    ],
    sampleTools: ['hf_fs', 'hf_jobs'],
    category: 'code',
    auth: 'token',
    status: 'available',
    useCases: ['engineering', 'content'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Find a small model that can transcribe audio',
      'What are people saying about this model?',
      'Find recent papers on robot grasping',
    ],
  },
  // learning.postman.com/docs/reference/postman-api/postman-mcp-server/postman-mcp-remote-server.
  // /minimal is the default set; /mcp holds 100+ tools.
  {
    kind: 'postman',
    label: 'Postman',
    blurb: 'Your API collections, workspaces, mocks and monitors in Postman.',
    transport: 'http',
    url: 'https://mcp.postman.com/minimal',
    fields: [
      {
        key: 'token',
        label: 'API key (instead of logging in)',
        placeholder: 'PMAK-...',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set, it is used instead.',
        link: { url: 'https://go.postman.co/settings/me/api-keys', label: 'Postman API keys' },
      },
    ],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'code',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'List the collections in my team workspace',
      'Add this request to the Payments collection',
      'Make a mock server for the orders API',
    ],
  },
  // context7.com/docs/howto/oauth (the /oauth address is the one that logs in)
  {
    kind: 'context7',
    label: 'Context7',
    blurb: 'Up-to-date guides for the code libraries your agents use, so they don’t work from old ones.',
    transport: 'http',
    url: 'https://mcp.context7.com/mcp/oauth',
    fields: [],
    sampleTools: ['resolve-library-id', 'query-docs'],
    category: 'code',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'How do I add a login page in the latest Next.js?',
      'Check this code against the current Stripe guide',
      'What changed in the newest version of React?',
    ],
  },
  // neon.com/docs/ai/neon-mcp-server. The log-in page offers read only, and one project only.
  {
    kind: 'neon',
    label: 'Neon',
    blurb:
      'Your Postgres databases on Neon: ask questions, look at tables, make test copies. You can pick read only when you log in.',
    transport: 'http',
    url: 'https://mcp.neon.tech/mcp',
    fields: [],
    sampleTools: ['list_projects', 'run_sql', 'inspect_database', 'explain_sql_statement'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'How many people signed up this week?',
      'Which queries are slow right now?',
      'What’s in the orders table?',
    ],
  },
  // docs.netlify.com/build/build-with-ai/netlify-mcp-server. "Use https://mcp.netlify.com/mcp for new connections."
  {
    kind: 'netlify',
    label: 'Netlify',
    blurb: 'Put websites online with Netlify, and check on the ones you have.',
    transport: 'http',
    url: 'https://mcp.netlify.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'Put this folder online as a draft site',
      'Why did the last deploy fail?',
      'List my sites and when each last changed',
    ],
  },
  // docs.railway.com/ai/mcp-server
  {
    kind: 'railway',
    label: 'Railway',
    blurb: 'Your apps and databases on Railway: check them, fix them, and roll out changes.',
    transport: 'http',
    url: 'https://mcp.railway.com',
    fields: [],
    sampleTools: ['list-projects', 'list-services', 'railway-agent', 'get-observability-dashboard', 'create-service-backup'],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Is anything down in my projects?',
      'Why did my last deploy crash?',
      'Back up the production database',
    ],
  },
  // grafana.com/docs/grafana-cloud/ai-tools/mcp-servers/cloud-mcp and /tools. Grafana Cloud only.
  {
    kind: 'grafana',
    label: 'Grafana Cloud',
    blurb:
      'Dashboards, metrics, logs and incidents in Grafana Cloud. Have your Grafana address ready when you log in.',
    transport: 'http',
    url: 'https://mcp.grafana.com/mcp',
    fields: [],
    sampleTools: ['search_dashboards', 'query_prometheus', 'query_loki_logs', 'update_dashboard', 'create_incident'],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Is anything on fire right now?',
      'Show me errors from the shop in the last hour',
      'Which dashboard covers the checkout page?',
    ],
  },
  // www.kiwi.com/en/pages/mcp. No log-in at all. Results carry a booking link; it takes no payment itself.
  // Its second tool, feedback-to-devs, writes to Kiwi.com, so the recipe should allow `search-flight` only.
  {
    kind: 'kiwi',
    label: 'Kiwi.com',
    blurb: 'Search flights by city, date and cabin, with a link to book each one. Nothing to log in to.',
    transport: 'http',
    url: 'https://mcp.kiwi.com',
    fields: [],
    sampleTools: ['search-flight'],
    category: 'search',
    auth: 'none',
    status: 'available',
    useCases: ['operations'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Find a cheap flight from Chicago to Rome in May',
      'What’s the fastest way to fly to Austin on Friday?',
      'Two adults and a child to London, August 3 to 10',
    ],
  },
  /*
   * 2026-12-30: the second store batch, popular apps with a hosted server of
   * their own. Each log-in answered an unauthenticated `initialize` with 401,
   * advertises open registration for an app that holds no secret, and its docs
   * send a program on the person's own computer through it. NOTHING HAS BEEN
   * REGISTERED YET: run `scripts/probe-mcp-servers.mjs --register` on these
   * before a release (docs/connector-probe.md).
   */
  // monid.ai/docs/guide/quickstart-mcp
  {
    kind: 'monid',
    label: 'Monid',
    blurb:
      'One balance for thousands of data tools: find people and companies, read reviews and social posts, research rivals. Uses your Monid balance.',
    transport: 'http',
    url: 'https://mcp.monid.ai/v1',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'marketing', 'operations'],
    risk: 'writes',
    tier: 'core',
    examples: [
      'Find ten bakeries in Austin and who runs them',
      'What are people saying about this product?',
      'Compare our three biggest rivals on price',
    ],
  },
  // docs.treg.to/mcp-server.md. The slash on the end is part of the address.
  {
    kind: 'treg',
    label: 'Treg',
    blurb:
      'One place for data tools your agents pay for by the call: company search, contact details and web data. Uses your Treg balance.',
    transport: 'http',
    url: 'https://treg.to/mcp/',
    fields: [],
    sampleTools: ['catalog_search', 'catalog_get', 'call', 'call_result', 'balance'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'marketing', 'operations'],
    risk: 'writes',
    tier: 'core',
    examples: [
      'Find the email of the head of sales at Acme',
      'Which tool can look up company sizes, and at what price?',
      'How much is left on my balance?',
    ],
  },
  // tally.so/help/mcp and developers.tally.so/api-reference/mcp
  {
    kind: 'tally',
    label: 'Tally',
    blurb: 'Make forms and read the answers in Tally. Works on every Tally plan.',
    transport: 'http',
    url: 'https://api.tally.so/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'operations', 'people'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Make a feedback form with five questions',
      'Add a phone number question to my contact form',
      'Sum up the answers from last week',
    ],
  },
  // amplitude.com/docs/amplitude-ai/amplitude-mcp. EU accounts have an address of their own. It drafts guides and surveys and never publishes them.
  {
    kind: 'amplitude',
    label: 'Amplitude',
    blurb: 'Ask how people use your product, and make charts and dashboards, in Amplitude. For accounts kept in the US.',
    transport: 'http',
    url: 'https://mcp.amplitude.com/mcp',
    fields: [],
    sampleTools: ['query_amplitude_data', 'get_amplitude_context', 'get_amp_taxonomy', 'run_amp'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'How many people came back this week?',
      'Where do people drop off while signing up?',
      'Make a chart of new users by country',
    ],
  },
  // www.shortcut.com/help/integrations/mcp-server
  {
    kind: 'shortcut',
    label: 'Shortcut',
    blurb: 'Stories, epics, iterations and docs in Shortcut.',
    transport: 'http',
    url: 'https://mcp.shortcut.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What’s left in this iteration?',
      'Write a story for the login bug',
      'Which epics are behind?',
    ],
  },
  // whimsical.com/mcp (“Connect any MCP client to your workspace”)
  {
    kind: 'whimsical',
    label: 'Whimsical',
    blurb: 'Draw flowcharts, mind maps and wireframes, and write docs, in Whimsical.',
    transport: 'http',
    url: 'https://mcp.whimsical.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Draw a flowchart of how an order gets to a customer',
      'Make a mind map from these notes',
      'Find the diagram of our sign-up steps',
    ],
  },
  // developers.brevo.com/docs/mcp-protocol (“endpoints use OAuth 2.1 with PKCE, so no key is needed”)
  {
    kind: 'brevo',
    label: 'Brevo',
    blurb: 'Contacts, email campaigns, deals and results in Brevo. Log in, or paste an MCP key.',
    transport: 'http',
    url: 'https://mcp.brevo.com/v1/brevo/mcp',
    fields: [
      {
        key: 'token',
        label: 'MCP key (instead of logging in)',
        secret: true,
        required: false,
        help: 'In Brevo, open SMTP & API, then API Keys, and turn on “Create MCP server API key”.',
      },
    ],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'sales'],
    risk: 'messages',
    tier: 'core',
    examples: [
      'How many contacts do I have?',
      'Write a campaign for our spring sale',
      'Show me the deals we’re still talking about',
    ],
  },
  // developers.mailerlite.com/mcp
  {
    kind: 'mailerlite',
    label: 'MailerLite',
    blurb: 'Subscribers, groups, campaigns and results in MailerLite.',
    transport: 'http',
    url: 'https://mcp.mailerlite.com/mcp',
    fields: [],
    sampleTools: ['list_subscribers', 'add_subscriber', 'create_campaign', 'schedule_campaign', 'list_forms'],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'How did my last newsletter do?',
      'Add these people to the Customers group',
      'Draft a campaign about our new hours',
    ],
  },
  // dev.bitly.com/bitly-mcp
  {
    kind: 'bitly',
    label: 'Bitly',
    blurb: 'Make short links and QR codes, and see who clicked, in Bitly. Log in, or paste an API token.',
    transport: 'http',
    url: 'https://api-ssl.bitly.com/v4/mcp',
    fields: [
      {
        key: 'token',
        label: 'API token (instead of logging in)',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set, it is used instead.',
        link: { url: 'https://bitly.com/settings/api', label: 'Bitly API settings' },
      },
    ],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'marketing',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Shorten this link',
      'Make a QR code for our menu',
      'Which links got the most clicks this month?',
    ],
  },
  // help.metricool.com/en/article/how-to-connect-metricools-mcp-1364s63
  {
    kind: 'metricool',
    label: 'Metricool',
    blurb: 'Plan posts, check results and answer messages across your social accounts in Metricool.',
    transport: 'http',
    url: 'https://ai.metricool.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'social',
    auth: 'signin',
    status: 'available',
    useCases: ['marketing', 'content'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'What’s the best time to post this week?',
      'Plan this post for Friday on every account',
      'Which reel did best last month?',
    ],
  },
  // readwise.io/mcp (“in any MCP-compatible app”)
  {
    kind: 'readwise',
    label: 'Readwise',
    blurb: 'Search your highlights and saved articles in Readwise and Reader.',
    transport: 'http',
    url: 'https://mcp2.readwise.io/mcp',
    fields: [],
    sampleTools: ['readwise_search_highlights', 'readwise_get_daily_review', 'reader_search_documents', 'reader_create_document', 'reader_list_documents'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What have I highlighted about habits?',
      'Save this article to read later',
      'Sum up what I saved this week',
    ],
  },
  // help.raindrop.io/integrations/mcp
  {
    kind: 'raindrop',
    label: 'Raindrop.io',
    blurb: 'Find, save and tidy your bookmarks in Raindrop.io. Searching inside pages needs a Pro plan.',
    transport: 'http',
    url: 'https://api.raindrop.io/rest/v2/ai/mcp',
    fields: [
      {
        key: 'token',
        label: 'Token (instead of logging in)',
        secret: true,
        required: false,
        help: 'Only if you would rather not log in. When set, it is used instead.',
        link: { url: 'https://app.raindrop.io/settings/integrations', label: 'Raindrop.io integrations' },
      },
    ],
    sampleTools: ['find_bookmarks', 'create_bookmarks', 'find_collections', 'update_bookmarks', 'find_tags'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Find the recipe I saved about sourdough',
      'Save this page to my Travel collection',
      'Which bookmarks have no tags?',
    ],
  },
  // openrouter.ai/docs/guides/overview/mcp-server
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    blurb: 'Look up AI models, prices and your usage on OpenRouter, and try a model. Trying one uses your credits.',
    transport: 'http',
    url: 'https://mcp.openrouter.ai/mcp',
    fields: [],
    sampleTools: ['list-models', 'get-model', 'get-credits', 'send-message', 'list-providers'],
    category: 'code',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Which models can read pictures and cost the least?',
      'How many credits do I have left?',
      'Try this question on three models',
    ],
  },
  // docs.brightdata.com/products/mcp-server/remote/oauth.md (public clients, dynamic registration)
  {
    kind: 'brightdata',
    label: 'Bright Data',
    blurb: 'Search the web and read pages that are hard to open, through Bright Data. Uses your Bright Data credits.',
    transport: 'http',
    url: 'https://mcp.brightdata.com/mcp',
    fields: [],
    sampleTools: ['search_engine', 'web_fetch', 'scrape_batch', 'search_scrapers', 'run_scraper'],
    category: 'scraping',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'marketing', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Get the price of this product from five shops',
      'Read this page and pull out the table',
      'Search for news about Acme from this week',
    ],
  },
  // betterstack.com/docs/getting-started/integrations/mcp
  {
    kind: 'betterstack',
    label: 'Better Stack',
    blurb: 'See if your sites are up, read logs and handle incidents in Better Stack.',
    transport: 'http',
    url: 'https://mcp.betterstack.com',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Is anything down right now?',
      'Show me the errors from the past hour',
      'Who is on call tonight?',
    ],
  },
  // docs.honeycomb.io/integrations/mcp/configuration-guide. EU teams have an address of their own.
  {
    kind: 'honeycomb',
    label: 'Honeycomb',
    blurb: 'Ask what your software is doing, and why it is slow, in Honeycomb. For teams kept in the US.',
    transport: 'http',
    url: 'https://mcp.honeycomb.io/mcp',
    fields: [],
    sampleTools: ['find_queries', 'get_query_history', 'get_trace', 'list_boards', 'create_board'],
    category: 'cloud',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'specialist',
    examples: [
      'Why was checkout slow this morning?',
      'Which requests fail the most?',
      'Make a board for the payments service',
    ],
  },
  // www.sanity.io/docs/ai/mcp-server
  {
    kind: 'sanity',
    label: 'Sanity',
    blurb: 'Find, write and publish content in your Sanity projects.',
    transport: 'http',
    url: 'https://mcp.sanity.io',
    fields: [],
    sampleTools: ['query_documents', 'create_documents', 'patch_documents', 'publish_documents', 'get_schema'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing', 'engineering'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'List the posts that are still drafts',
      'Fix the typo on the About page',
      'Write a draft about our new store',
    ],
  },
  // ifttt.com/mcp
  {
    kind: 'ifttt',
    label: 'IFTTT',
    blurb: 'Let your agents use and build IFTTT automations across your apps and smart home.',
    transport: 'http',
    url: 'https://ifttt.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'automation',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'marketing'],
    risk: 'messages',
    tier: 'core',
    examples: [
      'Turn off the living room lights',
      'Save new photos I’m tagged in to a folder',
      'Which of my automations are on?',
    ],
  },
  // docs.consensus.app/consensus-mcp. It also keeps the person's own library.
  {
    kind: 'consensus',
    label: 'Consensus',
    blurb: 'Answers from published research papers, with the papers listed.',
    transport: 'http',
    url: 'https://mcp.consensus.app/mcp',
    fields: [],
    sampleTools: ['get_full_text', 'get_citations', 'get_references', 'list_collections', 'create_thread'],
    category: 'search',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Does creatine help older people keep muscle?',
      'Find recent studies on four-day work weeks',
      'What do papers say about blue light and sleep?',
    ],
  },
  // docs.coingecko.com/ai-integration/mcp-server. Open. Both tools are marked read-only by the server.
  {
    kind: 'coingecko',
    label: 'CoinGecko',
    blurb: 'Crypto prices, coins and markets from CoinGecko. Nothing to log in to.',
    transport: 'http',
    url: 'https://mcp.api.coingecko.com/mcp',
    fields: [],
    sampleTools: ['execute', 'search_docs'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'What’s the price of Bitcoin right now?',
      'Which coins moved the most today?',
      'Compare Solana and Ethereum over the past month',
    ],
  },
  // developer.productboard.com/reference/mcp-server (public clients, dynamic registration)
  {
    kind: 'productboard',
    label: 'Productboard',
    blurb: 'Features, roadmaps, specs and customer feedback in Productboard. A workspace admin can turn this off.',
    transport: 'http',
    url: 'https://mcp.productboard.com',
    fields: [],
    sampleTools: ['entities_search', 'entities_get_entities', 'documents_get_document', 'feedback_list_feedback', 'feedback_create_feedback'],
    category: 'projects',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What are customers asking for most?',
      'Which features have no owner?',
      'Add this note as feedback from Acme',
    ],
  },
  // developer.lemlist.com/mcp/setup
  {
    kind: 'lemlist',
    label: 'lemlist',
    blurb: 'Leads, outreach campaigns and replies in lemlist.',
    transport: 'http',
    url: 'https://app.lemlist.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'marketing'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Which campaign got the most replies?',
      'Add these leads to the spring campaign',
      'Write three follow-ups for people who never answered',
    ],
  },
  // docs.lovable.dev/integrations/lovable-mcp-server (an app that finishes its log-in at 127.0.0.1 “needs no approval from Lovable”)
  {
    kind: 'lovable',
    label: 'Lovable',
    blurb: 'Build, change and publish apps in Lovable by asking. Uses your Lovable credits.',
    transport: 'http',
    url: 'https://mcp.lovable.dev',
    fields: [],
    sampleTools: ['list_projects', 'create_project', 'send_message', 'get_project', 'deploy_project'],
    category: 'design',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'marketing'],
    risk: 'publishes',
    tier: 'standard',
    examples: [
      'Make a simple booking page for my salon',
      'List my Lovable projects',
      'Change the button color on my landing page',
    ],
  },
  // circleback.ai/docs/mcp (“dynamic client registration or client ID metadata documents”)
  {
    kind: 'circleback',
    label: 'Circleback',
    blurb: 'Your meeting notes, action items and transcripts in Circleback.',
    transport: 'http',
    url: 'https://circleback.ai/api/mcp',
    fields: [],
    sampleTools: ['SearchMeetings', 'ReadMeetings', 'GetMeetingTranscript'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['sales', 'operations', 'people'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'What did we decide in Monday’s meeting?',
      'List my action items from this week',
      'What did the client say about the deadline?',
    ],
  },
  // upstash.com/docs/agent-resources/mcp
  {
    kind: 'upstash',
    label: 'Upstash',
    blurb: 'Your Redis databases, queues and schedules on Upstash. You can pick read only when you log in.',
    transport: 'http',
    url: 'https://mcp.upstash.com/mcp',
    fields: [],
    sampleTools: ['redis_list_databases', 'redis_run_command', 'redis_get_stats', 'qstash_list_schedules', 'logs_list'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'specialist',
    examples: [
      'Which of my databases is the busiest?',
      'Did any queued jobs fail today?',
      'Back up the production database',
    ],
  },
  // motherduck.com/docs/key-tasks/ai-and-motherduck/mcp-setup
  {
    kind: 'motherduck',
    label: 'MotherDuck',
    blurb: 'Ask questions of your data in MotherDuck in plain words.',
    transport: 'http',
    url: 'https://api.motherduck.com/mcp',
    fields: [],
    sampleTools: ['list_databases', 'query', 'query_rw'],
    category: 'data',
    auth: 'signin',
    status: 'available',
    useCases: ['engineering', 'operations', 'finance'],
    risk: 'writes',
    tier: 'specialist',
    examples: [
      'What were sales by month this year?',
      'Which tables do I have?',
      'Find customers who stopped buying',
    ],
  },
  // cloudinary.com/documentation/cloudinary_llm_mcp. The first of its servers, and the one it says to start with.
  {
    kind: 'cloudinary',
    label: 'Cloudinary',
    blurb: 'Store, find and edit your images and videos in Cloudinary.',
    transport: 'http',
    url: 'https://asset-management.mcp.cloudinary.com/mcp',
    fields: [],
    // The vendor lists its tools by description only; the handshake gives the names.
    sampleTools: [],
    category: 'media',
    auth: 'signin',
    status: 'available',
    useCases: ['content', 'marketing', 'engineering'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Find the photos from our spring shoot',
      'Make a square version of this picture',
      'Upload this logo to the Brand folder',
    ],
  },
  // mcp.trivago.com/docs. Open. It takes no booking itself.
  {
    kind: 'trivago',
    label: 'trivago',
    blurb: 'Compare hotel prices from many booking sites, with a link to book. Nothing to log in to.',
    transport: 'http',
    url: 'https://mcp.trivago.com/mcp',
    fields: [],
    sampleTools: ['trivago-accommodation-search', 'trivago-accommodation-radius-search', 'trivago-destination-price-trends'],
    category: 'search',
    auth: 'none',
    status: 'available',
    useCases: ['operations'],
    risk: 'reads',
    tier: 'standard',
    examples: [
      'Find a hotel in Lisbon for two next weekend',
      'What’s the cheapest place near the airport?',
      'When is Rome cheapest this spring?',
    ],
  },
  // docs.agentmail.to/integrations/mcp
  {
    kind: 'agentmail',
    label: 'AgentMail',
    blurb: 'Give an agent its own email address to send and read mail with.',
    transport: 'http',
    url: 'https://mcp.agentmail.to/mcp',
    fields: [],
    sampleTools: ['list_inboxes', 'create_inbox', 'send_message', 'reply_to_message', 'search_messages'],
    category: 'calendar',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'support', 'sales'],
    risk: 'messages',
    tier: 'standard',
    examples: [
      'Make an inbox for order questions',
      'Read what came in today and sort it',
      'Reply to Dana and say yes to Tuesday',
    ],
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
      'Built into every agent now: agents search, read and browse the web without a connector. ' +
      'To sign an agent in to a website, open its profile and press “Log in to a website”.',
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
          'Separate names keep separate logins. Each agent also gets its own browser under this ' +
          'name, so signing one agent in never signs in another. When an agent meets a login page it ' +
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
    useCases: ['marketing', 'sales', 'operations'],
    risk: 'writes',
    tier: 'core',
    examples: [
      'Check our dashboard and tell me yesterday’s numbers',
      'Download this month’s invoice from the billing page',
      'Read the latest post on our company intranet',
    ],
  },
  {
    kind: 'http-mcp',
    label: 'Custom tool (web address)',
    blurb:
      'An MCP server you already run, or a hosted one, reached by its web address. This is how you connect ' +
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
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: [
      'Connect a server your team runs',
      'Use a hosted MCP server that is not listed here',
      'Try a server you are building',
    ],
  },
  {
    kind: 'stdio-mcp',
    label: 'Custom tool (command on this computer)',
    blurb:
      'Run an MCP server on this computer by its command line. Hundreds are published for services ' +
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
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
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
 * Can calls on this MCP server move money?
 *
 * A connector's server name is its kind (`connectorSpec`), so the approval
 * gate asks this with `ask.server`. Only the catalogue decides: never the
 * model, and never the tool's name.
 */
export function movesMoney(server: string | null | undefined): boolean {
  return Boolean(server) && catalogEntry(server as string)?.money === true;
}

/**
 * This connector puts things in public that cannot be taken back (`risk:
 * 'publishes'`): a post, a site publish, a newsletter. Read by the daemon from
 * the server name, never by the model, exactly like `movesMoney`, and enforced
 * the same way (`applyApprovalPolicy`).
 */
export function publishesPublicly(server: string | null | undefined): boolean {
  return Boolean(server) && catalogEntry(server as string)?.risk === 'publishes';
}

/**
 * What the library offers: everything but the legacy kinds, which exist only
 * so rows added before their replacement still open.
 */
export function offeredCatalog(): ConnectorCatalogEntry[] {
  return CONNECTOR_CATALOG.filter((c) => !c.legacy);
}

/**
 * Tools that only read, whose server doesn't say so or says otherwise. Each was
 * read in its source: Slack's and Linear's servers annotate nothing, and
 * Notion's marks its two searches as changes because they are POSTs.
 * Used only for Astac programs (core `McpServerSpec.reads`).
 *
 *   @modelcontextprotocol/server-slack 2025.4.25, mcp-linear 0.1.8, @notionhq/notion-mcp-server 2.7.0
 */
export const REVIEWED_READS: Readonly<Record<string, readonly string[]>> = {
  slack: ['slack_list_channels', 'slack_get_channel_history', 'slack_get_thread_replies', 'slack_get_users', 'slack_get_user_profile'],
  linear: ['search_issues', 'get_user_issues'],
  notion: ['API-post-search', 'API-query-data-source'],
};
