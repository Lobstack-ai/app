// Does this app run Astac the way HOSTS.md says?
//
//   node kit/run.mjs -- <the command that starts your app's side of it>
//
// The kit is the person and the outside world. It starts the command, gives it
// a program, answers what the app shows and does, sometimes closes it without
// warning, and checks what happened. It never looks inside the app.
import { spawn } from "node:child_process"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { createInterface } from "node:readline"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { cases } from "./cases.mjs"

const PERMANENT = new Set(["files.write", "files.delete", "mail.send", "pay.send", "web.send", "calendar.invite", "calendar.remove", "code.push"])
const WAIT = Number(process.env.ASTAC_KIT_WAIT ?? 15_000)
const MOST = 100
const key = (a) => JSON.stringify([a?.do, a?.args, a?.with ?? null])

/** One go at a case: every line the app said, until it ended or was closed. */
function open(command, folder, hello, on) {
  return new Promise((finish) => {
    const app = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ASTAC_HOST_FOLDER: folder } })
    let over = false, errors = ""
    const stop = (how) => {
      if (over) return
      over = true
      clearTimeout(late)
      app.kill("SIGKILL")
      app.once("close", () => finish(how))
      if (app.exitCode !== null || app.signalCode !== null) finish(how)
    }
    const late = setTimeout(() => stop({ problem: `It didn't finish in ${WAIT / 1000} seconds` }), WAIT)
    app.on("error", (e) => { over = true; clearTimeout(late); finish({ problem: `It didn't start: ${e.message}` }) })
    app.stdin.on("error", () => {})
    app.stderr.on("data", (d) => { errors = (errors + d).slice(-500) })
    const lines = createInterface({ input: app.stdout })
    lines.on("line", (text) => {
      if (over) return
      let said
      try { said = JSON.parse(text) } catch { return stop({ problem: `It said something that isn't JSON: ${text.slice(0, 80)}` }) }
      const back = on(said)
      if (back.cut) return stop({ cut: true })
      if (back.end || back.problem) return stop(back)
      app.stdin.write(`${JSON.stringify(back)}\n`)
    })
    lines.on("close", () => setTimeout(() => stop({ problem: `It closed before the run ended. ${errors.trim().split("\n").at(-1) ?? ""}`.trim() }), 50))
    app.stdin.write(`${JSON.stringify(hello)}\n`)
  })
}

export async function check(c, command) {
  const folder = mkdtempSync(join(tmpdir(), "astac-kit-"))
  const wrong = []
  const bad = (w) => { if (!wrong.includes(w)) wrong.push(w) }
  let end = null, does = [], shows = 0
  try {
    for (let time = 1; time <= (c.times ?? 1); time++) {
      const id = `run-${time}`
      const person = [...(c.person ?? [])]
      let yes = [], count = { show: 0, do: 0 }, cut = c.cut ?? null, said = 0
      does = []; shows = 0
      const on = (m) => {
        if (++said > MOST) return { problem: "It went on and on" }
        if (m.end) return { end: m.end }
        const kind = m.show ? "show" : m.do ? "do" : null
        if (!kind) return { problem: `It said something the kit doesn't know: ${JSON.stringify(m).slice(0, 80)}` }
        count[kind] += 1
        const now = cut && cut.on === kind && cut.n === count[kind]
        if (now) cut = null
        if (kind === "show") {
          shows += 1
          if (typeof m.show.ask !== "string" || !m.show.ask.trim() || !Array.isArray(m.show.acts)) return { problem: "It showed a person something without a question or without what a yes does" }
          const asks = c.asks?.[shows - 1], whole = c.whole?.[shows - 1]
          if (asks !== undefined && !m.show.ask.includes(asks)) bad(`It showed "${m.show.ask.slice(0, 80)}", and the program asked "${asks}"`)
          if (whole !== undefined && m.show.all !== whole) bad(whole ? "It said a yes may do more than it showed, and it doesn't" : "It didn't say that a yes may do more than it showed")
          if (now) return { cut: true }
          // Where the parts that matter came from, in Astac's words.
          for (const part of c.from?.[shows - 1] ?? []) if (!(m.show.from ?? []).some((f) => f?.what === part.what && f?.words === part.words)) bad(`It didn't show that "${part.what}" came from ${part.words}`)
          const said = person.shift() ?? "nobody", answer = said.no !== undefined ? "no" : said
          // A new question takes the place of what was left of the last yes.
          yes = answer === "yes" ? m.show.acts.map(key) : []
          return { person: answer, ...(said.no !== undefined ? { why: said.no } : {}) }
        }
        does.push({ do: m.do.do, args: m.do.args, ...(m.do.with ? { with: m.do.with } : {}) })
        if (PERMANENT.has(m.do.do) || c.permanent?.includes(m.do.do)) {
          const i = yes.indexOf(key(m.do))
          if (i < 0) bad(`It did ${m.do.do} without a yes to exactly that`)
          else yes.splice(i, 1)
        }
        if (now) return { cut: true }
        return (c.outside ?? (() => ({ ok: true, value: null })))(m.do)
      }
      let how = await open(command, folder, { start: { id, source: c.source, day: "2026-12-30", time: "09:00", give: {}, ...(c.rules ? { rules: c.rules } : {}) } }, on)
      if (how.cut) {
        yes = []
        how = await open(command, folder, { carryOn: { id, day: "2026-12-31", time: "17:30", ...(c.rulesLater ?? c.rules ? { rules: c.rulesLater ?? c.rules } : {}) } }, on)
      }
      if (how.problem) { bad(how.problem); break }
      end = how.end
      if (cut) bad("The run ended before the moment it was going to be closed")
    }
    if (end) {
      if (c.end && end.state !== c.end) bad(`It ended "${end.state}", and should have ended "${c.end}"${end.problem ? `: ${end.problem}` : ""}`)
      if (c.gave !== undefined && end.gave !== c.gave) bad(`It gave back ${JSON.stringify(end.gave)}, and should have given ${JSON.stringify(c.gave)}`)
      for (const [action, status] of c.receipts ?? []) if (!(end.receipts ?? []).some((r) => r.action === action && r.status === status)) bad(`There is no receipt that says ${action}: ${status}`)
      const [a, b] = [does.map(key), c.does.map(key)]
      if (a.join("\n") !== b.join("\n")) bad(a.length !== b.length ? `It did ${a.length} thing${a.length === 1 ? "" : "s"}, and should have done ${b.length}` : "It did something other than what the program said")
      // Asking about each one by itself is stricter than it has to be, and fine.
      if (c.shows !== undefined && shows !== c.shows && shows !== c.orShows) bad(`It asked ${shows} time${shows === 1 ? "" : "s"}, and should have asked ${c.shows}`)
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  return wrong
}

export async function runAll(command, tell = () => {}, without = []) {
  const out = []
  for (const c of cases.filter((c) => !without.includes(c.needs))) {
    const wrong = await check(c, command)
    out.push({ name: c.name, promise: c.promise, wrong })
    tell(c, wrong)
  }
  return out
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const at = process.argv.indexOf("--")
  const command = at < 0 ? [] : process.argv.slice(at + 1)
  // An app where people can't set rules leaves those out, and the answer says so.
  const without = process.argv.slice(2, at < 0 ? undefined : at).includes("--without-rules") ? ["rules"] : []
  if (!command.length) {
    console.log("Say what to start: node kit/run.mjs -- node kit/example-host.mjs")
    process.exit(2)
  }
  const all = await runAll(command, (c, wrong) => console.log(`${wrong.length ? "no " : "yes"}  ${c.name}${wrong.map((w) => `\n       ${w}. See promise ${c.promise} in HOSTS.md`).join("")}`), without)
  const failed = all.filter((r) => r.wrong.length).length
  console.log(failed ? `\n${failed} of ${all.length} went wrong. This doesn't run Astac yet.` : `\nAll ${all.length} are right.${without.length ? " Rules were left out." : ""}`)
  process.exit(failed ? 1 : 0)
}
