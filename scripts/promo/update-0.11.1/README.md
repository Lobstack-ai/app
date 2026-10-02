# 0.11.1 builder update (2026-10-02)

A 50-second, 1920×1080 cut for X, LinkedIn and Facebook. Every frame shows the whole app window, in light theme, on a light stage (lesson 17 in lobstack). Every product frame is the real app in fixture mode. The score is original, synthesised in `score.py`: electric piano, pad, plucks, sub and drums at 120 BPM in D major, nothing sampled. Round one (4:5, cropped to the canvas pane, dark, square-wave music) was rejected.

1. Start the app in fixture mode: `cd packages/ui && npx vite --port 5179`.
2. `node grab.mjs` writes the screens to `shots/` at 2×. Pass a part to grab only that one: `design`, `browser`, `help`, `replay`, `auto` or `term`.
3. `python3 score.py` writes `score.wav`.
4. `node render.mjs video picture.mp4 30` renders the picture (`node render.mjs stills 1,9,20` for a few still frames).
5. Mix the score in:
   ```
   ffmpeg -i picture.mp4 -i score.wav -c:v copy -af loudnorm=I=-14:TP=-1:LRA=9 -c:a aac -b:a 192k -shortest -movflags +faststart out.mp4
   ```

It needs an `assets/` folder beside it with Geist and Geist Mono (woff2) and the nav's dark mark for a light stage (`lobstack-mark-dark.png`, the site's `public/brand/lobstack-mark.png`), exported from the site's nav, never an old wordmark (lesson 16 in lobstack). The screens, the stills and the renders are not committed.

For the next update, copy this folder and change the `SHOTS` list, the lines and the title card. Keep the cuts on 2-second bars so they land on the beat.
