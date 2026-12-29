'use strict';

const os = require('node:os');
const bridge = require('./server.cjs');
const LOOPBACK = '127.0.0.1';

function addresses() {
  const list = [{host: LOOPBACK, name: 'Lokal'}];
  let interfaces;
  try { interfaces = os.networkInterfaces(); }
  catch { return list; } // Restricted sessions may still allow loopback.
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!/^(docker\d+|br-[a-f0-9]{12}|podman\d+)$/.test(name)) continue;
    for (const {address, family} of entries) {
      if (family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
        list.push({host:address, name});
    }
  }
  return list;
}

class Notice extends Error {}

function message(e) {
  if (e instanceof Notice || /^browser_[a-z_]+$/.test(e?.code)) return e.message;
  if (e?.code === 'EADDRINUSE') return 'Port belegt. Wähle einen anderen Port oder stoppe den bisherigen Dienst.';
  if (e?.code === 'EADDRNOTAVAIL') return 'Die Netzwerkadresse ist nicht mehr verfügbar.';
  if (e?.code === 'EACCES') return 'Zugriff verweigert. Prüfe Port und Dateirechte.';
  return 'Vorgang fehlgeschlagen. Prüfe Browser, Netzwerk und Schreibrechte des Profils.';
}

function createController({settings, browser, copy, update, api = bridge}) {
  const hosts = addresses();
  let localKey = settings.key, port = settings.port, host = LOOPBACK;
  let selected = {...settings.modelSelection};
  let server, busy = '', models = [], previous = browser.isOpen();
  let signingIn = browser.isSigningIn();
  let stats = {total:0, failed:0, running:0};
  const available = id => models.some(model => model.id === id);
  const pending = new AbortController();
  let job, closing;
  function view() {
    return {
      busy, connected:browser.isOpen(), signingIn:browser.isSigningIn(), port, host, hosts, running:Boolean(server),
      stats:{...stats}, models, keyEnd:localKey.slice(-5), modelSelection:{...selected}
    };
  }
  const notify = () => update(view());
  function save(nextPort, modelSelection) {
    try { settings.save({port:nextPort, modelSelection}); }
    catch { throw new Notice('Speichern fehlgeschlagen. Prüfe die Schreibrechte des Profils.'); }
  }
  function onEvent(e) {
    if (e.type === 'start') {
      stats.total++;
      stats.running++;
    } else {
      stats.running = Math.max(0,stats.running - 1);
      if (e.type === 'error') stats.failed++;
    }
    notify();
  }
  async function stop() {
    await server?.close();
    server = undefined;
    stats.running = 0;
    if (!browser.isOpen()) models = [];
  }
  async function loadModels() {
    if (!browser.isOpen()) throw new Notice('Klicke nach der Anmeldung auf „Bridge öffnen“.');
    const current = await browser.listModels(pending.signal);
    pending.signal.throwIfAborted();
    if (!browser.isOpen()) throw new Notice('Der Browser wurde geschlossen.');
    models = current.map(({id,name})=>({id,name}));
    server?.updateModelCatalog(models);
    if (!models.length) throw new Notice('Keine Modelle sichtbar. Prüfe die Anmeldung bei ChatGPT.');
    if (selected.id && !available(selected.id))
      throw new Notice('Das gespeicherte Modell fehlt. Wähle eine verfügbare Option oder „Im Client auswählen“.');
  }
  function selectModel(value) {
    if (!browser.isOpen() || typeof value?.id !== 'string' || typeof value.only !== 'boolean' ||
        (value.id ? !available(value.id) : value.only))
      throw new Notice('Bitte ein verfügbares Modell wählen.');
    const next = {id:value.id, only:value.only};
    save(port, next);
    selected = next;
    server?.setModelSelection(next);
  }
  function validateAddress(value) {
    if (!addresses().some(a=>a.host === value?.host)) throw new Notice('Wähle eine lokale Adresse.');
    if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535)
      throw new Notice('Der Port muss zwischen 1024 und 65535 liegen.');
  }
  async function run(action, value) {
    switch (action) {
      case 'stop': return stop();
      case 'open': {
        if (browser.isSigningIn()) throw new Notice('Beende zuerst den Anmeldebrowser vollständig. Unter macOS drücke ⌘Q.');
        if (server && !browser.isOpen()) await stop();
        const discover = !browser.isOpen() || !models.length;
        await browser.open();
        pending.signal.throwIfAborted();
        if (discover) await loadModels();
        return;
      }
      case 'catalog': return loadModels();
      case 'model': return selectModel(value);
      case 'copy':
        if (value === 'key') copy(localKey);
        else {
          validateAddress(value);
          copy('http://' + value.host + ':' + value.port + '/v1');
        }
        return;
    }
    if (server) throw new Notice('Stoppe zuerst den Server.');
    switch (action) {
      case 'login':
        if (browser.isSigningIn()) throw new Notice('Der Anmeldebrowser ist bereits geöffnet.');
        if (browser.isOpen()) await browser.close();
        pending.signal.throwIfAborted();
        models = [];
        await browser.login();
        return;
      case 'rotate':
        localKey = settings.rotate();
        return;
      case 'start':
        validateAddress(value);
        await loadModels();
        save(value.port, selected);
        host = value.host;
        port = value.port;
        stats = {total:0,failed:0,running:0};
        server = await api.startBridge({browser, host, port, modelSelection:{...selected}, localKey, onEvent});
        return;
      default: throw new Notice('Unbekannte Aktion.');
    }
  }
  async function command(action, value) {
    if (action === 'state') return {state:view()};
    if (busy || closing) return {state:view(), error:'Bitte kurz warten.'};
    busy = action;
    notify();
    let error;
    try {
      job = run(action, value);
      await job;
    } catch (e) { error = message(e); }
    finally {
      busy = '';
      signingIn = browser.isSigningIn();
      previous = browser.isOpen();
      if (!browser.isOpen()) models = [];
      notify();
    }
    return {state:view(), error};
  }
  // Manually closing the dedicated browser must also end the listening server.
  async function check() {
    if (busy || closing) return;
    const open = browser.isOpen();
    const manual = browser.isSigningIn();
    if (previous === open && signingIn === manual && (open || !server)) return;
    signingIn = manual;
    previous = open;
    if (!open && (server || models.length)) await command('stop');
    else notify();
  }
  function shutdown() {
    if (!closing) closing = (async()=>{
      pending.abort();
      // A catalog refresh can be queued behind a long-running chat.
      // Signal both layers immediately before waiting for pending UI work.
      await Promise.allSettled([stop(), browser.close(), job]);
      // A server start might already have passed its last cancellation point.
      if (server) await stop();
    })();
    return closing;
  }
  return {view, command, check, shutdown};
}

module.exports = {createController};
