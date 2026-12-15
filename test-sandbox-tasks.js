// Run: node test-sandbox-tasks.js
// For every task file: the starter must FAIL at least one check, and the solution must pass ALL of them.
// Then a few broken task files must be rejected, and the public view must never contain the solution.
const assert = require('assert');
const T = require('./sandbox-tasks');

function runChecks(code, tests) {
  const body = code + '\n;return [' + tests.map((t, i) => '(()=>{try{return {i:' + i + ',got:(' + t.expr + ')}}catch(e){return {i:' + i + ',err:String(e&&e.message)}}})()').join(',') + '];';
  let rs;
  try { rs = new Function(body)(); } catch (e) { return tests.map(() => false); }
  return tests.map((t, i) => { const r = rs[i]; if (!r || r.err) return false; return typeof t.expect === 'number' && typeof r.got === 'number' ? Math.abs(r.got - t.expect) <= (t.tol || 0) : r.got === t.expect; });
}

let n = 0;
const ok = (name) => { n++; console.log('ok  ' + name); };

const { good, bad } = T.loadAll();
assert.deepStrictEqual(bad, [], 'task files with errors: ' + JSON.stringify(bad));
assert.ok(good.length >= 1, 'no tasks found'); ok('all ' + good.length + ' task file(s) are valid');

for (const t of good) {
  const sol = runChecks(t.solution, t.tests);
  assert.ok(sol.every(Boolean), t.id + ': solution fails check(s) ' + sol.map((v, i) => v ? null : '"' + t.tests[i].label + '"').filter(Boolean).join(', ')); ok(t.id + ': the solution passes every check');
  const st = runChecks(t.starter, t.tests);
  assert.ok(!st.every(Boolean), t.id + ': the starter already passes every check, so the checks cannot fail'); ok(t.id + ': the starter fails (checks can fail)');
  assert.strictEqual(JSON.stringify(T.publicView(t)).includes(t.solution.slice(40, 90)), false, t.id + ': public view leaks the solution'); ok(t.id + ': public view hides the solution');
}

assert.ok(T.validate({}) !== '', 'empty task accepted'); ok('empty task is rejected');
const base = good[0];
assert.ok(T.validate({ ...base, id: '../evil' }) !== ''); ok('a path-like id is rejected');
assert.ok(T.validate({ ...base, starter: base.solution }) !== ''); ok('a starter with no blank is rejected');
assert.ok(T.validate({ ...base, tests: [{ label: 'x', expr: '1', expect: [1] }, base.tests[0]] }) !== ''); ok('an array "expect" is rejected (=== would never match)');
assert.ok(T.validate({ ...base, solution: base.starter }) !== ''); ok('a solution with a blank is rejected');
assert.ok(T.loadTasks('C:\\no\\such\\folder').length === 0); ok('a missing folder gives an empty list, not a crash');

console.log('\n' + n + ' checks passed');
