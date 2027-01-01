import type { ConnectorCatalogEntry } from '@harness/core';

/*
 * More of the real catalogue for the fixture demo (?fixtures=1), so the Apps &
 * skills window shows what the product shows: copied from
 * server/src/connectors/catalog.ts by a script on 2026-10-27, unchanged. The
 * hand-written entries in fixtures.ts come first and win on a clash.
 */
export const MORE_CATALOG: ConnectorCatalogEntry[] = [
  {
    "kind": "zapier",
    "label": "Zapier",
    "blurb": "Gmail, Google Calendar, Google Drive and thousands more apps, through the actions you switch on in Zapier’s MCP settings. The quickest way to reach Google today.",
    "transport": "http",
    "url": "https://mcp.zapier.com/api/v1/connect",
    "fields": [],
    "sampleTools": [],
    "category": "automation",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "operations",
      "sales",
      "marketing",
      "support"
    ],
    "risk": "messages",
    "tier": "core",
    "examples": [
      "Draft a reply to Dana’s last email in Gmail",
      "Put a call with Sam on my calendar tomorrow at 3pm",
      "Save this summary as a doc in Google Drive"
    ]
  },
  {
    "kind": "gmail",
    "label": "Gmail",
    "blurb": "Search, read, label and draft email, through Google’s own Gmail server.",
    "transport": "http",
    "url": "https://gmailmcp.googleapis.com/mcp/v1",
    "fields": [],
    "sampleTools": [
      "search_threads",
      "get_thread",
      "create_draft",
      "list_labels",
      "label_thread"
    ],
    "category": "calendar",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "sales",
      "support",
      "operations"
    ],
    "risk": "messages",
    "tier": "core",
    "blocker": "lobstack-app",
    "pendingNote": "Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, Zapier reaches Gmail.",
    "examples": [
      "Summarise the unread email from this week",
      "Draft a reply to Dana’s last message",
      "Label everything from our accountant as Finance"
    ]
  },
  {
    "kind": "google-calendar",
    "label": "Google Calendar",
    "blurb": "Your calendars and events, through Google’s own Calendar server.",
    "transport": "http",
    "url": "https://calendarmcp.googleapis.com/mcp/v1",
    "fields": [],
    "sampleTools": [
      "list_events",
      "search_events",
      "suggest_time",
      "create_event",
      "update_event"
    ],
    "category": "calendar",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "operations",
      "sales",
      "people"
    ],
    "risk": "writes",
    "tier": "core",
    "blocker": "lobstack-app",
    "pendingNote": "Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, Zapier reaches Google Calendar.",
    "examples": [
      "What’s on my calendar tomorrow?",
      "Find a free hour with Sam next week",
      "Move Friday’s standup to 10am"
    ]
  },
  {
    "kind": "google-drive",
    "label": "Google Drive",
    "blurb": "Search, read and create files in Drive, through Google’s own Drive server.",
    "transport": "http",
    "url": "https://drivemcp.googleapis.com/mcp/v1",
    "fields": [],
    "sampleTools": [
      "search_files",
      "read_file_content",
      "list_recent_files",
      "create_file",
      "get_file_metadata"
    ],
    "category": "work",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "operations",
      "legal",
      "finance"
    ],
    "risk": "writes",
    "tier": "core",
    "blocker": "lobstack-app",
    "pendingNote": "Google’s Workspace MCP servers are in developer preview and need Google to admit Lobstack. Until then, Zapier reaches Google Drive.",
    "examples": [
      "Find the Q3 plan in Drive and summarise it",
      "What did I edit this week?",
      "Save these notes as a new doc"
    ]
  },
  {
    "kind": "atlassian",
    "label": "Jira and Confluence",
    "blurb": "Atlassian’s own server: Jira issues and Confluence pages, as you, after you sign in.",
    "transport": "http",
    "url": "https://mcp.atlassian.com/v1/mcp",
    "fields": [],
    "sampleTools": [
      "searchJiraIssuesUsingJql",
      "getJiraIssue",
      "createJiraIssue",
      "getConfluencePage",
      "searchConfluenceUsingCql"
    ],
    "category": "projects",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "engineering",
      "operations"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "List my open Jira issues in this sprint",
      "Create a Jira ticket for this bug",
      "Summarise the Confluence page on our release process"
    ]
  },
  {
    "kind": "asana",
    "label": "Asana",
    "blurb": "Tasks, projects, portfolios and status updates in Asana, through Asana’s own server.",
    "transport": "http",
    "url": "https://mcp.asana.com/v2/mcp",
    "fields": [],
    "sampleTools": [
      "get_my_tasks",
      "search_tasks",
      "get_task",
      "create_task",
      "add_comment"
    ],
    "category": "projects",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "operations",
      "marketing",
      "engineering"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "Asana’s server has no open registration: it signs in only through an Asana MCP app with a client secret. Waiting on Lobstack’s Asana app.",
    "examples": [
      "What’s due for me in Asana this week?",
      "Add “Review launch copy” to the Website project for Friday",
      "Post a status update on the Q4 roadmap project"
    ]
  },
  {
    "kind": "monday",
    "label": "monday.com",
    "blurb": "Boards, items and updates on monday.com.",
    "transport": "http",
    "url": "https://mcp.monday.com/mcp",
    "fields": [],
    "sampleTools": [
      "get_board_schema",
      "get_board_items_by_name",
      "create_item",
      "change_item_column_values",
      "create_update"
    ],
    "category": "projects",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "operations"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Add “Launch video” to the Marketing board",
      "Mark the “Pricing page” item as Done",
      "Post an update on this item with today’s progress"
    ]
  },
  {
    "kind": "todoist",
    "label": "Todoist",
    "blurb": "Your tasks and projects in Todoist, through Doist’s own server.",
    "transport": "http",
    "url": "https://ai.todoist.net/mcp",
    "fields": [],
    "sampleTools": [
      "find-tasks",
      "find-tasks-by-date",
      "add-tasks",
      "complete-tasks",
      "find-projects"
    ],
    "category": "projects",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "operations"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "What’s on my list for today?",
      "Add “Send the invoice” for Friday",
      "Complete every task tagged errands"
    ]
  },
  {
    "kind": "clickup",
    "label": "ClickUp",
    "blurb": "Tasks, lists, docs, comments and time tracking in ClickUp, through ClickUp’s own server. Calls count against your plan’s daily MCP limit.",
    "transport": "http",
    "url": "https://mcp.clickup.com/mcp",
    "fields": [],
    "sampleTools": [],
    "category": "projects",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "operations",
      "engineering",
      "marketing"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "What’s assigned to me in ClickUp that’s due this week?",
      "Create a task in the Content list to draft the launch post",
      "Log two hours on the onboarding task"
    ]
  },
  {
    "kind": "airtable-hosted",
    "label": "Airtable",
    "blurb": "Bases, tables and records, through Airtable’s own server. Sign in, or paste a personal access token.",
    "transport": "http",
    "url": "https://mcp.airtable.com/mcp",
    "fields": [
      {
        "key": "token",
        "label": "Personal access token (instead of signing in)",
        "placeholder": "pat...",
        "secret": true,
        "required": false,
        "help": "Only if you would rather not sign in. Grant it only the bases an agent should reach; when set it is used instead of the sign-in.",
        "link": {
          "url": "https://airtable.com/create/tokens/new",
          "label": "Create an Airtable token"
        }
      }
    ],
    "sampleTools": [
      "search_bases",
      "list_tables_for_base",
      "list_records_for_table",
      "search_records",
      "create_records_for_table"
    ],
    "category": "data",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "sales",
      "operations",
      "marketing"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "List the records in the Leads table added this week",
      "Find the row for Acme and summarise it",
      "Add these three contacts to the CRM base"
    ]
  },
  {
    "kind": "hubspot",
    "label": "HubSpot",
    "blurb": "Contacts, companies, deals and tickets in your HubSpot CRM, through HubSpot’s own server.",
    "transport": "http",
    "url": "https://mcp.hubspot.com",
    "fields": [],
    "sampleTools": [
      "get_crm_objects",
      "get_properties",
      "get_organization_details",
      "get_campaign_attribution_reports"
    ],
    "category": "crm",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "sales",
      "marketing",
      "support"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "HubSpot’s server has no open registration: it signs in only through a HubSpot app with a client secret. Waiting on Lobstack’s HubSpot app.",
    "examples": [
      "Which deals are closing this month?",
      "Find the contact record for dana@acme.com",
      "Summarise the open tickets for Acme"
    ]
  },
  {
    "kind": "salesforce",
    "label": "Salesforce",
    "blurb": "Accounts, contacts, leads, opportunities and cases in your Salesforce.",
    "transport": "stdio",
    "fields": [],
    "sampleTools": [
      "salesforce_company",
      "salesforce_search",
      "salesforce_query",
      "salesforce_fields",
      "salesforce_create",
      "salesforce_update"
    ],
    "category": "crm",
    "auth": "signin",
    "status": "requested",
    "blocker": "lobstack-app",
    "pendingNote": "Lobstack’s own Salesforce app isn’t switched on yet.",
    "useCases": [
      "sales",
      "support"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Which opportunities are set to close this month?",
      "List the open cases for Acme, newest first",
      "How many leads came in from the website last week?"
    ]
  },
  {
    "kind": "intercom",
    "label": "Intercom",
    "blurb": "Conversations and contacts in your Intercom workspace, read-only.",
    "transport": "http",
    "url": "https://mcp.intercom.com/mcp",
    "fields": [],
    "sampleTools": [
      "search_conversations",
      "get_conversation",
      "search_contacts",
      "get_contact"
    ],
    "category": "crm",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "support"
    ],
    "risk": "messages",
    "tier": "standard",
    "examples": [
      "Summarise today’s open conversations",
      "Find every conversation with this customer",
      "What plan is this contact’s company on?"
    ]
  },
  {
    "kind": "zendesk",
    "label": "Zendesk",
    "blurb": "Tickets, users and help center articles in Zendesk, through Zendesk’s own server.",
    "transport": "http",
    "fields": [],
    "sampleTools": [],
    "category": "crm",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "support"
    ],
    "risk": "messages",
    "tier": "standard",
    "blocker": "vendor",
    "pendingNote": "Zendesk has announced its own MCP server for assistants but has not published it yet. Waiting on Zendesk.",
    "examples": [
      "Summarise the urgent tickets opened today",
      "Find every ticket from this customer this month",
      "Draft a reply to ticket #4821 from our refund article"
    ]
  },
  {
    "kind": "attio",
    "label": "Attio",
    "blurb": "Records, notes, tasks and lists in your Attio CRM, through Attio’s own server.",
    "transport": "http",
    "url": "https://mcp.attio.com/mcp",
    "fields": [],
    "sampleTools": [
      "get-records-by-ids",
      "list-attribute-definitions",
      "create-record",
      "create-note",
      "create-task"
    ],
    "category": "crm",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "sales"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "What’s the latest note on the Acme deal?",
      "Add a follow-up task for Dana next Tuesday",
      "Log a note on this company from my call"
    ]
  },
  {
    "kind": "discord",
    "label": "Discord",
    "blurb": "A Discord bot of yours: read channels in the servers it is in and post as it. Mentions never ping anyone, and sending asks you first.",
    "transport": "stdio",
    "fields": [
      {
        "key": "botToken",
        "label": "Bot token",
        "placeholder": "MTA...",
        "secret": true,
        "required": true,
        "help": "In the Developer Portal: New Application, then Bot, then Reset Token. Turn on the Message Content intent so the bot can read messages, and invite it to your server with the OAuth2 URL generator.",
        "link": {
          "url": "https://discord.com/developers/applications",
          "label": "Discord Developer Portal"
        }
      }
    ],
    "sampleTools": [
      "list_servers",
      "list_channels",
      "read_messages",
      "send_message"
    ],
    "category": "messaging",
    "auth": "token",
    "status": "available",
    "useCases": [
      "content",
      "support"
    ],
    "risk": "messages",
    "tier": "standard",
    "examples": [
      "Summarise #support from the last day",
      "Post the changelog in #announcements",
      "Which channels can the bot see?"
    ]
  },
  {
    "kind": "telegram",
    "label": "Telegram",
    "blurb": "A Telegram bot of yours: read the messages people send it and post as it. It sees only chats it is in, and sending asks you first.",
    "transport": "stdio",
    "fields": [
      {
        "key": "botToken",
        "label": "Bot token",
        "placeholder": "123456789:AA...",
        "secret": true,
        "required": true,
        "help": "Message @BotFather on Telegram, send /newbot, and paste the token it gives you. The bot must not have a webhook set. Add it to a group to let it read there.",
        "link": {
          "url": "https://core.telegram.org/bots/tutorial#obtain-your-bot-token",
          "label": "Getting a bot token"
        }
      }
    ],
    "sampleTools": [
      "get_recent_messages",
      "list_chats",
      "send_message",
      "get_me"
    ],
    "category": "messaging",
    "auth": "token",
    "status": "available",
    "useCases": [
      "content",
      "support",
      "operations"
    ],
    "risk": "messages",
    "tier": "standard",
    "examples": [
      "Summarise what people sent the bot today",
      "Post the release notes to our announcements channel",
      "Which chats has the bot heard from?"
    ]
  },
  {
    "kind": "whatsapp",
    "label": "WhatsApp Business",
    "blurb": "Set up WhatsApp Business: phone numbers, message templates and webhooks, through Meta’s own server.",
    "transport": "http",
    "url": "https://mcp.facebook.com/whatsapp_business_tools",
    "fields": [],
    "sampleTools": [],
    "category": "messaging",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "support",
      "sales"
    ],
    "risk": "messages",
    "tier": "standard",
    "blocker": "vendor",
    "pendingNote": "Meta lets only approved apps sign in to its WhatsApp Business server, and refuses Lobstack’s today. Waiting on Meta’s approval.",
    "examples": [
      "Which of my message templates were approved?",
      "Draft a template for order updates",
      "Is our webhook set up correctly?"
    ]
  },
  {
    "kind": "figma",
    "label": "Figma",
    "blurb": "Figma’s hosted server: any file you can open, without the desktop app.",
    "transport": "http",
    "url": "https://mcp.figma.com/mcp",
    "fields": [],
    "sampleTools": [
      "get_design_context",
      "get_screenshot",
      "get_metadata",
      "get_variable_defs"
    ],
    "category": "design",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "engineering",
      "marketing"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "vendor",
    "pendingNote": "Figma’s hosted server accepts approved clients only, and refuses Lobstack’s registration today. Figma (desktop app) works now.",
    "examples": [
      "Build this frame as a React component",
      "List the variables this file uses",
      "Describe the layout of this page"
    ]
  },
  {
    "kind": "canva",
    "label": "Canva",
    "blurb": "Search, create and export designs in Canva.",
    "transport": "http",
    "url": "https://mcp.canva.com/mcp",
    "fields": [],
    "sampleTools": [],
    "category": "design",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "content",
      "marketing"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "vendor",
    "pendingNote": "Canva only lets registered apps sign in to its MCP server. Waiting on Canva to register Lobstack.",
    "examples": [
      "Find my presentation about the launch",
      "Make an Instagram post from this announcement",
      "Export this design as a PDF"
    ]
  },
  {
    "kind": "webflow",
    "label": "Webflow",
    "blurb": "Sites, pages and CMS collections in Webflow.",
    "transport": "http",
    "url": "https://mcp.webflow.com/mcp",
    "fields": [],
    "sampleTools": [
      "data_sites_tool",
      "data_pages_tool",
      "data_cms_tool"
    ],
    "category": "design",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "content"
    ],
    "risk": "publishes",
    "tier": "standard",
    "examples": [
      "List the posts in the Blog collection",
      "Draft a new blog post in the CMS",
      "Update the SEO title on the pricing page"
    ]
  },
  {
    "kind": "perplexity",
    "label": "Perplexity",
    "blurb": "Web search and cited answers from Perplexity’s API. Sign in and pick your API organisation, or paste an API key. Usage is billed to your Perplexity API account.",
    "transport": "http",
    "url": "https://api.perplexity.ai/mcp",
    "fields": [
      {
        "key": "token",
        "label": "API key (instead of signing in)",
        "placeholder": "pplx-...",
        "secret": true,
        "required": false,
        "help": "Only if you would rather not sign in: a key from your Perplexity API settings. When set it is used instead of the sign-in, and calls are billed to it."
      }
    ],
    "sampleTools": [
      "perplexity_search",
      "perplexity_ask",
      "perplexity_research",
      "perplexity_reason"
    ],
    "category": "search",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "sales"
    ],
    "risk": "reads",
    "tier": "standard",
    "examples": [
      "Research what changed in EU AI rules this year, with sources",
      "Find three recent reviews of this product",
      "What are people saying about our launch?"
    ]
  },
  {
    "kind": "exa",
    "label": "Exa",
    "blurb": "Web search and page fetching from Exa’s search engine, through Exa’s own server. Usage is billed to your Exa account.",
    "transport": "http",
    "url": "https://mcp.exa.ai/mcp?login",
    "fields": [],
    "sampleTools": [
      "web_search_exa",
      "web_fetch_exa"
    ],
    "category": "search",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "sales"
    ],
    "risk": "reads",
    "tier": "standard",
    "examples": [
      "Find recent papers on retrieval for coding agents",
      "Find companies building AI for dental clinics",
      "Fetch this article and summarise it"
    ]
  },
  {
    "kind": "tavily",
    "label": "Tavily",
    "blurb": "Web search, page extraction and site crawling built for agents, through Tavily’s own server. Usage is billed to your Tavily API credits.",
    "transport": "http",
    "url": "https://mcp.tavily.com/mcp/",
    "fields": [],
    "sampleTools": [
      "tavily_search",
      "tavily_extract",
      "tavily_crawl",
      "tavily_map"
    ],
    "category": "search",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "sales"
    ],
    "risk": "reads",
    "tier": "standard",
    "examples": [
      "Search for this week’s news on our competitors",
      "Extract the text of these three pages",
      "Map every page under docs.example.com"
    ]
  },
  {
    "kind": "firecrawl",
    "label": "Firecrawl",
    "blurb": "Scrape pages into clean text and search the web, through Firecrawl’s own server. Usage is billed to your Firecrawl account.",
    "transport": "http",
    "url": "https://mcp.firecrawl.dev/v2/mcp-oauth",
    "fields": [],
    "sampleTools": [
      "firecrawl_scrape",
      "firecrawl_search",
      "firecrawl_parse"
    ],
    "category": "scraping",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "sales"
    ],
    "risk": "reads",
    "tier": "standard",
    "examples": [
      "Scrape this pricing page into a table",
      "Search the web for reviews of our product",
      "Turn this PDF link into clean text"
    ]
  },
  {
    "kind": "sentry-hosted",
    "label": "Sentry",
    "blurb": "Issues, events and stack traces from your projects, through Sentry’s own server.",
    "transport": "http",
    "url": "https://mcp.sentry.dev/mcp",
    "fields": [],
    "sampleTools": [
      "find_issues",
      "get_issue_details",
      "search_events",
      "find_organizations"
    ],
    "category": "code",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "engineering"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "What are the top unresolved issues this week?",
      "Explain the stack trace in this issue",
      "Which release started this error?"
    ]
  },
  {
    "kind": "supabase-hosted",
    "label": "Supabase",
    "blurb": "Tables, SQL, migrations and logs for one project. Sign in with Supabase; read-only unless you allow changes.",
    "transport": "http",
    "url": "https://mcp.supabase.com/mcp",
    "fields": [
      {
        "key": "projectRef",
        "label": "Project ref",
        "placeholder": "abcdefghijklmnop",
        "secret": false,
        "required": true,
        "help": "The twenty-character id in your project URL. Required: without it, one agent reaches every project your account can see."
      },
      {
        "key": "writes",
        "label": "Allow changes",
        "input": "toggle",
        "secret": false,
        "required": false,
        "help": "Off, an agent can only read. On, it can insert, update and run migrations."
      }
    ],
    "sampleTools": [
      "list_tables",
      "execute_sql",
      "apply_migration",
      "get_logs",
      "get_advisors"
    ],
    "category": "data",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "engineering"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "List the tables in this project",
      "How many rows were added to profiles today?",
      "Show me the last hour of API errors"
    ]
  },
  {
    "kind": "cloudflare",
    "label": "Cloudflare",
    "blurb": "Your whole Cloudflare account — Workers, DNS, R2, D1 and the rest — through Cloudflare’s own server.",
    "transport": "http",
    "url": "https://mcp.cloudflare.com/mcp",
    "fields": [],
    "sampleTools": [
      "search",
      "execute",
      "docs"
    ],
    "category": "cloud",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "engineering"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "List my Workers and when each was last deployed",
      "Show the DNS records for example.com",
      "How do I bind a D1 database to a Worker?"
    ]
  },
  {
    "kind": "shopify",
    "label": "Shopify",
    "blurb": "Products, orders, customers and inventory in your Shopify store, through Shopify’s own server.",
    "transport": "http",
    "url": "https://setup.shopify.com/mcp",
    "fields": [],
    "sampleTools": [],
    "category": "payments",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "finance",
      "sales",
      "operations"
    ],
    "risk": "writes",
    "tier": "specialist",
    "blocker": "lobstack-app",
    "pendingNote": "Shopify lets only registered apps sign in to its store server. Waiting on Shopify to approve Lobstack’s app.",
    "examples": [
      "What sold best this week?",
      "Which products are low on stock?",
      "Find the order for this customer’s email"
    ]
  },
  {
    "kind": "quickbooks",
    "label": "QuickBooks",
    "blurb": "Profit and loss, cash flow, invoices and transactions in QuickBooks Online.",
    "transport": "stdio",
    "fields": [],
    "sampleTools": [
      "quickbooks_company",
      "quickbooks_profit_and_loss",
      "quickbooks_cash_flow",
      "quickbooks_invoices",
      "quickbooks_transactions"
    ],
    "category": "banking",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "finance"
    ],
    "risk": "money",
    "money": true,
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "Lobstack’s own QuickBooks app isn’t switched on yet.",
    "examples": [
      "What was our profit last quarter?",
      "Which invoices are more than 30 days overdue?",
      "How does this month’s cash flow compare to last?"
    ]
  },
  {
    "kind": "calendly",
    "label": "Calendly",
    "blurb": "Your Calendly scheduling links, event types and booked meetings, through Calendly’s own server.",
    "transport": "http",
    "url": "https://mcp.calendly.com",
    "fields": [],
    "sampleTools": [],
    "category": "calendar",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "sales"
    ],
    "risk": "writes",
    "tier": "standard",
    "redirect": "https",
    "examples": [
      "What meetings are booked through Calendly this week?",
      "Send me my 30-minute booking link",
      "Who cancelled a meeting today?"
    ]
  },
  {
    "kind": "zoom",
    "label": "Zoom",
    "blurb": "Meetings, recordings and summaries in Zoom, through Zoom’s own server.",
    "transport": "http",
    "url": "https://mcp.zoom.us/mcp/zoom/streamable",
    "fields": [],
    "sampleTools": [],
    "category": "calendar",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "sales",
      "people"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "Zoom lets only registered apps sign in. Waiting on Lobstack’s app to be published on the Zoom Marketplace.",
    "examples": [
      "What meetings do I have tomorrow?",
      "Summarise the recording of today’s standup",
      "Schedule a call with Dana on Friday at 2pm"
    ]
  },
  {
    "kind": "filesystem",
    "label": "Files",
    "blurb": "Read and write files under one folder you choose. Nothing outside it is reachable.",
    "transport": "stdio",
    "fields": [
      {
        "key": "root",
        "label": "Folder",
        "placeholder": "/Users/you/Documents/work",
        "secret": false,
        "required": true,
        "help": "The agent can only see files inside this folder."
      }
    ],
    "sampleTools": [
      "read_file",
      "write_file",
      "list_directory",
      "search_files",
      "move_file"
    ],
    "category": "other",
    "auth": "local",
    "status": "available",
    "useCases": [
      "operations",
      "engineering",
      "legal",
      "finance"
    ],
    "risk": "writes",
    "tier": "core",
    "package": "@modelcontextprotocol/server-filesystem",
    "examples": [
      "Summarise every PDF in my Contracts folder",
      "Find the file that mentions the Q3 budget",
      "Move last month’s screenshots into an Archive folder"
    ]
  },
  {
    "kind": "http-mcp",
    "label": "Custom tool (web address)",
    "blurb": "An MCP server you already run, or a hosted one, reached by its web address. This is how you connect something that is not in the list above.",
    "custom": true,
    "transport": "http",
    "fields": [
      {
        "key": "url",
        "label": "Server URL",
        "placeholder": "https://mcp.example.com/sse",
        "secret": false,
        "required": true,
        "help": "Streamable HTTP, with a fall back to SSE for servers that predate it."
      },
      {
        "key": "authorization",
        "label": "Authorization header",
        "placeholder": "Bearer ...",
        "secret": true,
        "required": false,
        "help": "Sent as Authorization on every request. Leave empty if the server is open."
      }
    ],
    "sampleTools": [],
    "category": "other",
    "auth": "none",
    "status": "available",
    "useCases": [
      "engineering",
      "operations"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Connect a server your team runs",
      "Use a hosted MCP server that is not listed here",
      "Try a server you are building"
    ]
  },
  {
    "kind": "dropbox",
    "label": "Dropbox",
    "blurb": "Search and read the files in your Dropbox.",
    "transport": "http",
    "url": "https://mcp.dropbox.com/mcp",
    "fields": [],
    "sampleTools": [],
    "category": "work",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "operations",
      "legal"
    ],
    "risk": "writes",
    "tier": "standard",
    "blocker": "vendor",
    "pendingNote": "Dropbox lets pre-registered partners sign in only. Waiting on Dropbox to register Lobstack.",
    "examples": [
      "Find the signed contract for Acme",
      "Summarise the PDFs in the Research folder",
      "What changed in Shared this week?"
    ]
  },
  {
    "kind": "miro",
    "label": "Miro",
    "blurb": "Read Miro boards and draw on them: diagrams, docs and tables from what you give it.",
    "transport": "http",
    "url": "https://mcp.miro.com/",
    "fields": [],
    "sampleTools": [],
    "category": "work",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "operations",
      "engineering"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Summarise the sticky notes on this board",
      "Draw this process as a flowchart on a board",
      "Turn this outline into a doc on the board"
    ]
  },
  {
    "kind": "x",
    "label": "X",
    "blurb": "Read and post on X, through X’s own server, with an X developer app of your own.",
    "transport": "http",
    "url": "https://api.x.com/mcp",
    "fields": [],
    "sampleTools": [],
    "category": "social",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "content",
      "marketing"
    ],
    "risk": "publishes",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "X signs in only with an X developer app, and every API call is billed to that app. Waiting on support for bringing your own X app, so the calls are billed to you.",
    "examples": [
      "What are people saying about us on X today?",
      "Draft a post announcing the new release",
      "Summarise the replies to my last post"
    ]
  },
  {
    "kind": "instagram",
    "label": "Instagram",
    "blurb": "Your Instagram business or creator account: posts, comments, results and publishing.",
    "transport": "stdio",
    "fields": [],
    "sampleTools": [
      "instagram_account",
      "instagram_posts",
      "instagram_post_results",
      "instagram_account_results",
      "instagram_comments",
      "instagram_reply_to_comment",
      "instagram_publish"
    ],
    "category": "social",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "content",
      "marketing"
    ],
    "risk": "publishes",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "Lobstack’s own Instagram app isn’t switched on yet.",
    "examples": [
      "Which of my posts did best this month?",
      "Draft a caption for this photo",
      "How many people saw my posts this week?"
    ]
  },
  {
    "kind": "buffer",
    "label": "Buffer",
    "blurb": "Your Buffer channels, queue and ideas: draft, schedule and publish posts across the networks Buffer is connected to.",
    "transport": "http",
    "url": "https://mcp.buffer.com/mcp",
    "fields": [],
    "sampleTools": [
      "list_channels",
      "create_post",
      "list_posts",
      "list_ideas"
    ],
    "category": "social",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "content",
      "marketing"
    ],
    "risk": "publishes",
    "tier": "standard",
    "examples": [
      "List my Buffer channels",
      "Queue this post on LinkedIn and Instagram for Friday",
      "What is scheduled for next week?"
    ]
  },
  {
    "kind": "typefully",
    "label": "Typefully",
    "blurb": "Write, schedule and publish posts to X, LinkedIn, Threads, Bluesky and Mastodon, through Typefully’s own server.",
    "transport": "http",
    "url": "https://mcp.typefully.com/mcp",
    "fields": [],
    "sampleTools": [
      "create_draft",
      "update_draft",
      "list_drafts",
      "create_media_upload",
      "create_comment"
    ],
    "category": "social",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "content",
      "marketing"
    ],
    "risk": "publishes",
    "tier": "core",
    "examples": [
      "Draft this launch as an X thread and a LinkedIn post",
      "Schedule tomorrow’s LinkedIn post for 9am",
      "What did I post on Threads this week?"
    ]
  },
  {
    "kind": "posthog",
    "label": "PostHog",
    "blurb": "Product analytics: run queries, read insights, funnels and feature flags in PostHog.",
    "transport": "http",
    "url": "https://mcp.posthog.com/mcp",
    "fields": [],
    "sampleTools": [
      "query-run",
      "insights-get-all",
      "insight-get",
      "insight-create-from-query",
      "feature-flag-get-all"
    ],
    "category": "data",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "engineering",
      "content"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "How many signups came from LinkedIn this week?",
      "Show the signup funnel for the last 30 days",
      "Which feature flags are on in production?"
    ]
  },
  {
    "kind": "greenhouse",
    "label": "Greenhouse",
    "blurb": "Candidates, applications, jobs, interviews and scorecards in Greenhouse.",
    "transport": "http",
    "url": "https://mcp.greenhouse.io/mcp",
    "fields": [],
    "sampleTools": [
      "add_candidate_note",
      "get_candidate",
      "list_applications",
      "list_jobs",
      "get_scorecards"
    ],
    "category": "people",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "people"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Who is waiting on feedback for the engineer role?",
      "Summarise this candidate’s scorecards",
      "Add a note to Priya’s application"
    ]
  },
  {
    "kind": "resend",
    "label": "Resend",
    "blurb": "Send email from your own domain, and manage contacts, segments and broadcasts in Resend.",
    "transport": "http",
    "url": "https://mcp.resend.com/mcp",
    "fields": [],
    "sampleTools": [
      "send-email",
      "create-broadcast",
      "list-contacts",
      "create-contact",
      "get-email-metrics"
    ],
    "category": "calendar",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "marketing",
      "sales",
      "support"
    ],
    "risk": "messages",
    "tier": "standard",
    "examples": [
      "Send the launch email to the beta segment",
      "Add these three people as contacts",
      "How many of yesterday’s emails bounced?"
    ]
  },
  {
    "kind": "1password",
    "label": "1Password",
    "blurb": "1Password Environments, through 1Password’s own server in its desktop app: list Environments and their variable names, and add new ones. It never hands a secret value to an agent.",
    "transport": "stdio",
    "fields": [
      {
        "key": "writes",
        "label": "Allow changes",
        "input": "toggle",
        "secret": false,
        "required": false,
        "help": "Off, an agent can list Environments, variable names and mounted .env files. On, it can also create and rename Environments, add variables and mount an .env file. Each change still asks you first."
      }
    ],
    "sampleTools": [
      "list_environments",
      "list_variables",
      "list_local_env_files",
      "create_environment",
      "append_variables"
    ],
    "category": "code",
    "auth": "local",
    "status": "available",
    "useCases": [
      "engineering",
      "operations"
    ],
    "risk": "writes",
    "tier": "standard",
    "examples": [
      "Which variables does the Production environment have?",
      "List my 1Password Environments",
      "Which .env files are mounted from 1Password here?"
    ]
  },
  {
    "kind": "gong",
    "label": "Gong",
    "blurb": "Call recordings, transcripts and deal activity from Gong.",
    "transport": "http",
    "url": "https://mcp.gong.io/mcp",
    "fields": [],
    "sampleTools": [
      "list_calls",
      "get_call_transcript",
      "search_calls"
    ],
    "category": "crm",
    "auth": "signin",
    "status": "requested",
    "useCases": [
      "sales"
    ],
    "risk": "reads",
    "tier": "standard",
    "blocker": "lobstack-app",
    "pendingNote": "Gong will not issue a client without a client secret, which a desktop app cannot keep. Waiting on Lobstack’s Gong app, signed in through lobstack.ai.",
    "examples": [
      "What objections came up on this week’s calls?",
      "Summarise the last call with Acme",
      "Which deals had no call in two weeks?"
    ]
  },
  {
    "kind": "fireflies",
    "label": "Fireflies",
    "blurb": "Your meeting transcripts and summaries from Fireflies.",
    "transport": "http",
    "url": "https://api.fireflies.ai/mcp",
    "fields": [],
    "sampleTools": [
      "get_transcripts",
      "get_transcript",
      "get_user"
    ],
    "category": "work",
    "auth": "signin",
    "status": "available",
    "useCases": [
      "sales",
      "operations",
      "people"
    ],
    "risk": "reads",
    "tier": "standard",
    "examples": [
      "What did Acme ask for on yesterday’s call?",
      "List this week’s calls that mention pricing",
      "Pull the action items from the board meeting"
    ]
  }
];
