'use strict';

const $ = id=>document.getElementById(id);
const show = (id, yes)=>{ $(id).hidden = !yes; };
let state, timer, action, manualClosed = false;
const port = () => Number($('port').value);
const host = () => $('host').value;
const url = () => 'http://' + host() + ':' + port() + '/v1';
const accessTitles = {
  browser_challenge:'Sicherheitsprüfung erforderlich',
  browser_blocked:'Zugriff verweigert (403)',
  browser_rate_limit:'Anfragelimit erreicht (429)'
};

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

function networkLabel({kind, name, host}) {
  if (host === '127.0.0.1') return 'Lokal · ' + host;
  const type = kind === 'docker' ? (/^podman/i.test(name) ? 'Podman' : 'Docker') :
    /^(wl|wi-?fi)/i.test(name) ? 'WLAN' : /^(wg|tun|tap|vpn)/i.test(name) ? 'VPN' : 'LAN';
  return type + ' · ' + host + ' · ' + name;
}

function network() {
  const local = host() === '127.0.0.1';
  const valid = $('port').validity.valid && port() >= 1024 && port() <= 65535;
  $('host').title = $('host').selectedOptions[0]?.text || '';
  $('url').textContent = valid ? url() : 'Ungültiger Port';
  $('network-note').textContent = local ?
    (state.running ? 'Nur dieser Rechner. Zum Netzwerkwechsel den Server stoppen.' :
      'Nur dieser Rechner. Für andere Geräte die LAN- oder WLAN-IP wählen.') :
    'Die Basis-URL gilt für diese IP. HTTP überträgt den API-Schlüssel unverschlüsselt.';
  $('docker').textContent = local ?
    'Unter Docker Desktop probiere http://host.docker.internal:' + port() +
    '/v1. Unter Linux kannst du die Docker-Bridge im Feld Netzwerk auswählen oder das Host-Netz nutzen.' :
    'Verwende die angezeigte Basis-URL im Container. Stelle sicher, dass der Container dieses Netzwerk erreicht.';
  $('copy-url').disabled = !valid || Boolean(state.busy);
  $('toggle').disabled = Boolean(state.busy) || (!state.running && (Boolean(state.accessIssue) || !state.connected || !state.models.length || !valid));
}

const label = m => m.name === m.id ? m.id : m.name + ' · ' + m.id;
let catalogKey;
function modelBar(s) {
  const {id, only} = s.connected ? s.modelSelection : {id:'', only:false};
  const stale = id && !s.models.some(m=>m.id === id);
  const loading = s.busy === 'catalog' || s.busy === 'start' || (s.busy === 'open' && !s.accessIssue);
  const first = !s.connected ? 'Zuerst Bridge öffnen' :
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
  $('model').disabled = Boolean(s.busy || s.accessIssue) || !s.connected || !s.models.length;
  $('only').disabled = Boolean(s.busy || s.accessIssue) || !id || Boolean(stale);
  $('only').checked = only;
  $('reload').disabled = Boolean(s.busy) || !s.connected;
  $('hint').textContent = !s.connected ? 'Die Bridge übernimmt die Modellauswahl aus ChatGPT.' :
    loading ? 'Die Bridge liest das Modellmenü im Browser.' :
    s.accessIssue ? (s.running ?
      'Sobald der Chat im betroffenen Tab sichtbar ist, klicke auf „Aktualisieren“.' :
      'Sobald der Chat sichtbar ist, klicke auf „Aktualisieren“ und dann auf „Server starten“.') :
    !s.models.length ? 'Öffne das Modellmenü neben dem Eingabefeld und klicke auf „Aktualisieren“.' :
    stale ? 'Modell fehlt. Wähle ein anderes oder setze die Auswahl zurück.' :
    s.models.length === 1 && s.models[0].id === 'chatgpt-browser' ? 'Öffne in ChatGPT das Menü neben dem Eingabefeld und klicke hier auf „Aktualisieren“.' :
    id === 'chatgpt-browser' ? '„chatgpt-browser“ übernimmt die aktuelle Browserauswahl. Für ein festes Modell wähle dessen Namen.' :
    !id ? 'Open WebUI oder dein eigener Client wählt das Modell pro Anfrage.' :
    only ? 'Nur die gewählte ID und „tmp-default“ sind zugelassen.' :
    'Wähle „tmp-default“ in Open WebUI, um dieser Auswahl zu folgen.';
}

function render(s) {
  const init = !state;
  const refresh = init || JSON.stringify(state.hosts) !== JSON.stringify(s.hosts);
  if (init || JSON.stringify(state.browsers)!==JSON.stringify(s.browsers)) {
    $('browser').replaceChildren(...s.browsers.map(b=>{
      const option = new Option(b.name + (b.available ? '' : ' · nicht gefunden'),b.id);
      option.disabled = !b.available;
      return option;
    }));
  }
  if (state?.browserId!==s.browserId) manualClosed = false;
  if ($('browser').value!==s.browserId) $('browser').value = s.browserId;
  const missing = !s.connected && !s.browsers.some(b=>b.id===s.browserId && b.available);
  if (state?.signingIn && !s.signingIn) manualClosed = true;
  if (s.connected || s.signingIn) manualClosed = false;
  state = s;
  const locked = s.running || Boolean(s.busy);
  const waiting = s.busy === 'open';
  const pausedTab = Boolean(s.accessIssue && s.pausedTab);
  $('status').classList.toggle('running',s.running && !s.accessIssue);
  $('status-title').textContent = s.busy === 'start' ? 'ChatGPT wird geprüft …' :
    s.busy === 'stop' ? 'Server wird gestoppt …' : s.busy === 'login' ? 'Anmeldebrowser wird geöffnet …' :
    s.accessIssue ? (pausedTab ? 'Chats pausiert · ' : '') + accessTitles[s.accessIssue] :
    s.signingIn ? 'Anmeldebrowser geöffnet' : waiting ? 'Bridge wird geöffnet …' :
    s.running ? 'Server läuft' : 'Server gestoppt';
  $('subtitle').textContent = s.signingIn || s.busy === 'login' ? 'Nach der Anmeldung den Browser ganz beenden, unter macOS mit ⌘Q.' :
    s.accessIssue ? (s.running ? 'Der Server läuft weiter.' : 'Server gestoppt.') +
      (pausedTab ? ' Die Bridge sendet keine Nachricht automatisch erneut.' : ' Prüfe den Hinweis im Browser. Es gibt keinen automatischen Neuversuch.') :
    waiting ? 'Die Bridge verwendet dein separates Browserprofil.' :
    manualClosed ? 'Anmeldebrowser geschlossen. Klicke jetzt auf „Bridge öffnen“.' :
    !s.connected ? 'Schon im Bridge-Profil angemeldet? Wähle direkt „Bridge öffnen“.' :
    s.running ? 'ChatGPT im Browser  ·  ' + s.host + ':' + s.port :
    s.models.length ? 'Wähle ein Modell oder überlasse die Auswahl deinem Client.' :
    'Die Modellliste fehlt. Prüfe deine Sitzung oder klicke auf „Aktualisieren“.';
  $('toggle').textContent = s.running ? 'Server stoppen' : 'Server starten';
  $('host').disabled = $('port').disabled = $('reload-networks').disabled = locked;
  $('browser').disabled = locked || s.signingIn || Boolean(s.accessIssue);
  $('browser').title = s.running ? 'Zum Wechseln den Server stoppen' :
    s.signingIn ? 'Beende zuerst den Anmeldebrowser' : s.accessIssue ? 'Prüfe zuerst den Bridge-Tab' :
    $('browser').selectedOptions[0]?.text || '';
  $('browser-note').textContent = missing ?
    'Wähle einen verfügbaren Browser oder installiere den gewünschten Browser und starte die App neu.' :
    s.connected ? 'Lass den Bridge-Tab geöffnet. ' + (s.running ? 'Zum Browserwechsel stoppe zuerst den Server.' :
      'Die Bridge startet neue Gespräche in diesem Tab und liest sichtbare Antworten.') :
    'Jeder Browser verwendet ein eigenes Bridge-Profil. Melde dich dort beim ersten Start an.';
  $('login').disabled = locked || s.signingIn || missing;
  $('login').title = s.running ? 'Vor der Anmeldung den Server stoppen' : 'ChatGPT im Anmeldebrowser öffnen';
  $('open').disabled = Boolean(s.busy) || s.signingIn || missing;
  $('open-text').textContent = s.connected ? 'Bridge anzeigen' : 'Bridge öffnen';
  $('open').className = manualClosed || (s.connected && (s.accessIssue || s.models.length)) ? 'solid' : 'outline';
  $('login').className = $('open').className === 'solid' ? 'outline' : 'solid';
  $('browser-state').textContent = s.signingIn ? 'Anmeldung' : s.accessIssue ? 'Pausiert' : s.connected ? 'Geöffnet' : 'Geschlossen';
  $('browser-state').classList.toggle('online', s.connected && !s.accessIssue);
  show('steps',!s.connected);
  show('guide',s.connected);
  show('browser-note',!pausedTab);
  show('pause-note',pausedTab);
  const current = s.signingIn ? 1 : manualClosed ? 2 : 0;
  Array.from($('steps').children).forEach((item,index)=>item.classList.toggle('active',current === index));
  if (s.connected) {
    $('guide').textContent = s.accessIssue ?
      '„Bridge anzeigen“ holt den betroffenen Tab nach vorn. ' + (s.accessIssue === 'browser_challenge' ?
        'Schließe die Prüfung dort selbst ab, falls sie angeboten wird.' :
        'Beachte den Hinweis und die Wartezeit. Bleibt der Zugriff gesperrt, beende die Bridge.') :
      s.models.length ?
      'Wähle oben ein Modell oder nutze die Suche über „Modelle“. Für einen Kontowechsel stoppe zuerst den Server.' :
      'Öffne in diesem Fenster einen neuen Chat und das Modellmenü. Klicke dann auf „Aktualisieren“.';
  }
  if (init || s.running) $('port').value = s.port;
  if (refresh) {
    const chosen = host();
    $('host').replaceChildren(...s.hosts.map(h=>new Option(networkLabel(h), h.host)));
    if (init || s.running) $('host').value = s.host;
    else if (s.hosts.some(h=>h.host === chosen)) $('host').value = chosen;
    else {
      $('host').value = '127.0.0.1';
      feedback('Die gewählte IP ist nicht mehr verfügbar. „Lokal“ ist wieder ausgewählt.', true);
    }
  }
  if (s.running && host() !== s.host) $('host').value = s.host;
  network();
  modelBar(s);
  $('copy-key').disabled = Boolean(s.busy);
  $('rotate').disabled = locked;
  $('key').textContent = '••••••••••••' + s.keyEnd;
  $('count').textContent = s.stats.total;
  $('active').textContent = s.stats.running;
  $('fail').textContent = s.stats.failed;
  $('model-count').textContent = s.models.length || '–';
  $('models').disabled = !s.models.length || Boolean(s.busy || s.accessIssue) || !s.connected;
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
$('browser').onchange = e=>{
  const {value:id,selectedOptions} = e.target;
  const name = selectedOptions[0].text;
  // Keep the committed choice visible when the dialog is cancelled or the
  // controller rejects the switch. Only an acknowledged state selects it.
  e.target.value = state.browserId;
  if (id===state.browserId) return;
  if (!state.connected) return send('browser',{id});
  modal('Browser wechseln?', 'Die Bridge schließt ihr aktuelles Fenster mit allen Tabs. Sichere vorher deine Entwürfe. ' +
    'Bei der Auswahl „' + name + '“ wird die Modellauswahl zurückgesetzt.',
    'Schließen und wechseln', ()=>send('browser',{id,confirmClose:true}));
};
$('login').onclick = ()=>{
  if (!state.connected) return send('login');
  modal('Bridge-Fenster schließen?', 'Für die manuelle Anmeldung schließt die Bridge ihr Browserfenster mit allen Tabs. Sichere vorher offene Entwürfe.', 'Schließen und anmelden', ()=>send('login'));
};
$('open').onclick = ()=>send('open');
$('toggle').onclick = ()=>{
  if (state.running) return send('stop');
  const address = {host:host(), port:port()};
  const start = ()=>send('start',address);
  if (address.host === '127.0.0.1') return start();
  modal('Netzwerkzugriff erlauben?', 'Die Bridge nimmt Anfragen an ' + url() +
    ' entgegen. HTTP überträgt API-Schlüssel, Nachrichten und Antworten unverschlüsselt. ' +
    'Beschränke den Zugriff in der Firewall auf vertrauenswürdige Geräte und Container.', 'Server starten',start);
};
$('reload-networks').onclick = ()=>send('networks');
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
