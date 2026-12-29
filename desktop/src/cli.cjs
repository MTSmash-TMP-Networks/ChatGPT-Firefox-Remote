#!/usr/bin/env node
'use strict';

const {parseArgs} = require('node:util');
const {addresses,allowedHost,LOOPBACK} = require('./networks.cjs');
const {setTimeout:sleep} = require('node:timers/promises');
const {profile} = require('./profile.cjs');
const {createBrowser} = require('./browser.cjs');
const {startBridge,validModelId} = require('./server.cjs');

const help = [
  'TMP API Bridge · Terminal · ChatGPT im Browser',
  '  login                                      Manuell im Browser anmelden (auch Google)',
  '  key                                        Lokalen API-Schlüssel anzeigen',
  '  networks                                   Lokale und private IPv4-Adressen anzeigen',
  '  models [--headless]                        Verfügbare Modell-IDs anzeigen',
  '  serve [--headless] [--model ID [--only-model]] [--port 8765] [--host 127.0.0.1]',
  '',
  'Chrome, Edge oder Chromium muss installiert sein. Zuerst login ausführen,',
  'auf chatgpt.com anmelden und das Anmeldefenster schließen (Mac: ⌘Q).',
  'Mit --headless läuft der Browser nach der Anmeldung ohne sichtbares Fenster.',
  'Für den LAN-Zugriff mit networks die eigene IP ermitteln und einsetzen,',
  'zum Beispiel serve --headless --host 192.168.1.50 --port 8765.',
  'HTTP ist unverschlüsselt. Zugriff auf vertrauenswürdige Clients begrenzen.',
  'TMP_BRIDGE_HOME setzt das private Profil, TMP_BRIDGE_BROWSER den Browserpfad.',
  'Ohne --model wählt der Client. Mit --model folgt tmp-default der Vorgabe.',
  'Strg+C stoppt den Dienst und schließt den Bridge-Browser.'
].join('\n');

class CliError extends Error {}

function options(args) {
  const [command,...rest] = args;
  if (!command || args.includes('--help') || args.includes('-h')) return {command:'help'};
  const names = {login:[], key:[], networks:[], models:['headless'], serve:['host','port','model','only-model','headless']};
  if (!Object.hasOwn(names,command)) throw new CliError('Unbekannter Befehl. Siehe --help.');
  let values;
  try {
    ({values} = parseArgs({args:rest,strict:true,allowPositionals:false,options:Object.fromEntries(
      names[command].map(name=>[name,{type:['headless','only-model'].includes(name)?'boolean':'string'}]))}));
  } catch { throw new CliError('Ungültige Optionen. Siehe --help.'); }
  const {host=LOOPBACK,port='8765',model,headless=false} = values;
  if (!allowedHost(host))
    throw new CliError('Nur 127.0.0.1 oder eine konkrete private IPv4-Adresse ist erlaubt.');
  if (!/^\d{1,5}$/.test(port) || Number(port)<1024 || Number(port)>65535) throw new CliError('Ungültiger Port.');
  if (values['only-model'] && !model) throw new CliError('--only-model erfordert --model ID.');
  if (model!==undefined && !validModelId(model)) throw new CliError('Bitte eine gültige Modell-ID angeben.');
  return {command,host,headless,port:Number(port),modelSelection:{id:model||'',only:Boolean(values['only-model'])}};
}

async function main(args) {
  const opts = options(args);
  if (opts.command==='help') return console.log(help);
  if (opts.command==='networks') {
    const hosts=addresses();
    for (const {host,name} of hosts) console.log(host+'\t'+name.replace(/[\x00-\x1f\x7f-\x9f]/g,' '));
    if (hosts.length===1) console.warn('Keine private IPv4-Adresse erkannt. Prüfe die Netzwerkverbindung.');
    return;
  }
  const settings = profile();
  if (opts.command==='key') return console.log(settings.key);
  const browser = createBrowser({home:settings.home,headless:opts.headless});
  if (opts.command==='login') {
    const {closed}=await browser.login();
    console.log('Melde dich auf chatgpt.com im normalen Browserfenster an, z. B. mit „Weiter mit Google“.');
    console.log('Sobald du deinen Chat siehst, schließe alle Fenster dieses Browserprofils. Auf dem Mac mit ⌘Q beenden.');
    if (await closed !== 0) throw new CliError('Das Anmeldefenster wurde unerwartet beendet. Bitte die Anmeldung prüfen.');
    console.log('Fenster geschlossen. Prüfe die Sitzung mit models oder starte den Server mit serve.');
    return;
  }
  const stop = new AbortController();
  const halt = ()=>stop.abort();
  let api, monitor;
  process.once('SIGINT',halt);
  process.once('SIGTERM',halt);
  try {
    await browser.open();
    monitor = setInterval(()=>{if (!browser.isOpen()) halt();},500);
    const models=await browser.listModels(stop.signal);
    if (opts.command!=='serve') {
      for (const {id,name} of models) console.log(id+'\t'+name.replace(/[\x00-\x1f\x7f-\x9f]/g,' '));
      return;
    }
    const {host,port,modelSelection}=opts;
    if (modelSelection.id && !models.some(m=>m.id===modelSelection.id))
      throw new CliError('Das Modell ist im ChatGPT-Menü nicht verfügbar. Verwende models für die Liste.');
    let warned=false;
    function onEvent() {
      if (!warned && browser.pausedCode()) {
        warned=true;
        console.warn('Chats pausiert ('+browser.pausedCode()+'). Keine automatische Wiederholung.');
        console.warn('Prüfe den Zugang manuell. Beende den Dienst mit Strg+C und starte ihn erst nach Freigabe neu.');
      }
    }
    api=await startBridge({host,port,localKey:settings.key,modelSelection,browser,initialModels:models,onEvent});
    console.log('Server läuft auf http://'+host+':'+api.port+'/v1');
    console.log(modelSelection.id ? 'tmp-default → '+modelSelection.id+(modelSelection.only?' (fest)':'') : 'Modellauswahl im Client');
    if (host!==LOOPBACK) console.warn('HTTP ist unverschlüsselt. Zugriff mit einer Firewall begrenzen.');
    console.log('Lokalen Schlüssel in einem zweiten Terminal mit key anzeigen. Strg+C beendet den Server.');
    while (!stop.signal.aborted) await sleep(250);
    if (!browser.isOpen()) throw new CliError('Der Browser wurde geschlossen. Server beendet.');
  } catch(e) {
    if (!stop.signal.aborted || e instanceof CliError) throw e;
  } finally {
    clearInterval(monitor);
    await api?.close();
    await browser.close();
    process.off('SIGINT',halt);
    process.off('SIGTERM',halt);
  }
}
if (require.main===module) main(process.argv.slice(2)).catch(e=>{
  console.error(e instanceof CliError || e.code?.startsWith('browser_') ? e.message :
    e.code==='EADDRINUSE' ? 'Port belegt. Mit --port einen anderen wählen.' :
    e.code==='EADDRNOTAVAIL' ? 'Die Adresse ist auf diesem Rechner nicht verfügbar. Prüfe sie mit networks.' :
    'Start fehlgeschlagen. Prüfe Browser, Netzwerk und privates Profilverzeichnis.');
  process.exitCode=1;
});
module.exports = {options};
