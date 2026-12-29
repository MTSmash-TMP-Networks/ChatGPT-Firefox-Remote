# TMP API Bridge 0.3.0

Eine lokale, OpenAI-kompatible Schnittstelle für Open WebUI und eigene Clients. Die Desktop-App und der eigenständige [Terminalserver](CLI.md) verwenden denselben HTTP-Server. Beide funktionieren ohne Firefox-Erweiterung, offene ChatGPT-Tabs oder Auslesen von Webseiten. Das bisherige Firefox-Projekt im übergeordneten Ordner bleibt eigenständig.

## Download

Im [GitHub-Actions-Lauf](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/actions/workflows/desktop.yml?query=branch%3Adesktop%2Fapi-bridge) den letzten erfolgreichen Build öffnen. Unter **Artifacts** je nach Bedarf **Desktop** oder **CLI** wählen und das Archiv vollständig entpacken. Für den Download bei GitHub anmelden. Die Artefakte sind 30 Tage verfügbar. Alle Pakete enthalten die jeweilige Laufzeit.

| System | Paketkennung | Desktop starten | Terminal starten |
| --- | --- | --- | --- |
| Windows 10/11, Intel/AMD | win32-x64 | TMP-API-Bridge.exe | `.\tmp-api-bridge.cmd --help` |
| macOS, Apple Silicon | darwin-arm64 | TMP-API-Bridge.app | `./tmp-api-bridge --help` |
| macOS, Intel | darwin-x64 | TMP-API-Bridge.app | `./tmp-api-bridge --help` |
| Linux, Intel/AMD | linux-x64 | `./TMP-API-Bridge` | `./tmp-api-bridge --help` |
| Linux, ARM64 | linux-arm64 | `./TMP-API-Bridge` | `./tmp-api-bridge --help` |

**Debian und Ubuntu** – Bei eingeschränkten Benutzer-Namespaces das Paket **Debian** für amd64 oder arm64 wählen. Im Download-Ordner zum Beispiel `sudo apt install ./TMP-API-Bridge-Debian-0.3.0-amd64.deb` ausführen. Das Paket installiert das Programm unter `/opt/tmp-api-bridge`, einen Menüeintrag und den mitgelieferten Chromium-Sandboxhelfer mit den erforderlichen Root-Rechten. Die App als normaler Benutzer starten. Die portable Linux-Desktopversion setzt eine funktionierende Benutzer-Namespace-Sandbox voraus. Das Terminalpaket benötigt weder den Helfer noch eine systemweite Installation.

Die Vorabversion hat keine verifizierte Herausgebersignatur und keine Apple-Notarisierung. Betriebssysteme können den Start blockieren. Für den Eigenbau siehe unten. Die Linux-Pakete benötigen ein aktuelles glibc-System, die Desktop-App zusätzlich eine grafische Sitzung und die Systembibliotheken für Electron. Für Server ohne Bildschirm, SSH und systemd gibt es die [Terminalanleitung](CLI.md).

## Desktop einrichten

1. **ChatGPT** wählen und **Mit ChatGPT fortfahren** anklicken. Die App startet einen kurzlebigen Listener auf `127.0.0.1` und öffnet die Freigabe bei OpenAI im Standardbrowser. Das Passwort wird nur bei OpenAI eingegeben. Die Anmeldung benötigt einen berechtigten Tarif und eine Freigabe für die Nutzung in dieser App. Vorhandene ChatGPT-Unterhaltungen, Erinnerungen und GPTs werden nicht importiert.
2. Alternativ **OpenAI API** wählen und einen eigenen [API-Schlüssel](https://platform.openai.com/api-keys) eingeben. Dieser Modus wird separat über das API-Konto abgerechnet. Bei fehlender Freigabe, Fehlern oder ausgeschöpften Limits wechselt die App niemals automatisch dorthin.
3. **Server starten** prüft den Zugang durch einen Modellabruf, ohne einen Chat zu senden. Ein Klick auf die Modellanzahl zeigt die IDs. Erst ein erfolgreicher Chat bestätigt die Verfügbarkeit des jeweiligen Modells. Die App muss während der Nutzung geöffnet bleiben. Das Schließen beendet den Server.
4. In Open WebUI **Admin → Einstellungen → Verbindungen → + → OpenAI-kompatibel (Chat Completions)** auswählen. Die Basis-URL und den **lokalen** Schlüssel aus der App eintragen. Im Standardfall lautet die URL `http://127.0.0.1:8765/v1`. Das passende Modell in Open WebUI auswählen. Für eigene Clients gelten dieselben Werte. Die Zugangsdaten zu OpenAI bleiben auf dem Rechner der Bridge.
5. Vor einem Kontowechsel oder dem Erneuern des lokalen Schlüssels den Server stoppen. Der lokale Schlüssel ist pro Desktop-Profil getrennt. Bei einem Wechsel den Client aktualisieren. Über [Nutzung verwalten](https://chatgpt.com/settings/usage) kannst du die Nutzung in ChatGPT prüfen. Nach einem gemeldeten Tariflimit erst nach Freigabe neu starten.

### Docker

Die URL muss vom **Backend** von Open WebUI erreichbar sein. Bei Docker Desktop eignet sich häufig `http://host.docker.internal:8765/v1`. Bei einem Linux-Container verweist 127.0.0.1 normalerweise auf den Container. In der App das passende Docker-Netzwerk auswählen und die angezeigte Basis-URL verwenden. Im CLI-Modus ist beispielsweise `serve --host 172.17.0.1` möglich, sofern dies wirklich das lokale Docker-Gateway ist. Alternativ mit Host-Netzwerk unter Linux die Loopback-Adresse beibehalten.

HTTP ist unverschlüsselt. Den Dienst nur für eigene vertrauenswürdige Clients verwenden und mit der Firewall isolieren. Für entfernte Clients den [SSH-Tunnel](CLI.md#server-ohne-bildschirm) verwenden. Der lokale Schlüssel erlaubt allen damit verbundenen Clients die Nutzung des ausgewählten Kontos. Das gilt auch für automatische Titel, Tags oder Folgefragen in Open WebUI. Der Server aktiviert kein Browser-CORS. Eigene Weboberflächen über das eigene Backend anbinden. Geheimnisse gehören weder in öffentliches JavaScript noch in Protokolle.

## Schnittstelle

Alle Endpunkte erwarten `Authorization: Bearer <lokaler Schlüssel>`.

| Route | Ergebnis |
| --- | --- |
| `GET /health` | Lokaler Status ohne OpenAI-Aufruf |
| `GET /v1/models` | Modellliste des aktiven Zugangs |
| `GET /v1/models/{id}` | Einzelnes Modell |
| `POST /v1/chat/completions` | Chat als JSON oder bei `stream: true` als SSE |

Für einen Test im Terminal die Werte als lokale Variablen setzen. Das folgende Beispiel sendet eine echte Anfrage und verbraucht je nach Modus Tarifkontingent oder API-Guthaben.

```bash
read -rsp 'Lokaler Schlüssel: ' BRIDGE_KEY
echo
BASE=http://127.0.0.1:8765/v1
curl -fsS "$BASE/models" -H "Authorization: Bearer $BRIDGE_KEY"
echo
read -rp 'Modell-ID aus der Liste: ' MODEL
curl -N "$BASE/chat/completions" \
  -H "Authorization: Bearer $BRIDGE_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"Antworte kurz auf Deutsch.\"}],\"stream\":true}"
unset BRIDGE_KEY
```

Der ChatGPT-Modus übersetzt die Nachrichten für die öffentliche Responses API. Er nutzt `store: false` und `stream: true`. Der Client sendet den benötigten Verlauf mit jeder Anfrage. Systemnachrichten werden zu Entwicklernachrichten. Text und bei geeigneten Modellen Bilder in Nutzernachrichten sowie strukturierte Textausgaben sind vorgesehen. Die App speichert keine Prompts oder Antworten. Daten werden zur Verarbeitung an OpenAI gesendet. Die Datenhaltung des Clients und von OpenAI sind davon unabhängig.

**Grenzen der Vorschau** – Im ChatGPT-Modus sind native Werkzeugaufrufe der Clients deaktiviert. Bitte in Open WebUI abwählen. Sampling-Parameter wie `temperature` oder `top_p`, Tokenobergrenzen wie `max_tokens` und weitere nicht unterstützte Felder werden nicht übernommen. Ein abgebrochener Stream wird als Fehler gemeldet. Die Zähler beziehen sich auf die seit dem Start empfangenen Chat-Anfragen. Im API-Key-Modus werden Chat-Completions-Parameter direkt an die offizielle Chat Completions API weitergegeben. Nicht jedes gelistete API-Modell unterstützt Chat Completions. Embeddings, Audiotranskription und Bildgenerierung sind keine lokalen Routen. Es gibt keinen universellen Ersatz für alle ChatGPT-Webfunktionen.

## Speicherung und Eigenbau

Die Desktop-App verschlüsselt Zugangsdaten und lokale Schlüssel mit Electron safeStorage im Benutzerprofil. Fehlt ein sicherer Systemschlüsselbund, bleiben sie nur im Speicher bis zum Beenden. Eine zufällige Installations-ID bleibt erhalten. Der Terminalserver nutzt ein eigenes privates Dateiprofil, siehe [Speicherung und Betrieb](CLI.md#einstellungen-und-datenschutz). Für beide gilt, dass der Zugriff auf den lokalen Rechner geschützt sein muss. Der in die Zwischenablage kopierte lokale Schlüssel kann im Zwischenablageverlauf verbleiben.

Aus dem Ordner `desktop` mit Node.js 24 und npm ausführen.

```bash
npm test
node src/cli.cjs --help
node build-cli.cjs
npm ci --ignore-scripts
npm start
npm run pack
node smoke.cjs
```

Die ersten beiden Befehle benötigen weder npm-Downloads noch echte Zugangsdaten. Die Paketierung lädt versionsgebundene Laufzeiten und prüft Prüfsummen. Pakete liegen in `release/`. Mit `node deb.cjs` lässt sich nach dem Linux-Build das DEB-Paket erstellen. Der Desktop-Starttest benötigt unter Linux eine grafische Sitzung oder `xvfb-run -a node smoke.cjs`. Tests verwenden einen lokalen OAuth-Rückruf, künstliche Testidentitäten, simulierte OpenAI-Antworten und echte lokale HTTP-Anfragen. Für einen vollständigen Live-Test die ersten Schritte mit einem berechtigten Konto und einem eigenen Open-WebUI-Client ausführen.

### Referenzen

- [OpenAI – Sign in with ChatGPT für lokale Open-Source-Anwendungen](https://developers.openai.com/siwc/token-sharing-open-source)
- [OpenAI – Modellabruf und Inferenz](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [OpenAI – Grenzen der Vorschau](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [OpenAI – getrennte Abrechnung](https://help.openai.com/en/articles/9039756)
- [Open WebUI – OpenAI-kompatible Verbindung](https://docs.openwebui.com/getting-started/quick-start/connect-a-provider/starting-with-llama-cpp/)
