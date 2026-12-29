# TMP API Bridge 0.3.11

Die Bridge bedient die ChatGPT-Webseite in einem eigenen Browserfenster. Sie zeigt Open WebUI und eigenen Clients eine lokale OpenAI-kompatible Schnittstelle. Anmeldung und Sitzungsverwaltung erfolgen auf chatgpt.com. Die Bridge benötigt keinen OpenAI-API-Zugang. Sie liest die angezeigte Antwort aus dem Seiteninhalt. Sie übernimmt keine Cookies aus anderen Browserprofilen.

## Installation

1. Installiere **Firefox**, **Chromium** oder **Google Chrome** auf dem Linux-Rechner, auf dem die Bridge läuft. Du benötigst nur den Browser, den du verwenden möchtest. Die Bridge verwendet dessen lokale Installation ohne Erweiterung.
2. Öffne die [Linux-Pakete](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/tag/v0.3.11) und wähle das passende Paket. Die [Downloadtabelle](../README.md#downloads-für-linux) enthält die Desktop- und [Terminalpakete](CLI.md) sowie Links zu den älteren Versionen für Windows und macOS.
3. Unter Windows das **Setup** für das eigene Benutzerkonto ausführen. Unter macOS das **DMG** öffnen und die App in den Ordner Programme ziehen. Die Windows-Dateien sind ohne verifizierte Herausgebersignatur. Die Mac-App ist lokal signiert und hat keine Apple-Notarisierung. Der Systemschutz kann den Start blockieren.
4. Unter Debian oder Ubuntu im Downloadordner beispielsweise `sudo apt install ./TMP-API-Bridge-Debian-0.3.11-amd64.deb` ausführen. Für ARM64 die Datei mit `arm64` verwenden. Das Paket installiert den Chromium-Sandboxhelfer unter /opt. Starte die App als normaler Benutzer. Die Linux-Archive setzen aktuelle glibc, Systembibliotheken für Electron und eine funktionierende Browser-Sandbox voraus.
5. Alternativ ein Desktop-Archiv vollständig entpacken und `TMP-API-Bridge.exe`, `TMP-API-Bridge.app` oder unter Linux `./TMP-API-Bridge` starten. Du brauchst keine separate Node.js-Installation.

## Browser auswählen

Unter **ChatGPT im Browser** siehst du die installierten Browser und die gespeicherte Auswahl. Beim Wechsel zuerst den Server stoppen, offene Entwürfe sichern und eine laufende Anmeldung abschließen. Ist das gesteuerte Fenster noch geöffnet, bestätige das Schließen erst nach dem Sichern der Entwürfe. Danach kannst du dich im ausgewählten Browser anmelden und das Modell neu wählen.

| Auswahl | Profil und Anmeldung |
| --- | --- |
| Automatisch | Standard nach dem Update. Behält die bisherige Suche nach Chrome, Edge oder Chromium und das alte Bridge-Profil bei. Wenn nur Firefox verfügbar ist, verwendet die Bridge das Firefox-Profil. |
| Firefox | Eigenes Firefox-Profil der Bridge. Beim ersten Start im Profil anmelden. |
| Chromium | Eigenes Chromium-Profil. Bei einem Wechsel von Automatisch ist eine separate Anmeldung erforderlich. |
| Google Chrome | Eigenes Chrome-Profil. Bei einem Wechsel von Automatisch ist eine separate Anmeldung erforderlich. |

Die Bridge trennt die Zuordnung der Open-WebUI-Chats nach Profil. Wenn du zurückwechselst, stehen die bisherigen Zuordnungen dieses Profils wieder zur Verfügung. Der lokale API-Schlüssel bleibt gleich. Die App setzt die Modellvorgabe und die Beschränkung auf ein Modell beim Wechsel zurück. Prüfe beides vor dem nächsten Serverstart. Falls die Bridge eine Sicherheitsprüfung meldet, beachte zuerst den [Hinweis im Browser](#sicherheitsprüfung-im-browser).

Falls ein Browser nicht erkannt wird, prüfe die Installation mit dem [Terminalbefehl `browsers`](CLI.md#browser-auswählen). Dort sind auch die Umgebungsvariablen für benutzerdefinierte Installationspfade beschrieben. Beende die Desktop-App vollständig und starte sie aus derselben Umgebung neu.

Beim Betrieb steuert die Bridge Firefox über WebDriver BiDi und einen temporären lokalen Port. Chromium und Google Chrome verwenden eine lokale Prozessverbindung. Diese Steuerung ist vom HTTP-Port für Open WebUI getrennt. Für die manuelle Anmeldung startet der Browser ohne Browsersteuerung.

## Einrichten und Modelle wählen

1. Beende ältere Versionen der Bridge und laufende CLI-Dienste. Wähle den Browser. Klicke auf **Im Browser anmelden**. Bei einem Google-Konto wähle auf chatgpt.com **Weiter mit Google**. Der installierte Browser öffnet das separate Profil ohne Playwright, Fernsteuerung oder Debugging-Port. Verwende dieses Profil nur für ChatGPT. Eine Anmeldung am Browser selbst oder die Synchronisierung deiner Browserdaten ist nicht erforderlich.
2. Sobald deine Chats sichtbar sind, schließe alle Fenster dieses Anmeldeprofils vollständig. Auf dem Mac mit **⌘Q** beenden. Das Schließen allein bestätigt keine erfolgreiche Anmeldung.
3. Klicke auf **Bridge öffnen**. Die Bridge öffnet dasselbe Profil mit der Browsersteuerung, prüft den Editor und liest die auswählbaren Modelle aus. Lass dieses Fenster während des Betriebs geöffnet. Bei einer gültigen Sitzung kannst du künftig mit diesem Schritt beginnen.
4. Wähle ein Modell und klicke auf **Server starten**.

**Falls Google die Anmeldung ablehnt** · [Google weist auf Einschränkungen bei automatisierten Browsern hin](https://support.google.com/accounts/answer/7675428?hl=de). Nutze für die Anmeldung immer **Im Browser anmelden**. Falls die Bridge schon läuft, stoppe zuerst den Server. Verwende einen aktuellen unterstützten Browser und lasse die Sicherheitsprüfungen aktiviert. Das normale Browserprofil der Bridge speichert die Anmeldung selbst. Die App kopiert keine Cookies. Vermeide beim Anmelden einen Wechsel in ein anderes Browserprofil. Bleibt die Anmeldung blockiert, prüfe die Hinweise von Google oder der Kontoverwaltung.

### ChatGPT antwortet, aber im Client fehlt der Text

Seit v0.3.11 prüft die Bridge zusätzlich, ob nach dem Klick das Eingabefeld leer wurde und eine Antwort begann oder eine neue Chatadresse erschien. Diese Hinweise bestätigen nur den Versand. Die Zuordnung zum neuen Antworttext erfolgt getrennt, auch wenn die Antwort beim ersten Auslesen schon fertig ist. Bei fehlender Sprecherkennzeichnung sucht die Bridge im Gespräch nach dem vollständigen Fragetext und einem dazu passenden neuen Antwortblock. Sie ignoriert Eingabefeld, Seitenleiste und ausgeblendete Kopien.

Wenn die Zuordnung scheitert, helfen die vier Angaben in der Fehlermeldung. **Frage** und **Antwort** zeigen an, ob ein neuer Frage- bzw. Antwortblock erkannt wurde. **Markdown** zeigt vorhandene Formatierungsmerkmale, **Eingabe geleert** ein nach dem Senden leeres Eingabefeld. 1 bedeutet erkannt, 0 bedeutet nicht erkannt. Für eine Fehlermeldung reichen diese Angaben und die Versionsnummer aus. Bitte keine privaten Chats, Schlüssel oder Cookies einschicken.

Ab v0.3.10 erkennt die Bridge Fragen und Antworten sowohl anhand der Nachricht selbst als auch anhand des zugehörigen Chat-Abschnitts. Sie unterscheidet neue Beiträge von früheren gleichlautenden Fragen und ignoriert ausgeblendete Kopien. Die Meldung „Senden nicht bestätigt“ aus älteren Versionen kann deshalb auch bei einer sichtbaren Antwort aufgetreten sein.

Seit v0.3.8 wartet die Bridge nach der ersten Nachricht bei einer vorläufigen Adresse auf chatgpt.com bis zu 15 Sekunden auf die Chatadresse. Während dieser Zeit schreibt sie nichts und liest keine Antwort aus der Zwischenansicht. Sie prüft die neue Nutzernachricht und gibt nur die dazugehörige gerenderte Antwort zurück. Das gilt für normale Antworten und Streaming.

Wenn die Adresse unklar bleibt oder ein anderes Gespräch angezeigt wird, bricht die Bridge ab. Prüfe den Verlauf im Browser, bevor du erneut sendest. Die Bridge holt bereits fehlgeschlagene Anfragen nicht nach. Bei einer tatsächlich angezeigten Anmeldung nutze **Im Browser anmelden**.

### Neue Gespräche im selben Tab

Seit v0.3.7 verwendet die Bridge für das Modellmenü, Nachrichten und Hintergrundaufgaben einen einzigen ChatGPT-Tab in ihrem eigenen Profil. Deine persönlichen Browserfenster bleiben unberührt. **Bridge anzeigen** bringt den Arbeitstab nach vorn.

Für ein neues Gespräch klickt die Bridge in diesem Tab auf **Neuer Chat** und wartet auf ein leeres Eingabefeld ohne vorherige Nachrichten. Ist die Startseite bereits leer, entfällt der Klick. Erkennt die Bridge einen Entwurf oder eine laufende Antwort, bricht sie die neue Anfrage ab. Sichere deinen Entwurf oder warte, bis die Antwort fertig ist.

Fehlt die Schaltfläche oder bleibt der alte Verlauf sichtbar, sendet die Bridge keine neue Nachricht. Sie öffnet keinen Ersatztab und lädt die Startseite nicht neu. Blende die Seitenleiste ein oder wähle im selben Tab selbst **Neuer Chat**. Prüfe vor einem erneuten Versuch, ob das Eingabefeld leer ist.

### Sicherheitsprüfung im Browser

Die manuelle Anmeldung und die gesteuerte Sitzung verwenden dasselbe separate Profil des gewählten Browsers. Der Browser verwaltet die Cookies. Die Bridge importiert keine Sitzung aus deinem privaten Profil. Beim Klick auf **Bridge öffnen** startet die Browsersteuerung. Eine erfolgreiche manuelle Anmeldung garantiert daher keinen Zugriff in der Bridge. [Cloudflare beschreibt die Grenzen automatisierter Browser bei Sicherheitsprüfungen](https://developers.cloudflare.com/cloudflare-challenges/reference/supported-browsers/).

**Beim Öffnen** · Erkennt die App eine Sicherheitsprüfung, eine Zugriffsverweigerung (HTTP 403) oder ein Anfragelimit (HTTP 429), bleibt der Server gestoppt. Das Browserfenster bleibt offen.

**Während eines Chats** · Die Desktop-App lässt den Tab mit der Prüfung offen und holt ihn nach vorn. Weitere Chats pausieren. Die Bridge weist auch wartende Anfragen ab und wiederholt sie nicht automatisch. Der Server kann während der Pause die gespeicherte Modellliste weiter ausliefern.

1. **Bridge anzeigen** holt den betroffenen Tab in den Vordergrund. Beachte den Hinweis des Dienstes und eine mögliche Wartezeit. Schließe eine angebotene Prüfung selbst ab. Die Bridge löst keine Sicherheitsprüfungen.
2. Warte, bis das ChatGPT-Eingabefeld im betroffenen Tab sichtbar ist. Klicke dann in der App auf **Aktualisieren**, damit die Bridge diesen Tab prüft. Falls der Server angehalten ist, klicke nach erfolgreicher Prüfung auf **Server starten**.
3. Prüfe den Chatverlauf, bevor du erneut sendest. Die Nachricht kann ChatGPT bereits erreicht haben.

Hast du den betroffenen Tab geschlossen, beende die Bridge und starte sie neu. Bleibt der Zugriff gesperrt, beende die Bridge und beachte die Hinweise des Dienstes. Im Terminal gilt die [Anleitung zur Chatpause](CLI.md#chatpause-im-terminal).

### Modellmenü im Eingabefeld

Die Bridge liest die sichtbaren Optionen im geöffneten ChatGPT-Tab. „Standard“ ist ein Eintrag der Webseite und kann je nach Konto eine automatische Zuordnung verwenden. Für ein bestimmtes Modell wählst du dessen vollständigen Namen aus. Ein Zusatz wie „Hoch“ auf der Schaltfläche bezeichnet die gewählte Denkstufe. Die Bridge stellt diese Stufe nicht separat um.

Falls nur `chatgpt-browser` erscheint, wähle im Bridge-Tab **Neuer Chat**. Klicke neben dem Mikrofon auf den Modellnamen, lasse das Menü „Modell auswählen“ geöffnet und klicke in der App auf **Aktualisieren**. Lade anschließend die Liste in Open WebUI neu. Eine gesetzte Einschränkung auf ein Modell kann dort andere Einträge ausblenden.

- **Aktualisieren** ruft die Modellliste neu ab. Die Schaltfläche **Modelle** öffnet die Suche nach Modellname und ID.
- **Im Client auswählen** überlässt die Auswahl für jede Nachricht Open WebUI. **Standardmodell** ergänzt die Liste um `tmp-default`. Wähle diesen Eintrag im Client, damit die nächste Anfrage dem in der App eingestellten Modell folgt. Eine explizite Modell-ID hat sonst Vorrang.
- **Nur dieses Modell zulassen** begrenzt die Liste auf die ausgewählte ID und `tmp-default`. Andere IDs erhalten HTTP 400. Nach einer Änderung die Modellliste im Client neu laden. Bereits laufende Antworten bleiben unverändert.
- **chatgpt-browser** übernimmt die Auswahl, die ChatGPT im jeweiligen Tab verwendet. Für ein festes Modell stattdessen einen konkreten Menüeintrag wählen. Falls das Menü fehlt, steht nur die Browserauswahl bereit. Kann die Bridge die Wahl eines konkreten Modells nicht bestätigen, sendet sie keine Nachricht.
- **Server starten** prüft die Modellliste erneut. Das Schließen der App beendet den Dienst und das Browserprofil. Zum Wechsel des Kontos erst den Dienst stoppen und ein eigenes Profil verwenden. Für den Dauerbetrieb siehe [Terminalserver](CLI.md).

## Open WebUI anschließen

Im Adminbereich unter **Einstellungen → Verbindungen** eine OpenAI-kompatible Verbindung für Chat Completions hinzufügen. Kopiere die angezeigte Basis-URL einschließlich Port aus der laufenden App und trage den lokalen API-Schlüssel unter **Bearer** ein. Für einen direkt auf diesem Rechner laufenden Client gilt normalerweise `http://127.0.0.1:8765/v1`. Schalte native Tool-Aufrufe aus. Wähle das gewünschte Modell im Chat.

**Modellliste aktualisieren** · Seit v0.3.5 beantwortet die Bridge die Verbindungsprüfung von Open WebUI aus der beim Serverstart geladenen Modellliste. Die Abfrage öffnet das Browsermenü nicht erneut. Bei Änderungen im ChatGPT-Menü in der Bridge auf **Aktualisieren** klicken und danach die Modellliste in Open WebUI neu laden. Im [Terminalbetrieb](CLI.md#modell-auswählen) liest ein Neustart von `serve` das Menü neu ein.

Ein erfolgreicher Modellabruf bestätigt den Zugang zur Bridge. Um auch die aktuelle ChatGPT-Sitzung zu prüfen, sende anschließend eine kurze Testnachricht.

Für Zuordnung und Trennung der Chats in Open WebUI nach Möglichkeit diese benutzerdefinierten Header setzen.

```json
{
  "X-OpenWebUI-Chat-Id": "{{CHAT_ID}}",
  "X-OpenWebUI-Task": "{{TASK}}"
}
```

- **Bekannte Chat-ID** · Die Bridge setzt den zugeordneten Chat unter `/c/…` fort und gibt nur die neueste Nutzernachricht ein. Ist gerade ein anderes Gespräch geöffnet, lädt sie den gespeicherten Pfad im selben Tab und prüft das Ziel. Ist der Chat nicht erreichbar, prüfe die Anmeldung oder beginne einen neuen Chat.
- **Neue oder fehlende Chat-ID** · Die Bridge beginnt ein neues Gespräch und überträgt den mitgelieferten Verlauf als Text. System- und Entwickleranweisungen sind ebenfalls sichtbarer Text. Ohne verwertbare ID beginnt bei jeder Anfrage ein neues Gespräch.
- **Hintergrundaufgaben** · Automatische Titel, Tags und Folgefragen können zusätzliche Chats erzeugen und Kontingent verbrauchen. Sie laufen nacheinander im selben Tab. Wenn eine automatische Standardanfrage nach Folgefragen mit leerem letztem Antwortfeld eintrifft, liefert die Bridge direkt `{"follow_ups":[]}` und lässt den Tab unverändert. Gekennzeichnete Aufgaben ändern die Zuordnung des Hauptchats nicht.

## Zugriff aus dem LAN

1. **Server stoppen** und unter **Server → Netzwerk** die private IP des Bridge-Rechners auswählen. Du siehst den Namen der Schnittstelle neben der Adresse. Bei einer neuen Verbindung auf **IPs aktualisieren** klicken.
2. **Server starten** und die angezeigte Adresse im Dialog bestätigen. Die Bridge lauscht auf genau dieser IP. Auch lokale Clients verwenden dann diese Adresse. Nach einem Neustart der App ist wieder **Lokal** vorausgewählt.
3. Auf dem anderen Rechner die angezeigte **Basis-URL** und den **lokalen API-Schlüssel** in Open WebUI eintragen. Läuft Open WebUI in einem Container auf einem zweiten Rechner, muss dessen Backend die IP erreichen können.

Die App bietet zugewiesene private IPv4-Adressen aus `10.0.0.0/8`, `172.16.0.0/12` und `192.168.0.0/16` an. Im Terminal zeigt `./tmp-api-bridge networks` diese Adressen an. [Anleitung für den Terminalbetrieb](CLI.md#zugriff-aus-dem-lan)

**Verbindung prüfen** · Mit der eigenen IP statt der Beispieladresse auf dem zweiten Gerät ausführen.

```bash
curl --noproxy '*' -i --connect-timeout 5 http://192.168.1.50:8765/health
```

`401 Unauthorized` ist bei diesem Test ohne Schlüssel erwartet und zeigt, dass die Bridge erreichbar ist. Mit dem Schlüssel liefert `/health` HTTP 200 und `/v1/models` die Modellliste. Bei einer Zeitüberschreitung die angezeigte IP, den TCP-Port und die Firewall zwischen beiden Rechnern prüfen.

**Vertraulichkeit** · HTTP überträgt den Schlüssel und die Chats im Klartext. Erlaube in der Firewall nur die benötigten Clients. Richte keine öffentliche Portweiterleitung ein. Für entfernte Geräte eignen sich ein vertrauenswürdiges VPN oder der [SSH-Tunnel](CLI.md#server-ohne-bildschirm).

## Docker

Die URL muss vom **Backend** von Open WebUI erreichbar sein. Bei Docker Desktop eignet sich je nach System `http://host.docker.internal:8765/v1`. Bei einem Linux-Container verweist 127.0.0.1 normalerweise auf den Container. In der App das passende Docker-Netzwerk auswählen und die angezeigte Basis-URL verwenden. Im CLI-Modus ist beispielsweise `serve --host 172.17.0.1` möglich, sofern dies wirklich das lokale Docker-Gateway ist. Alternativ unter Linux mit Host-Netzwerk die Loopback-Adresse beibehalten.

HTTP ist unverschlüsselt. Den Dienst nur für eigene vertrauenswürdige Clients verwenden und mit der Firewall isolieren. Für entfernte Clients den [SSH-Tunnel](CLI.md#server-ohne-bildschirm) verwenden. Der lokale Schlüssel erlaubt allen damit verbundenen Clients die Nutzung der angemeldeten Sitzung. Kein Browser-CORS. Eigene Weboberflächen über das eigene Backend anbinden. Geheimnisse gehören weder in öffentliches JavaScript noch in Protokolle.

## Schnittstelle und Grenzen

Alle Endpunkte erwarten `Authorization: Bearer <lokaler Schlüssel>`.

| Route | Ergebnis |
| --- | --- |
| `GET /health` | Lokaler Dienststatus, keine Prüfung der ChatGPT-Sitzung |
| `GET /v1/models` | Zuletzt eingelesene Modelle mit der aktuellen Freigabe |
| `GET /v1/models/{id}` | Einzelnes Modell |
| `POST /v1/chat/completions` | Text als JSON oder bei `stream: true` als SSE |

Dieser Test in Bash sendet eine echte Nachricht an die im Browser angemeldete ChatGPT-Sitzung. Bei aktivierter Beschränkung für `model` stattdessen die freigegebene ID oder `tmp-default` eintragen.

```bash
read -rsp 'Lokaler Schlüssel: ' BRIDGE_KEY
echo
BASE=http://127.0.0.1:8765/v1
curl -fsS "$BASE/models" -H "Authorization: Bearer $BRIDGE_KEY"
curl -N "$BASE/chat/completions" \
  -H "Authorization: Bearer $BRIDGE_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"chatgpt-browser","messages":[{"role":"user","content":"Antworte kurz auf Deutsch."}],"stream":true}'
unset BRIDGE_KEY
```

Die Bridge arbeitet Browseranfragen nacheinander ab. Der Stream puffert das Ende, weil die Webseite während der Generierung bereits sichtbare Teile ändern kann. Kurze Antworten kommen dadurch oft in einem Stück. Lange Pausen erzeugen SSE-Kommentare. Die lokale API unterstützt Text, normale Chatseiten und jeweils eine Antwort. Dateien, Bilder, Werkzeuge, eigene GPTs, Projekte und API-spezifische Sampling- oder Tokenparameter werden nicht gesteuert. Vermeide während des Sendens eigene Eingaben oder Navigation im Arbeitstab.

Änderungen an chatgpt.com können die Erkennung von Modellen oder Antworten beeinträchtigen. Prüfe bei einem Fehler den Verlauf im Browser, bevor du die Anfrage wiederholst. Eine bereits übermittelte Nachricht kann trotz Abbruchs im Verlauf verbleiben. Es werden keine Sicherheitsprüfungen umgangen. Nur mit der erforderlichen Berechtigung und im Rahmen der geltenden Nutzungsbedingungen einsetzen.

## Eigenbau und Tests

Mit Node.js 24 und npm im Ordner `desktop` ausführen.

```bash
npm ci --ignore-scripts
npm test
node page-smoke.cjs
node model-smoke.cjs
node editor-smoke.cjs
node browser-smoke.cjs
node newchat-smoke.cjs
node route-smoke.cjs
node turn-smoke.cjs
node src/cli.cjs --help
node src/cli.cjs browsers
node build-cli.cjs
npm start
npm run pack
node smoke.cjs
```

Die oben genannten Browserprüfungen benötigen Chrome oder einen kompatiblen Browser über `TMP_BRIDGE_BROWSER`. Für einen zusätzlichen Test der Browserauswahl unter Linux installiere Xvfb. Starte den Test in einem eigenen virtuellen Display, etwa mit `xvfb-run -a node browser-choice-smoke.cjs firefox`. Ersetze `firefox` durch `chromium` oder `chrome`, um die jeweilige Installation zu prüfen. Die Tests verwenden lokale HTML-Seiten und temporäre Profile. Der Test der gepackten App verwendet eine simulierte Browsersteuerung. Unter Linux erfordert er eine grafische Sitzung oder Xvfb und eine aktive Sandbox. Für DEB nach dem Packen `node deb.cjs` ausführen. Für Windows-Setup mit Inno Setup 6 in PowerShell `.\build-windows.ps1` ausführen. Auf macOS erstellt die Paketierung DMG und ZIP. Die Ausgaben liegen im Ordner `release`.
