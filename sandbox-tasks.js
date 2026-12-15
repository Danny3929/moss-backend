// Sandbox tasks assigned by Moss. One JSON file per task in data/sandbox-tasks/.
// loadTasks() validates each file and returns the learner-safe view (the solution is never included).
// Shared by the server (phone) and the laptop Moss app (same folder, same machine).
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, 'data', 'sandbox-tasks');
const BLANK = '______';
const ID_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;

// Returns an error string, or '' when the task is fine.
function validate(t) {
  if (!t || typeof t !== 'object') return 'not an object';
  if (!ID_RE.test(t.id || '')) return 'id must be lowercase letters, digits and dashes';
  for (const k of ['title', 'short', 'goal', 'starter', 'solution']) if (typeof t[k] !== 'string' || !t[k].trim()) return k + ' is missing';
  if (t.lang !== 'js') return 'lang must be "js" for now';
  if (!Array.isArray(t.hints) || t.hints.length < 1 || t.hints.length > 5 || t.hints.some((h) => typeof h !== 'string')) return 'hints: 1 to 5 strings';
  if (!Array.isArray(t.tests) || t.tests.length < 2 || t.tests.length > 12) return 'tests: 2 to 12 checks';
  for (const c of t.tests) {
    if (!c || typeof c.label !== 'string' || typeof c.expr !== 'string') return 'every test needs a label and an expr';
    if (!['string', 'number', 'boolean'].includes(typeof c.expect)) return 'test "' + c.label + '": expect must be text, a number or true/false (checks compare with ===)';
  }
  if (t.starter.indexOf(BLANK) < 0) return 'the starter has no blank (' + BLANK + ')';
  if (t.solution.indexOf(BLANK) >= 0) return 'the solution still has a blank';
  return '';
}

// What the learner's app may see. No solution.
function publicView(t) {
  return { id: t.id, title: t.title, short: t.short, lang: t.lang, goal: t.goal, starter: t.starter, hints: t.hints, tests: t.tests,
    feeds: typeof t.feeds === 'string' ? t.feeds : '', assignedAt: typeof t.assignedAt === 'string' ? t.assignedAt : '', task: true };
}

function loadAll(dir) {
  dir = dir || DIR;
  const good = [], bad = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch (e) { return { good, bad }; }
  for (const n of names) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      const err = validate(t);
      if (err) bad.push({ file: n, error: err });
      else if (t.id + '.json' !== n) bad.push({ file: n, error: 'file name must be ' + t.id + '.json' });
      else good.push(t);
    } catch (e) { bad.push({ file: n, error: 'cannot read: ' + e.message }); }
  }
  return { good, bad };
}

const loadTasks = (dir) => loadAll(dir).good.map(publicView);
module.exports = { DIR, validate, publicView, loadAll, loadTasks };
