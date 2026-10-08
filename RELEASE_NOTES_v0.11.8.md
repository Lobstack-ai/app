Links open in Lobstack's own browser, a new x402 Payments Agent template, and a Payments & x402 shelf of skills.

## Links open in Lobstack's browser

A web page linked in a bot's message used to open in your default browser, outside the app. It now opens in Lobstack's browser, a window of the app's own.
- Press ⌘ (Mac), Ctrl or Shift as you click to open the link in your own browser instead.
- Other web links in the app, such as a connector's docs, work the same way.
- Lobstack's browser is not a bot's browser. It has no bot's logins or cookies, and a page open in it can't control the app.
- It's a single window: each new link opens there instead of in another window. Use ⌘[ and ⌘] (Alt+← and Alt+→ on Windows and Linux) to go back and forward, and ⌘R, Ctrl+R or F5 to reload.
- Pictures, videos and files a bot made still open in the canvas, as before.

## Template: x402 Payments Agent

A new job under **Money in and out**. The bot finds pay-per-call APIs, pays for them from its own wallet with x402, and reports each answer with its price and a link to the transaction.
- It starts with the **Pay for an API call with x402** and **Find a pay-per-call API** skills, and is usually pointed at the x402 Bazaar.
- It needs Agent Payments, which is in Labs. The create screen tells you how to turn it on, give the bot a wallet and set its spending rules.
- It uses test money only, on Monad testnet. Every payment is planned and simulated before it is signed, and paid without asking only inside the spending rules you set.

## Skills: Payments & x402

Skills now have a 19th shelf, **Payments & x402**, with five new skills:
- **Find a pay-per-call API:** searches the x402 Bazaar and compares price per call, network and the free alternatives. It never pays.
- **Pay for an API call with x402:** sets the most an answer is worth, pays inside the rules, and reports the receipt with the answer.
- **Send a USDC payment (Plan, Act, Verify):** confirms the payee with you, plans the payment, pays only that plan, and checks the result on the chain.
- **Reconcile a bot's payments:** matches each payment to what it bought and flags mismatches, double payments and a low balance. Read-only.
- **Suggest a bot's spending rules:** works out rules from what the job costs. Only you can change the rules.

## Upgrading

Your bots, threads, keys and settings are untouched, and the database doesn't change. This release is still unsigned: Windows may warn on the first run, and macOS asks you to allow it once in Privacy & Security.
