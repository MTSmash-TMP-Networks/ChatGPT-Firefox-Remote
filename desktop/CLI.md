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

Der Server prüft den OpenAI-Zugang beim ersten Modellabruf oder Chat. `GET /health` bestätigt nur, dass der lokale Dienst läuft. Auch dieser Endpunkt verlangt den lokalen Schlüssel als Bearer-Token. [ChatGPT-Nutzung und Limits verwalten](https://chatgpt.com/settings/usage).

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
