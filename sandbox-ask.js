// "Ask Moss" for the Sandbox: one tool-less model call that comments on the learner's code + output.
// Used by the phone server (moss-remote) and the desktop app (moss-chat). The model gets no tools and the material is fenced as data.
const os = require('os'), { spawn } = require('child_process');
const Intake = require('./intake'), Core = require('./sandbox-core.js');
const realSpawn = (args, cwd) => spawn(process.env.MOSS_CLAUDE || 'claude', args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const withTeacherPrompt = (args) => { const a = args.slice(), i = a.indexOf('--system-prompt'); if (i >= 0) a[i + 1] = Core.SYSTEM_PROMPT; return a; };

// payload = { lang, code, output, attempts, checks[], lesson{} } from the page. Returns a normalized answer or throws a plain-language Error.
async function comment(payload, { spawnFn = realSpawn, timeoutMs = 120e3 } = {}) {
  if (!payload || typeof payload !== 'object') throw new Error('Nothing to comment on.');
  const code = typeof payload.code === 'string' ? payload.code : '';
  if (!code.trim()) throw new Error('Write and run some code first.');
  if (code.length > 20000) throw new Error('That code is too long to comment on (limit 20,000 characters).');
  const lang = /^(js|ts|jsx|tsx|py|sql|html|css)$/.test(payload.lang) ? payload.lang : 'js';
  const clean = {
    lang, code, output: String(payload.output || '').slice(0, 4000), attempts: payload.attempts,
    checks: Array.isArray(payload.checks) ? payload.checks.slice(0, 20).map(c => ({ ok: !!(c && c.ok), label: String(c && c.label || '').slice(0, 160), got: String(c && c.got || '').slice(0, 80), expect: String(c && c.expect || '').slice(0, 80), note: String(c && c.note || '').slice(0, 160) })) : [],
    lesson: payload.lesson && typeof payload.lesson === 'object' ? { id: String(payload.lesson.id || '').slice(0, 30), title: String(payload.lesson.title || '').slice(0, 80), goal: String(payload.lesson.goal || '').slice(0, 300), free: !!payload.lesson.free } : { free: true },
  };
  const reply = await Intake.ask(Core.buildAskPrompt(clean), { spawnFn: (args, cwd) => spawnFn(withTeacherPrompt(args), cwd || os.tmpdir()), timeoutMs });
  const obj = Intake.parseDraft(reply);
  if (!obj) throw new Error('I could not put my comments together. Try again.');
  return Core.normalizeAnswer(obj, code.split('\n').length);
}
module.exports = { comment, withTeacherPrompt };
