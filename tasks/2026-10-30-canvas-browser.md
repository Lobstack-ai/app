# The agent's browser lives in the canvas (2026-10-30)

Branch `claude/canvas-browser`. Brandon: "The Agent Browser is a little weird, it opens the Canvas but then
opens an actual browser on computer, which one should it be using? I think the Canvas."

## What it was

- The browser already ran headless by default (`config.ts`), streamed to the canvas by CDP screencast
  (`live.ts`), and Take Over already forwarded click / key / type / paste / scroll / drag / address / history
  through Playwright's mouse and keyboard (CDP `Input.dispatch*` underneath).
- The second browser came from human checks: `session.showForCheck` relaunched the agent's browser HEADED on
  any Mac/Windows desktop (or Linux with a display) while the card went up in the canvas. Two surfaces.
- And it stuck: a check passed in that window wrote `.lobstack-show-window`, so every later run of that
  agent opened a window too, with nobody having asked.
- The reason for the window (tasks/todo.md, 2026-10-20): a site's pass (`cf_clearance`) belongs to the
  browser that passed it; a headless profile may be asked again.

## What it is

- [x] No window by itself: `launch.ts startsInWindow` (headless unless `--headed`, the person's "Open in a
      window" this process, or a profile whose person chose one); checks are shown in the canvas only.
- [x] Old marker no longer read; new `.lobstack-window-chosen` written only when a check passes in a window
      the person opened. Closing that window, or "Keep It in the Canvas", removes it.
- [x] `session.moveBrowser(toWindow)`: relaunch on the same profile, page(s) restored, check page followed.
      Only while the agent is not mid-step (a check is waiting, or the person has taken over).
- [x] Live socket `window {id,on}` → `windowed`; `state` carries `window` / `canWindow`.
- [x] Daemon `browser.window` RPC; `browser.state` relays `window` / `canWindow`. PROTOCOL_VERSION 8 → 9.
- [x] Canvas: Live indicator; "<Agent> is using the browser · <last step>" line; "You're in control" bar with
      Hand Back; check card says "Press Take Over to do it yourself" and offers "Open it in a window";
      "Also open in its own window ... Keep It in the Canvas" while one is open.
- [x] The canvas opens on the browser when a live run on screen first uses a browser tool: once per run, no
      keyboard focus taken, behind a tab the person is reading, not on a narrow window unless already open.
- [x] Fixtures: `?help=check` (a made-up human check you can tick with Take Over), `browser.window`.

## Review

- Tests: browser (incl. a headed move under `xvfb-run`), server, core, ui suites green.
- Not done: the sign-in window from an agent's profile ("Sign in to a website") and from a Needs You check
  note still opens a real window. Both are pressed by the person on purpose; moving them into the canvas
  needs the agent's browser running outside a run, which is a bigger change.
