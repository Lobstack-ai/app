Your bots can search the web and read pages with nothing to set up. Most connectors now connect with one Sign in button, there are twenty more of them, and a library of skills to add to your bots.

## Web access is built in

Every bot can now search the web, read a page and use a browser, for research, checking a fact or following a link. There is no connector to add and nothing to download.

- **It uses the browser already on your computer.** That is Microsoft Edge on Windows, and Chrome or Edge on a Mac or Linux. Only if neither is installed does Lobstack download a browser for you, once.
- **Search runs on the Lobstack API** when you're signed in with Lobstack, and shows up in your usage like any other call. On GitHub Copilot or your own key, the bot searches through its own browser instead.
- **Reading is automatic; acting asks first.** Searching, opening and reading pages happen without asking. Clicking, typing or choosing on a site waits for your yes, and bots never do those in a routine that runs while you're away.
- **Sites that need a login:** open the bot's settings, go to **Web**, and choose **Sign in to a website**. The bot keeps that login in its own browser profile.
- **The Browser connector is gone.** If you added one, it still works, but it now says "Built in now" and you can remove it.
- **Fixed:** turning the browser on failed on Windows with `spawn EINVAL`.

## Sign in to connectors with one click

Connectors whose service supports it now connect with a **Sign in** button. You approve in the service's own page, and there is no token to find and paste.

- **Sign in:** Linear, Notion, Jira and Confluence, monday.com, Todoist, Zapier, Miro, Webflow, Supabase, Airtable, Sentry, Cloudflare, Stripe and Intercom.
- **Gmail, Google Calendar and Google Drive** work today through Zapier. Direct connections, and Canva, Vercel, Dropbox and Figma's hosted server, are listed as **Coming**; each is waiting on that company's approval.
- **Figma** works now through its desktop app, and **Brave Search** with a key.
- Existing connectors keep working as they are.

## A library of skills

Skills → **Library** has 16 procedures you can add to a workspace and give to a bot. The new ones cover weekly status reports, meeting notes to actions, inbox triage, research briefs, competitor scans, pull request descriptions, incident postmortems, customer replies, blog drafts, spreadsheet cleanup, onboarding guides and decision memos.

## Find your way around

- **A bar across the top of every view** shows where you are (Workspace › Bots › Repo Watcher › the thread) and holds that view's buttons.
- **The sidebar folds to icons.** Press ⌘B (Ctrl+B on Windows and Linux) or the button at the top left. On a medium-sized window it starts folded.
- **Shortcuts:**
  - ⌘1 Home, ⌘2 Library, ⌘3 Approvals
  - ⌘[ and ⌘] to go back and forward
  - ⌘. to close a panel
- **⌘K** now lists your recent places and quick actions: new bot, new channel, add a connector, browse skills.

## Smoother

- Panels, menus and notices close with a short animation instead of vanishing.
- Pages show their shape while loading instead of "Loading…".
- Hover tips on the controls that need them.
- Clearer empty pages.
- Switches and checkboxes match the app.
- The workspace switcher works from the keyboard.

## Upgrading

No database migrations in this release. Your bots, threads, keys and settings are untouched.

Settings › Updates says whether this build is code-signed, and what that means.
