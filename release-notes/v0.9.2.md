Fourteen new connectors, most with a Sign in button. Twenty-two new skills and thirteen new bot templates. Connectors that can move money now ask every single time.

## New connectors

**Sign in with one button** (you approve on the service's own page; there's no token to paste):
- **AWS** — your AWS account, through AWS's own hosted server. Your IAM role needs AWS's MCP sign-in policy.
- **Cal.com** — bookings, event types and availability.
- **Calendly** — your scheduling links, event types and booked meetings. Calendly only sends sign-ins to a web address, so it comes back through a page on lobstack.ai that passes it straight to the app on your computer. That page keeps nothing.
- **Perplexity** — web search and cited answers. Sign in, or paste an API key. Usage is billed to your Perplexity API account.
- **Higgsfield** — image and video generation. Needs a Higgsfield plan.
- **HeyGen** — AI video.
- **PayPal** — invoices, orders and transactions.
- **Coinbase** — your Coinbase balances, portfolios, prices and order history. Lobstack asks Coinbase for **read access only**, so a bot can't trade, send or move anything. A sign-in that comes back with more than read access is refused.

**Uses a login you already have:**
- **Azure** — Microsoft's own Azure server, using your `az login`. It runs read-only.

**Watch-only wallets:**
- **MetaMask** and **Coinbase Wallet** — ETH, POL, USDC and USDT balances on Ethereum, Base, Arbitrum, Optimism and Polygon.
- **Phantom** — SOL and token balances, and recent transactions, on Solana.
- You type in a public address. **Lobstack never asks for a seed or recovery phrase and never signs a transaction.** If you paste one by mistake, it's refused before anything is saved.

**With a bot token:**
- **Telegram** and **Discord** — read recent messages and send one. Sending always waits for your yes, and Discord mentions never ping anyone.

**Coming** (each waits on the company named): Zoom, X, Meta Ads, Facebook Pages, Instagram, WhatsApp Business, eBay and Shopify. pen.dev is coming too; until then, use **Any MCP server (command)**.

## Money connectors ask every time

PayPal, Stripe and Coinbase are marked as connectors that can move money:
- Anything that isn't a read asks for approval every time, **even when the bot is set to Never ask**.
- **Always allow** isn't offered for these.
- **Scheduled runs refuse them**, because nobody is there to approve.
- Reading balances, invoices and history works as before.

## A bigger skills library

Skills › Library now has **38 procedures on eight shelves**, up from 16 on five. Three shelves are new: **Marketing**, **Sales** and **Finance**. The new skills:

- **Research:** stress-test a plan, fact-check a draft, find the themes in customer feedback, report what changed on a page, answer a question from a spreadsheet.
- **Engineering:** reproduce a bug, turn a spec into tickets, a security review, a report on where the docs no longer match the code.
- **Writing:** a feature spec, a digest of a long document.
- **Communication:** a handoff note.
- **Operations:** write a runbook, set up a scheduled check.
- **Marketing:** an SEO page audit, a set of social posts, an email sequence.
- **Sales:** research an account, draft a first outreach email.
- **Finance:** a revenue snapshot, a spend review, invoice follow-ups.

Every step that sends, publishes, files a ticket, pushes code or touches money stops and asks first.

## More bot templates

New bot now offers **30 templates**, up from 17, in two new groups:
- **Getting customers:** SEO, Content, Email sequences, Prospecting.
- **Money in and out:** Revenue, Spend, Collections. Collections starts on **Ask about everything**.

Also new: Customer voice, Bug fixer, Spec writer, Security review, Sparring partner and Fact check. Numbers, Librarian, Ops, Watchdog and Docs check now start with skills attached.

## Fixes

- **Bots using GitHub Copilot now ask before running commands or changing files.** Before, a Copilot bot's commands and file edits could go through without an approval card. They now ask exactly like every other bot, with the real command or change on the card.
- **"Repository removed" no longer shows on startup** for a bot whose repository is fine. The app now loads your repositories together with your bots, and shows "Still checking the repository" for the moment in between.

## Send report

When something goes wrong (the app crashes, or a run fails) you now get a **Send report** button. Nothing is sent unless you press it.
- You see the whole report first. Keys, tokens, email addresses and your home folder are removed before you see it.
- **Send** posts it to Lobstack. **Copy instead** puts it on your clipboard so you can paste it into a GitHub issue. **Cancel** throws it away.
- There's still no telemetry and no automatic crash reporting.

## Smaller things

- Security updates to the test tools and to the TLS library the updater uses.
- Bug reports and feature requests have proper forms on GitHub.

## Upgrading

No database migrations in this release. Your bots, threads, keys and settings are untouched.

Settings › Updates says whether this build is code-signed, and what that means.
