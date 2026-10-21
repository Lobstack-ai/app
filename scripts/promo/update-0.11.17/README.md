# 0.11.17 builder update (2026-10-20)

A 46-second, 1920×1080 cut for X, LinkedIn and Facebook, made from the 0.11.1 folder. Whole app window, light theme, light stage; every product frame is the real app in fixture mode. The score is `score.py` from 0.11.1 re-cut to 46 s (break 36–40, outro from 40). Type follows the site v2: Helvetica Neue display (TeX Gyre Heros, its metric twin, when rendering on Linux), Inter, Geist Mono; the lockup is the nav's `lobstack-mark-ink.png` plus the word.

1. `cd packages/ui && npx vite --port 5179`
2. `node grab.mjs` (or `gate,home,eng,approvals,approve`) writes `shots/` at 2×. The orb beats are frame sequences.
3. `python3 score.py` writes `score.wav`.
4. `node render.mjs video picture.mp4 30`, then
   ```
   ffmpeg -i picture.mp4 -i score.wav -c:v copy -af loudnorm=I=-14:TP=-1:LRA=9 -c:a aac -b:a 192k -shortest -movflags +faststart lobstack-0.11.17.mp4
   ```

`assets/` needs `geist-mono-latin.woff2` (`base64 -d ../mono.b64`) and the site's `public/brand/lobstack-mark-ink.png`. Shots, stills and renders are not committed.

Not shown: the gold "approved" orb. In fixtures it is 16 px and too small to read at 1080p, so the approve beat shows the plan starting work instead.
