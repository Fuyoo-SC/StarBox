// Locates the game profile (attributes.xml) and reads the telemetry passphrase from it.
//
// The RSI launcher lets players install Star Citizen anywhere, so a short list of default paths is
// not enough (players reported having to point SC_ATTRIBUTES at their profile by hand). Discovery
// order:
//   1. SC_ATTRIBUTES env var (explicit override, still wins)
//   2. the path found on a previous run in this process
//   3. common install layouts on every local drive (incl. the old default folders)
//   4. a bounded breadth-first scan over the local drives (depth 5), which finds installs in
//      arbitrary folders such as D:\Games\StarCitizen\LIVE or E:\SC\StarCitizen\StarCitizen\LIVE
// The scan only lists directories and never touches the network; results are cached so repeated
// passphrase lookups stay cheap. Because every lookup re-reads the file, turning Game Telemetry on
// in-game is picked up by the running bridge without a restart.
'use strict';
const fs = require('fs');
const path = require('path');

const ATTR_REL = path.join('user', 'client', '0', 'Profiles', 'default', 'attributes.xml');
const SCAN_MAX_DEPTH = 5;
const SCAN_MAX_DIRS_PER_DRIVE = 3000;   // budget per root so a huge C: cannot starve the other drives
const SCAN_TIME_BUDGET_MS = 4500;       // never make startup wait too long on slow disks
const SCAN_INTERVAL_MS = 15000;
const SKIP_DIRS = new Set([
  'windows', 'winnt', 'programdata', '$recycle.bin', 'system volume information', 'recovery',
  'perflogs', 'config.msi', 'msocache', 'intel', 'amd', 'nvidia', 'users', 'documents and settings',
  'node_modules', '$windows.~bt', '$windows.~ws', 'onedrivetemp', 'boot', 'efi', 'temp', 'tmp',
]);

let discoveredFile = '';          // best known attributes.xml path
let scannedAt = 0;                // last drive scan time
let scannedFiles = [];            // attributes.xml files found by the last scan

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch (_) { return false; }
}

/** Local drive roots on Windows (C:\ .. Z:\), just "/" elsewhere. */
function driveRoots() {
  if (process.platform !== 'win32') return ['/'];
  const roots = [];
  for (let c = 67; c <= 90; c++) {           // C .. Z
    const root = String.fromCharCode(c) + ':\\';
    try { if (fs.existsSync(root)) roots.push(root); } catch (_) {}
  }
  return roots;
}

/** Default install folders relative to a drive root (install dir or LIVE dir directly). */
function fixedCandidates() {
  const out = [];
  if (process.env.SC_ATTRIBUTES) out.push(process.env.SC_ATTRIBUTES);
  const layouts = [
    ['StarCitizen', 'LIVE'], ['StarCitizen', 'StarCitizen', 'LIVE'],
    ['StarCitizen', 'PTU'], ['StarCitizen', 'StarCitizen', 'PTU'],
    ['Roberts Space Industries', 'StarCitizen', 'LIVE'],
    ['Roberts Space Industries', 'StarCitizen', 'PTU'],
    ['Program Files', 'Roberts Space Industries', 'StarCitizen', 'LIVE'],
    ['Program Files (x86)', 'Roberts Space Industries', 'StarCitizen', 'LIVE'],
    ['Games', 'StarCitizen', 'LIVE'], ['Games', 'Roberts Space Industries', 'StarCitizen', 'LIVE'],
    ['Games', 'Star Citizen', 'LIVE'], ['Game', 'StarCitizen', 'LIVE'],
    ['Star Citizen', 'LIVE'],
    ['SteamLibrary', 'steamapps', 'common', 'Star Citizen', 'LIVE'],
    ['SteamLibrary', 'steamapps', 'common', 'StarCitizen', 'LIVE'],
    ['Steam', 'steamapps', 'common', 'Star Citizen', 'LIVE'],
  ];
  for (const root of driveRoots()) {
    for (const rel of layouts) out.push(path.join(root, ...rel, ATTR_REL));
  }
  // user-profile installs / copies (the Users tree is skipped by the drive scan)
  const home = process.env.USERPROFILE || '';
  if (home) {
    for (const rel of [
      ['Games', 'StarCitizen', 'LIVE'], ['Games', 'StarCitizen', 'StarCitizen', 'LIVE'],
      ['Games', 'Star Citizen', 'LIVE'], ['Games', 'Roberts Space Industries', 'StarCitizen', 'LIVE'],
      ['StarCitizen', 'LIVE'], ['StarCitizen', 'StarCitizen', 'LIVE'],
      ['Documents', 'StarCitizen', 'LIVE'],
      ['Documents', 'Roberts Space Industries', 'StarCitizen', 'LIVE'],
    ]) out.push(path.join(home, ...rel, ATTR_REL));
  }
  return out;
}

/** Bounded breadth-first search for attributes.xml on every local drive. */
function scanDrives() {
  const found = [];
  const seen = new Set();
  const start = Date.now();
  for (const root of driveRoots()) {
    if (Date.now() - start > SCAN_TIME_BUDGET_MS) break;
    const queue = [[root, 0]];
    let visited = 0;
    while (queue.length && visited < SCAN_MAX_DIRS_PER_DRIVE && Date.now() - start <= SCAN_TIME_BUDGET_MS) {
      const [dir, depth] = queue.shift();
      visited++;
      const atLive = path.join(dir, 'LIVE', ATTR_REL);
      const atSelf = path.join(dir, ATTR_REL);
      for (const f of [atLive, atSelf]) {
        const key = f.toLowerCase();
        if (!seen.has(key) && isFile(f)) { seen.add(key); found.push(f); }
      }
      if (depth >= SCAN_MAX_DEPTH) continue;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
      for (const e of entries) {
        if (!e.isDirectory()) continue;                 // skips files and symlinks / junctions
        const name = e.name.toLowerCase();
        if (SKIP_DIRS.has(name) || name.startsWith('.') || name.startsWith('$')) continue;
        queue.push([path.join(dir, e.name), depth + 1]);
      }
    }
  }
  return found;
}

function scanned(force) {
  const now = Date.now();
  if (!force && scannedAt > 0 && now - scannedAt < SCAN_INTERVAL_MS) return scannedFiles;
  scannedAt = now;
  scannedFiles = scanDrives();
  if (scannedFiles.length && !discoveredFile) discoveredFile = scannedFiles[0];
  return scannedFiles;
}

/**
 * All attributes.xml files worth checking right now: explicit env override, cached path and the
 * fixed default layouts always; the throttled drive scan only when {@code allowScan} is true.
 */
function attributesFiles(allowScan) {
  // A selected file is authoritative. Do not fall through to a different user or installation.
  if (process.env.SC_ATTRIBUTES) return isFile(process.env.SC_ATTRIBUTES) ? [process.env.SC_ATTRIBUTES] : [];
  const out = [];
  const seen = new Set();
  const add = (f) => {
    if (!f) return;
    const k = f.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(f); }
  };
  if (discoveredFile && isFile(discoveredFile)) add(discoveredFile);
  for (const f of fixedCandidates()) if (isFile(f)) add(f);
  if (allowScan) for (const f of scanned(false)) add(f);
  return out;
}

function passFromFile(file) {
  try {
    const xml = fs.readFileSync(file, 'utf8');
    const m = xml.match(/name="GameTelemetryPassphrase"\s+value="([^"]*)"/);
    return m && m[1] ? m[1] : '';
  } catch (_) { return ''; }
}

/**
 * Read GameTelemetryPassphrase from the game profile. Checks the cached path and default layouts
 * first (cheap), then falls back to the throttled drive scan; returns the first non-empty
 * passphrase so a LIVE profile without the entry does not hide another profile. The file is
 * re-read on every call, so enabling Game Telemetry in-game is picked up without a restart.
 */
function readPassphraseFromProfile() {
  for (const f of attributesFiles(false)) {
    const p = passFromFile(f);
    if (p) { discoveredFile = f; return p; }
  }
  for (const f of attributesFiles(true)) {
    const p = passFromFile(f);
    if (p) { discoveredFile = f; return p; }
  }
  return '';
}

/** The profiles found (for diagnostics: shows whether the game folder was located at all). */
function knownProfiles() {
  return attributesFiles(true).map((f) => ({ file: f, passphrase: !!passFromFile(f) }));
}

function profilePath() { return discoveredFile; }

/** Fresh discovery including a drive scan (used at boot so a custom install is found early). */
function refreshProfiles() {
  return attributesFiles(true);
}

module.exports = {
  ATTR_REL,
  readPassphraseFromProfile,
  attributesFiles,
  knownProfiles,
  profilePath,
  refreshProfiles,
  findAttributesFile: () => { for (const f of attributesFiles(true)) if (isFile(f)) return f; return ''; },
  _internal: { driveRoots, fixedCandidates, scanDrives, isDir },
};
