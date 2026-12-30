Easier to start, clearer to control. New agents begin from a job, every agent gets its own approval rules, and every reply says which model wrote it and why.

Most of this release answers one piece of feedback: the app felt technical for new people, and teams wanted clearer control over permissions, approvals and model routing.

## A first run that starts from the job

- A new workspace opens on **"What do you want help with?"**: eight plain jobs, such as following up after sales calls, sorting the support inbox or reconciling payouts, plus Start blank and all 42 jobs.
- Pick one and you meet a ready agent: the skills it already knows, the one connector it works best with (optional), its schedule if the job repeats, and what it will ask you before acting.
- Then it gets a first task, already written, that works with nothing connected. It waits in the message box until you press Send.
- **Log In with Lobstack** is the main way in. GitHub Copilot and your own key are under "Other ways to run your agents".
- Plainer words throughout: "AI engine" is now **AI account** (the Settings tab too), and "MCP server" is now **Custom tool**.
- Empty Home, Connectors and Skills pages now say what each thing is and where to start.

## Approval rules, per agent

- Each agent has its own **rules**, read top to bottom: "Post message on Slack to #finance — Allow", "Change files outside reports/ — Don't allow". The first rule that fits decides; anything else falls to the agent's preset (the three settings you already had).
- **Tool switches.** Each connector on an agent opens out into its tools, each set to Allow, Ask or Off. An Off tool is taken out of the agent's toolset and refused if it is asked for anyway.
- Permissions the agent has earned show in the same list, each with Revoke.
- **Settings › Permissions** shows every agent against every connector on one page.
- Rules can never loosen the things that always ask: moving money, publishing, using your computer, setup, memory and triggers. A rule can make a payment ask or refuse it, never approve it.

## Model routing you can see and set

- **Why this model.** Under every finished reply: which model answered and why, for example "Routed to Claude Sonnet 5 — it has 14 tools to use, which needs a mid-size model", with a link to its receipt.
- **A preset per agent:** Cheapest that can do it (Nex picks), Best quality, or A specific model.
- **Limits.** Set them for the workspace in Settings › AI Account › Model routing; each agent can only narrow them. Choose the allowed companies and models, the order of fallback models, and a price limit per call (use a cheaper model that fits, or don't send).
- On Lobstack, naming a model sets the most it may use rather than pinning it, so the reply line flags any answer from a model outside your allowed list.

## Agents that arrive ready

- Every agent template now comes with the connectors it needs, its skills and its schedule. Pick one and it starts ready to work: skills installed, the tools you've already connected attached, schedule set.
- 8 new agents (Launch Distributor, Growth analyst, Pipeline, Help Desk, Community, Ledger, People Ops, Counsel) and 7 new skills.
- **Performance**, per agent and under Activity: cost per finished run, how its requests were answered, and what stopped it, week by week. Worked out on your computer from what the app already keeps.

## Connectors

- **New:** ClickUp, 1Password (read-only by default; your secrets never reach the agent), and 14 more: Typefully, Buffer, beehiiv, Resend, Customer.io, Ahrefs, Semrush, PostHog, Mixpanel, Datadog, Fireflies, Greenhouse, Contentful and WordPress.com.
- **Coming:** Salesforce, Asana and Zendesk, each saying what it waits on.
- A connector you tick in the middle of a conversation now reaches the agent's next message. Before, it only arrived in a new conversation, so an agent could have Tavily ticked and still not use it.

## Web search and the agent's browser

- Web search uses your own Brave Search or Tavily key if you add one, then Lobstack search when you're logged in, and only then the agent's browser.
- Pages are read directly first; the browser opens only when it has to.
- When a site asks "are you human", the app hands the page to you with Continue, Take Over or Skip. It never tries to get around the check.
- **The browser view is bigger and sharp.** The page is drawn at double resolution and sent at the size your screen shows it. In a normal pane the page goes from 519×324 to 775×484. The steps list sits beside or under the page, whichever leaves it bigger, and can be hidden.

## Fixes

- GitHub Copilot works again. It needs the Copilot CLI installed (`npm i -g @github/copilot`).

## Worth knowing

- **Publishing now always asks.** On connectors that publish (such as Webflow, ClimbX and Higgsfield), every change asks a person, even on Never ask, and a scheduled run can't publish.
- **Scheduled runs never make changes on their own.** They read and report what they found; changes wait for you.
- **A server you run yourself needs 0.11.18 too.** The app and its server must be the same version to connect.
- Agent browsers draw at double resolution, which uses a little more memory and CPU while they run.
