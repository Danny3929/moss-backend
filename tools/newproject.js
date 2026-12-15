// Make a Moss project page from a chat without writing a one-off script (A9 / I-168).
//   node newproject.js --name "Easy Renovate" [--short "Renovate"] [--kind software|learning|general] [--goal "..."]
//                      [--why "..."] [--help "..."] [--rule "..."]... [--json draft.json]
// Prints {id,name,cwd} as JSON. Creates the folder under ~/moss-projects, PROJECT.json, CLAUDE.md and the registry entry.
// Env for tests: MOSS_PROJECTS_FILE (registry) and MOSS_PROJECTS_DIR (where folders go).
const fs = require("fs"), path = require("path");
const P = require(path.join(__dirname, "..", "projects.js"));
const a = process.argv.slice(2), draft = {}, rules = [];
for (let i = 0; i < a.length; i++) {
  const k = a[i];
  if (k === "--json") Object.assign(draft, JSON.parse(fs.readFileSync(a[++i], "utf8")));
  else if (/^--(name|short|kind|goal|why|help|audience|due|type)$/.test(k)) draft[k.slice(2)] = a[++i];
  else if (k === "--rule") rules.push(a[++i]);
  else { console.error("Unknown option: " + k + "\nusage: node newproject.js --name \"...\" [--short ..] [--kind software|learning|general] [--goal ..] [--rule ..]"); process.exit(1); }
}
if (rules.length) draft.rules = (draft.rules || []).concat(rules);
if (!draft.name && !draft.short) { console.error("Give --name (or --short)."); process.exit(1); }
if (!draft.short) draft.short = draft.name;
try { console.log(JSON.stringify(P.create(draft))); } catch (e) { console.error(e.message); process.exit(1); }
