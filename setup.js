// node setup.js  -> creates config.json with random tokens (won't overwrite)
const fs = require('fs'), crypto = require('crypto');
if (fs.existsSync('config.json')) { console.log('config.json exists; edit it directly.'); process.exit(); }
const tok = () => crypto.randomBytes(24).toString('base64url');
const cfg = {
  port: 8787, claudePath: 'claude', model: '',
  ownerCwd: require('os').homedir(), ownerPermissionMode: 'acceptEdits',
  ownerAllowedTools: ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
  guestRoot: 'C:\\moss-remote-guests',
  users: {
    owner: { role: 'owner', token: tok(), perHour: 200 },
    friend1: { role: 'guest', token: tok(), perHour: 30 },
    friend2: { role: 'trusted', token: tok(), perHour: 30 },
    friend3: { role: 'guest', token: tok(), perHour: 30 }
  }
};
fs.writeFileSync('config.json', JSON.stringify(cfg, null, 2));
console.log('Created config.json. Rename friend1..3 as you like.');
