// PreToolUse hook for tester sessions. Runs before every tool call and BLOCKS (exit 2) anything outside the
// tester's own sandbox folder (env MR_SANDBOX). Fails closed: any error => block.
const fs = require('fs'), path = require('path'), dns = require('dns').promises, net = require('net');
const deny = m => { process.stderr.write('Blocked by Moss sandbox: ' + m); process.exit(2); };

function realish(p) { // realpath of the deepest existing ancestor + remainder (defeats junction/symlink escapes)
  let cur = path.resolve(p), rest = [];
  for (;;) {
    try { const r = fs.realpathSync.native(cur); return rest.length ? path.join(r, ...rest.reverse()) : r; }
    catch { const up = path.dirname(cur); if (up === cur) return path.resolve(p); rest.push(path.basename(cur)); cur = up; }
  }
}
const privateIp = ip => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:'); }
  return true;
};

(async () => {
  try {
    const SB = process.env.MR_SANDBOX; if (!SB) deny('no sandbox configured');
    const root = realish(SB), rootL = (root + path.sep).toLowerCase();
    const j = JSON.parse(fs.readFileSync(0, 'utf8')), tool = j.tool_name, i = j.tool_input || {};
    const inside = p => { if (typeof p !== 'string' || !p) return true; const r = realish(path.resolve(root, p)); return (r + path.sep).toLowerCase().startsWith(rootL); };
    const protectedName = p => { const parts = path.resolve(root, p).split(/[\\/]/).map(s => s.toLowerCase());
      return parts.includes('.claude') || parts.some(s => s === 'claude.md' || s === '.mcp.json' || /^settings(\.local)?\.json$/.test(s)); };
    const globOk = g => { if (typeof g !== 'string' || !g) return true; if (g.split(/[\\/]/).includes('..')) return false;
      if (path.isAbsolute(g) || /^[a-zA-Z]:/.test(g) || g.startsWith('\\\\')) return inside(g.split(/[*?[{]/)[0]); return true; };

    if (['Read', 'Write', 'Edit', 'NotebookEdit'].includes(tool)) {
      const p = i.file_path || i.notebook_path;
      if (!inside(p)) deny('that path is outside your own folder');
      if (tool !== 'Read' && protectedName(p)) deny('that file is protected');
    } else if (tool === 'Glob') {
      if (!inside(i.path)) deny('that path is outside your own folder');
      if (!globOk(i.pattern)) deny('that pattern reaches outside your own folder');
    } else if (tool === 'Grep') {
      if (!inside(i.path)) deny('that path is outside your own folder');
      if (!globOk(i.glob)) deny('that pattern reaches outside your own folder');
    } else if (tool === 'WebFetch') {
      let u; try { u = new URL(i.url); } catch { deny('bad URL'); }
      if (!/^https?:$/.test(u.protocol)) deny('only http(s) URLs are allowed');
      const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.ts.net') || h.endsWith('.localhost') || !h.includes('.') && !net.isIP(h)) deny('that address is not allowed');
      if (net.isIP(h)) { if (privateIp(h)) deny('that address is not allowed'); }
      else { const addrs = await dns.lookup(h, { all: true }); if (!addrs.length || addrs.some(a => privateIp(a.address))) deny('that address is not allowed'); }
    } else if (tool !== 'WebSearch') deny('tool not available');
    process.exit(0);
  } catch (e) { deny('check failed'); }
})();
