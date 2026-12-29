# TMP API Bridge im Terminal

Das CLI-Paket enthält die Laufzeit und benötigt keine Desktop-App und kein Plugin. Installiere **Firefox**, **Chromium** oder **Google Chrome** auch für den Betrieb mit `--headless`. App und Terminal verwenden bei gleicher Browserwahl unter demselben Benutzer dasselbe Bridge-Profil. Beende die App vor dem Terminalbetrieb und umgekehrt. `key` ist auch bei laufendem Server möglich.

## Schnellstart

Das [Linux-Paket für das Terminal](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/tag/v0.3.11) vollständig entpacken. Die [Downloadtabelle](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.11/README.md#downloads-für-linux) verlinkt auch ältere Pakete für Windows und macOS. Dieses Beispiel verwendet den in der Desktop-App gewählten Browser. Führe die Befehle im Paketordner unter Linux aus.

```bash
./tmp-api-bridge browsers
./tmp-api-bridge login
./tmp-api-bridge key
./tmp-api-bridge models --headless
./tmp-api-bridge serve --headless
```

Bei älteren Paketen für Windows oder macOS entfällt `browsers`. Unter Windows verwende `.\tmp-api-bridge.cmd` als Launcher.

1. **login** öffnet ein normales, separates Browserfenster ohne Browsersteuerung. Melde dich auf chatgpt.com an, etwa über **Weiter mit Google**. Sobald deine Chats sichtbar sind, schließe alle Fenster dieses Anmeldeprofils. Auf dem Mac mit **⌘Q** beenden. Der Befehl wartet, bis der Browser beendet ist. Erst `models` oder `serve` startet die Steuerung und prüft die Sitzung. Wenn Google eine Anmeldung ablehnt, nutze ausschließlich `login` zur Anmeldung und prüfe die [Hinweise zur Anmeldung](README.md#einrichten-und-modelle-wählen).
2. **key** zeigt den lokalen Zugangsschlüssel. Verwende dafür ein privates Terminal.
3. **models** öffnet das Profil kurz und liest das Modellmenü neu ein. Lasse `--headless` weg, um den Browser zu sehen.
4. **serve** startet den Server. Trage in [Open WebUI](README.md#open-webui-anschließen) eine OpenAI-kompatible Verbindung mit `http://127.0.0.1:8765/v1` und dem lokalen Schlüssel ein. Ohne `--headless` bleiben der Browser und die Eingaben sichtbar. Zum Beenden Strg+C drücken. Der Browser schließt sich dann mit dem Server.

Aus dem Quellcode mit Node.js 24 im Verzeichnis `desktop` zuerst `npm ci --ignore-scripts` ausführen und für die Befehle `node src/cli.cjs` anstelle des Launchers verwenden.

## Browser auswählen

Seit v0.3.9 zeigt `./tmp-api-bridge browsers` die Browser-ID, den Namen und die Verfügbarkeit an. **Vorgabe** kennzeichnet die Auswahl der Desktop-App. Ohne gespeicherte Auswahl gilt `auto`. Die Option `--browser` überschreibt die Vorgabe nur für den aktuellen Aufruf. Verwende für Anmeldung, Modellsuche und Server dieselbe ID.

```bash
./tmp-api-bridge login --browser firefox
./tmp-api-bridge models --browser firefox
./tmp-api-bridge serve --browser firefox --port 8768
```

Im Beispiel lautet die Basis-URL für Open WebUI auf demselben Rechner `http://127.0.0.1:8768/v1`. Du kannst `firefox` in allen drei Befehlen durch `chromium`, `chrome` oder `auto` ersetzen. Beende einen laufenden Dienst vor dem Wechsel mit **Strg+C**. Bei einer ausdrücklichen Auswahl startet die Bridge ausschließlich diesen Browser.

| ID | Browser | Umgebungsvariable für den absoluten Programmpfad |
| --- | --- | --- |
| `firefox` | Firefox | `TMP_BRIDGE_FIREFOX` |
| `chromium` | Chromium | `TMP_BRIDGE_CHROMIUM` |
| `chrome` | Google Chrome | `TMP_BRIDGE_CHROME` |
| `auto` | Bisherige Erkennung von Chrome, Edge oder Chromium, danach Firefox | `TMP_BRIDGE_BROWSER` für einen Chromium-kompatiblen Browser |

Bei einem Update von v0.3.8 bleibt das bestehende Profil für `auto` unter `$TMP_BRIDGE_HOME/browser` erhalten. Die drei expliziten Optionen nutzen getrennte Profile unter `$TMP_BRIDGE_HOME/profiles/<ID>`. Wenn die automatische Erkennung Firefox wählt, nutzt sie ebenfalls das Firefox-Profil. Für jede neue Profilwahl ist eine erste Anmeldung im sichtbaren Browser erforderlich. Der API-Schlüssel bleibt für alle Profile im selben Bridge-Verzeichnis gleich. Die Zuordnungen der Chat-IDs sind je Profil getrennt.

Bei `login` öffnet sich ein gewöhnliches Browserfenster ohne Fernsteuerung. Für `models` und `serve` verwendet Firefox WebDriver BiDi über einen temporären lokalen Port. Chromium und Chrome verwenden eine lokale Prozessverbindung. Der API-Port für Open WebUI bleibt unabhängig davon.

## Gespräche im selben Tab

Seit v0.3.7 nutzt `serve` auch mit `--headless` einen einzigen Tab im Bridge-Profil. Der Dienst liest dort beim Start das Modellmenü aus und bearbeitet Anfragen nacheinander. Für ein neues Gespräch oder eine Hintergrundaufgabe klickt er auf **Neuer Chat**. Ist die Startseite bereits leer, entfällt der Klick. Bei einer bekannten [Chat-ID](README.md#open-webui-anschließen) setzt er das zugeordnete Gespräch fort. Falls nötig, lädt er den gespeicherten Chat im selben Tab.

Erkennt die Bridge einen Entwurf oder eine laufende Antwort, lehnt sie die neue Anfrage ab. Fehlt **Neuer Chat**, prüfe die Seitenleiste im sichtbaren Browser und öffne bei Bedarf selbst einen leeren Chat im selben Tab. Läuft der Dienst ohne Fenster, beende ihn mit **Strg+C** und starte `serve` mit deinen bisherigen Optionen ohne `--headless` neu.

## Antwort nach dem Senden

Mit v0.3.11 erkennt die Bridge auch bereits fertige Antworten und Nachrichten ohne Sprecherkennzeichnung. `browser_submit` bedeutet, dass der Versand unbestätigt blieb. Bei `browser_reply_unmatched` gab es Anzeichen für den Versand, aber die Zuordnung fehlt. Die Diagnosekennzeichen zeigen nur, welche Merkmale sichtbar waren. Bei einer automatischen Open-WebUI-Anfrage nach Folgefragen mit leerer letzter Antwort liefert die Bridge die leere Liste `{"follow_ups":[]}` lokal. Prüfe den Verlauf im Browser. Die Bridge wiederholt die Anfrage nicht.

Bei einem neuen Gespräch wartet die Bridge ab v0.3.8 bis zu 15 Sekunden auf die Auflösung einer vorläufigen Chatadresse. Der Fehler `browser_reply_route` bedeutet, dass die Bridge die Adresse nach dem Senden nicht bestätigen konnte. Prüfe zuerst, ob ChatGPT schon geantwortet hat. Die Bridge sendet die Nachricht nicht erneut.

## Chatpause im Terminal

Erkennt `serve` beim Start eine Sicherheitsprüfung, eine Zugriffsverweigerung (HTTP 403) oder ein Anfragelimit (HTTP 429), meldet es den Grund und beendet den Start. Tritt dies während eines Chats auf, meldet der Server seit v0.3.6 die Pause im Terminal. Weitere und bereits wartende Chat-Anfragen erhalten einen Fehler. Die Bridge wiederholt sie nicht automatisch. Die Modellliste kann weiterhin abrufbar sein.

Beachte den Hinweis des Dienstes und eine mögliche Wartezeit. Bei sichtbarem Browser bleibt der betroffene Tab offen. Schließe eine angebotene Prüfung selbst ab. Beende den Dienst mit **Strg+C** und starte `serve` erst bei wiederhergestelltem Zugriff mit deinen bisherigen Optionen neu. Prüfe den Chatverlauf, bevor du eine Nachricht erneut sendest.

## Modell auswählen

Seit v0.3.5 lädt `serve` die verfügbaren Modelle beim Start in den Arbeitsspeicher. Wenn Open WebUI die Verbindung prüft oder `/v1/models` abfragt, kann die Bridge sofort auf diese Liste zugreifen. Ändert sich das ChatGPT-Menü, beende den Server mit **Strg+C**, starte `serve` mit deinen bisherigen Optionen neu und lade die Modellliste in Open WebUI neu.

Wähle in Open WebUI die gewünschte Modell-ID aus der Liste aus. Eigene Clients senden die ID im Feld `model` bei jeder Anfrage an `/v1/chat/completions`. Die IDs bezeichnen Einträge im ChatGPT-Menü. Mit `chatgpt-browser` bleibt die von der Webseite gewählte Einstellung aktiv. Die verfügbaren Einträge hängen vom Konto und der Oberfläche ab. Die Bridge berücksichtigt auch das Menü am Eingabefeld und „Ältere Modelle“. Falls nur `chatgpt-browser` erscheint, beende zuerst den Server und prüfe die Auswahl mit `models` im sichtbaren Browser. Wähle eine konkrete ID aus der ersten Spalte, um die Browser-Voreinstellung zu überschreiben.

Ein festes Standardmodell kannst du beim Start vorgeben. Unter Linux und macOS in Bash ausführen.

```bash
./tmp-api-bridge models --headless
read -rp 'Modell-ID: ' MODEL
./tmp-api-bridge serve --headless --model "$MODEL"
```

Unter Windows in PowerShell ausführen.

```powershell
.\tmp-api-bridge.cmd models --headless
$Model = Read-Host 'Modell-ID'
.\tmp-api-bridge.cmd serve --headless --model $Model
```

| Startoption | Verhalten in Open WebUI und eigenen Clients |
| --- | --- |
| `serve` | Der Client wählt eine konkrete Modell-ID aus der Liste. |
| `serve --model ID` | Wähle in Open WebUI `tmp-default`, um der Servervorgabe zu folgen. Sie gilt auch für Anfragen ohne Modellangabe. Explizite Modell-IDs haben Vorrang. |
| `serve --model ID --only-model` | Nur die gewählte ID und ihr Alias `tmp-default` sind sichtbar. Der Server lehnt andere Modell-IDs mit HTTP 400 ab. |

Die CLI-Vorgabe gilt für den jeweiligen Start. Eine unbekannte ID verhindert den Start. Für eine Beschränkung auf ein konkretes Modell wähle dessen ID aus dem Menü. Die Option `chatgpt-browser` ist dynamisch. Um die Vorgabe zu wechseln, den Dienst mit der neuen ID neu starten und die Modellliste im Client aktualisieren.

## Zugriff aus dem LAN

`./tmp-api-bridge networks` zeigt die privaten IPv4-Adressen und Schnittstellen des Bridge-Rechners auch bei geschlossenem Browser. Nimm die IP, die das Open-WebUI-Backend über das LAN, WLAN oder VPN erreichen kann. Ersetze die Beispieladresse in folgendem Befehl.

```bash
./tmp-api-bridge serve --headless --host 192.168.1.50 --port 8765
```

Bei diesem Beispiel verwenden alle Clients `http://192.168.1.50:8765/v1` und den mit `./tmp-api-bridge key` angezeigten Schlüssel. Ohne `--host` ist nur der lokale Zugriff über `127.0.0.1` aktiv. Die Bridge unterstützt eine konkrete private IPv4-Adresse pro Start. Bei einem IP-Wechsel den Dienst mit der neuen IP neu starten. Für den Benutzerdienst die Option `--host` auch in `ExecStart` ergänzen.

HTTP überträgt den Schlüssel und Chats unverschlüsselt. Nutze ein vertrauenswürdiges Netz und beschränke den TCP-Port in der Firewall auf die gewünschten Clients. Der Aufruf von `curl --noproxy '*' -i http://192.168.1.50:8765/health` vom anderen Rechner ergibt ohne Schlüssel HTTP 401, sobald die Bridge erreichbar ist.

## Server ohne Bildschirm

Für die erste Anmeldung oder eine Sicherheitsprüfung benötigst du einmalig eine grafische Sitzung **auf dem Rechner der Bridge** unter demselben Benutzer wie der Dienst, etwa per Remote Desktop. Mit `login` dort anmelden. Danach kann der Browser unter `serve --headless` ohne sichtbares Fenster laufen, solange die Sitzung gültig ist. ChatGPT kann diesen Betriebsmodus ablehnen oder eine erneute Freigabe im sichtbaren Browser verlangen. Für den Zugriff vom eigenen Rechner empfiehlt sich ein SSH-Tunnel.

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8765:127.0.0.1:8765 benutzer@server
```

Der lokale Client nutzt weiterhin `http://127.0.0.1:8765/v1`.

## Einstellungen und Datenschutz

| Option | Wirkung |
| --- | --- |
| `serve --port 8766` | Ändert den API-Port. Standard ist 8765. |
| `serve --host 172.17.0.1` | Bindet an eine konkrete private IPv4-Adresse, etwa das Docker-Gateway. Die echte Gateway-Adresse vorher prüfen. HTTP ist unverschlüsselt. Zugriff mit einer Firewall beschränken. |
| `TMP_BRIDGE_HOME` | Privates Verzeichnis für App und CLI. Standard ist `~/.tmp-chatgpt-browser`. Verwende für jedes Konto ein eigenes Verzeichnis. |
| `--browser ID` | Wählt bei `login`, `models` und `serve` das [Browserprofil](#browser-auswählen) für diesen Aufruf. |

Das Bridge-Verzeichnis enthält die Browserprofile mit ihren Anmeldungen, den lokalen Schlüssel als Datei, die Einstellungen und je Profil bis zu 500 Zuordnungen gehashter Chat-IDs zu ChatGPT-Pfaden. Die Bridge speichert in dieser Zuordnung keine Nachrichten. Der Browser und ChatGPT selbst können den Verlauf speichern. Unter Unix müssen das Profilverzeichnis und die Konfigurationsdateien privat sein (0700 bzw. 0600). Unter Windows einen nur für den Benutzer zugänglichen Ordner verwenden. Das Profil aus der Cloud-Synchronisierung und aus Git ausschließen.

Zur Abmeldung den Server stoppen, `login` mit der bisherigen Browserauswahl aufrufen und dich im Browser über das Kontomenü abmelden. Anschließend den Anmeldebrowser vollständig schließen. Zum Erneuern des lokalen Schlüssels den Server stoppen und in der Desktop-App die Schaltfläche am Schlüssel verwenden. Alternativ bei geschlossenem Programm nur die Datei `local.key` aus dem Bridge-Profil entfernen und dann `key` aufrufen. Clients danach neu einrichten.

## Linux als Benutzerdienst

Das Paket in einem festen Verzeichnis ablegen, unter dem Dienstbenutzer `login --browser firefox` und `key` ausführen und den Pfad in der folgenden Datei `~/.config/systemd/user/tmp-api-bridge.service` anpassen. Für einen anderen Browser die ID bei `login` und in `ExecStart` gleichermaßen ändern.

```ini
[Unit]
Description=TMP API Bridge

[Service]
Type=simple
ExecStart=/opt/tmp-api-bridge/tmp-api-bridge serve --browser firefox --headless
Restart=on-abnormal
RestartSec=10
UMask=0077

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now tmp-api-bridge.service
systemctl --user status tmp-api-bridge.service
```

Ein Benutzerdienst hängt von der aktiven Benutzersitzung bzw. der lokalen Linger-Konfiguration ab. Vor erneuter Anmeldung und Abmeldung zuerst mit `systemctl --user stop tmp-api-bridge.service` stoppen.
