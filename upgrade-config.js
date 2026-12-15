// node upgrade-config.js -> adds tester links t1..t5, keeps the owner token, drops the old friend1..3 slots.
const fs = require('fs'), crypto = require('crypto');
const f = 'config.json', cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
const tok = () => crypto.randomBytes(24).toString('base64url');
const users = { owner: cfg.users.owner };
for (let i = 1; i <= 5; i++) users['t' + i] = (cfg.users['t' + i] && cfg.users['t' + i].token) ? cfg.users['t' + i] : { role: 'tester', token: tok(), perHour: 600 };
cfg.users = users;
Object.assign(cfg, { port: 8787, ownerPort: 8788, publicHttpsPort: 8443, windowHours: 3, hardStopHours: 6,
  publicBase: 'https://your-host.your-tailnet.ts.net:8443', allowedNames: [] });
fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
console.log('config updated:', Object.keys(users).join(', '));
