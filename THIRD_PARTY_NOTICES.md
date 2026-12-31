# Third-party notices

This file is for source code, fonts and other material that was **copied into
this repository** from another project, together with the notice its licence
asks us to keep.

Packages installed from npm or crates.io are not listed here. They keep their
own licence files inside their package, and `node scripts/oss-audit.mjs` lists
them by licence. A notice file generated for the installers is on the
open-source launch checklist (docs/open-source/READINESS.md, item L4).

When you copy code from another project:

1. Add a section below, or add to an existing one: the project, its upstream
   URL and commit, and every file in this repository that holds code from it.
2. Keep any copyright header the copied file had.
3. Put the project's licence text below, exactly as it was published.

---

## Hermes Agent (Nous Research)

- Upstream: https://github.com/NousResearch/hermes-agent
- Licence: MIT
- Reference commit: `0f602c5` (the one the agent-OS plan was read against)

**Files in this repository holding Hermes Agent code: none.**

Checked on 2026-12-02 by searching the whole tree for Hermes and Nous Research
and reading every hit. The mentions are of two kinds, and neither is copied
code:

- Hermes Agent as one of the outside agents Lobstack can run over ACP
  (`packages/runtime/src/acpAgents.ts` holds its catalogue entry, with the
  launch command from Hermes' own documentation, and other files name it in
  comments and UI text). That's running Hermes as a separate program, not
  copying it.
- `packages/server/src/checkpoints.ts`, Undo for the files an agent changed,
  takes the idea of Hermes' checkpoints and implements it independently in
  TypeScript on git. No Hermes code was copied or translated.

The agent-OS plan (2026-11-22) ports ideas from Hermes Agent into this
codebase's TypeScript. That includes the ACP adapter, the API server's run
events, approvals, checkpoints, cron and the background review. If a change
copies or closely translates Hermes code instead of reimplementing the idea,
list its files here in the same pull request, like this:

```
- packages/runtime/src/acp.ts: ACP client loop, from agent/acp_client.py (0f602c5)
```

Using a protocol, an event name or a published contract (the OpenRPC gateway
contract, for example) for compatibility is not copying code. Still, name the
source in the file's header comment.

```
MIT License

Copyright (c) 2025 Nous Research

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Fonts

These files are copied into the repository and served by the app itself:

| Files | Font | Licence |
|---|---|---|
| `packages/ui/public/fonts/familjen-grotesk-latin.woff2` | Familjen Grotesk, by Familjen STHLM AB | SIL Open Font License 1.1 |
| `packages/ui/public/fonts/geist-latin.woff2` | Geist, by Vercel | SIL Open Font License 1.1 |
| `packages/ui/public/fonts/jetbrains-mono-400.woff2`, `jetbrains-mono-500.woff2` | JetBrains Mono, by JetBrains | SIL Open Font License 1.1 |

`packages/server/src/outputs/fonts.ts` embeds the same faces, base64-encoded,
for rendered documents.

The OFL allows bundling and embedding. It asks that the font's copyright notice
and the licence travel with it, and that a modified version not use the
Reserved Font Name. Adding the full OFL text for each family is item L4 on the
launch checklist.

## Brand marks of connected services

`scripts/brand-svgs/` and `scripts/brand-images/` hold logos of the services the
connectors reach. Each one is copied from an openly licensed icon set or from
the company's own site, and its source and licence are listed in `scripts/brand-svgs/README.md`. The trademarks stay with their
owners. We use the marks only to name the service a connector connects to.

## Brand marks of runtimes

`packages/ui/src/lib/runtimeMarks.ts` holds single-colour marks for the agent
programs Settings › AI & Usage › Runtime lists (Claude, OpenAI, GitHub Copilot,
Google Gemini, Cursor, Mistral AI, JetBrains, OpenCode, Qwen, Cline, Kimi,
CodeBuddy). They are copied unmodified from
[Simple Icons](https://simpleicons.org) 15.22.0 and 16.32.0, which is CC0-1.0;
the GitHub Copilot mark there comes from Primer Octicons (MIT, © GitHub, Inc.).

The Hermes Agent mark is Hermes Agent's own icon, `assets/icon-master.svg` in
[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent),
under the MIT License, Copyright (c) 2025 Nous Research. Its single path is
kept, scaled to 24×24, rounded to 0.1 and with specks smaller than 0.15
removed; the white background tile is dropped so it draws in the text colour.
The MIT License text is in the Hermes Agent section above.

The
trademarks stay with their owners. We use the marks only to name the product a
runtime runs, never to suggest an endorsement. A runtime without a
clean-licensed mark is shown with its initials.

---

## models.dev

- Upstream: https://github.com/anomalyco/models.dev
- Licence: MIT

**Files in this repository holding models.dev material:**

- `packages/server/src/models/catalogData.ts`: its list of models, sellers and prices, cut down
- `packages/server/src/models/bundled.json`: the same, for the makers the picker shows
- `packages/ui/public/models/`: logos of model makers and sellers

A logo belongs to the company it stands for. It is shown unchanged in shape, only
to say whose model it is, and doesn't mean that company made or backs Lobstack.

```
MIT License

Copyright (c) 2025 models.dev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## LobeHub Icons

- Upstream: https://github.com/lobehub/lobe-icons (`@lobehub/icons-static-svg` 1.107.0)
- Licence: MIT

**Files in this repository holding LobeHub material:** the logos in
`packages/ui/public/models/` for the makers listed in `LOBE` in
`scripts/gen-model-catalog.ts`.

```
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Phonon, by Gradium

- Upstream: https://huggingface.co/gradium/phonon-31m-en,
  https://huggingface.co/gradium/phonon-voices and
  https://github.com/gradium-ai/xn-ptts
- Licence: Apache-2.0 for the model and its voices; MIT or Apache-2.0 for the
  runtime (npm `phonon-tts`)

**In this repository:** `packages/ui/public/voices/*.mp3`, twelve short
recordings made with that model and those voices, so each can be heard before
anything is downloaded.

The model, its voices and its runtime are not in this repository or in the
installers. LobstackOS downloads them to a person's computer when they ask for
Lobstack's voice (`packages/server/src/voice/speak.ts`), from the addresses
above, each checked against the checksum written there.

The licence is at https://www.apache.org/licenses/LICENSE-2.0.
