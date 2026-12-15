// Project mode helpers, shared by the Moss desktop app and the phone server (identical copies: moss-chat/projects.js and moss-remote/projects.js).
// Projects live in ~/.openclaw/moss-projects.json. Per-project files (all plain markdown, in the project folder):
//   CLAUDE.md "## Mistakes log"  one-line rules          NOTES.md      what the AI got wrong, bugs
//   DECISIONS.md                 one line per decision   REVIEW.md     spaced-review cards (Leitner boxes)
//   PROJECT.json                 the project page (goal, done-list, milestones, checklist, files, rules): one profile per project
//   CHECKLIST.md                 (old) per-task done lists, imported into PROJECT.json once   .plan-approved  marker read by the plan-first hook
// Shared by all projects: ~/moss-remote/IMPROVEMENTS.json, the Moss improvements list (see impTag).
const fs = require("fs"), os = require("os"), path = require("path");

const FILE = process.env.MOSS_PROJECTS_FILE || path.join(os.homedir(), ".openclaw", "moss-projects.json");
const HOME_DIR = process.env.MOSS_PROJECTS_DIR || path.join(os.homedir(), "moss-projects");   // new projects get a folder here
const KINDS = ["software", "learning", "general"];
const STEPS = ["SPEC", "PLAN", "SLICE", "RUN", "READ", "COMMIT"];
const PLAN_VALID_MS = 60 * 60 * 1000;           // old style: Approve with no saved plan unlocks file edits for one hour
const WHOLE_PLAN_MS = 10 * 365 * 24 * 60 * 60 * 1000;   // a saved numbered plan, once approved, unlocks edits until its last step is done or the user stops it (no time cap, 2026-11-25)
const PLAN_MAX_STEPS = 100;                     // long plans, so the project agents can work for days without a new OK
const BOX_DAYS = [1, 3, 7, 14, 30];             // spaced review: days until a card is due again, by box

function readRegistry() { try { const l = JSON.parse(fs.readFileSync(FILE, "utf8")); return Array.isArray(l) ? l : []; } catch { return null; } }
function writeRegistry(l) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE + ".tmp", JSON.stringify(l, null, 2)); fs.renameSync(FILE + ".tmp", FILE); }
function list() {
  let l = readRegistry();
  if (l === null) {   // first run: start with an empty project list
    l = [];
    try { writeRegistry(l); } catch {}
  }
  return l.filter(p => p && /^[\w-]{1,24}$/.test(p.id) && p.name && p.cwd);
}
const byId = id => list().find(p => p.id === id) || null;

// the text sent to Claude ahead of each message in a project chat
function tag(p, userText) {   // userText: the user's message (a short "ok" approves a waiting plan). The old loop step is no longer sent: nobody set it.
  let pg = "";
  let ev = ""; try { ev = replyTo(p, userText); } catch {}
  try {
    const v = view(p), bits = [];
    const s = v.status, wo = v.waiting.filter(w => !w.done), wd = v.waiting.filter(w => w.done), qo = (v.queue || []).filter(q => !q.done);
    if (v.goal) bits.push("Goal: " + v.goal);
    if (v.due) bits.push("Deadline: " + v.due + " (" + (v.daysLeft < 0 ? -v.daysLeft + " days late" : v.daysLeft + " days left") + ")");
    const cur = v.milestones.find(m => m.s === "late") || v.milestones.find(m => m.s === "active");
    if (cur) bits.push((cur.s === "late" ? "Behind schedule on: " : "Current milestone: ") + cur.t);
    if (v.constraints) bits.push("Limits: " + v.constraints);
    if (v.help) bits.push("How the user wants help: " + v.help);
    pg = (bits.length ? " " + bits.join(". ") + "." : "")
      + " The project page is the file PROJECT.json in this folder. If the user asks to change it (milestones, checklist, deadline, files, rules), edit that file, keep it valid JSON with the same keys, and say exactly what you changed."
      + " Where we are now: " + (s.at ? "done lately: " + (s.done || "-") + "; next: " + (s.next || "-") + "; blocked by: " + (s.blocked || "nothing") + " (written " + s.at.slice(0, 16).replace("T", " ") + " UTC)" : "not written yet") + "."
      + " Waiting on the user: " + (wo.length ? wo.map(w => "[" + w.id + "] " + w.t).join("; ") : "nothing") + "."
      + (wd.length ? " The user ticked these as done; check each is really done, then remove it from the list (or untick it and say why): " + wd.map(w => "[" + w.id + "] " + w.t).join("; ") + "." : "")
      + " KEEP THE PAGE CURRENT: at the end of every reply that moves the work forward (something finished, a new next step, a new blocker), edit PROJECT.json: set \"status\" to {\"done\": what was finished lately, \"next\": the very next step, \"blocked\": what blocks it or \"\", \"at\": the current time, which is " + new Date().toISOString() + " (UTC) when this message was sent}, one short plain sentence each;"
      + " keep \"waiting\" as the list of things only the user can do ({\"id\", \"t\": the action in a few words, \"at\": YYYY-MM-DD, \"done\": false}); add items when you need the user, remove them once you have checked they are done;"
      + " tick checklist items and milestones that are really done. Check git or the files first, not memory. Editing PROJECT.json never needs an approved plan."
      + " HISTORY: when a piece of work is finished, add one line at the top of \"history\" ({\"at\": \"" + today() + "\", \"t\": what was done, one sentence with the file or PR}); keep at most 200."
      + " QUEUE: to hand the project agent work for its next run, add {\"t\": the task, \"by\": \"chat\", \"done\": false} to the \"queue\" list in PROJECT.json (keep it valid JSON); the agent ticks \"done\" when it has handled it."
      + (qo.length ? " Open queue lines: " + qo.map(q => "[" + q.id + "] " + q.t).join("; ") + "." : "")
      + " Keep checklist items short (under 100 characters): they say what is left to do, not what happened; details go in history, not in the checklist."
      + planTag(p, ev);
  } catch {}
  return "[Project mode: " + p.name + ". Follow the rules in the CLAUDE.md of this project folder."
    + pg
    + " If a rule here conflicts with a quick answer, the rule wins.]\n";
}

// the plan part of the tag: how to save a plan, and what an approved plan allows
function planTag(p, ev) {
  const ps = planStatus(p), pl = readProfile(p).plan, now = new Date().toISOString();
  const list = pl ? pl.steps.map((s, i) => (i + 1) + ". [" + (s.done ? "x" : " ") + "] " + s.t).join(" ") : "";
  let t = " PLANS: when you propose work that edits project files, give a numbered plan AND save it in PROJECT.json as \"plan\": {\"id\": a new short id, \"title\", \"steps\": [{\"t\": one step, \"done\": false}], \"state\": \"proposed\", \"at\": \"" + now + "\"},"
    + " Make plans LONG: cover the whole phase of work (up to " + PLAN_MAX_STEPS + " steps), so the project agent can keep working for days without the user checking in; put the points where the user must decide into the plan as their own steps."
    + " Then ask the user to reply OK. Never set the state to \"approved\" yourself: the user's OK or the Approve button does that. If your reply moves away from a waiting plan without asking for the OK, set its state to \"stopped\".";
  if (ev === "approved") t += " THE USER'S MESSAGE JUST NOW APPROVED THE PLAN \"" + (pl && pl.title || "") + "\": start on it now.";
  if (ev === "stopped") t += " THE USER JUST STOPPED THE PLAN: do not edit project files; say briefly what was done and what is left.";
  if (pl && ps.whole && pl.state === "approved")
    t += " APPROVED PLAN \"" + pl.title + "\" (" + ps.done + " of " + ps.total + " steps done): " + list
      + " Work through every remaining step, in this reply and the next ones, without asking for another go-ahead. Tick each step (\"done\": true in PROJECT.json plan.steps) right after it is finished; tick the last one only when all of its edits are made."
      + " Do not change, add or remove step texts: a changed plan needs a new OK (save it as a new plan with a new id)."
      + " Still stop and ask first, adding a \"waiting\" item and setting status.blocked, before: deleting files or data, pushing to main or force-pushing, sending anything to other people (other people, email, messages, posts), spending money, handling secrets or keys, or when the plan turns out to be wrong.";
  else if (pl && pl.state === "proposed") t += " A plan is waiting for the user's OK: \"" + pl.title + "\": " + list + " If the user asks for changes, save the new version as a new plan with a new id.";
  else if (pl && pl.state === "approved") t += " The approval for plan \"" + pl.title + "\" has lapsed (" + (planCheck(p).why || "expired") + "): ask the user to approve it again before editing project files.";
  return t;
}

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };   // the laptop's local date (UTC was a day behind after midnight in Nairobi)
const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const clean = (t, max) => String(t || "").replace(/\s+/g, " ").trim().slice(0, max || 300);
const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const bulletsOf = f => read(f).split(/\r?\n/).filter(l => /^- /.test(l)).map(l => l.slice(2));

// ---------- the project profile (PROJECT.json): what the project page is built from ----------
const profileFile = p => path.join(p.cwd, "PROJECT.json");
const strip = v => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const str = (v, max) => strip(v).replace(/[ \t]+/g, " ").trim().slice(0, max);
const txt = (v, max) => str(Array.isArray(v) ? v.map(x => str(x, max)).filter(Boolean).join("; ") : v, max);   // the model sometimes answers a text field with a list
const dateOk = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + "T12:00:00")) && new Date(v + "T12:00:00").toISOString().slice(0, 10) === v;
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const uid = (n) => Date.now().toString(36).slice(-4) + n.toString(36) + Math.random().toString(36).slice(2, 4);
// An item written without a usable id gets one made from its text, so it stays the SAME on every read.
// (A random id here made the phone alert treat one waiting item as new every minute, 2026-12-09.)
const ID_RE = /^[\w-]{1,40}$/;
const textId = (prefix, t, seen) => { const base = prefix + require("crypto").createHash("sha1").update(t).digest("hex").slice(0, 10);
  let id = base, k = 2; while (seen.has(id)) id = base + "-" + k++; return id; };
function shortTitle(name) {
  const n = str(name, 150); if (n.length <= 40) return n;
  const cut = n.split(/:| - | – |, | \(/)[0].trim();
  const t = cut.length >= 4 && cut.length <= 48 ? cut : n.slice(0, 40).replace(/\s+\S*$/, "");
  return t || n.slice(0, 40);
}
// "Where are we": three short lines Moss rewrites at the end of each reply that moves the work forward, plus when.
function normStatus(s) {
  const o = s && typeof s === "object" ? s : {};
  const at = typeof o.at === "string" && !isNaN(Date.parse(o.at)) ? new Date(o.at).toISOString() : "";
  return { done: txt(o.done, 400), next: txt(o.next, 400), blocked: txt(o.blocked, 400), at };
}
// The current numbered plan (Slice 2): Moss writes it as "proposed"; the user's OK (typed or the button) makes it "approved";
// it becomes "done" when every step is ticked, "stopped" when the user stops it. Only the server writes the approval marker.
const PLAN_STATES = ["proposed", "approved", "done", "stopped"];
const isoOk = v => typeof v === "string" && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : "";
function normPlan(x) {
  const o = x && typeof x === "object" ? x : null; if (!o) return null;
  const steps = arr(o.steps, PLAN_MAX_STEPS).map(s => typeof s === "string" ? { t: str(s, 300), done: false } : { t: str(s && s.t, 300), done: !!(s && s.done) }).filter(s => s.t);
  if (!steps.length) return null;
  let state = PLAN_STATES.includes(o.state) ? o.state : "proposed";
  if (state === "approved" && steps.every(s => s.done)) state = "done";
  return { id: /^[\w-]{1,24}$/.test(o.id || "") ? o.id : uid(0), title: str(o.title, 120), steps, state, at: isoOk(o.at), approvedAt: isoOk(o.approvedAt) };
}
// The project agent switch (runner/run.js): on = the runner may work this project on its own (default on, 2026-11-25);
// mouse = it may also drive the real desktop cursor through the mouse-control tool (default off, the user turns it on per project).
// roots = extra folders the unattended agent may write in (e.g. moss-improvements edits moss-remote), absolute paths only.
function normAuto(a) { const o = a && typeof a === "object" ? a : {};
  const roots = arr(o.roots, 5).map(r => String(r || "").trim()).filter(r => path.isAbsolute(r) && r.length < 260 && !/[|]/.test(r));
  return { on: o.on !== false, mouse: o.mouse === true, relaxed: o.relaxed === true, roots, why: str(o.why, 200) }; }
// History (Slice 3): one dated line per finished piece of work, newest first, at most 200. The checklist says what is left;
// the details of what was done go here. A bad date is blanked (shown as "no date"), an empty line is dropped.
const HISTORY_MAX = 200;
function normHistory(v) {
  const out = arr(v, 1000).map((h0, i) => { const h = typeof h0 === "string" ? { t: h0 } : (h0 || {});
    const at = String(h.at || "").slice(0, 10); return { at: dateOk(at) ? at : "", t: str(h.t, 500), i }; }).filter(h => h.t);
  out.sort((a, b) => (b.at || "0").localeCompare(a.at || "0") || a.i - b.i);   // stable: same day keeps the order it was written in
  return out.slice(0, HISTORY_MAX).map(h => ({ at: h.at, t: h.t }));
}
// I-176: work a chat (or the user) queues for the project agent. [{id, t, at, by, done}], newest last, at most 20 open+done lines.
// The runner puts open lines in the agent prompt and does not skip a project that has one; the agent ticks "done" when handled.
const QUEUE_MAX = 20;
function normQueue(v) {
  const seen = new Set();
  return arr(v, 200).map(q0 => { const q = typeof q0 === "string" ? { t: q0 } : (q0 || {}); const t = str(q.t, 300); if (!t) return null;
    const id = ID_RE.test(q.id || "") && !seen.has(q.id) ? q.id : textId("q", t, seen); seen.add(id);
    return { id, t, at: dateOk(String(q.at || "").slice(0, 10)) ? String(q.at).slice(0, 10) : today(), by: str(q.by, 40), done: !!q.done }; })
    .filter(Boolean).slice(-QUEUE_MAX);
}
// the same fingerprint as the plan-first hook: the approval only covers these exact step texts
const stepsHash = steps => require("crypto").createHash("sha1").update((steps || []).map(s => String((s && s.t) || "").replace(/\s+/g, " ").trim()).join("\n")).digest("hex").slice(0, 16);
// Accepts whatever a person, the AI or an older file produced and returns a clean, bounded profile. Never throws.
function normalizeProfile(raw, base) {
  const r = raw && typeof raw === "object" ? raw : {};
  const name = str(r.name || (base && base.name) || "", 150);
  const out = {
    v: 1, name, short: str(r.short, 48) || shortTitle(name),
    kind: KINDS.includes(r.kind) ? r.kind : "general", type: str(r.type, 40),
    goal: txt(r.goal, 1200), why: txt(r.why, 600), audience: txt(r.audience, 300),
    done: arr(r.done, 20).map(x => str(x, 300)).filter(Boolean),
    due: dateOk(r.due) ? r.due : "", constraints: txt(r.constraints, 2000),
    rules: arr(r.rules, 20).map(x => str(x, 300)).filter(Boolean), help: txt(r.help, 400),
    current: Number.isInteger(r.current) && r.current > 0 ? r.current : 1,
    milestones: [], checklist: [], resources: [],
    status: normStatus(r.status), waiting: [], plan: normPlan(r.plan), history: normHistory(r.history), queue: normQueue(r.queue),
    auto: normAuto(r.auto),
    ...(r.review && typeof r.review === "object" && typeof r.review.focus === "string" ? { review: { focus: r.review.focus.slice(0, 1500) } } : {}),   // I-200 Overseer focus
  };
  const wseen = new Set();
  arr(r.waiting, 30).forEach((w0, i) => {   // things only the user can do; Moss adds them, the user ticks them
    const w = typeof w0 === "string" ? { t: w0 } : (w0 || {});
    const t = str(w.t, 200); if (!t) return;
    const id = ID_RE.test(w.id || "") && !wseen.has(w.id) ? w.id : textId("w", t, wseen); wseen.add(id);
    const file = arr([].concat(w.file || []), 4).map(f => str(f, 200)).filter(Boolean);   // pictures/files the user should look at
    out.waiting.push(Object.assign({ id, t, at: dateOk(String(w.at || "").slice(0, 10)) ? String(w.at).slice(0, 10) : today(), done: !!w.done }, file.length ? { file } : {}, str(w.note, 300) ? { note: str(w.note, 300) } : {}));   // A12: note = the user's own words when they answered from the phone
  });
  const seen = new Set();
  arr(r.milestones, 40).forEach((m0, i) => {
    const m = typeof m0 === "string" ? { t: m0 } : (m0 || {});
    const t = str(m.t, 200); if (!t) return;
    const id = ID_RE.test(m.id || "") && !seen.has(m.id) ? m.id : textId("m", t, seen); seen.add(id);
    out.milestones.push({ id, t, date: dateOk(m.date) ? m.date : "", done: !!m.done });
  });
  arr(r.checklist, 30).forEach(g => {
    const gname = str(g && g.g, 120); if (!gname) return;
    const items = arr(g.items, 100).map(i => Array.isArray(i) ? { t: str(i[0], 300), done: !!i[1] } : typeof i === "string" ? { t: str(i, 300), done: false } : { t: str(i && i.t, 300), done: !!(i && i.done) }).filter(i => i.t);
    out.checklist.push({ g: gname, m: seen.has(g.m) ? g.m : "", items });
  });
  arr(r.resources, 40).forEach(x => {
    const t = str(x && x.t, 200); if (!t) return;
    const url = typeof x.url === "string" && /^https?:\/\/[^\s]{1,1000}$/i.test(x.url.trim()) ? x.url.trim() : "";
    const file = x.file ? path.basename(String(x.file)).replace(/[^\w.\- ]/g, "_").slice(0, 80) : "";
    if (url || file) out.resources.push({ t, url, file, size: str(x.size, 20) });
  });
  return out;
}
function readProfile(p) {
  let raw = null;
  try { raw = JSON.parse(read(profileFile(p))); } catch {}
  if (!raw) {
    raw = { name: p.name, short: p.name };
  } else { try { fs.copyFileSync(profileFile(p), profileFile(p) + ".last-good"); } catch {} }
  return normalizeProfile(raw, p);
}
function writeProfile(p, prof) {
  fs.mkdirSync(p.cwd, { recursive: true });
  fs.writeFileSync(profileFile(p) + ".tmp", JSON.stringify(prof, null, 2)); fs.renameSync(profileFile(p) + ".tmp", profileFile(p));
  try { require("./runner/gates.js").markFile(p.id, profileFile(p)); } catch {}   // A9 I-169: the server's own write (the user's tap) is not a chat at work
}
const gapsOf = pr => ["goal", "why", "done", "due", "constraints"].filter(k => Array.isArray(pr[k]) ? !pr[k].length : !pr[k]);   // what the page still does not know
// A9 I-138: is the desktop cursor tool locked? (its STOP file exists) -> {since, reason} or null
const MOUSE_STOP = () => process.env.MOSS_MOUSE_STOP || path.join(os.homedir(), "moss-projects", "moss-full-mouse-control", "files", "STOP");
function mouseLock() {
  try { const f = MOUSE_STOP(), st = fs.statSync(f); return { since: new Date(st.mtimeMs).toISOString(), reason: strip(fs.readFileSync(f, "utf8")).replace(/\s+/g, " ").trim().slice(0, 300) }; } catch { return null; }
}
// the profile plus what the screens need worked out: milestone status, progress, days left, which tools to show
function view(p) {
  const pr = readProfile(p), t = today();
  let active = false;
  const ms = pr.milestones.map(m => {
    const gs = pr.checklist.filter(g => g.m === m.id), all = gs.length > 0 && gs.every(g => g.items.length > 0 && g.items.every(i => i.done));
    const done = m.done || all; let s = "todo";
    if (done) s = "done"; else if (m.date && m.date < t) s = "late"; else if (!active) { s = "active"; active = true; }
    return Object.assign({}, m, { done, s });
  });
  let total = 0, d = 0; pr.checklist.forEach(g => g.items.forEach(i => { total++; if (i.done) d++; }));
  const daysLeft = pr.due ? Math.round((Date.parse(pr.due + "T12:00:00") - Date.parse(t + "T12:00:00")) / 864e5) : null;
  const gaps = gapsOf(pr);
  // a time in the future (the model wrote local time as UTC, or guessed) would read "just now" for hours: use when the file was saved instead
  if (pr.status.at && Date.parse(pr.status.at) > Date.now() + 120000) { let m = Date.now(); try { m = fs.statSync(profileFile(p)).mtimeMs; } catch {} pr.status = Object.assign({}, pr.status, { at: new Date(Math.min(m, Date.now())).toISOString() }); }
  return Object.assign({}, pr, { milestones: ms, daysLeft, gaps, progress: { done: d, total, pct: total ? Math.round(d / total * 100) : 0 },
    waitingOpen: pr.waiting.filter(w => !w.done).length,
    mouseLock: mouseLock(),   // A9 I-138: the mouse tool's STOP file overrides "Mouse control ON"; the screens can say so
    loop: pr.kind !== "general", review: pr.kind === "learning" });   // the build loop and spaced-review cards only where the user is building software or learning
}
const EDITABLE = ["name", "short", "kind", "type", "goal", "why", "audience", "done", "due", "constraints", "rules", "help", "milestones", "checklist", "resources", "current", "status", "waiting", "history", "queue", "auto"];
// the short summary both apps show in the project list and the chat strip
const brief = v => ({ mouseLock: !!v.mouseLock, next: v.status.next, blocked: v.status.blocked, at: v.status.at, waiting: v.waitingOpen,
  plan: v.plan ? { state: v.plan.state, done: v.plan.steps.filter(s => s.done).length, total: v.plan.steps.length } : null });
function setProfile(p, key, value) {
  if (!EDITABLE.includes(key)) throw new Error("That part of the page cannot be edited.");
  const cur = readProfile(p), next = normalizeProfile(Object.assign({}, cur, { [key]: value }), p);
  if (key === "due" && value && !next.due) throw new Error("That is not a valid date (use year-month-day).");
  if (key === "name" && !next.name) throw new Error("The project needs a name.");
  writeProfile(p, next);
  if (key === "short" || key === "name") { const l = list(), e = l.find(x => x.id === p.id); if (e && e.name !== next.short) { e.name = next.short; writeRegistry(l); } }
  return next;
}
function slugify(t) {
  const full = String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  let s = full.slice(0, 24);
  if (full.length > 24 && full[24] !== "-") { const k = s.lastIndexOf("-"); if (k >= 8) s = s.slice(0, k); }   // do not end in half a word
  return s.replace(/-+$/, "") || "project";
}
// Makes the folder, PROJECT.json, a starter CLAUDE.md and the registry entry. The draft is whatever the intake produced and the user confirmed.
function create(draft) {
  const prof = normalizeProfile(draft, { name: draft && (draft.short || draft.name) });
  if (!prof.name && !prof.short) throw new Error("Give the project a name first.");
  if (!prof.name) prof.name = prof.short;
  const base = slugify(prof.short), ids = new Set(list().map(x => x.id)); let id = base, n = 2;
  while (ids.has(id) || fs.existsSync(path.join(HOME_DIR, id))) { const suf = "-" + n++; id = base.slice(0, 24 - suf.length) + suf; }
  const entry = { id, name: prof.short, cwd: path.join(HOME_DIR, id) };
  fs.mkdirSync(path.join(entry.cwd, "files"), { recursive: true });
  writeProfile(entry, prof);
  if (!fs.existsSync(path.join(entry.cwd, "CLAUDE.md"))) {
    const md = ["# " + prof.name, "", "Project page: see PROJECT.json in this folder. Keep it up to date when the user changes the plan.", ""];
    if (prof.goal) md.push("Goal: " + prof.goal, "");
    if (prof.help) md.push("How to help: " + prof.help, "");
    if (prof.rules.length) md.push("## Rules", ...prof.rules.map(r => "- " + r), "");
    md.push("## Mistakes log", "(Add a one-line rule here each time the AI gets something wrong.)", "");
    fs.writeFileSync(path.join(entry.cwd, "CLAUDE.md"), md.join("\n"));
  }
  const l = list(); l.push(entry); writeRegistry(l);
  return { id, name: entry.name, cwd: entry.cwd };
}
function remove(id) { const l = list(), i = l.findIndex(x => x.id === id); if (i < 0) throw new Error("Unknown project."); l.splice(i, 1); writeRegistry(l); }   // files stay on disk

// ---------- default checklists (none built in: add per-project entries here) ----------
const DEFAULTS = {};

// (the old CHECKLIST.md screens keep working: they are a view of the profile's checklist groups)
function parseChecklist(p) {
  const pr = readProfile(p), tasks = pr.checklist.map((g, i) => ({ n: i + 1, title: g.g, items: g.items.map(x => ({ text: x.t, done: x.done })) }));
  const firstOpen = tasks.find(t => t.items.some(i => !i.done));
  return { current: tasks.some(t => t.n === pr.current) ? pr.current : (firstOpen ? firstOpen.n : (tasks[0] ? tasks[0].n : 1)), tasks };
}
function tickItem(p, task, index) {
  const pr = readProfile(p), g = pr.checklist[Number(task) - 1], i = g && g.items[Number(index)];
  if (!i) throw new Error("No such item."); i.done = !i.done; writeProfile(p, pr);
}
function setCurrent(p, task) {
  const pr = readProfile(p); if (!pr.checklist[Number(task) - 1]) throw new Error("No such task."); pr.current = Number(task); writeProfile(p, pr);
}

// ---------- spaced review cards ----------
const reviewFile = p => path.join(p.cwd, "REVIEW.md");
function parseCards(p) {
  const cards = [];
  for (const b of bulletsOf(reviewFile(p))) {
    const m = /^(\w+) \| box (\d) \| due (\d{4}-\d\d-\d\d) \| (.*)$/.exec(b); if (!m) continue;
    const [q, a] = m[4].split(" :: ");
    cards.push({ id: m[1], box: Number(m[2]), due: m[3], q: q || "", a: a || "" });
  }
  return cards;
}
function writeCards(p, cards) {
  const head = "# Review cards (spaced repetition: a card you get right comes back later and later)\n\n";
  fs.writeFileSync(reviewFile(p), head + cards.map(c => "- " + c.id + " | box " + c.box + " | due " + c.due + " | " + c.q + (c.a ? " :: " + c.a : "")).join("\n") + (cards.length ? "\n" : ""));
}

// ---------- plan-first marker ----------
const planFile = p => path.join(p.cwd, ".plan-approved");
// The marker is either an ISO time (old style: one hour from when it was written) or JSON { plan, steps, at, until } for a whole saved plan.
// planCheck mirrors the project plan-first hook: keep the two in step.
function planCheck(p, prof) {
  let raw, mt; try { raw = fs.readFileSync(planFile(p), "utf8"); mt = fs.statSync(planFile(p)).mtimeMs; } catch { return { ok: false }; }
  let j = null; try { j = JSON.parse(raw); } catch {}
  if (!j || typeof j !== "object" || !j.plan) { const left = PLAN_VALID_MS - (Date.now() - mt); return left > 0 ? { ok: true, whole: false, left } : { ok: false }; }
  const left = Date.parse(j.until) - Date.now(); if (!(left > 0)) return { ok: false, why: "expired" };
  const pl = (prof || readProfile(p)).plan;
  if (!pl || pl.id !== j.plan) return { ok: false, why: "other plan" };
  if (pl.state !== "approved") return { ok: false, why: pl.state };
  if (stepsHash(pl.steps) !== j.steps) return { ok: false, why: "changed" };
  return { ok: true, whole: true, left };
}
function planStatus(p) {
  try {
    const prof = readProfile(p), c = planCheck(p, prof), pl = prof.plan;
    const out = { approved: !!c.ok, minutesLeft: c.ok ? Math.ceil(c.left / 60000) : 0, whole: !!(c.ok && c.whole) };
    if (pl) Object.assign(out, { id: pl.id, title: pl.title, state: c.ok || pl.state !== "approved" ? pl.state : "lapsed", why: c.ok || pl.state !== "approved" ? "" : (c.why || "expired"), total: pl.steps.length, done: pl.steps.filter(s => s.done).length });
    return out;
  } catch { return { approved: false }; }
}
// The user approves: a saved plan that is waiting (or was stopped) becomes approved as a whole; with no saved plan the old one-hour approval is written.
// I-97: once the plan is approved (typed OK or button), drop the stale "waiting for your OK on the plan" items and status text, so Moss does not read them back as still blocking.
const WAIT_OK = /(?<![a-z])(ok|okay|approv[a-z]*)(?![a-z])/i, WAIT_PLAN = /(?<![a-z])plan(?![a-z])/i;
const isPlanOkText = t => WAIT_OK.test(String(t || "")) && WAIT_PLAN.test(String(t || ""));
function clearApprovalWait(pr) {
  pr.waiting = (pr.waiting || []).filter(w => !isPlanOkText(w.t));
  if (pr.status && isPlanOkText(pr.status.blocked)) pr.status.blocked = "";
  if (pr.status && isPlanOkText(pr.status.next) && /(?<![a-z])(wait|reply|ask|until|once)/i.test(pr.status.next)) pr.status.next = "Start on the approved plan.";
}
function approvePlan(p, how) {
  fs.mkdirSync(p.cwd, { recursive: true });
  const pr = readProfile(p), pl = pr.plan, now = new Date();
  if (pl && pl.state !== "done") {
    pl.state = "approved"; pl.approvedAt = now.toISOString(); clearApprovalWait(pr); writeProfile(p, pr);   // written back normalised, so the hook sees the same step texts
    fs.writeFileSync(planFile(p), JSON.stringify({ plan: pl.id, steps: stepsHash(pl.steps), at: now.toISOString(), until: new Date(now.getTime() + WHOLE_PLAN_MS).toISOString(), how: how || "button" }) + "\n");
    return { whole: true };
  }
  fs.writeFileSync(planFile(p), now.toISOString() + "\n"); return { whole: false };
}
// A9 / I-173: add steps to the plan WITHOUT lapsing an approval that is still valid. Any other edit of the step texts changes the
// hash and silently ends the approval; this appends, then writes the new hash into the approval file the same way approvePlan does.
// Only a plan that is waiting (proposed) or approved can grow. A lapsed approval stays lapsed (adding steps never grants an OK).
// I-226: `afterN` (optional, 0..number of steps) puts the new steps after step N instead of at the end; the approval is kept the same way.
function addSteps(p, texts, afterN) {
  const add = arr(texts, PLAN_MAX_STEPS).map(t => str(t, 300)).filter(Boolean);
  if (!add.length) throw new Error("Give at least one step.");
  const pr = readProfile(p), pl = pr.plan;
  if (!pl) throw new Error("This project has no plan.");
  if (pl.state !== "approved" && pl.state !== "proposed") throw new Error("Only a waiting or approved plan can get more steps (this one is " + pl.state + ").");
  if (pl.steps.length + add.length > PLAN_MAX_STEPS) throw new Error("A plan holds at most " + PLAN_MAX_STEPS + " steps (it has " + pl.steps.length + ").");
  const wasOk = pl.state === "approved" && planCheck(p, pr).ok;
  const at = afterN === undefined || afterN === null || afterN === "" ? pl.steps.length : Number(afterN);
  if (!Number.isInteger(at) || at < 0 || at > pl.steps.length) throw new Error("--after must be a whole number from 0 to " + pl.steps.length + ".");
  pl.steps = pl.steps.slice(0, at).concat(add.map(t => ({ t, done: false })), pl.steps.slice(at));
  writeProfile(p, pr);
  const after = readProfile(p).plan;   // normalised, so the hash matches what the hook computes
  if (wasOk) {
    let j = null; try { j = JSON.parse(fs.readFileSync(planFile(p), "utf8")); } catch {}
    if (j && j.plan === after.id) { j.steps = stepsHash(after.steps); fs.writeFileSync(planFile(p), JSON.stringify(j) + "\n"); }
  }
  return { added: add.length, total: after.steps.length, state: after.state, stillApproved: !!planCheck(p).ok };
}
// I-203: a waiting item that points at a file (picture/PDF for the user) whose file is missing would reach their phone as a dead link.
// flagMissingFiles checks every open waiting[].file (relative to the project folder, or absolute) and puts one "MISSING FILE:" sentence
// at the start of status.blocked (removed again once all exist). Returns the list of missing paths. Run by the runner after each run.
const MISSING_RE = /^MISSING FILE: .*? \(waiting item points at it\)\. ?/;
function flagMissingFiles(p) {
  const pr = readProfile(p), miss = [];
  (pr.waiting || []).filter(w => !w.done).forEach(w => (w.file || []).forEach(f => { if (!fs.existsSync(path.resolve(p.cwd, f))) miss.push(f); }));
  const rest = String(pr.status.blocked || "").replace(MISSING_RE, "");
  const nb = miss.length ? ("MISSING FILE: " + miss.slice(0, 3).join(", ") + " (waiting item points at it). " + rest).slice(0, 400) : rest;
  if (nb !== pr.status.blocked) { pr.status.blocked = nb; writeProfile(p, pr); }
  return miss;
}
function stopPlan(p) {
  try { fs.unlinkSync(planFile(p)); } catch {}
  const pr = readProfile(p); if (pr.plan && (pr.plan.state === "approved" || pr.plan.state === "proposed")) { pr.plan.state = "stopped"; writeProfile(p, pr); }
}
// A short typed reply counts as the OK for a waiting plan ("ok", "go", "yes please"...), or as Stop for a running one. Anything longer is just a message.
const YES = new Set(["ok", "okay", "ok go", "okay go", "ok start", "ok do it", "ok proceed", "ok please", "ok continue", "ok go ahead", "go", "go ahead", "go on", "go please", "yes", "yes go", "yes please", "yes do it", "yes go ahead",
  "yep", "yeah", "yup", "sure", "approved", "approve", "i approve", "do it", "start", "proceed", "sounds good", "lets go", "let's go", "continue", "looks good", "all good"]);
const STOP = new Set(["stop", "stop plan", "stop the plan", "pause", "pause the plan", "stop work", "stop working", "halt"]);
const words = t => String(t || "").toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
function replyTo(p, text) {
  const t = String(text || ""); if (!t.trim() || t.length > 40) return "";
  const w = words(t); if (!w) return "";
  const pl = readProfile(p).plan; if (!pl) return "";
  if (pl.state === "proposed" && YES.has(w)) { approvePlan(p, "typed"); return "approved"; }   // a stopped plan restarts only with the button
  if (pl.state === "approved" && STOP.has(w)) { stopPlan(p); return "stopped"; }
  return "";
}

// ---------- everything the screens need ----------
function state(p) {
  const cards = parseCards(p), d = today();
  const cl = parseChecklist(p);
  return {
    mistakes: inMistakes(p),
    notes: bulletsOf(path.join(p.cwd, "NOTES.md")),
    decisions: bulletsOf(path.join(p.cwd, "DECISIONS.md")),
    review: { total: cards.length, due: cards.filter(c => c.due <= d).sort((a, b) => a.due.localeCompare(b.due)) },
    checklist: cl,
    profile: view(p),
    plan: planStatus(p),
  };
}
function inMistakes(p) {
  const out = []; let on = false;
  for (const l of read(path.join(p.cwd, "CLAUDE.md")).split(/\r?\n/)) {
    if (/^##\s/.test(l)) { on = /^##\s+Mistakes log\s*$/i.test(l); continue; }
    if (on && /^- /.test(l)) out.push(l.slice(2));
  }
  return out;
}
// older callers (v1 notes screens)
function readNotes(p) { return { notes: bulletsOf(path.join(p.cwd, "NOTES.md")), mistakes: inMistakes(p) }; }

function appendBullet(file, head, line) {
  const h = fs.existsSync(file) ? "" : head;
  fs.appendFileSync(file, h + line + "\n");
}
function addNote(p, kind, text) {
  const t = clean(text);
  if (!t) throw new Error("Write something first.");
  const line = "- " + today() + ": " + t;
  fs.mkdirSync(p.cwd, { recursive: true });
  if (kind === "note") return appendBullet(path.join(p.cwd, "NOTES.md"), "# Notes: what the AI got wrong, problems found, bugs and their causes\n\n", line);
  if (kind === "decision") return appendBullet(path.join(p.cwd, "DECISIONS.md"), "# Decisions: what we chose and what we rejected (material for the case study)\n\n", line);
  if (kind !== "mistake") throw new Error("Unknown kind.");
  const f = path.join(p.cwd, "CLAUDE.md");
  const src = read(f);
  const nl = src.includes("\r\n") ? "\r\n" : "\n";
  const lines = src ? src.split(/\r?\n/) : [];
  let h = lines.findIndex(l => /^##\s+Mistakes log\s*$/i.test(l));
  if (h < 0) { while (lines.length && !lines[lines.length - 1].trim()) lines.pop(); lines.push("", "## Mistakes log"); h = lines.length - 1; }
  let end = h + 1; while (end < lines.length && !/^##\s/.test(lines[end])) end++;
  const sec = lines.slice(h + 1, end).filter(l => !/^\(Add a one-line rule/.test(l));
  while (sec.length && !sec[sec.length - 1].trim()) sec.pop();
  sec.push(line);
  const out = lines.slice(0, h + 1).concat(sec, end < lines.length ? [""] : [], lines.slice(end));
  fs.writeFileSync(f, out.join(nl).replace(/\s*$/, "") + nl);
}

function readinessPrompt(p, taskN) {
  const cl = parseChecklist(p), t = cl.tasks.find(x => x.n === taskN) || cl.tasks[0];
  if (!t) return "Am I ready to submit? Walk me through the done checklist for this project and tell me what is missing.";
  const open = t.items.filter(i => !i.done).map(i => "- " + i.text);
  const ex = (DEFAULTS[p.id] || []).find(x => x.n === t.n);
  return "Am I ready to submit Task " + t.n + " (" + t.title + ")?\n"
    + "1. Check the done checklist. Not ticked yet:\n" + (open.length ? open.join("\n") : "- (everything is ticked: verify each one is really true)") + "\n"
    + "2. Score me against the marking scheme (" + (readProfile(p).constraints || "the project's goal and done-list") + "): say what is missing in each area.\n"
    + "3. Then quiz me, one question at a time, on the Explain-it questions" + (ex ? ":\n" + ex.explain.map(q => "- " + q).join("\n") : "") + "\n"
    + "Do not write my answers for me. Tell me what I got right and what I missed.";
}

// ---------- shared Moss improvements list (Slice 3) ----------
// One list for every project and normal chat: limits of Moss or its tools that code could fix (the user's standing rule 1).
// Moss edits the file itself; both apps only read it (normalised, so a hand or AI edit can never break the screens).
const IMP_FILE = process.env.MOSS_IMPROVEMENTS_FILE || path.join(os.homedir(), "moss-remote", "IMPROVEMENTS.json");
const IMP_STATES = ["open", "planned", "done"];
function normImprovements(raw) {
  const l = Array.isArray(raw) ? raw : raw && Array.isArray(raw.items) ? raw.items : [], seen = new Set(), out = [];
  l.slice(0, 500).forEach(x => {
    const o = typeof x === "string" ? { t: x } : (x || {}), t = str(o.t, 600); if (!t) return;
    let id = /^I-\d{1,4}$/.test(o.id || "") ? o.id : ""; if (!id || seen.has(id)) id = ""; if (id) seen.add(id);
    const at = String(o.at || "").slice(0, 10);
    out.push({ id, t, fix: str(o.fix, 600), from: str(o.from, 40), at: dateOk(at) ? at : "", state: IMP_STATES.includes(o.state) ? o.state : "open", note: str(o.note, 600), size: str(o.size, 8) });
  });
  let n = out.reduce((m, x) => Math.max(m, x.id ? Number(x.id.slice(2)) : 0), 0);
  out.forEach(x => { if (!x.id) { x.id = "I-" + String(++n).padStart(2, "0"); seen.add(x.id); } });   // items written without a (free) id get the next number
  return out;
}
function readImprovements() {
  for (const f of [IMP_FILE, IMP_FILE + ".last-good"]) {
    let raw; try { raw = JSON.parse(read(f)); } catch { continue; }
    if (f === IMP_FILE) { try { fs.copyFileSync(f, f + ".last-good"); } catch {} }
    return normImprovements(raw);
  }
  return [];
}
const impNext = items => "I-" + String(items.reduce((m, x) => Math.max(m, Number(x.id.slice(2)) || 0), 0) + 1).padStart(2, "0");
function improvements() { const items = readImprovements(); return { file: IMP_FILE, open: items.filter(x => x.state !== "done").length, next: impNext(items), items }; }
// sent ahead of every message (project chats and normal chats, phone and laptop)
function impTag() {
  const im = improvements();
  return "[Moss improvements list: " + im.file + " (" + im.open + " open, next id " + im.next + "). The user's standing rule: when you hit a limitation of Moss or its tools that code could fix for all chats, add it there before you finish:"
    + " {\"id\": \"" + im.next + "\", \"t\": the limitation in one sentence, \"fix\": the proposed fix, \"from\": the project id or \"chat\", \"at\": \"" + today() + "\", \"state\": \"open\"}."
    + " Keep the file a valid JSON list, read it first and do not add duplicates, set \"state\" to \"planned\" or \"done\" (with a \"note\") when that changes, and say in your reply what you added.]\n";
}

// one entry point for both apps. Returns { ok:true, ...extra } or throws.
function act(p, a) {
  switch (a && a.action) {
    case "add": addNote(p, a.kind, a.text); return {};
    case "card": {
      const q = clean(a.q, 300), ans = clean(a.a, 400); if (!q) throw new Error("Write the question first.");
      const cards = parseCards(p); cards.push({ id: Date.now().toString(36), box: 0, due: today(), q, a: ans }); writeCards(p, cards); return {};
    }
    case "grade": {
      const cards = parseCards(p), c = cards.find(x => x.id === String(a.id)); if (!c) throw new Error("That card is gone.");
      c.box = a.ok ? Math.min(c.box + 1, BOX_DAYS.length - 1) : 0; c.due = addDays(today(), BOX_DAYS[c.box]); writeCards(p, cards); return {};
    }
    case "tick": tickItem(p, a.task, a.index); return {};
    case "task": setCurrent(p, a.task); return {};
    case "profile": return { profile: (setProfile(p, a.key, a.value), view(p)) };
    // (the item travels as "item": the laptop bridge overwrites "id" with the project id; "id" still works for older phones)
    case "ms-toggle": {
      const pr = readProfile(p), m = pr.milestones.find(x => x.id === String(a.item || a.id)); if (!m) throw new Error("No such milestone.");
      m.done = !m.done; writeProfile(p, pr); return { profile: view(p) };
    }
    case "wait-tick": {   // the user marks a "Waiting on you" item done (or not); Moss checks it and removes it later
      const pr = readProfile(p), w = pr.waiting.find(x => x.id === String(a.item || a.id)); if (!w) throw new Error("That item is gone.");
      w.done = !w.done; writeProfile(p, pr); return { profile: view(p) };
    }
    case "queue-add": {   // I-176: leave a line for the project agent; it picks it up on its next run
      const t = str(a.text, 300); if (!t) throw new Error("Give the line to queue.");
      const pr = readProfile(p); if (pr.queue.filter(q => !q.done).length >= QUEUE_MAX) throw new Error("The queue already has " + QUEUE_MAX + " open lines.");
      pr.queue.push({ t, by: str(a.by, 40) || "chat" }); writeProfile(p, pr); return { profile: view(p) };
    }
    case "queue-tick": {
      const pr = readProfile(p), q = pr.queue.find(x => x.id === String(a.item || a.id)); if (!q) throw new Error("That queue line is gone.");
      q.done = !q.done; writeProfile(p, pr); return { profile: view(p) };
    }
    case "remove": remove(p.id); return {};
    case "approve": return approvePlan(p, "button");
    case "unapprove": stopPlan(p); return {};
    case "add-steps": return addSteps(p, a.steps, a.after);
    case "ready": return { prompt: readinessPrompt(p, Number(a.task) || parseChecklist(p).current) };
    default: throw new Error("Unknown action.");
  }
}

module.exports = { flagMissingFiles, mouseLock, writeProfile, PLAN_MAX_STEPS, normAuto, list, byId, tag, readNotes, addNote, state, act, planStatus, planCheck, approvePlan, addSteps, stopPlan, replyTo, stepsHash, normPlan, readinessPrompt, STEPS, FILE, PLAN_VALID_MS, WHOLE_PLAN_MS,
  view, readProfile, setProfile, normalizeProfile, gapsOf, create, remove, slugify, shortTitle, KINDS, HOME_DIR, brief,
  normHistory, HISTORY_MAX, improvements, readImprovements, normImprovements, impTag, IMP_FILE };
