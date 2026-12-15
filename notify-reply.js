// A12: the user answers an agent / Overseer notice from their phone. Pure logic, no HTTP: server.js passes in what it owns.
//   reply(ctx, notice, input) -> { status, body }
//   ctx = { Projects, Gates, appendChat(notice, text) -> bool, startAgent(projectId) -> bool }
//   notice = the stored notice (already checked to belong to the owner); it is changed in place (acked, reply, repliedAt)
//   input = { text?, choice? }  (the words are plain text: stored and shown, never parsed or run)
// What a reply does (design: moss-improvements/files/A12/design.md):
//   1. closes the linked waiting item, with the user's exact words as its note
//   2. adds a queue line {by:"owner"} so the agent sees his decision next run
//   3. frees a parked step so the agent may work on it again
//   4. a notice with a chat but no project: the words become the user's message in that chat
//   5. starts the project's agent now if it is switched on
//   6. marks the notice answered (a second reply is a no-op)
const path = require("path");

const MAX_WORDS = 1000;
const clean = s => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim();
const err = (status, error) => ({ status, body: { error } });

function reply(ctx, n, input) {
  const inp = input && typeof input === "object" ? input : {};
  const words = clean(inp.choice != null && inp.choice !== "" ? inp.choice : inp.text);
  if (!words) return err(400, "Write something to send.");
  if (words.length > MAX_WORDS) return err(400, "That is " + words.length + " characters; the limit is " + MAX_WORDS + ".");
  if (n.reply) return { status: 200, body: { ok: true, already: true } };                       // replayed: nothing changes
  if (n.acked) return err(409, "That notice was already dismissed.");
  const out = { ok: true };

  if (n.project) {
    const p = ctx.Projects.byId(n.project);
    if (!p) return err(404, "That project is gone.");
    const pr = ctx.Projects.readProfile(p);
    const w = n.waitId ? (pr.waiting || []).find(x => x.id === n.waitId) : null;
    if (w) { w.done = true; w.note = words.slice(0, 300); out.closed = w.id; }
    const question = clean(w ? w.t : (n.text || n.title)).slice(0, 80);
    const line = ("The user answered " + (question ? "\"" + question + "\"" : "the notice") + ": " + words).slice(0, 300);
    pr.queue = pr.queue || [];
    if (!pr.queue.some(q => !q.done && q.by === "owner" && q.t === line)) {
      if (pr.queue.filter(q => !q.done).length >= 20) return err(400, "The agent's queue is full (20 open lines).");
      while (pr.queue.length >= 20) { const i = pr.queue.findIndex(q => q.done); pr.queue.splice(i < 0 ? 0 : i, 1); }   // make room: the oldest done line goes first
      pr.queue.push({ t: line, by: "owner", done: false }); out.queued = true;
    }
    ctx.Projects.writeProfile(p, pr);
    try { ctx.Gates.markFile(p.id, path.join(p.cwd, "PROJECT.json")); } catch {}                // the server's own write, not a chat editing the page
    // a parked step: id "parked-<plan>-<n>" or the notice's own step number
    const m = n.waitId && /^parked-(.+)-(\d+)$/.exec(n.waitId), planId = m ? m[1] : (pr.plan && pr.plan.id), step = m ? Number(m[2]) : n.step;
    if (planId && step) { try { out.unparked = ctx.Gates.unpark(p.id, planId, step) > 0; } catch {} }
    if (pr.auto && pr.auto.on) { try { out.started = !!ctx.startAgent(p.id); } catch { out.started = false; } }
    out.project = p.id; out.projectName = pr.name || p.name || p.id;
  } else if (n.chat) {
    let ok = false; try { ok = !!ctx.appendChat(n, words); } catch {}
    if (!ok) return err(404, "That chat is not available.");
    out.chat = n.chat;
  } else return err(400, "This notice has no project or chat to answer.");

  n.acked = true; n.reply = words.slice(0, 300); n.repliedAt = Date.now();
  if (n.kind === "stuck" && n.project && ctx.markAnswered) { try { ctx.markAnswered(n.project, n.repliedAt); } catch {} }   // the Overseer stays quiet about this project for a while
  return { status: 200, body: out };
}

// I-237: answer a waiting item straight from the project page (no notice needed). Same effects as a reply to its notice.
function answer(ctx, projectId, waitId, input) {
  const p = ctx.Projects.byId(String(projectId || ""));
  if (!p) return err(404, "That project is gone.");
  const w = (ctx.Projects.readProfile(p).waiting || []).find(x => x.id === String(waitId || ""));
  if (!w) return err(404, "That item is gone.");
  if (w.done) return { status: 200, body: { ok: true, already: true } };
  return reply(ctx, { project: p.id, waitId: w.id, title: "", text: w.t }, input);
}

// An open item is a DECISION (something the agent can act on once the user says so) unless it asks the user to DO something themselves:
// restart / publish / install / log in / open an app or device / look at a file. Those stay open.
const DAN_DOES = /\b(restart|publish|install|log ?in|sign ?in|password|close and reopen|re-?open|repack|plug|connect|pay|buy|look at|check (?:that )?nobody|when .* is next open|resume it|add .* to config|apk|ota)\b/i;
const isDecision = w => !!w && !w.done && !DAN_DOES.test(String(w.t || ""));

// "Allow all, agent decides": the same answer for every open decision item of one project; the agent is started once.
function answerAll(ctx, projectId, input) {
  const p = ctx.Projects.byId(String(projectId || ""));
  if (!p) return err(404, "That project is gone.");
  const open = (ctx.Projects.readProfile(p).waiting || []).filter(w => !w.done), todo = open.filter(isDecision);
  if (!todo.length) return { status: 200, body: { ok: true, answered: 0, left: open.length } };
  let started = false; const quiet = Object.assign({}, ctx, { startAgent: () => { started = true; return false; } });
  let n = 0, first = null;
  for (const w of todo) { const r = answer(quiet, p.id, w.id, input); if (r.status !== 200) return Object.assign(r, { body: Object.assign({ answered: n }, r.body) }); n++; first = first || r; }
  let go = false; const pr = ctx.Projects.readProfile(p);
  if (pr.auto && pr.auto.on) { try { go = !!ctx.startAgent(p.id); } catch {} }
  return { status: 200, body: { ok: true, answered: n, ids: todo.map(w => w.id), left: open.length - n, started: go, project: p.id, projectName: first.body.projectName } };
}

module.exports = { reply, answer, answerAll, isDecision, MAX_WORDS };
