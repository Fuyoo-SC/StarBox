'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const release = require('../version.json');
const ROOT = path.resolve(__dirname, 'ship-images');
const LIMIT = 2 * 1024 * 1024;
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const normalize = value => typeof value === 'string' && /^[a-z0-9_]{1,128}$/i.test(value.trim())
  ? value.trim().toLowerCase() : '';

function bundledIndex() {
  try {
    return require('./ship-index.json');
  } catch {
    // A missing or truncated optional catalogue must not bring down the control bridge.
    return {};
  }
}

function detect(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 128 || bytes.length > LIMIT) return '';
  return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) === bytes.length - 8 &&
    bytes.toString('ascii', 8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))
    ? 'image/webp' : '';
}

// The offline catalogue is the sole source. Never try a remotely supplied URL or an
// older cache entry when the selected model, the licence or the file fails a check.
function trusted(entry) {
  return entry?.status === '已核验交付' && entry.license === 'CC BY-SA 4.0' &&
    entry.licenseUrl === 'https://creativecommons.org/licenses/by-sa/4.0/' &&
    !!entry.author && /^https:\/\/starcitizen\.tools\/File:/.test(entry.source) &&
    /^[a-f0-9]{64}$/.test(entry.sha256) && /^[a-z0-9-]+$/.test(entry.slug) &&
    entry.slug === normalize(entry.classId).replaceAll('_', '-') &&
    entry.image === 'ship-images/outline-' + entry.slug + '-above.webp' &&
    (entry.rotate === 0 || entry.rotate === 90);
}

class ShipLibrary {
  // Keep the first argument for compatibility with the server's existing constructor.
  constructor(_legacyDir, index = bundledIndex()) {
    this.index = index && typeof index === 'object' && !Array.isArray(index) ? index : {};
    this.active = new Map();
    this.aliases = new Map();
    for (const [key, item] of Object.entries(this.index)) {
      if (!Array.isArray(item?.aliases)) continue;
      for (const raw of item.aliases) {
        const alias = normalize(raw);
        if (!alias || Object.hasOwn(this.index, alias)) continue;
        this.aliases.set(alias, this.aliases.has(alias) ? null : key);
      }
    }
  }

  find(cls) {
    const id = normalize(cls);
    const canonical = this.aliases.has(id) ? this.aliases.get(id) : id;
    if (!canonical || !Object.hasOwn(this.index, canonical)) return null;
    const item = this.index[canonical];
    if (normalize(item?.classId) !== canonical || !Array.isArray(item.aliases)) return null;
    const result = {...item, aliases: [...item.aliases], id, canonical};
    let error;
    if (item.gameVersion !== release.game || item.version !== release.data) error = '舰图资料版本不符';
    else if (!(Date.parse(item.validUntil) > Date.now())) error = '舰图资料已过期';
    else if (!trusted(item)) error = '暂无已核验的对应舰图';
    if (error) Object.assign(result, {image: null, sha256: null, rotate: 0, error});
    return result;
  }

  async read(entry) {
    const current = this.find(entry?.id);
    if (!current?.image || current.image !== entry.image || current.sha256 !== entry.sha256 ||
        current.canonical !== entry.canonical || current.rotate !== entry.rotate) return null;
    const key = current.canonical + '-' + current.sha256;
    if (!this.active.has(key)) {
      this.active.set(key, this.load(current).catch(() => null).finally(() => this.active.delete(key)));
    }
    const result = await this.active.get(key);
    const latest = this.find(entry.id);
    if (!result || latest?.image !== current.image || latest.sha256 !== current.sha256 ||
        latest.rotate !== current.rotate || latest.canonical !== current.canonical) return null;
    return result;
  }

  async load(entry) {
    if (!trusted(entry)) return null;
    const filename = path.resolve(__dirname, entry.image);
    if (path.dirname(filename) !== ROOT || path.relative(filename, await fs.realpath(filename))) return null;
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > LIMIT || stat.size < 128) return null;
    const bytes = await fs.readFile(filename);
    const type = detect(bytes);
    if (!type || digest(bytes) !== entry.sha256) return null;
    return {bytes, type, cached: false};
  }
}
module.exports = {ShipLibrary, detect, trusted};

