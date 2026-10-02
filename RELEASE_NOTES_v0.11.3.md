A canvas with tabs that shows what your bots are doing: designs at their real size, a browser you can drive like your own, and automations you can read, edit and run step by step. Plus a terminal, a better skills picker, and bots that have a tool for everything they are asked to do.

0.11.1 and 0.11.2 were never released: their Mac and Windows builds failed. 0.11.3 is everything below, plus those fixes.

## The canvas has tabs

Files, a bot's browser, routines, workflows and runs open side by side in tabs beside the conversation, so watching a bot browse no longer closes the file it is writing.
- A file a bot posts while you read another tab opens behind it, with a dot until you look.
- A new version of a file replaces its own tab.
- With the canvas focused, Ctrl+Tab moves between tabs and Ctrl/⌘+W closes one. The ⋯ menu closes the others or all.

**Files**
- **Restore This Version:** looking at an older version, one click makes it the newest. Nothing is lost; every version stays.
- **Zoom and pan** pages, designs, apps, pictures and diagrams: Fit, 100%, Ctrl/⌘+scroll or pinch, and Space-drag to move around.
- **Point:** click an element in a page, design or app, then **Ask for a Change** about just that element.

**Designs**
- A design shows at its real size, with its format and page ("Story · 1080 × 1920 · Page 1 of 2").
- **Palette** lists its colours and fonts. **Keep This Palette** makes new designs start from it.
- Ask for options ("show me three") and they appear side by side. **Use This** picks one; the others stay as versions.
- Editing a design's page now updates its PNG and PDF too. Before, the exports kept the old picture.

## The browser, live

- **See what the bot is doing:** each click lands with a ripple and an outline round the element, and a list beside the page names every step ("Clicked “Sign in”", "Typed into “Search”").
- **Drive it properly** after **Take Over**: an address bar, Back, Forward and Reload, right-click, double-click, drag, every key with Ctrl, Alt, Shift or ⌘, and paste.
- **A bot asks for you** at a sign-in, a one-time code or a payment instead of guessing. The browser opens with its reason; **Take Over**, do the step, **Hand Back**, and it carries on. **Not Now** tells it to find another way.
- **Replay the Browser** on a finished run steps through every page it saw, like a filmstrip.

## Automations you can read

Open a routine or trigger in the canvas and it reads as a recipe: **When** → **Who** → **Does** → **Asks before** → **Posts to** → **If missed**. **Edit** changes it in place.
- **History** lists every run with its result, time, cost and duration.
- **Dry Run** does the real look-ups but changes nothing. Each step lists what it would have done ("Would have: Add 5 rows to Leads").
- **If missed:** when the computer was asleep at run time, choose Ask (as before), Run Once, Run All or Skip.

## Workflows

A routine can now have steps. Each step has its own instruction, and can use another bot, fewer tools, a stricter approval, an **Only if** condition or a **For each**.
- Drag steps to reorder them, or start from **Split Into Steps**.
- While it runs, each step lights up with its result and cost. A step waiting on you says so.
- If a step fails, **Resume From Here**.
- A delegated job's plan can be kept with **Save as Workflow**.

## A terminal

**View › Terminal**, the terminal button in the top bar, or Ctrl+` opens a terminal under the view.
- It starts in the bot's working copy when opened from its conversation.
- Its **Bots** tab shows every command a bot runs as it runs, with secrets blanked out.
- Only the person at the computer can open it.

## Bots have the right tools

- Asking a bot to add to a table now works, even in a conversation where its last job stopped while planning. Before, it could say "I don't have access to the add_rows tool in this session".
- New tools:
  - add rows without duplicates;
  - read and post in channels the bot belongs to;
  - run its own routines;
  - say which connectors are missing and how to connect them;
  - report its own spend.
- Bots can also change what they built: table columns, their routines, skills and files. Every such change asks you first.
- When a tool is not available, the bot says why and what you can do, instead of handing you the job.
- A routine learned from a run that only looked something up can now also write its results.

## Fixes and smaller changes

- **Windows terminal:** the Windows build now ships the terminal. Its native part has a different file name on Windows, and the build had been leaving it out.
- **Mac and Windows builds:** two of the app's source files had names that differ only in capital letters. Mac and Windows treat those as the same file, so the app failed to build there.

- **Retries:** a model host that is busy for a moment ("Service temporarily unavailable") is asked again up to three times. If it still refuses, the error names the host.
- **Spend:** counts every token the vendor bills, including cache writes and calls cut short. The month follows your clock.
- **Skills:** picking skills for a bot shows its skills first, with a search for the rest of the workspace and the library.
- **Routines** a bot makes run on your clock.
- **Billing:** a colleague's answer is billed to the client of the run that asked.
- **Runs:** export includes every matching run, however many there are.
- **Export:** conversations export as Markdown or JSON.
- **Logo:** the workspace logo stays inside its box in Appearance.
- **Library:** fits beside the canvas.
- **Out of rounds:** a turn that runs out of tool rounds answers with what it has instead of failing.

## Upgrading

Your bots, threads, keys and settings are untouched. The app updates its own database the first time it starts (two small additions, for workflows and dry runs).
