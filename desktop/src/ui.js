'use strict';

const $ = id=>document.getElementById(id);
const show = (id, yes)=>{ $(id).hidden = !yes; };
let state, timer, action;
const port = () => Number($('port').value);
const host = () => $('host').value;
const url = () => 'http://' + host() + ':' + port() + '/v1';

function feedback(text, error = false) {
  clearTimeout(timer);
  $('feedback').textContent = text || '';
  $('feedback').classList.toggle('error',error);
  show('feedback',Boolean(text));
  if (text && !error) timer = setTimeout(()=>show('feedback',false),4000);
}
function modal(title, body, confirm, callback) {
  $('modal-title').textContent = title;
  $('modal-body').textContent = body;
  $('ok').textContent = confirm || 'Verstanden';
  $('catalog').replaceChildren();
  show('back',Boolean(callback));
  action = callback;
  $('modal').showModal();
}
$('ok').onclick = ()=>{ $('modal').close(); action?.(); };
$('back').onclick = ()=>$('modal').close();

function network() {
  const local = host() === '127.0.0.1';
  const valid = $('port').validity.valid && port() >= 1024 && port() <= 65535;
  $('url').textContent = valid ? url() : 'Ungültiger Port';
  $('network-note').textContent = local ? 'Zugriff nur über die lokale Loopback-Adresse.' :
    'Diese Adresse ist per HTTP erreichbar. Erlaube nur vertrauenswürdige Container in der Firewall.';
  $('docker').textContent = local ?
    'Unter Docker Desktop probiere http://host.docker.internal:' + port() +
    '/v1. Unter Linux kannst du die Docker-Bridge im Feld Netzwerk auswählen oder das Host-Netz nutzen.' :
    'Verwende die angezeigte Basis-URL im Container. Stelle sicher, dass der Container dieses Netzwerk erreicht.';
  $('copy-url').disabled = !state.connected || !valid || Boolean(state.busy);
  $('toggle').disabled = Boolean(state.busy) || (!state.running && (!state.connected || !valid));
}

function render(s) {
  const init = !state;
  state = s;
  const plan = s.mode === 'chatgpt', locked = s.running || Boolean(s.busy);
  const waiting = s.busy === 'login';
  $('status').classList.toggle('running',s.running);
  $('status-title').textContent = s.busy === 'start' ? 'Verbindung wird geprüft …' :
    s.busy === 'stop' ? 'Server wird gestoppt …' : waiting ? 'Anmeldung läuft …' :
    s.stats.limit && s.running ? 'Nutzungslimit erreicht' : s.running ? 'Server läuft' : 'Server gestoppt';
  $('subtitle').textContent = waiting ? 'Bestätige die Freigabe im Standardbrowser.' :
    s.running && s.stats.limit ? 'Prüfe die Nutzung in ChatGPT und starte nach Freigabe neu.' :
    s.running && !s.connected ? 'Sitzung abgelaufen. Server stoppen und erneut anmelden.' :
    !s.connected ? 'Verbinde dein Konto, um den Server zu starten.' :
    s.running ? (plan ? 'ChatGPT-Tarif aktiv' : 'OpenAI API · separate Abrechnung') + '  ·  ' + s.host + ':' + s.port :
    'Beim Start prüft die App den Zugang und lädt die Modellliste.';
  $('toggle').textContent = s.running ? 'Server stoppen' : 'Server starten';
  for (const id of ['mode-chatgpt','mode-api','accounts','login','host','port','api-key']) $(id).disabled = locked;
  $('api-form').querySelector('button').disabled = locked;
  $('mode-chatgpt').setAttribute('aria-pressed',String(plan));
  $('mode-api').setAttribute('aria-pressed',String(!plan));
  show('chat-panel',plan);
  show('api-panel',!plan);
  show('api-stored',!plan && s.connected);
  show('api-form',!plan && !s.connected);
  show('login',plan && !waiting && !s.connected);
  show('cancel',waiting);
  show('accounts',s.accounts.length > 0);
  $('plan-info').textContent = s.connected && plan ?
    'Dieses Konto nutzt den ChatGPT-Tarif oder das zugehörige Guthaben.' :
    'Berechtigte Konten nutzen ihren ChatGPT-Tarif oder das zugehörige Guthaben.';
  for (const el of document.querySelectorAll('.logout')) {
    el.hidden = !s.connected;
    el.disabled = locked;
  }
  $('accounts').replaceChildren(...s.accounts.map((a,i)=>new Option(a.name, i)),new Option('Anderes Konto hinzufügen',-1));
  $('accounts').value = String(s.active);
  if (init || s.running) {
    $('port').value = s.port;
    $('host').replaceChildren(...s.hosts.map(h=>new Option(h.name + ' · ' + h.host, h.host)));
    $('host').value = s.host;
  }
  network();
  $('copy-key').disabled = !s.connected || Boolean(s.busy);
  $('rotate').disabled = !s.connected || locked;
  $('key').textContent = s.connected ? 'tmp-••••••••••' + s.keyEnd : 'Nach der Anmeldung verfügbar';
  $('count').textContent = s.stats.total;
  $('active').textContent = s.stats.running;
  $('fail').textContent = s.stats.failed;
  $('model-count').textContent = s.models.length || '–';
  $('models').disabled = !s.models.length;
  $('storage').textContent = s.persistent ? 'Zugangsdaten durch das Betriebssystem geschützt' :
    'Kein Schlüsselbund verfügbar. Zugangsdaten gelten nur für diese Sitzung.';
  document.body.dataset.ready = 'yes';
}

async function send(name, value) {
  if (name !== 'cancel') feedback('');
  try {
    const reply = await window.bridge.command(name, value);
    render(reply.state);
    if (reply.error) return feedback(reply.error, true);
    if (reply.welcome) modal('Du nutzt deinen ChatGPT-Tarif','Berechtigte Anfragen nutzen deinen Tarif oder dein Guthaben. Unter „Nutzung verwalten“ kannst du deine Limits prüfen.');
    if (name === 'copy') feedback(value === 'key' ? 'Lokaler Schlüssel kopiert.' : 'Basis-URL kopiert.');
    if (name === 'rotate') feedback('Schlüssel erneuert. Bitte in den Clients aktualisieren.');
  } catch { feedback('Aktion fehlgeschlagen. Prüfe, ob die App noch läuft.', true); }
}
$('mode-chatgpt').onclick = ()=>{ $('api-key').value=''; send('mode','chatgpt'); };
$('mode-api').onclick = ()=>send('mode','api');
$('login').onclick = ()=>send('login');
$('cancel').onclick = ()=>send('cancel');
$('accounts').onchange = e=>send('account',Number(e.target.value));
$('api-form').onsubmit = e=>{
  e.preventDefault();
  send('apiKey',$('api-key').value);
  $('api-key').value = '';
};
$('toggle').onclick = ()=>{
  if (state.running) return send('stop');
  const start = ()=>send('start',{host:host(), port:port()});
  if (host() === '127.0.0.1') start();
  else modal('Docker-Zugriff erlauben?', 'Anfragen und Schlüssel laufen unverschlüsselt über ' + host() +
    '. Beschränke den Zugriff in deiner Firewall auf vertrauenswürdige Clients.', 'Server starten',start);
};
$('port').oninput = $('host').onchange = network;
$('rotate').onclick = ()=>modal('Schlüssel erneuern?', 'Alle Clients benötigen anschließend den neuen lokalen API-Schlüssel.', 'Erneuern', ()=>send('rotate'));
$('copy-key').onclick = ()=>send('copy','key');
$('copy-url').onclick = ()=>send('copy',{host:host(), port:port()});
$('models').onclick = ()=>{
  modal('Verfügbare Modelle', 'Für eigene Clients die Modell-ID in der Anfrage verwenden.', 'Schließen');
  for (const {id,name} of state.models) {
    const entry = document.createElement('div');
    entry.textContent = name === id ? id : name + ' · ' + id;
    $('catalog').append(entry);
  }
};
for (const el of document.querySelectorAll('[data-link]')) el.onclick = ()=>send('link',el.dataset.link);
for (const el of document.querySelectorAll('.logout')) el.onclick = ()=>modal('Zugang trennen?',
  'Die App entfernt die lokalen Zugangsdaten und ersetzt den Schlüssel für die Clients.', 'Trennen',()=>send('logout'));
window.bridge.listen(render);
send('state');
