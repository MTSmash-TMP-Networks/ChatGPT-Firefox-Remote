'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID, randomBytes} = require('node:crypto');

const newKey = () => 'tmp-' + randomBytes(32).toString('base64url');

async function writeAtomic(file, data) {
  const temp = file + '.' + randomUUID();
  try {
    await fs.writeFile(temp, data, {mode: 0o600, flag: 'wx', flush: true});
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, {force: true});
  }
}

async function optionalRead(file) {
  try { return await fs.readFile(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

// The non-secret installation ID must outlive the session even on Linux without a keyring.
async function openVault(directory, storage, platform = process.platform) {
  await fs.mkdir(directory, {recursive: true, mode: 0o700});
  const idPath = path.join(directory, 'installation');
  const file = path.join(directory, 'profiles.vault');
  let hostId = (await optionalRead(idPath))?.toString();
  if (!hostId) {
    hostId = 'urn:uuid:' + randomUUID();
    await writeAtomic(idPath, hostId);
  }
  if (!/^urn:uuid:[a-f0-9-]{36}$/.test(hostId)) throw Error('Invalid installation ID');
  let persistent = false;
  try {
    persistent = await storage.isAsyncEncryptionAvailable() &&
      (platform !== 'linux' || ['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(storage.getSelectedStorageBackend()));
  } catch { /* No secure credentials backend. Never fall back to plaintext. */ }
  let data = {accounts: [], active: -1, mode: 'chatgpt', port: 8765, apiKey: '', apiLocalKey: newKey()};
  if (persistent) {
    const saved = await optionalRead(file);
    if (saved) {
      data = JSON.parse((await storage.decryptStringAsync(saved)).result);
      if (!Array.isArray(data.accounts) || !data.apiLocalKey) throw Error('Invalid profile');
    }
  }
  return {
    hostId, data, persistent,
    async save() {
      if (persistent) await writeAtomic(file, await storage.encryptStringAsync(JSON.stringify(data)));
    }
  };
}

module.exports = {openVault, newKey};
