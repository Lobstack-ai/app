Agents in a channel now take turns. Name two agents in one message and the first does its part, then hands what it found to the next one. They no longer both start at once and pay for the same work twice.

## Agents that take turns

- **One after another.** "@Prospecting find 50 Chicago businesses that need AI, and @Product Engineer work out what we build for them" now runs Prospecting first. Product Engineer starts when it finishes, with Prospecting's list in hand.
- **The right order, even if you named them the other way round.** Lobstack reads what you asked and who each agent is, then puts whoever gathers or finds first and whoever reviews or plans after. When nothing depends on anything, they go in the order you named them.
- **Each agent gets its own part.** The first is told who comes next and to leave a result they can work from. The next is told to build on that result, not redo it.
- **You can see the queue.** Under your message: who is working, who is up next, and what each one is doing. Each reply says where it sits, for example "2 of 2 · after Prospecting". The message box tells you before you send when your message will start a relay.
- **It stops when something goes wrong.** If an agent doesn't finish, the next one waits instead of building on a gap. You choose: try it again, start the next agent anyway, or stop. The same happens when an agent ends its turn by asking you a question. Answer it, then carry on.
- **No double work.** An agent can't ask the next one in line to start early. The next one starts on its own, with the result.

## Fixed

- **GitHub Copilot: every message that used the browser failed** with "400 Invalid Value: 'tools'. Function 'browser.browser-browser_back' is not allowed in reserved namespace 'browser'". The built-in browser's name clashed with one OpenAI models keep for themselves. It now works under Copilot.
- **Error messages kept their underscores.** A failure naming something like `browser_back` used to lose its underscore and switch half the sentence into bold italics. Underscores, stars and other marks a message escapes with `\` now show as written.
- **Approval rules apply to reads too.** On the Lobstack and your-own-key engines, a rule like "Anything on Gmail: Don't allow" or "Web browser: Ask" was ignored for calls that only read, such as a Gmail search or a web search. Those calls are now checked against your rules like everything else.
- **A tool's switch no longer overrides a stricter rule.** Setting a tool to Allow used to put that rule above one you'd written like "Post on Slack to #general: Don't allow", which then never applied. A new Allow or Ask now goes below any stricter rule for the same tool.
- **The rule editor no longer saves a hidden channel** on a file or command rule. That hidden channel stopped an Allow from ever applying.

## Repository panel

- **Only the list scrolls.** The explanation at the top and the box for adding a repository stay in place, however many repositories you have.
- **Less crowded.** Who works in a repository and what its commands can reach share one line now, and the full list of reachable hosts shows when you hover. The how-to text under the box only appears when nothing is listed yet.

## Security

- **Node.js 22.23.4** for the engine and the Docker image. This is the October 21 security release, which fixes a Brotli decoder flaw that could run code, plus TLS and DNS hostname-check bypasses.
- **Dependencies patched:**
  - `proxy-addr` 2.0.8
  - `shell-quote` 1.12.0
  - `dompurify` 3.4.17, the library that cleans HTML before it is shown, including the copy inside the diagram renderer
