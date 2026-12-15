#!/usr/bin/env node
// Publish images to the Gallery in Moss Phone.
//   node show-image.js <file> [<file>...] [--title "Planner A: calm"] [--group "Planner directions"]
// Each file is copied into ~/.openclaw/moss-shows and listed in index.json. The server reads the list on every request,
// so no restart is needed. Images older than 30 days are removed each time this runs.
const fs = require('fs'), path = require('path'), os = require('os');
const DIR = path.join(os.homedir(), '.openclaw', 'moss-shows'), INDEX = path.join(DIR, 'index.json');
const MAX_BYTES = 8 * 1024 * 1024, KEEP_MS = 30 * 864e5, EXT = { '.jpg': 'jpg', '.jpeg': 'jpg', '.png': 'png', '.webp': 'webp', '.gif': 'gif' };

const files = []; let title = '', group = '';
const a = process.argv.slice(2);
for (let i = 0; i < a.length; i++) {
  if (a[i] === '--title') title = a[++i] || ''; else if (a[i] === '--group') group = a[++i] || ''; else files.push(a[i]);
}
if (!files.length) { console.error('usage: node show-image.js <file>... [--title "..."] [--group "..."]'); process.exit(1); }

fs.mkdirSync(DIR, { recursive: true });
let list = []; try { list = JSON.parse(fs.readFileSync(INDEX, 'utf8')); if (!Array.isArray(list)) list = []; } catch {}

const now = Date.now();
for (const x of list.filter(x => now - x.t > KEEP_MS)) { try { fs.unlinkSync(path.join(DIR, x.name)); } catch {} }
list = list.filter(x => now - x.t <= KEEP_MS);

const base = 's' + now.toString(36); let added = 0;
files.forEach((f, i) => {
  const ext = EXT[path.extname(f).toLowerCase()];
  if (!ext) return console.error('skipped (not jpg/png/webp/gif): ' + f);
  let st; try { st = fs.statSync(f); } catch { return console.error('skipped (not found): ' + f); }
  if (st.size > MAX_BYTES) return console.error('skipped (over 8 MB): ' + f);
  const name = base + '-' + i + '.' + ext;
  fs.copyFileSync(f, path.join(DIR, name));
  try { const OUT = path.join(os.homedir(), '.openclaw', 'moss-files'); fs.mkdirSync(OUT, { recursive: true }); fs.copyFileSync(f, path.join(OUT, name)); console.log('[file:' + name + ']   <- put this line alone in your reply to show the picture right in the chat'); } catch {}
  list.push({ name, title: (title ? (files.length > 1 ? title + ' ' + (i + 1) : title) : path.basename(f, path.extname(f))).slice(0, 80), group: group.slice(0, 60) || 'Misc', t: now + i });
  added++;
  console.log('published ' + name + '  <-  ' + f);
});
fs.writeFileSync(INDEX, JSON.stringify(list));
console.log(added + ' image(s) in the gallery (' + list.length + ' total)');
if (!added) process.exit(1);
