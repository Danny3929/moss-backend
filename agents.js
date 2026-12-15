// Agents board (2026-11-26): which project agents are working now, what each did last, and when the next runner check is.
// board() is read-only (runner/logs/*.jsonl, runner/locks, runner/STOP, each PROJECT.json). setSwitch() is the only writer:
// id "all" creates/deletes runner/STOP; a project id sets auto.on in its PROJECT.json. A run already going is not killed.
const fs = require("fs"), path = require("path");
const P = require("./projects.js");
const DIR = path.join(__dirname, "runner"), LOGS = path.join(DIR, "logs"), LOCKS = path.join(DIR, "locks"), STOP = path.join(DIR, "STOP");
const EXCLUDE = new Set((process.env.MOSS_RUNNER_EXCLUDE || "").split(",").map(s => s.trim()).filter(Boolean));   // project ids kept out of the runner; same list as runner/run.js
const TICK_MIN = 1;                                   // the timer: every minute (was 15), all day (runner works only while Moss is on and usage is above the floor)
const STALE_LOCK_MS = 3 * 60 * 60 * 1000;

function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } }
function recentRecords() {                            // last 2 days of runner log lines, oldest first
  let files = []; try { files = fs.readdirSync(LOGS).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-2); } catch {}
  const out = [];
  for (const f of files) { let txt = ""; try { txt = fs.readFileSync(path.join(LOGS, f), "utf8"); } catch {}
    for (const l of txt.split("\n")) { if (!l) continue; try { const r = JSON.parse(l); if (!r.dry) out.push(r); } catch {} } }
  return out;
}
function nextSlot(now) { const q = TICK_MIN * 60000; return new Date(Math.floor(now / q) * q + q).toISOString(); }
const clean = s => String(s || "").replace(/\s+/g, " ").trim();
function runnerLive() {                               // is a runner process alive right now?
  // 2026-12-10: projects run side by side, each run in its own process holding <project>.lock (the old single _runner.lock
  // only exists while an older runner finishes)
  let names = []; try { names = fs.readdirSync(LOCKS).filter(f => /\.lock$/.test(f) && f !== "_dispatch.lock"); } catch {}
  return names.some(f => { try { const pid = Number(fs.readFileSync(path.join(LOCKS, f), "utf8")); const m = fs.statSync(path.join(LOCKS, f)).mtimeMs;
    return Date.now() - m < STALE_LOCK_MS && alive(pid); } catch { return false; } });
}

// I-196: why a switched-on agent is not running right now, in plain words (or "" when it should start at the next tick).
// Only skips from the last few minutes count: the runner ticks every minute, so an older skip is no longer the reason.
const FRESH_MS = 5 * 60e3;
const clock = iso => { const d = new Date(iso); return isNaN(d) ? "" : String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
function idleWhy(recs, mine, lastSkip, lastStart, lastDone, now) {
  const after = x => (!lastDone || x.at > lastDone.at) && (!lastStart || x.at > lastStart.at);
  // reasons that stop every project (the runner logs them once, under the first project, then stops for that tick)
  const g = recs.filter(x => x.mode === "skip" && /usage|Moss app is not running/.test(x.why || "")).pop();
  const gNewer = g && !recs.some(x => (x.start || x.done) && x.at > g.at);
  if (g && gNewer && now - Date.parse(g.at) < FRESH_MS && after(g)) {
    if (/Moss app is not running/.test(g.why)) return "Paused: the Moss app on the laptop is closed";
    const m = /^(.*?) usage has ([\d.]+)% left \(floor ([\d.]+)%\)/.exec(g.why);
    if (m) return "Paused: " + m[1] + " usage has " + m[2] + "% left (agents stop below " + m[3] + "%). Goes on by itself when usage is back";
    return "Paused: " + g.why;
  }
  if (!lastSkip || !after(lastSkip) || now - Date.parse(lastSkip.at) >= FRESH_MS) return "";
  const w = lastSkip.why || "";
  if (/page changed/.test(w)) return "Waits 10 min because a chat just changed its page";
  if (/ticked no step/.test(w)) { const t = lastSkip.nextAt || (/next try in (\d+) min/.exec(w) ? new Date(Date.parse(lastSkip.at) + 60e3 * Number(RegExp.$1)).toISOString() : "");
    return "Resting until " + (clock(t) || "later") + ": its last runs finished no step and changed no files. Changing its page wakes it"; }
  if (/every open step waits for \w+/.test(w)) return "Every open step waits for you (see its waiting items)";
  if (/daily budget/.test(w)) return "Today's agent budget is spent: " + w.replace(/^daily budget spent /, "") + ". Starts again after midnight";
  if (/last run failed/.test(w)) return "Its last run failed: tries again 30 min after it";
  if (/approval lapsed/.test(w)) return "Plan approval ran out: " + w.replace(/^approval lapsed /, "");
  if (/already running|another runner/.test(w)) return "";
  return "Not started: " + w;
}

// I-197: during a run, how the agent's latest design is doing with the Overseer
function reviewNote(id, since) {
  try { const R = require("./runner/review.js"), rv = R.records().filter(x => x.project === id && Date.parse(x.at) >= Date.parse(since)).pop();
    if (!rv) return "";
    return rv.verdict === "fix" ? ", in design review: round " + rv.round + " needs fixes"
      : rv.verdict === "pass" ? ", design passed by the Overseer"
      : rv.verdict === "limit" ? (rv.why === "unchanged" ? ", stuck on the Overseer's fixes, sent to you" : ", design sent to you after " + (rv.rounds || R.MAX_ROUNDS) + " failed reviews") : "";
  } catch { return ""; }
}
function board() {
  const recs = recentRecords(), live = runnerLive(), stopAll = fs.existsSync(STOP), now = Date.now();
  const rows = [];
  for (const p of P.list()) {
    const r = { id: p.id, name: p.name, state: "idle", label: "", since: null, last: null, next: null };
    let prof = null; try { prof = P.readProfile(p); } catch {}
    const mine = recs.filter(x => x.id === p.id);
    const lastStart = mine.filter(x => x.start).pop(), lastDone = mine.filter(x => x.done).pop(), lastSkip = mine.filter(x => x.mode === "skip").pop();
    if (lastDone) r.last = { at: lastDone.at, mode: lastDone.mode, ok: !!lastDone.ok, cost: lastDone.cost, turns: lastDone.turns, text: clean(lastDone.summary).slice(-260) };
    const running = live && lastStart && (!lastDone || lastDone.at < lastStart.at) && now - Date.parse(lastStart.at) < STALE_LOCK_MS
      && fs.existsSync(path.join(LOCKS, p.id + ".lock"));
    const plan = prof && prof.plan, left = plan ? plan.steps.filter(s => !s.done).length : 0;
    if (plan) r.plan = { state: plan.state, total: plan.steps.length, done: plan.steps.length - left };
    r.mouse = !!(prof && prof.auto && prof.auto.mouse);
    if (running) { r.state = "working"; r.label = (lastStart.mode === "plan" ? "Writing its next plan" : "Working on its plan") + reviewNote(p.id, lastStart.at); r.since = lastStart.at; r.model = lastStart.model; }
    else if (EXCLUDE.has(p.id)) { r.state = "excluded"; r.label = "Left out on purpose"; }
    else if (prof && prof.auto && prof.auto.on === false) { r.state = "off"; r.label = "Won't run until you start it"; }
    else if (stopAll) { r.state = "stopped"; r.label = "Switched on, but the emergency stop holds every agent"; }
    else if (plan && plan.state === "proposed") { r.state = "needs-ok"; r.label = "Plan waits for your OK"; }
    else if (plan && plan.state === "stopped") { r.state = "stopped"; r.label = "You stopped the plan"; }
    else if (plan && plan.state === "approved" && left) { r.state = "queued"; r.label = "Approved, " + left + " step" + (left === 1 ? "" : "s") + " left"; r.next = nextSlot(now); }
    else { r.state = "queued"; r.label = plan && plan.state === "done" ? "Plan finished: writes the next plan" : "No plan yet: writes one"; r.next = nextSlot(now); }
    if (r.state === "queued") { const why = idleWhy(recs, mine, lastSkip, lastStart, lastDone, now); if (why) { r.label += ". " + why; r.idle = why; } }
    rows.push(r);
  }
  // Older runs: the board only reads the last 2 days, so a project that ran last week showed "No run yet". Look further back (30 days) for those.
  const missing = new Set(rows.filter(r => !r.last).map(r => r.id));
  if (missing.size) { let files = []; try { files = fs.readdirSync(LOGS).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-30, -2).reverse(); } catch {}
    for (const f of files) { if (!missing.size) break; let txt = ""; try { txt = fs.readFileSync(path.join(LOGS, f), "utf8"); } catch {}
      const lines = txt.split("\n"); for (let i = lines.length - 1; i >= 0 && missing.size; i--) { let x; try { x = JSON.parse(lines[i]); } catch { continue; }
        if (!x || x.dry || !x.done || !missing.has(x.id)) continue; missing.delete(x.id);
        rows.find(r => r.id === x.id).last = { at: x.at, mode: x.mode, ok: !!x.ok, cost: x.cost, turns: x.turns, text: clean(x.summary).slice(-260) }; } } }
  const order = { working: 0, queued: 1, "needs-ok": 2, off: 3, stopped: 4, excluded: 5, idle: 6 };
  rows.sort((a, b) => (order[a.state] - order[b.state]) || a.name.localeCompare(b.name));
  const onCount = rows.filter(r => r.state !== "off" && r.state !== "excluded").length;
  return { now: new Date(now).toISOString(), runnerRunning: live, stopAll, onCount, offCount: rows.filter(r => r.state === "off").length, nextCheck: nextSlot(now), schedule: "every minute, whenever Moss is on and usage is above 5%", agents: rows };
}
// 2026-12-05 (each project needs its own start/stop): "all" now flips auto.on in every project instead of the STOP file,
// so one project can be started again without starting the rest. The STOP file stays only as an emergency brake ("brake").
function setSwitch(id, on) {
  if (typeof on !== "boolean") throw new Error("Say whether to start or stop.");
  if (id === "brake") {
    if (on) { try { fs.unlinkSync(STOP); } catch (e) { if (e.code !== "ENOENT") throw e; } }
    else fs.writeFileSync(STOP, "Emergency stop from the Agents screen " + new Date().toISOString() + "\n");
    return { brake: true, on };
  }
  if (id === "all") {
    const ids = [];
    for (const p of P.list()) { if (EXCLUDE.has(p.id)) continue;
      const cur = P.readProfile(p); if (cur.auto.on !== on) { P.setProfile(p, "auto", Object.assign({}, cur.auto, { on })); ids.push(p.id); } }
    return { all: true, on, changed: ids };
  }
  const p = P.byId(id); if (!p) throw new Error("Unknown project.");
  if (EXCLUDE.has(p.id)) throw new Error("This project is left out of the runner on purpose.");
  const cur = P.readProfile(p); P.setProfile(p, "auto", Object.assign({}, cur.auto, { on }));
  return { id: p.id, on };
}
module.exports = { board, setSwitch, idleWhy };
