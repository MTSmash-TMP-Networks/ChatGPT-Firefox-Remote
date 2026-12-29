'use strict';

const {addresses, LOOPBACK} = require('./networks.cjs');
const bridge = require('./server.cjs');

class Notice extends Error {}

function message(e) {
  if (e instanceof Notice || /^browser_[a-z_]+$/.test(e?.code)) return e.message;
  if (e?.code === 'EADDRINUSE') return 'Port belegt. Wähle einen anderen Port oder stoppe den bisherigen Dienst.';
  if (e?.code === 'EADDRNOTAVAIL') return 'Die Netzwerkadresse ist nicht mehr verfügbar.';
  if (e?.code === 'EACCES') return 'Zugriff verweigert. Prüfe Port und Dateirechte.';
  return 'Vorgang fehlgeschlagen. Prüfe Browser, Netzwerk und Schreibrechte des Profils.';
}

function createController({settings, browser, copy, update, api = bridge, networkInterfaces}) {
  let hosts = addresses(networkInterfaces);
  let localKey = settings.key, port = settings.port, host = LOOPBACK;
  let browserId = settings.browserId || 'auto';
  const choices = ()=>browser.choices?.().map(({id,name,available})=>({id,name,available})) ??
    [{id:'auto',name:'Automatisch',available:true}];
  let browsers = choices();
  let selected = {...settings.modelSelection};
  let server, busy = '', models = [], previous = browser.isOpen();
  let accessIssue = '';
  const pausedCode = ()=>browser.pausedCode?.() || '';
  let signingIn = browser.isSigningIn();
  let stats = {total:0, failed:0, running:0};
  const available = id => models.some(model => model.id === id);
  const pending = new AbortController();
  let job, closing;
  function view() {
    return {
      busy, connected:browser.isOpen(), signingIn:browser.isSigningIn(), port, host, hosts, running:Boolean(server),
      stats:{...stats}, models, accessIssue:pausedCode() || accessIssue, pausedTab:Boolean(pausedCode()),
      keyEnd:localKey.slice(-5), modelSelection:{...selected}, browserId, browsers
    };
  }
  const notify = () => update(view());
  function save(nextPort, modelSelection, nextBrowser=browserId) {
    try { settings.save({port:nextPort, modelSelection, browserId:nextBrowser}); }
    catch { throw new Notice('Speichern fehlgeschlagen. Prüfe die Schreibrechte des Profils.'); }
  }
  async function selectBrowser(value) {
    if (browser.isSigningIn()) throw new Notice('Beende zuerst den Anmeldebrowser.');
    if (accessIssue || pausedCode()) throw new Notice('Prüfe zuerst den Hinweis im Bridge-Tab.');
    browsers = choices();
    const id = value?.id;
    if (!browsers.some(b=>b.id===id && b.available))
      throw new Notice('Dieser Browser wurde nicht gefunden. Bitte wähle einen installierten Browser.');
    if (id===browserId) return;
    if (browser.isOpen()) {
      if (value.confirmClose!==true) throw new Notice('Bestätige zuerst, dass das Bridge-Fenster geschlossen werden darf.');
      await browser.close();
    }
    pending.signal.throwIfAborted();
    // A different profile may belong to another account. The model lock and
    // catalog must never silently carry over from the previous profile.
    const reset = {id:'',only:false};
    browser.setBrowser(id);
    try { save(port,reset,id); }
    catch (error) {
      browser.setBrowser(browserId);
      throw error;
    }
    browserId = id;
    selected = reset;
    models = [];
    stats = {total:0, failed:0, running:0};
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
    refreshNetworks();
    stats.running = 0;
    if (!browser.isOpen()) models = [];
  }
  async function loadModels(review=false) {
    if (!browser.isOpen()) throw new Notice('Klicke nach der Anmeldung auf „Bridge öffnen“.');
    const current = await browser.listModels(pending.signal,{landingOnly:Boolean(accessIssue),review});
    pending.signal.throwIfAborted();
    if (!browser.isOpen()) throw new Notice('Der Browser wurde geschlossen.');
    models = current.map(({id,name})=>({id,name}));
    accessIssue = '';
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
  function refreshNetworks() {
    hosts = addresses(networkInterfaces);
    if (!hosts.some(a=>a.host === host)) host = LOOPBACK;
  }
  function validateAddress(value) {
    // Keep the address of a running listener intact if its network goes away.
    if (!server) refreshNetworks();
    const assigned = server ? addresses(networkInterfaces) : hosts;
    if (!assigned.some(a=>a.host === value?.host))
      throw new Notice('Die Netzwerkadresse ist nicht verfügbar. Prüfe die Verbindung und wähle das Netzwerk erneut.');
    if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535)
      throw new Notice('Der Port muss zwischen 1024 und 65535 liegen.');
  }
  async function run(action, value) {
    switch (action) {
      case 'stop': return stop();
      case 'open': {
        if (browser.isSigningIn()) throw new Notice('Beende zuerst den Anmeldebrowser vollständig. Unter macOS drücke ⌘Q.');
        if (server && !browser.isOpen()) await stop();
        const focusOnly = Boolean(accessIssue || pausedCode());
        const discover = !focusOnly && (!browser.isOpen() || !models.length);
        await browser.open({focusOnly});
        pending.signal.throwIfAborted();
        if (discover) await loadModels();
        return;
      }
      case 'catalog': return loadModels(true);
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
      case 'browser': return selectBrowser(value);
      case 'networks': return refreshNetworks();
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
        if (accessIssue || pausedCode()) throw new Notice('Bitte prüfe zuerst das Browserfenster. Klicke erst nach Freigabe auf „Aktualisieren“.');
        validateAddress(value);
        await loadModels();
        // The network may have changed while waiting for the browser.
        validateAddress(value);
        save(value.port, selected);
        host = value.host;
        port = value.port;
        stats = {total:0,failed:0,running:0};
        server = await api.startBridge({browser, host, port, modelSelection:{...selected}, initialModels:models, localKey, onEvent});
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
    } catch (e) {
      error = message(e);
      if (!pausedCode() && ['browser_challenge','browser_blocked','browser_rate_limit'].includes(e?.code)) {
        accessIssue = e.code;
        models = [];
        if (server) await stop();
      }
    }
    finally {
      busy = '';
      signingIn = browser.isSigningIn();
      previous = browser.isOpen();
      if (!browser.isOpen()) { models = []; accessIssue = ''; }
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
    if (!open && (server || models.length || accessIssue)) await command('stop');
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
