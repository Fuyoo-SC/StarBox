// Reads the game's telemetry passphrase from the local game profile or the environment.
// The passphrase is a secret: it is never hard-coded in this repository.
//
//   SC_PASSPHRASE=... node probe.js
//   node probe.js <passphrase>
//
// Falls back to the GameTelemetryPassphrase entry of the local game profile (attributes.xml).
const fs = require('fs');

const ATTRIBUTES_XML = process.env.SC_ATTRIBUTES || '';
const ATTRIBUTES_CANDIDATES = [
  ATTRIBUTES_XML,
  'D:\\StarCitizen\\StarCitizen\\LIVE\\user\\client\\0\\Profiles\\default\\attributes.xml',
  (process.env.ProgramFiles || 'C:\\Program Files') + '\\Roberts Space Industries\\StarCitizen\\LIVE\\user\\client\\0\\Profiles\\default\\attributes.xml',
  'C:\\Roberts Space Industries\\StarCitizen\\LIVE\\user\\client\\0\\Profiles\\default\\attributes.xml',
  'D:\\Roberts Space Industries\\StarCitizen\\LIVE\\user\\client\\0\\Profiles\\default\\attributes.xml',
  'E:\\Roberts Space Industries\\StarCitizen\\LIVE\\user\\client\\0\\Profiles\\default\\attributes.xml',
].filter(Boolean);

function readPassphraseFromProfile() {
  for (const file of ATTRIBUTES_CANDIDATES) {
    try {
      const xml = fs.readFileSync(file, 'utf8');
      const m = xml.match(/name="GameTelemetryPassphrase"\s+value="([^"]*)"/);
      if (m && m[1]) return m[1];
    } catch (_) { /* try the next location */ }
  }
  return '';
}

function requirePassphrase(argvValue) {
  const p = String(argvValue || process.env.SC_PASSPHRASE || readPassphraseFromProfile() || '').trim();
  if (!p) {
    console.error('未找到游戏遥测口令。');
    console.error('请在游戏里打开 Game Telemetry，或用 SC_PASSPHRASE=... / 第一个命令行参数指定口令。');
    process.exit(1);
  }
  return p;
}

module.exports = { requirePassphrase, readPassphraseFromProfile, ATTRIBUTES_XML };
