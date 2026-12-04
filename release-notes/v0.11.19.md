Fixes the layout in 0.11.18.

## Fixed

- **The app opened without its layout.** In 0.11.18 one stylesheet was missing a closing brace, and the production build dropped every style after it: the menu showed as a column of words, the sidebar and Home lost their spacing, and panels like the agents' terminal lost their frame. Everything looks as it should again.
- A new check fails the build if any stylesheet leaves a rule open, so this can't ship again.

Everything new in 0.11.18 is unchanged: the job-first first run, approval rules per agent, model routing you can see and set, and the new connectors.
