# TMP API Bridge im Terminal

Der Server läuft ohne grafische Oberfläche, Electron, Browser-Plugin oder dauerhaft offenen Browser. Für die einmalige Freigabe über ChatGPT öffnest du den angezeigten Anmeldelink in einem Browser. Der API-Key-Modus funktioniert vollständig ohne Browser.

## Schnellstart

Das Terminalpaket enthält die Node-Laufzeit. Nach dem Entpacken im Paketordner unter Linux oder macOS ausführen.

```bash
./tmp-api-bridge login
./tmp-api-bridge key
./tmp-api-bridge serve
```

Unter Windows in PowerShell ausführen.

```powershell
.\tmp-api-bridge.cmd login
.\tmp-api-bridge.cmd key
.\tmp-api-bridge.cmd serve
```

Aus dem Quellcode genügt Node.js 24 oder neuer mit integriertem SQLite. Im Verzeichnis `desktop` ersetzt `node src/cli.cjs` den Launcher, zum Beispiel `node src/cli.cjs serve`. Für die CLI ist kein `npm install` erforderlich.

1. Bei `login` den privaten Link innerhalb von fünf Minuten im Browser öffnen und das gewünschte Konto sowie den Arbeitsbereich auswählen. Der ChatGPT-Tarif muss die Nutzung erlauben. Zugangsdaten ausschließlich bei OpenAI eingeben. Den Link und die Rückleitung vertraulich behandeln.
2. `key` zeigt den **lokalen** Zugangsschlüssel. Nur in einem privaten Terminal ausführen. Er lässt sich während des Betriebs in einem zweiten Terminal erneut abrufen.
3. `serve` startet die lokale API. In Open WebUI eine OpenAI-kompatible Verbindung mit `http://127.0.0.1:8765/v1` und dem lokalen Schlüssel anlegen. Ein Modell aus der abgerufenen Liste auswählen. Alle verbundenen Clients nutzen dasselbe freigegebene Konto, einschließlich der Hintergrundanfragen. Nur für eigene, vertrauenswürdige Clients verwenden.
4. Zum Beenden Strg+C drücken oder dem Prozess unter Unix SIGTERM senden. Für spätere Starts genügt `serve`. Nach Ablauf oder Widerruf der Freigabe erneut `login` ausführen. Mit `logout` nach dem Stoppen des Servers die ChatGPT-Sitzung widerrufen und die Tokens lokal entfernen.

Ohne Modellvorgabe prüft der Server den OpenAI-Zugang beim ersten Modellabruf oder Chat. `GET /health` bestätigt nur, dass der lokale Dienst läuft. Auch dieser Endpunkt verlangt den lokalen Schlüssel als Bearer-Token. [ChatGPT-Nutzung und Limits verwalten](https://chatgpt.com/settings/usage).

## Modell auswählen

**Direkt in Open WebUI** kannst du bei laufendem `serve` über die Modellauswahl zwischen den abgerufenen Modell-IDs wechseln. Eigene Clients senden die gewünschte ID im Feld `model` jeder Anfrage an `/v1/chat/completions`.

**Im Terminal** kannst du dem Server ein Standardmodell vorgeben. Stoppe den laufenden ChatGPT-Server zuerst mit Strg+C, damit der Zugriff auf das Profil frei ist. Liste die Modelle auf und übernimm die gewünschte ID aus der ersten Spalte, einschließlich etwaiger Versionsangaben.

Unter Linux und macOS in Bash ausführen.

```bash
./tmp-api-bridge models
read -rp 'Modell-ID: ' MODEL
./tmp-api-bridge serve --model "$MODEL"
```

Unter Windows in PowerShell ausführen.

```powershell
.\tmp-api-bridge.cmd models
$Model = Read-Host 'Modell-ID'
.\tmp-api-bridge.cmd serve --model $Model
```

| Startoption | Verhalten in Open WebUI und eigenen Clients |
| --- | --- |
| `serve` | Der Client wählt eine konkrete Modell-ID aus der Liste. |
| `serve --model ID` | Wähle in Open WebUI `tmp-default`, um der Servervorgabe zu folgen. Sie gilt auch für Anfragen ohne Modellangabe. Explizite Modell-IDs haben Vorrang. |
| `serve --model ID --only-model` | Nur die gewählte ID und ihr Alias `tmp-default` sind sichtbar. Der Server lehnt andere Modell-IDs mit HTTP 400 ab. |

Ersetze `ID` durch eine ID aus `models`. Der Server prüft die Auswahl beim Start. Mit einer unbekannten ID startet er nicht. Ob ein gelistetes Modell Chat-Anfragen unterstützt, zeigt erst die erste erfolgreiche Antwort. Für einen Wechsel den Server mit der neuen ID starten und die Modellliste im Client aktualisieren. Die Vorgabe gilt jeweils für diesen Start. Für einen systemd-Dienst die gewünschten Optionen in `ExecStart` ergänzen.

Für den **separat abgerechneten API-Zugang** verwende `models --mode api` und `serve --mode api --model ID`. Beide Befehle benötigen `OPENAI_API_KEY`. Die Kataloge des API-Kontos und des ChatGPT-Tarifs können voneinander abweichen.

## Server ohne Bildschirm

Im Terminal des eigenen Rechners die Anmelderückleitung zum entfernten Server tunneln. Die Beispieladresse und den Pfad anpassen. Beide Seiten müssen Port 1455 auf der Loopback-Adresse frei haben.

```bash
ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:1455:127.0.0.1:1455 benutzer@server
cd /opt/tmp-api-bridge
./tmp-api-bridge login --callback-port 1455
./tmp-api-bridge key
./tmp-api-bridge serve
```

Den Anmeldelink im Browser auf dem eigenen Rechner öffnen. Die Rückleitung erreicht den Server über SSH. Für einen Client auf dem eigenen Rechner lässt sich in einem zweiten Terminal auch der API-Port über SSH tunneln.

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8765:127.0.0.1:8765 benutzer@server
```

Der Client verwendet weiterhin `http://127.0.0.1:8765/v1`. Für einen dauerhaften Betrieb empfiehlt sich ein Dienst unter demselben Benutzer wie bei der Anmeldung.

## Einstellungen und Datenschutz

| Option | Wirkung |
| --- | --- |
| `serve --port 8766` | Ändert den API-Port. Standard ist 8765. |
| `serve --host 172.17.0.1` | Bindet an eine konkrete, auf dem Host vorhandene private IPv4-Adresse, etwa das lokale Docker-Gateway. Vorher die tatsächliche Gateway-Adresse prüfen. Der Container verwendet in diesem Beispiel `http://172.17.0.1:8765/v1`. HTTP ist unverschlüsselt. Zugriff mit einer Firewall einschränken und außerhalb des Rechners einen Tunnel bevorzugen. |
| `serve --mode api` | Verwendet ausschließlich die Umgebungsvariable `OPENAI_API_KEY`. Die API wird separat abgerechnet. Der Standardmodus `chatgpt` wechselt nie automatisch zur kostenpflichtigen API. |
| `TMP_BRIDGE_HOME` | Eigenes privates Profilverzeichnis für alle CLI-Befehle. Standard ist `~/.tmp-api-bridge-cli`. Pro Konto und Arbeitsbereich ein eigenes Verzeichnis verwenden. |
| `TMP_BRIDGE_KEY` | Ersetzt den automatisch generierten lokalen Schlüssel. Mindestens 24 und höchstens 512 sichtbare ASCII-Zeichen, ohne Leerzeichen und ohne Präfix `sk-`. Einen zufällig erzeugten Wert verwenden. |

Die CLI speichert die Sitzungsdaten und den lokalen Schlüssel **als Dateien im Benutzerprofil ohne zusätzliche Verschlüsselung**. Unter Unix gehören Ordner und Dateien dem ausführenden Benutzer mit Rechten 0700 und 0600. Unter Windows einen durch Benutzer-ACLs geschützten Ordner verwenden. Den Ordner von Cloud-Synchronisierung, Versionsverwaltung und ungeschützten Sicherungen ausschließen. Desktop und Terminal führen getrennte Profile. Für ein Profil kann nur ein ChatGPT-Server gleichzeitig laufen. `session.lock` bleibt als leere Sperrdatei bestehen. Die Betriebssystemsperre endet automatisch mit dem Prozess.

Nach `logout` bleiben die Registrierungsdaten für dieselbe Installation und der lokale Schlüssel erhalten. Bei einem kompromittierten Schlüssel den Dienst stoppen, `local.key` aus dem CLI-Profil entfernen oder den eigenen Wert von `TMP_BRIDGE_KEY` ersetzen, die Clients umstellen und neu starten. OpenAI-Schlüssel über einen geschützten Secret Store oder eine verdeckte Eingabe bereitstellen. Keine Schlüssel in Startargumente oder Dienstdateien schreiben.

## Linux als Benutzerdienst

Das Paket in einem festen Verzeichnis ablegen, unter dem Dienstbenutzer `login` und `key` ausführen und den Pfad in der folgenden Datei `~/.config/systemd/user/tmp-api-bridge.service` anpassen.

```ini
[Unit]
Description=TMP API Bridge

[Service]
Type=simple
ExecStart=/opt/tmp-api-bridge/tmp-api-bridge serve
Restart=on-failure
RestartSec=10
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now tmp-api-bridge.service
systemctl --user status tmp-api-bridge.service
```

Ein Benutzerdienst hängt von der aktiven Benutzersitzung bzw. der lokalen Linger-Konfiguration ab. Vor erneuter Anmeldung und Abmeldung zuerst mit `systemctl --user stop tmp-api-bridge.service` stoppen.
