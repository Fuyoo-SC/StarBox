// Reads the game's telemetry passphrase from the local game profile or the environment.
// The passphrase is a secret: it is never hard-coded in this repository.
//
//   SC_PASSPHRASE=... node probe.js
//   node probe.js <passphrase>
//
// Falls back to the GameTelemetryPassphrase entry of the local game profile (attributes.xml).
const profile = require('./profile');

const ATTRIBUTES_XML = process.env.SC_ATTRIBUTES || '';

function readPassphraseFromProfile() {
  return profile.readPassphraseFromProfile();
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
