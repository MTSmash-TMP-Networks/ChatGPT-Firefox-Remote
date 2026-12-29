#!/usr/bin/env node
'use strict';

// Standalone Node entry point. Desktop credentials and Electron are never loaded.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { isIPv4 } = require('node:net');
const { DatabaseSync } = require('node:sqlite');
const auth = require('./auth.cjs');
const { startBridge } = require('./bridge.cjs');

const help = `TMP API Bridge · Terminal
  login [--callback-port 1455]                ChatGPT im Browser autorisieren
  serve [--mode chatgpt|api] [--port 8765] [--host 127.0.0.1]
  key                                         Lokalen Schlüssel ausgeben
  logout                                      ChatGPT-Verbindung trennen

Standard ist der ChatGPT-Tarif. Nur --mode api verwendet OPENAI_API_KEY und
wird separat abgerechnet. TMP_BRIDGE_KEY ersetzt den lokalen Schlüssel.
TMP_BRIDGE_HOME wählt ein eigenes privates Profilverzeichnis.
Nutzung und Limits: https://chatgpt.com/settings/usage`;

class CliError extends Error {}
function options(args) {
  const [command, ...rest] = args;
  if (!command || args.includes('--help') || args.includes('-h')) return { command: 'help' };
  const names = { login: ['callback-port'], serve: ['host', 'port', 'mode'], key: [], logout: [] };
  if (!Object.hasOwn(names, command)) throw new CliError('Unbekannter Befehl. Siehe --help.');
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, allowPositionals: false,
      options: Object.fromEntries(names[command].map(name => [name, { type: 'string' }])) }));
  } catch { throw new CliError('Ungültige Optionen. Siehe --help.'); }
  const { mode = 'chatgpt', host = '127.0.0.1' } = values;
  if (mode !== 'chatgpt' && mode !== 'api') throw new CliError('Erlaubt sind --mode chatgpt und --mode api.');
  if (host !== '127.0.0.1' && !(isIPv4(host) && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host))) {
    throw new CliError('Nur 127.0.0.1 oder eine konkrete private IPv4-Adresse ist erlaubt.');
  }
  const port = command === 'login' ? values['callback-port'] ?? '0' : values.port ?? '8765';
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) throw new CliError('Ungültiger Port.');
  return { command, mode, host, port: Number(port) };
}

function checkPrivate(file, directory) {
  const stat = fs.lstatSync(file);
  if (!(directory ? stat.isDirectory() : stat.isFile()) ||
      (process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
    throw new CliError('Unsicheres Profil. Privaten Ordner verwenden (Unix 0700, Dateien 0600).');
  }
}

function home() {
  const dir = path.resolve(process.env.TMP_BRIDGE_HOME || path.join(os.homedir(), '.tmp-api-bridge-cli'));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  checkPrivate(dir, true);
  return dir;
}

function readPrivate(file) {
  try {
    checkPrivate(file, false);
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// link publishes only a complete key, without overwriting a concurrent creator.
function writePrivate(file, value, createOnly = false) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, value, { mode: 0o600, flag: 'wx', flush: true });
  try {
    if (createOnly) fs.linkSync(temp, file);
    else fs.renameSync(temp, file);
  } catch (e) {
    if (!createOnly || e.code !== 'EEXIST') throw e;
  } finally { fs.rmSync(temp, { force: true }); }
}

function localKey() {
  let key = process.env.TMP_BRIDGE_KEY;
  if (key === undefined) {
    const file = path.join(home(), 'local.key');
    key = readPrivate(file);
    if (key === undefined) {
      writePrivate(file, 'tmp-' + randomBytes(32).toString('base64url'), true);
      key = readPrivate(file);
    }
  }
  if (!/^[!-~]{24,512}$/.test(key) || key === process.env.OPENAI_API_KEY || key.startsWith('sk-')) {
    throw new CliError('Lokalen Schlüssel mit 24–512 sichtbaren ASCII-Zeichen verwenden, getrennt vom OpenAI-Schlüssel.');
  }
  return key;
}

function identity(account) {
  if (!account) return undefined;
  const { clientId, subject, email, planDisabled } = account;
  return { clientId, subject, email, planDisabled };
}

// An empty SQLite file provides an OS-managed lock. It contains no secrets,
// and even a killed process releases its exclusive transaction automatically.
async function withSession(run) {
  const dir = home();
  const lock = new DatabaseSync(path.join(dir, 'session.lock'));
  try {
    try { lock.exec('BEGIN EXCLUSIVE'); }
    catch { throw new CliError('Profil ist gesperrt. Laufenden ChatGPT-Server zuerst beenden.'); }
    const file = path.join(dir, 'session.json');
    const saved = readPrivate(file);
    const profile = saved === undefined ? { hostId: 'urn:uuid:' + randomUUID() } : JSON.parse(saved);
    const save = account => {
      profile.account = account;
      writePrivate(file, JSON.stringify(profile));
    };
    if (saved === undefined) save(undefined);
    return await run(profile, save);
  } finally { lock.close(); }
}

function tokenSource(profile, save, refresh = auth.refresh) {
  let pending;
  async function renew() {
    try {
      const account = await refresh(profile.account);
      save(account);
      return account.accessToken;
    } catch (err) {
      if (err.code === 'reauth_required' || err.code === 'plan_disabled') {
        save(err.registration ?? identity(profile.account));
      }
      console.error('Sitzung konnte nicht erneuert werden. Verbindung prüfen und bei Bedarf neu anmelden.');
      throw err;
    } finally { pending = undefined; }
  }
  return {
    async getToken() {
      const account = profile.account;
      if (!account?.refreshToken) throw new CliError('Bitte zuerst login ausführen.');
      if (account.expiresAt > Date.now() + 60_000) return account.accessToken;
      return pending ??= renew();
    },
    drain: () => pending?.catch(() => {}),
  };
}

async function serve({ host, port, mode }, signal, source) {
  if (host !== '127.0.0.1') console.error('Achtung! HTTP ist unverschlüsselt. Zugriff per Firewall auf vertrauenswürdige Clients begrenzen.');
  const bridge = await startBridge({ host, port, mode, localKey: localKey(), getToken: source.getToken,
    onEvent(event) {
      if (event.code === 'subscription_sharing_usage_limit_exceeded') {
        console.error('ChatGPT-Limit erreicht. https://chatgpt.com/settings/usage prüfen, danach Server neu starten.');
      }
    },
  });
  try {
    console.log(mode === 'api' ? 'OpenAI API · separate Abrechnung' : 'ChatGPT-Tarif · https://chatgpt.com/settings/usage');
    console.log('Server läuft unter http://' + host + ':' + bridge.port + '/v1');
    console.log('Lokalen Schlüssel mit dem Befehl key anzeigen. Beenden mit Strg+C.');
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  } finally {
    await bridge.close();
    await source.drain?.();
  }
}

async function run(args, signal) {
  const opts = options(args);
  if (opts.command === 'help') return console.log(help);
  if (opts.command === 'key') return console.log(localKey());
  if (opts.mode === 'api') {
    const key = process.env.OPENAI_API_KEY;
    if (!key || !/^[!-~]+$/.test(key)) throw new CliError('OPENAI_API_KEY fehlt oder ist ungültig.');
    return serve(opts, signal, { getToken: async () => key });
  }
  return withSession(async (profile, save) => {
    const { account, hostId } = profile;
    if (opts.command === 'login') {
      if (!process.stderr.isTTY) throw new CliError('login erfordert ein interaktives Terminal. Für SSH bitte -t verwenden.');
      console.error('Mit ChatGPT fortfahren. Geeignete Anfragen nutzen deinen ChatGPT-Tarif oder dein Guthaben.');
      try {
        save(await auth.login({ hostId, account: identity(account), callbackPort: opts.port, signal,
          openExternal(url) {
            console.error('Diesen privaten Link innerhalb von fünf Minuten im Browser öffnen:\n' + url);
          },
        }));
      } catch (err) {
        if (err.registration && !account?.refreshToken) save(err.registration);
        throw err;
      }
      return console.log('ChatGPT verbunden. Nutzung verwalten unter https://chatgpt.com/settings/usage');
    }
    if (opts.command === 'logout') {
      if (!account?.refreshToken) return console.log('Bereits abgemeldet.');
      const confirmed = await auth.revoke(account);
      save(identity(account));
      if (!confirmed) throw new CliError('Lokal abgemeldet. Widerruf nicht bestätigt. Bitte die App in den ChatGPT-Einstellungen trennen.');
      return console.log('ChatGPT abgemeldet.');
    }
    if (!account?.refreshToken) throw new CliError('Bitte zuerst login ausführen.');
    return serve(opts, signal, tokenSource(profile, save));
  });
}

if (require.main === module) {
  if (process.platform !== 'win32') process.umask(0o077);
  const controller = new AbortController();
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => controller.abort());
  run(process.argv.slice(2), controller.signal).catch(error => {
    if (controller.signal.aborted && error.code === 'cancelled') return;
    if (error instanceof CliError || error instanceof auth.AuthError) console.error(error.message);
    else if (error.code === 'EADDRINUSE') console.error('Port bereits belegt. Mit --port einen anderen wählen.');
    else if (error.code === 'EADDRNOTAVAIL') console.error('Adresse auf diesem Host nicht verfügbar.');
    else console.error('Start fehlgeschlagen. Profil, Zugriffsrechte und Port prüfen.');
    process.exitCode = 1;
  });
}
module.exports = { options, tokenSource };
