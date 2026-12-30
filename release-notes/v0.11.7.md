Bots use the tools they have, web search works on any engine, 22 more connectors, and, in Labs, bots that pay on Monad testnet with x402.

## Bots use the tools they have

A bot could tell you "I don't have access to the Leads table" while it did. An earlier run with fewer tools had refused it once, and the bot believed that old refusal over the tools it had now.
- Each run is told about any tool that was refused earlier in the conversation and is available now.
- If a reply says the bot has no access to something it does have tools for, the bot gets one more turn to do the job, and that reply replaces the first.
- A tool name the bot gets slightly wrong, like `local_add_rows`, now runs the tool it meant.
- A tool the bot really doesn't have gets a plain answer naming the close ones, instead of an approval card for a tool that doesn't exist.

## Web search

- If you're signed in to Lobstack in the app, bots try Lobstack's search first, whatever engine they use, your own key included. When it doesn't answer, they search in their own browser.
- In the browser, each search opens its own tab, so several searches at once no longer cancel each other.
- If DuckDuckGo blocks a search, the bot tries Bing.
- A "prove you are a person" check, or results that have nothing to do with the question, are reported as a failed search, never passed on as results. The bot is told to open the search in its own browser and ask you for help if a check appears.

## 22 more connectors, and shelves you can filter

- **Lead generation:** Apollo.io, Clay, Hunter, Lusha.
- **Scraping and search:** Apify, Firecrawl, Exa, Tavily.
- **CRM:** Attio.
- **Banking:** Mercury and Ramp, with read access only.
- **Payments:** Square and Adyen. Adyen starts on its test environment and is read-only unless you allow changes.
- **Crypto:** Coinbase Developer Platform (no wallet secret), Alchemy, Moralis, Helius (no keypair), and the x402 Bazaar for finding pay-per-call APIs.
- **Coming soon:** Scrap.io, ZoomInfo, HubSpot and Robinhood are listed, each with the reason it can't be added yet.
- **Shelves:** connectors are on 21 shelves with Title Case names (Work & Docs, Lead Gen & Enrichment, Banking & Spend, Crypto & Web3 and the rest). A row of buttons shows one shelf at a time.

## Skills

There are 14 new starter skills, among them building a lead list into a table, enriching rows, support triage, a daily brief, and token research. The library now has 18 shelves, with the same row of buttons.

## Labs: agent payments on Monad testnet

Turn this on in Settings → Labs → Agent Payments, then give a bot a wallet in its profile, under Wallet. It uses test money only.

Every payment follows the same three steps, **Plan → Act → Verify**:
- **Plan:** the payment is simulated on Monad before anything is signed. For an x402 paid API, the app reads the seller's price and simulates the signed authorization.
- **Act:** only the plan you were shown can be paid. Small payments inside the bot's rules go ahead; anything bigger asks you first. Scheduled runs pay only inside their own daily allowance, which is none until you set one.
- **Verify:** the receipt is read back from the chain and checked against the plan, and the transaction is linked.

How the wallet works:
- The bot's key is made on your computer and kept in the app's encrypted store. No bot can read the key or change its own rules.
- Payments are never "always allowed", and they can't be approved from your phone.
- Bots get tools to find paid services, pay for a request with x402 (`paid_fetch`), plan and send USDC transfers, and check transactions.

## Upgrading

Your bots, threads, keys and settings are untouched. The app updates its own database the first time it starts: one small addition, for wallets and payments. This release is still unsigned: Windows may warn on the first run, and macOS asks you to allow it once in Privacy & Security.
