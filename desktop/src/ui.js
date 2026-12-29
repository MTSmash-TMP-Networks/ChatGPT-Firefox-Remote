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
  show('filter', false);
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
  $('copy-url').disabled = !valid || Boolean(state.busy);
  $('toggle').disabled = Boolean(state.busy) || (!state.running && (!state.connected || !valid));
}

const label = m => m.name === m.id ? m.id : m.name + ' · ' + m.id;
let catalogKey;
function modelBar(s) {
  const {id, only} = s.connected ? s.modelSelection : {id:'', only:false};
  const stale = id && !s.models.some(m=>m.id === id);
  const loading = s.busy === 'catalog' || s.busy === 'start';
  const first = !s.connected ? 'Zuerst ChatGPT öffnen' :
    !s.models.length ? (loading ? 'Modelle werden geladen …' : 'Modellliste aktualisieren') : 'Im Client auswählen';
  // Keep the native chooser open while status updates arrive from other clients.
  const key = JSON.stringify([first, id, s.models]);
  if (key !== catalogKey) {
    const options = [new Option(first,''), ...s.models.map(m=>new Option(label(m),m.id))];
    if (stale) options.push(new Option(id + (s.models.length ? ' (nicht verfügbar)' : ' (gespeichert)'),id));
    $('model').replaceChildren(...options);
    catalogKey = key;
  }
  if ($('model').value !== id) $('model').value = id;
  $('model').disabled = Boolean(s.busy) || !s.connected || !s.models.length;
  $('only').disabled = Boolean(s.busy) || !id || Boolean(stale);
  $('only').checked = only;
  $('reload').disabled = Boolean(s.busy) || !s.connected;
  $('hint').textContent = !s.connected ? 'Die Bridge übernimmt die Modellauswahl aus ChatGPT.' :
    loading ? 'Die Bridge liest das Modellmenü im Browser.' :
    !s.models.length ? 'Klicke nach deiner Anmeldung auf „Aktualisieren“.' :
    stale ? 'Modell fehlt. Wähle ein anderes oder setze die Auswahl zurück.' :
    s.models.length === 1 && s.models[0].id === 'chatgpt-browser' ? 'Kein Modellmenü erkannt. ChatGPT verwendet seine Browserauswahl.' :
    id === 'chatgpt-browser' ? '„chatgpt-browser“ übernimmt die aktuelle Browserauswahl. Für ein festes Modell wähle dessen Namen.' :
    !id ? 'Open WebUI oder dein eigener Client wählt das Modell pro Anfrage.' :
    only ? 'Nur die gewählte ID und „tmp-default“ sind zugelassen.' :
    'Wähle „tmp-default“ in Open WebUI, um dieser Auswahl zu folgen.';
}

function render(s) {
  const init = !state;
  state = s;
  const locked = s.running || Boolean(s.busy);
  const waiting = s.busy === 'open';
  $('status').classList.toggle('running',s.running);
  $('status-title').textContent = s.busy === 'start' ? 'ChatGPT wird geprüft …' :
    s.busy === 'stop' ? 'Server wird gestoppt …' : waiting ? 'Browser wird geöffnet …' :
    s.running ? 'Server läuft' : 'Server gestoppt';
  $('subtitle').textContent = waiting ? 'Die Bridge verwendet ein separates Browserprofil.' :
    !s.connected ? 'Öffne ChatGPT und melde dich im Browser an.' :
    s.running ? 'ChatGPT im Browser  ·  ' + s.host + ':' + s.port :
    s.models.length ? 'Wähle ein Modell oder überlasse die Auswahl deinem Client.' :
    'Nach der Anmeldung kannst du die Modelle laden oder den Server starten.';
  $('toggle').textContent = s.running ? 'Server stoppen' : 'Server starten';
  $('host').disabled = $('port').disabled = locked;
  $('open').disabled = Boolean(s.busy);
  $('open-text').textContent = s.connected ? 'Browser anzeigen' : 'ChatGPT öffnen';
  $('browser-state').textContent = s.connected ? 'Geöffnet' : 'Geschlossen';
  $('browser-state').classList.toggle('online', s.connected);
  if (s.connected) {
    $('guide').textContent = s.models.length ?
      'ChatGPT ist im separaten Browserprofil geöffnet. Die Modelle kannst du oben wechseln oder über „Modelle“ suchen.' :
      'Melde dich im geöffneten Fenster auf chatgpt.com an. Klicke anschließend oben auf „Aktualisieren“.';
  } else {
    $('guide').textContent = 'Öffne das Browserfenster der Bridge. Melde dich dort auf chatgpt.com an und aktualisiere die Modellliste.';
  }
  if (init || s.running) {
    $('port').value = s.port;
    $('host').replaceChildren(...s.hosts.map(h=>new Option(h.name + ' · ' + h.host, h.host)));
    $('host').value = s.host;
  }
  network();
  modelBar(s);
  $('copy-key').disabled = Boolean(s.busy);
  $('rotate').disabled = locked;
  $('key').textContent = '••••••••••••' + s.keyEnd;
  $('count').textContent = s.stats.total;
  $('active').textContent = s.stats.running;
  $('fail').textContent = s.stats.failed;
  $('model-count').textContent = s.models.length || '–';
  $('models').disabled = !s.models.length || Boolean(s.busy) || !s.connected;
  document.body.dataset.ready = 'yes';
}

async function send(name, value) {
  feedback('');
  try {
    const reply = await window.bridge.command(name, value);
    render(reply.state);
    if (reply.error) return feedback(reply.error, true);
    if (name === 'copy') feedback(value === 'key' ? 'Lokaler Schlüssel kopiert.' : 'Basis-URL kopiert.');
    if (name === 'rotate') feedback('Schlüssel erneuert. Bitte in den Clients aktualisieren.');
  } catch { feedback('Aktion fehlgeschlagen. Prüfe, ob die App noch läuft.', true); }
}
$('open').onclick = ()=>send('open');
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
$('reload').onclick = ()=>send('catalog');
function choose(id,only) { return send('model',{id,only:Boolean(id && only)}); }
$('model').onchange = e=>choose(e.target.value,$('only').checked);
$('only').onchange = e=>choose($('model').value,e.target.checked);
function filterModels() {
  const query = $('filter').value.toLowerCase().trim();
  $('catalog').replaceChildren();
  for (const m of state.models.filter(m=>label(m).toLowerCase().includes(query))) {
    const entry = document.createElement('button');
    entry.textContent = label(m);
    entry.setAttribute('aria-pressed',String(m.id === state.modelSelection.id));
    entry.onclick = ()=>{ $('modal').close(); choose(m.id,state.modelSelection.only); };
    $('catalog').append(entry);
  }
  if (!$('catalog').childElementCount) $('catalog').textContent = 'Kein passendes Modell gefunden.';
}
$('filter').oninput = filterModels;
$('models').onclick = ()=>{
  modal('Verfügbare Modelle', 'Klicke auf ein Modell, um es als Standard zu verwenden. Laufende Antworten bleiben unverändert.', 'Schließen');
  $('filter').value = '';
  show('filter',true);
  filterModels();
  $('filter').focus();
};
for (const el of document.querySelectorAll('[data-link]')) el.onclick = ()=>send('link',el.dataset.link);
window.bridge.listen(render);
send('state');
