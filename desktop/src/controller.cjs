'use strict';

const os = require('node:os');
const {newKey} = require('./vault.cjs');
const auth = require('./auth.cjs');
const bridge = require('./bridge.cjs');

const LIMIT = 'subscription_sharing_usage_limit_exceeded';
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
  if (e instanceof auth.AuthError || e instanceof Notice) return e.message;
  if (e?.code === 'EADDRINUSE') return 'Port belegt. Wähle einen anderen Port oder stoppe den bisherigen Dienst.';
  if (e?.code === 'EADDRNOTAVAIL') return 'Die Netzwerkadresse ist nicht mehr verfügbar.';
  if (e?.code === 'EACCES') return 'Zugriff verweigert. Prüfe Port und Dateirechte.';
  return 'Vorgang fehlgeschlagen. Prüfe Zugang, Netzwerk und lokalen Schlüsselspeicher.';
}

function createController({vault, openExternal, copy, update, oauth = auth, api = bridge}) {
  const data = vault.data;
  const hosts = addresses();
  let server, loginAttempt, refreshing, busy = '', models = [], host = LOOPBACK;
  let stats = {total:0, failed:0, running:0, limit:false};
  const account = () => data.accounts[data.active];
  const isPlan = () => data.mode === 'chatgpt';
  const clientKey = () => isPlan() ? account()?.localKey : data.apiLocalKey;
  const profile = () => isPlan() ? account() : data;
  const selection = () => profile()?.selection || {id:'', only:false};
  const available = id => models.some(model => model.id === id);
  let writing = Promise.resolve();
  function view() {
    const ready = Boolean(isPlan() ? account()?.accessToken : data.apiKey);
    return {
      busy, mode:data.mode, connected:ready, port:data.port, host, hosts,
      active:data.active, accounts:data.accounts.map((a,i)=>({
        name: (a.email || 'ChatGPT') + ' · ' + (i+1), connected:Boolean(a.accessToken)
      })),
      persistent:vault.persistent, running:Boolean(server), stats:{...stats}, models,
      keyEnd:ready ? clientKey().slice(-5) : '',
      modelSelection:ready ? {...selection()} : {id:'',only:false}
    };
  }
  const notify = () => update(view());
  async function save() {
    // A token refresh and a live model switch may request a save at the same time.
    const write = writing.then(()=>vault.save());
    writing = write.catch(()=>{});
    try { await write; }
    catch { throw new Notice('Speichern fehlgeschlagen. Prüfe Schlüsselbund und Schreibrechte des App-Ordners.'); }
  }

  function register(next, select = true) {
    const i = data.accounts.findIndex(a=>a.clientId === next.clientId);
    if (i !== -1 && data.accounts[i].subject !== next.subject)
      throw new Notice('Konto passt nicht zur Registrierung.');
    const at = i === -1 ? data.accounts.length : i;
    data.accounts[at] = {localKey:data.accounts[at]?.localKey || newKey(),
      selection:data.accounts[at]?.selection, ...next};
    if (select) data.active = at;
  }

  async function renew(a) {
    try {
      const next = await oauth.refresh(a);
      register(next);
      await save();
      return next.accessToken;
    } catch (e) {
      if (['plan_disabled','reauth_required'].includes(e.code)) {
        const {clientId, subject, email} = a;
        register(e.registration || {clientId, subject, email});
        await save();
      }
      throw e;
    } finally { notify(); }
  }

  async function getToken() {
    if (!isPlan()) return data.apiKey;
    const a = account();
    if (!a?.accessToken) throw new Notice('Melde dich zuerst mit ChatGPT an.');
    if (a.expiresAt > Date.now() + 90000) return a.accessToken;
    refreshing ??= renew(a).finally(()=>{ refreshing = undefined; });
    return refreshing;
  }

  function onEvent(e) {
    if (e.type === 'start') {
      stats.total++;
      stats.running++;
    } else {
      stats.running = Math.max(0,stats.running - 1);
      if (e.type === 'error') stats.failed++;
      if (e.code === LIMIT) stats.limit = true;
    }
    notify();
  }
  async function stop() {
    loginAttempt?.abort();
    await server?.close();
    await refreshing?.catch(()=>{});
    await writing;
    server = undefined;
    stats.running = 0;
  }
  async function loadModels() {
    if (!view().connected) throw new Notice('Bitte zuerst einen Zugang verbinden.');
    try {
      const current = await api.listModels({mode:data.mode, getToken});
      models = current.filter(m=>bridge.validModelId(m.id));
      server?.updateModelCatalog?.(models);
    } catch (e) {
      throw new Notice(e.status === 401 ? 'OpenAI hat den Zugang abgelehnt. Bitte erneut verbinden.' :
        e.status === 403 ? 'Das Konto hat keinen Zugriff. Bitte die Freigabe prüfen.' :
        e.status === 429 ? 'Nutzungslimit erreicht. Bitte Kontingent prüfen.' :
        'Modellliste nicht abrufbar. Prüfe Internetverbindung und Berechtigung für /v1/models.');
    }
    if (!models.length) throw new Notice('Für diesen Zugang sind keine Modelle sichtbar.');
    if (selection().id && !available(selection().id))
      throw new Notice('Das gespeicherte Modell fehlt im aktuellen Angebot. Bitte ein anderes Modell wählen oder die Auswahl zurücksetzen.');
  }
  async function selectModel(value) {
    if (!view().connected || typeof value?.id !== 'string' || typeof value.only !== 'boolean' ||
        (value.id ? !available(value.id) : value.only))
      throw new Notice('Bitte ein verfügbares Modell wählen.');
    const next = {id:value.id, only:value.only};
    const previous = selection();
    profile().selection = next;
    try { await save(); }
    catch (e) { profile().selection = previous; throw e; }
    server?.setModelSelection(next);
  }
  async function run(action, value) {
    if (action === 'stop') { await stop(); return; }
    if (action === 'catalog') return loadModels();
    if (action === 'model') return selectModel(value);
    if (action === 'copy') {
      if (!view().connected) throw new Notice('Zuerst einen Zugang verbinden.');
      if (value === 'key') copy(clientKey());
      else if (addresses().some(a=>a.host === value?.host) && Number.isInteger(value.port) &&
               value.port >= 1024 && value.port <= 65535) copy('http://' + value.host + ':' + value.port + '/v1');
      else throw new Notice('Ungültige Adresse.');
      return;
    }
    if (server) throw new Notice('Stoppe zuerst den Server.');
    switch (action) {
      case 'mode':
        if (!['api','chatgpt'].includes(value)) throw new Notice('Unbekannter Zugang.');
        data.mode = value;
        break;
      case 'account':
        if (!Number.isInteger(value) || value < -1 || value >= data.accounts.length) throw new Notice('Unbekanntes Konto.');
        data.active = value;
        break;
      case 'login': {
        if (!isPlan()) throw new Notice('Bitte ChatGPT auswählen.');
        loginAttempt = new AbortController();
        const signal = loginAttempt.signal;
        try {
          const next = await oauth.login({account:account(), hostId:vault.hostId, openExternal, signal});
          signal.throwIfAborted();
          register(next);
        } catch (e) {
          if (e.registration && !account()?.accessToken) { register(e.registration); await save(); }
          throw e;
        } finally { loginAttempt = undefined; }
        break;
      }
      case 'apiKey': {
        if (isPlan() || typeof value !== 'string' || !/^sk-[!-~]{12,1024}$/.test(value.trim()))
          throw new Notice('Bitte einen gültigen OpenAI-API-Schlüssel eingeben.');
        data.apiKey = value.trim();
        data.apiLocalKey = newKey();
        delete data.selection;
        break;
      }
      case 'logout':
        if (isPlan()) {
          const a = account();
          if (!a) return;
          const confirmed = await oauth.revoke(a);
          const {clientId, subject, email} = a;
          register({clientId, subject, email, localKey:newKey()});
          models = [];
          await save();
          if (!confirmed) throw new Notice('Lokal abgemeldet. Widerruf nicht bestätigt. Bitte die Verbindung auch in ChatGPT prüfen.');
          return;
        }
        data.apiKey = '';
        data.apiLocalKey = newKey();
        delete data.selection;
        break;
      case 'rotate':
        if (!view().connected) throw new Notice('Kein aktiver Zugang.');
        if (isPlan()) account().localKey = newKey();
        else data.apiLocalKey = newKey();
        break;
      case 'start': {
        if (!view().connected) throw new Notice('Bitte zuerst einen Zugang verbinden.');
        if (!addresses().some(a=>a.host === value?.host)) throw new Notice('Wähle eine lokale Adresse.');
        if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535)
          throw new Notice('Der Port muss zwischen 1024 und 65535 liegen.');
        host = value.host;
        data.port = value.port;
        await save();
        await loadModels();
        stats = {total:0,failed:0,running:0,limit:false};
        server = await api.startBridge({mode:data.mode, getToken, host, port:data.port,
          modelSelection:{...selection()}, localKey:clientKey(), onEvent});
        return;
      }
      default: throw new Notice('Unbekannte Aktion.');
    }
    models = [];
    await save();
  }

  async function command(action, value) {
    if (action === 'state') return {state:view()};
    if (action === 'cancel') { loginAttempt?.abort(); return {state:view()}; }
    if (busy) return {state:view(), error:'Bitte kurz warten.'};
    busy = action;
    notify();
    let error, welcome = false;
    try {
      await run(action, value);
      if (action === 'login' && !data.welcomed) {
        data.welcomed = welcome = true;
        await save();
      }
    } catch (e) { error = message(e); }
    finally { busy = ''; notify(); }
    return {state:view(), error, welcome};
  }
  return {view, command, stop};
}
module.exports = {createController};
