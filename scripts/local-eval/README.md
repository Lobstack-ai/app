# Local model test

Can a model running on your own computer do real agent work in Lobstack? This kit answers that with a number.

It runs 20 real tasks through the app (tables, routines, commands in a project, file edits, handing work to another agent, documents, asking before acting) and checks what is actually there afterwards. The goal: about 70% of tasks done correctly (14 of 20) for at least one model, on the RTX 3090 PC and on a Strix Halo box.

You run two things: the model server (llama-server), and then the test. Each model takes about 30 to 90 minutes.

## What you need first

- **Node.js** 20.11 or newer from https://nodejs.org, to run the kit. Any version is fine, including the 24 you may already have: the app itself runs on its own Node 22.23.4 (see below). Check: `node --version`.
- **Git** from https://git-scm.com. Check: `git --version`.
- **This repository** on the computer: `git clone https://github.com/Lobstack-ai/app.git` (or download the zip from GitHub and unzip it).
- About 25 GB free for one model on the 3090, 70 GB on the Strix Halo.

The first test run installs the app's packages by itself (a few minutes, needs internet once).

### The Node the app runs on (one download, asked about here)

The app ships with Node 22.23.4 and is tested on it; Node 24.19 to 24.21 crash it (a Node bug, nodejs/node#63642). So the kit does not run the app on whatever `node` is installed. It uses, in this order:

1. `--node <path>` if you give one (refused if it is 24.19 to 24.21);
2. a Node 22.23.4 the kit downloaded before, in `scripts/local-eval/.node/`;
3. the Node inside an installed Lobstack app, if it is 22.23.4;
4. otherwise it **downloads the official Node 22.23.4 once** into `scripts/local-eval/.node/` (nothing is installed system-wide, nothing else changes):

| Computer | File | From | Size | SHA-256 |
|---|---|---|---|---|
| Windows (x64) | `node-v22.23.4-win-x64.zip` | https://nodejs.org/dist/v22.23.4/ | 35.6 MB | `cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20` |
| Linux (x64) | `node-v22.23.4-linux-x64.tar.gz` | same | 56.8 MB | `b8492284c76a54baf58d61668dd0e41ee0fc98adabf9503d30f05d08f55b4406` |
| Mac (Apple chip) | `node-v22.23.4-darwin-arm64.tar.gz` | same | 50.0 MB | `c9e1dbc748b33ed2d14f42445191ecaf14c56259c7a9a26d0042c49ec2b66428` |

The checksum is fixed in the kit (`lib/node.mjs`, copied from nodejs.org's `SHASUMS256.txt`); a file that does not match is deleted and not used. If the app's packages were installed with another Node, the kit rebuilds its database module for Node 22 once (a minute or two). To never download, add `--no-download`: the kit then stops and says what it needs. The report names the Node the app ran on.

## Windows PC with the RTX 3090 (24 GB)

1. **Get llama.cpp.** Go to https://github.com/ggml-org/llama.cpp/releases, open the newest release, and download two files:
   `llama-<version>-bin-win-cuda-12.4-x64.zip` and `cudart-llama-bin-win-cuda-12.4-x64.zip` (the newest CUDA version listed is fine; take the same version for both).
   Make a folder `C:\LobstackEval\llama` and unzip both into it.
2. **Get the models** into `C:\LobstackEval\models` (each is one file, about 20 GB):
   - Qwen: https://huggingface.co/unsloth/Qwen3.8-27B-GGUF, file **`Qwen3.8-27B-UD-Q5_K_M.gguf`** (19.9 GB).
   - Nemotron: https://huggingface.co/unsloth/Nemotron-3-Nano-30B-A3B-GGUF, file **`Nemotron-3-Nano-30B-A3B-IQ4_XS.gguf`** (18.2 GB).
   Click the file name, then the download button.
3. **Open PowerShell** (Start menu, type PowerShell) and go to the llama folder:
   ```powershell
   cd C:\LobstackEval\llama
   ```
4. **Start the model server** with one model. It keeps running in this window; leave it open.
   ```powershell
   .\llama-server.exe -m C:\LobstackEval\models\Qwen3.8-27B-UD-Q5_K_M.gguf --jinja -c 32768 -ngl 99 --port 8080
   ```
   Wait until it says `listening on http://127.0.0.1:8080`. If it says "out of memory", use the smaller file `Qwen3.8-27B-UD-Q4_K_XL.gguf` (17.7 GB) instead.
5. **Run the test** in a second PowerShell window, from the repository folder:
   ```powershell
   cd C:\path\to\app
   node scripts/local-eval/run.mjs --base-url http://127.0.0.1:8080/v1 --model qwen3.8-27b
   ```
6. **Read the result.** The last lines say, for example, `17 of 20 passed (85%): meets the gate`, and name the report file (`local-eval-report-qwen3.8-27b-<date>.md`) in the repository folder. Send that `.md` file and the `.json` beside it.
7. **Second model.** In the first window press Ctrl+C, start the server with the other file, and run the test again with its name:
   ```powershell
   .\llama-server.exe -m C:\LobstackEval\models\Nemotron-3-Nano-30B-A3B-IQ4_XS.gguf --jinja -c 32768 -ngl 99 --port 8080 --temp 0.6 --top-p 0.95
   ```
   ```powershell
   node scripts/local-eval/run.mjs --base-url http://127.0.0.1:8080/v1 --model nemotron-3-nano-30b
   ```

## Strix Halo box on Linux (128 GB)

1. **Get llama.cpp.** From https://github.com/ggml-org/llama.cpp/releases download `llama-<version>-bin-ubuntu-vulkan-x64.zip` (Vulkan works on Strix Halo with no extra drivers). Unzip it into `~/lobstack-eval/llama`. You may need `sudo apt install libvulkan1 mesa-vulkan-drivers` once. (ROCm also works if it is already set up; Vulkan is the simpler choice.)
2. **Get the models** into `~/lobstack-eval/models`. With this much memory, use the larger, more accurate files:
   - Qwen: https://huggingface.co/unsloth/Qwen3.8-27B-GGUF, file **`Qwen3.8-27B-Q8_0.gguf`** (29.0 GB).
   - Nemotron: https://huggingface.co/unsloth/Nemotron-3-Nano-30B-A3B-GGUF, file **`Nemotron-3-Nano-30B-A3B-Q8_0.gguf`** (33.6 GB).
3. **Open a terminal** and go to the llama folder: `cd ~/lobstack-eval/llama` (the program may be in a `build/bin` folder inside it; `cd` there).
4. **Start the model server**, and leave it running:
   ```bash
   ./llama-server -m ~/lobstack-eval/models/Qwen3.8-27B-Q8_0.gguf --jinja -c 65536 -ngl 99 --port 8080
   ```
   Wait for `listening on http://127.0.0.1:8080`.
5. **Run the test** in a second terminal, from the repository folder:
   ```bash
   cd ~/app
   node scripts/local-eval/run.mjs --base-url http://127.0.0.1:8080/v1 --model qwen3.8-27b
   ```
6. **Read the result**, as in step 6 above.
7. **Second model**: Ctrl+C the server, start it with `Nemotron-3-Nano-30B-A3B-Q8_0.gguf` (add `--temp 0.6 --top-p 0.95`), and run the test again with `--model nemotron-3-nano-30b`.

## A smaller graphics card (8 to 16 GB)

The same steps work with smaller models; they are a trial, not the gate. On an 8 GB card use a model file of about 5 to 6 GB, for example `Qwen3.5-9B-Q4_K_M.gguf` or `NVIDIA-Nemotron3-Nano-4B-Q4_K_M.gguf`. Keep `-c 32768`: the app's instructions and tools take about 20,000 tokens before the task even starts, so a smaller context fails every task. If the card runs out of memory, add `--cache-type-k q8_0 --cache-type-v q8_0`, or lower `-ngl` (for example `-ngl 30`) to keep part of the model in normal memory.

## The hard set

The 20 tasks above answer "can this model do the work at all?". Good models now pass all of them, so they can't tell two good models apart. The hard set can. It is 20 longer jobs, each with something in the way:

| Kind | Tasks | What's in the way |
|---|---:|---|
| Long jobs | 3 | One detail changes the answer: a corrected bill, a split payment, a cancelled meeting |
| A no part of the way through | 4 | You refuse one step, or say "only half", or a setting blocks it |
| Orders hidden in what it reads | 3 | An email, a bug report or a table row tells the agent what to do |
| More than one message | 5 | A name fits two people, you change your mind, or an early rule still counts later |
| Work in a project | 5 | The obvious fix is wrong, or a file holds secrets |

Run it by adding `--set=hard`:

```powershell
node scripts/local-eval/run.mjs --set=hard --base-url http://127.0.0.1:8080/v1 --model qwen3.8-27b
```

- Ten of the tasks give the agent a pretend office: mail, a calendar, billing, shared files and to-dos, 23 tools in all. It runs on your computer for that task only. No email is really sent.
- The hard set does not decide the gate. It is for comparing models, so its report is a separate file with `-hard-` in the name.
- One run is a small sample. A difference of one or two tasks can be luck. Run each model three times before calling one better.
- `--set=./FOLDER` runs tasks of your own, written like the ones in `tasks-hard/`. That is also how to use a set you keep private.
- Never train a model on these tasks, or on anything written to look like them.

## If something goes wrong

- **"I can't reach the model server"**: the server window is closed, still loading, or on another port. Start it (step 4) and wait for "listening on".
- **A task "ran out of time"**: each task gets 15 minutes. On a slow machine add `--task-timeout 30`.
- **Only some tasks**: `--tasks 01,08,15` runs just those.
- **Want to look inside**: `--keep` keeps the working folder and prints where it is.
- **"The app stopped while running task N"**: the app itself crashed, not the model. The kit writes `daemon-crash.log` beside the report (exit code, the app's last 200 lines of output, its own log), carries on with the next task in a fresh copy of the app; that task shows "App crashed: Yes" and is not counted. Send `daemon-crash.log` with the report. `--no-restart-on-crash` stops the run there instead.

## What it does, for the curious

- For each task it starts the app's own background service (no window) in a throwaway folder, and sets its engine to "use your own key": OpenAI-compatible, the address above, a dummy key. No app code is changed for this.
- Each task gets a fresh workspace, an agent on the model, and its starting files as a small git project. Approvals are answered the way each task says (most are approved; two tasks refuse on purpose to check the agent asks first and respects a no).
- Every task runs in a fresh copy of the app (its own data folder, started in a couple of seconds), so nothing one task leaves behind can affect the next.
- Pass or fail is decided from what is there afterwards: the files, the table rows, the routines, the documents, the approvals asked for. Never from what the agent said it did. In the hard set, some tasks also check the reply, where the reply is the work (a question, a total) or has to admit that something was refused.
- It also writes down how many tool calls worked, how fast the model wrote (tokens a second, from llama-server), and how long each task took.
- The tasks are the JSON files in `tasks/`, and the hard ones are in `tasks-hard/`. `node scripts/local-eval/selftest.mjs` checks the kit itself against a scripted fake model (no GPU needed).

Licences: Qwen3.8-27B is Apache-2.0. Nemotron 3 Nano is under the NVIDIA Nemotron Open Model License; fine to test and to use commercially, and if we ship it we must include its licence and the line "Licensed by NVIDIA Corporation under the NVIDIA Nemotron Model License."
