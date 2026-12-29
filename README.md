# TMP API Bridge 0.3.11 · ChatGPT im Browser

Verbinde **Open WebUI** oder deinen eigenen Client mit der ChatGPT-Webseite. Die Bridge öffnet ein **eigenes Browserprofil**, wählt das Modell im sichtbaren Menü, trägt die Nachricht ein und gibt die dargestellte Antwort als Text oder Stream zurück. Du brauchst weder eine Browser-Erweiterung noch einen OpenAI-API-Schlüssel.

## Neu in 0.3.11 · Fertige Antworten übernehmen

Die Bridge prüft den Versand und die Zuordnung der Antwort getrennt. Sie erkennt jetzt auch sichtbare Nachrichten ohne Sprecherkennzeichnung und Texte, deren umgebender Abschnitt keine eigene Fläche hat. Das funktioniert auch bei Antworten, die beim ersten Auslesen schon vollständig vorliegen. Eine Frage darf nur zu einer neuen Antwort im aktiven Gespräch führen. Bei unklarer Zuordnung bricht die Bridge ab und sendet nichts erneut.

**Automatische Folgefragen** · Wenn Open WebUI nach einer leeren Antwort seine Standardanfrage für Folgefragen schickt, liefert die Bridge lokal eine leere Vorschlagsliste. So bleibt der bisherige Chat für die Fehlersuche sichtbar. Eigene Rückfragen und Vorschläge zu einer vorhandenen Antwort bleiben möglich.

Beim Update von **0.3.10** bleiben Browserwahl, Profil und lokaler API-Schlüssel erhalten. Beende die alte Bridge, installiere das Paket und öffne die Bridge mit der bisherigen Browserwahl. Starte zum Testen einen neuen Chat in Open WebUI. Eine bereits abgebrochene Anfrage lässt sich dort nicht nachträglich vervollständigen.

Eine Sicherheitsprüfung beim Öffnen oder während einer erkannten Chat-Anfrage pausiert die Bridge. Der Browser bleibt sichtbar, sofern du ohne `--headless` arbeitest. Bleibt die Prüfung in einer Schleife, stoppe die Bridge.

## Browser wählen

Wähle unter **ChatGPT im Browser** zwischen **Firefox**, **Chromium** und **Google Chrome**. Installiere den gewünschten Browser auf dem Bridge-Rechner. Für Firefox ist keine Erweiterung erforderlich.

- **Update von 0.3.8** · Lasse **Automatisch** ausgewählt, um dein bisheriges Bridge-Profil weiterzuverwenden.
- **Browser wechseln** · Stoppe den Server und beende eine laufende Anmeldung. Sichere offene Entwürfe. Wähle den Browser und melde dich bei der ersten Nutzung dieses Profils über **Im Browser anmelden** an. Die Auswahl bleibt gespeichert.
- **Terminal** · `./tmp-api-bridge browsers` zeigt die Verfügbarkeit und die gespeicherte Auswahl. Mit `--browser firefox`, `--browser chromium` oder `--browser chrome` kannst du sie für einen Aufruf überschreiben.

Die Browserprofile und Chat-Zuordnungen sind getrennt. Der lokale API-Schlüssel bleibt gleich. Die Bridge übernimmt keine Cookies aus deinem persönlichen Browser. Bei einer Sicherheitsprüfung hält sie weiterhin an.

### Ein ChatGPT-Tab für alle Anfragen

Die Bridge nutzt auf dem Desktop und im Terminal jeweils einen einzigen Tab im eigenen Browserprofil für Modellwahl und Nachrichten. Für ein neues Gespräch klickt sie dort auf **Neuer Chat**. Ist die Startseite bereits leer, entfällt der Klick. Bei einer bekannten Chat-ID setzt sie das zugehörige Gespräch fort. Auch Hintergrundaufgaben wie die Titelerstellung laufen im selben Tab in einem eigenen Gespräch.

Erkennt die Bridge einen Entwurf oder eine laufende Antwort, bricht sie die neue Anfrage ab. Fehlt **Neuer Chat**, blende die Seitenleiste ein oder öffne selbst einen leeren Chat im Bridge-Tab. Die Bridge öffnet dafür keinen Ersatztab.

**Chatpause** · Die Bridge pausiert weitere Chats bei einer erkannten Sicherheitsprüfung, verweigertem Zugriff (HTTP 403) oder einem Anfragelimit (HTTP 429). Wartende Anfragen erhalten einen Fehler. Die Bridge sendet keine Nachricht automatisch erneut.

1. Klicke auf **Bridge anzeigen** und beachte den Hinweis im betroffenen Tab. Schließe eine angebotene Prüfung dort selbst ab.
2. Klicke erst auf **Aktualisieren**, wenn das ChatGPT-Eingabefeld in genau diesem Tab sichtbar ist. Ist der Server gestoppt, klicke nach erfolgreicher Prüfung auf **Server starten**.
3. Prüfe den Chatverlauf, bevor du eine Nachricht erneut sendest. Hast du den betroffenen Tab geschlossen, beende die Bridge und starte sie neu.

Im Terminal meldet `serve` die Pause. Beende den Dienst mit **Strg+C** und starte ihn erst wieder, wenn der Zugriff möglich ist.

**Modellliste in Open WebUI** · Seit v0.3.5 lädt die Bridge die Modelle beim Serverstart in den Arbeitsspeicher. Während einer Chatpause kann der API-Server weiterlaufen und die Liste ausliefern. Ein erfolgreicher Verbindungstest allein bestätigt daher keinen ChatGPT-Zugriff. Nach Änderungen im Modellmenü klicke in der App auf **Aktualisieren** oder starte im Terminal `serve` neu. Lade anschließend die Liste in Open WebUI neu.

## Downloads für Linux

| System | Installation | Desktop als Archiv | Terminalserver |
| --- | --- | --- | --- |
| Linux x64 | [Debian / Ubuntu (.deb)](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-Debian-0.3.11-amd64.deb) | [TAR.GZ](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-Desktop-0.3.11-linux-x64.tar.gz) | [Nur Terminal](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-CLI-0.3.11-linux-x64.tar.gz) |
| Linux ARM64 | [Debian / Ubuntu (.deb)](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-Debian-0.3.11-arm64.deb) | [TAR.GZ](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-Desktop-0.3.11-linux-arm64.tar.gz) | [Nur Terminal](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/TMP-API-Bridge-CLI-0.3.11-linux-arm64.tar.gz) |

Die Pakete von v0.3.11 sind für Linux. Für [Windows und Intel-Macs gibt es v0.3.3](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/tag/v0.3.3), für [Apple Silicon v0.3.2](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/tag/v0.3.2). Die älteren Desktop-Versionen bieten keine Browserauswahl.

[Alle Pakete auf GitHub](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/tag/v0.3.11) · [SHA256-Prüfsummen](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/releases/download/v0.3.11/SHA256SUMS.txt) · [Desktop und Docker](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.11/desktop/README.md) · [Terminal, SSH und systemd](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.11/desktop/CLI.md)

Die Pakete enthalten die Programmlaufzeit. Du kannst einen installierten **Firefox**, **Chromium** oder **Google Chrome** verwenden. **Automatisch** erkennt auch Microsoft Edge. Windows und macOS können beim Öffnen warnen oder den Start blockieren. Es gibt keine verifizierte Herausgebersignatur und keine Apple-Notarisierung.

## ChatGPT anmelden und Open WebUI verbinden

1. Beende eine eventuell noch laufende ältere Bridge. Wähle den Browser in der App. Wenn du bereits im gewählten Bridge-Profil angemeldet bist, kannst du direkt mit Schritt 3 beginnen. Klicke für die erste Anmeldung auf **Im Browser anmelden**. Das normale Browserfenster nutzt das separate Profil der Bridge. Melde dich direkt auf chatgpt.com an, zum Beispiel mit **Weiter mit Google**.
2. Sobald deine Chats sichtbar sind, schließe alle Fenster dieses Anmeldeprofils vollständig. Auf dem Mac mit **⌘Q** beenden.
3. Klicke auf **Bridge öffnen**. Erst jetzt startet die Browsersteuerung. Lass dieses Fenster während des Betriebs geöffnet. Wähle ein **Standardmodell** oder **Im Client auswählen** und klicke auf **Server starten**.
4. Wähle in Open WebUI unter **Admin → Einstellungen → Verbindungen** eine OpenAI-kompatible Verbindung mit **Chat Completions**. Kopiere die **Basis-URL** samt Port aus der Bridge und verwende den **lokalen API-Schlüssel** mit **Bearer**. Auf demselben Rechner ist die URL normalerweise `http://127.0.0.1:8765/v1`. Für Docker beachte die [Netzwerkanleitung](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.11/desktop/README.md#docker).

**Modelle** · Die Bridge erkennt die Modellauswahl im Eingabefeld und berücksichtigt auch den Bereich „Ältere Modelle“. Falls nur `chatgpt-browser` erscheint, öffne auf der ChatGPT-Startseite das Menü neben dem Eingabefeld und klicke in der Bridge auf **Aktualisieren**. Lade anschließend die Liste in Open WebUI neu.

Wähle eine konkrete Modell-ID in Open WebUI oder **`tmp-default`**, um der Vorgabe der App zu folgen. Du kannst sie im Betrieb wechseln. **Nur dieses Modell zulassen** sperrt andere Modell-IDs. **`chatgpt-browser`** übernimmt die aktuelle Browserauswahl. Die verfügbaren Einzelmodelle hängen vom sichtbaren Menü in deinem Konto ab.

**Nur Terminal** · Entpacke das CLI-Paket und führe im Paketordner die folgenden Befehle aus. Dieses Beispiel verwendet Firefox. Schließe das Anmeldefenster nach erfolgreicher Anmeldung vollständig.

```bash
./tmp-api-bridge browsers
./tmp-api-bridge login --browser firefox
./tmp-api-bridge key
./tmp-api-bridge models --browser firefox
./tmp-api-bridge serve --browser firefox
```

Ohne `--browser` gilt die in der Desktop-App gespeicherte Auswahl, anfangs `auto`. Mit `--headless` können `models` und `serve` nach der Anmeldung ohne sichtbares Browserfenster laufen.

## Zugriff aus dem Netzwerk

Du kannst Open WebUI auf einem zweiten Rechner betreiben. Stoppe den Server und wähle unter **Server → Netzwerk** die private LAN- oder WLAN-IP des Bridge-Rechners. **IPs aktualisieren** liest die Adressen neu ein. Klicke auf **Server starten** und bestätige den Netzwerkzugriff. Kopiere die angezeigte Basis-URL, etwa `http://192.168.1.50:8765/v1`, und den lokalen API-Schlüssel in Open WebUI.

Nach einem Neustart der App ist **Lokal** ausgewählt. Für den Terminalbetrieb zeigt `./tmp-api-bridge networks` die verfügbaren Adressen. Verwende deine eigene IP anstelle der Beispieladresse.

```bash
./tmp-api-bridge serve --browser firefox --headless --host 192.168.1.50 --port 8765
```

HTTP überträgt API-Schlüssel und Chats unverschlüsselt. Beschränke den Port in der Firewall auf die gewünschten Geräte im vertrauenswürdigen Netz. [LAN-Anleitung und Verbindungstest](https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.11/desktop/README.md#zugriff-aus-dem-lan)

**Experimentelle Browsersteuerung.** Änderungen an der Webseite, Anmeldedialoge und Sicherheitsprüfungen können die Bedienung unterbrechen. Nutze das Programm nur im Rahmen der für dein Konto erlaubten Nutzung. Chats und Hilfsanfragen können im ChatGPT-Verlauf erscheinen. Halte den lokalen Schlüssel privat.

<!-- end-release -->

---

## Bisherige Firefox-Erweiterung

Der folgende Abschnitt beschreibt das bisherige Plugin. Die neue [Browser-Bridge für Desktop und Terminal](desktop/README.md) funktioniert unabhängig davon.

# ChatGPT Firefox Remote Control v0.2.8

Local proof-of-concept that exposes a **visible Firefox ChatGPT session through an OpenAI-compatible `/v1` API**.

The main target for v0.2.8 is **Open WebUI**: you can add the bridge as an external OpenAI-compatible provider, select `chatgpt-browser` as a model, send messages from Open WebUI, watch Firefox type them into ChatGPT, and receive the visible answer back through normal or SSE-streaming Chat Completions.

## Architecture

```text
Open WebUI / OpenAI client
        |
        | GET  /v1/models
        | POST /v1/chat/completions
        v
FastAPI bridge :8765
        |
        | WebSocket /ws/extension
        v
Firefox WebExtension
        |
        v
visible chatgpt.com tab
        |
        | prompt is typed + sent visibly
        | assistant DOM is observed
        v
FastAPI -> OpenAI-style JSON / SSE -> Open WebUI
```

No OpenAI API key is used by the bridge. ChatGPT itself is the already logged-in browser session in Firefox.

> Experimental: ChatGPT's HTML/DOM is not a public API and can change. The selector logic is centralized in `extension/content.js`.
>
> Terms note: automated extraction from ChatGPT may be restricted by the terms that apply to your account. This repository is a technical prototype for personal testing; check the applicable terms/permissions before using answer capture.

## Open WebUI features (v0.2+)

- `GET /v1/models` for OpenAI/Open WebUI model discovery.
- `GET /v1/models/chatgpt-browser`.
- OpenAI-compatible `POST /v1/chat/completions`.
- Non-streaming `chat.completion` responses.
- SSE `chat.completion.chunk` streaming ending in `data: [DONE]`.
- Accepts common OpenAI fields such as `temperature`, `top_p`, `max_tokens`, `tools`, etc. They are accepted for protocol compatibility but are not applied to the browser UI.
- Supports text content sent as plain strings or OpenAI-style content-part arrays.
- Open WebUI session routing through `X-OpenWebUI-Chat-Id`.
- Persistent mapping from Open WebUI chat IDs to `https://chatgpt.com/c/...` URLs.
- On follow-up turns only the newest user message is typed, avoiding duplicate history.
- Open WebUI background tasks (`X-OpenWebUI-Task`) are isolated from the main chat mapping so title/tag/follow-up requests cannot replace the real conversation URL.
- `scripts/start-openwebui.sh` / `.ps1` helpers for Docker-host access.
- Automatic lifecycle management for extension-created ChatGPT tabs: helper tabs close after completion; inactive session tabs are capped and aged out.
- Delayed/stability-checked SSE streaming so temporary browsing/link/citation DOM states are not exposed as final output.
- SSE keepalive comments during long ChatGPT browsing/tool pauses.

### v0.2.8 delayed DOM streaming / final-answer verification

ChatGPT's rendered answer is mutable while it is generating. Web browsing, citation cards, external links and Markdown formatting can temporarily pause output or rebuild the tail of the assistant DOM. v0.2.8 deliberately lets Open WebUI lag behind the visible browser by a small amount instead of immediately forwarding every DOM mutation.

The bridge now requires **3 consistent snapshots** before a prefix becomes eligible for SSE and keeps the latest **512 characters** buffered by default. The content script no longer treats a 2-3 second quiet period as completion: it waits for the composer/final-turn UI to return to an idle state, uses longer quiet windows (especially when external links are present), and then performs an additional final-settle read before emitting `finish_reason: stop` / `[DONE]`.

During long source/tool pauses the bridge also emits an SSE comment heartbeat so Open WebUI or a reverse proxy does not mistake a still-running browser job for a dead HTTP stream.

Tuning environment variables:

```bash
export BRIDGE_STREAM_SAFETY_TAIL=512
export BRIDGE_STREAM_STABLE_SNAPSHOTS=3
export BRIDGE_SSE_HEARTBEAT_SECONDS=8
```

Increase `BRIDGE_STREAM_SAFETY_TAIL` (for example to `768` or `1024`) if correctness is more important than live-token latency. Short answers may then appear mostly at the end, but the final Markdown is much less likely to be corrupted by a late DOM rewrite.

### v0.2.7 automatic tab lifecycle

The extension now marks every ChatGPT tab that it creates as extension-owned. It only auto-closes those marked tabs; manually opened ChatGPT tabs are never touched. Firefox session tab values are used so ownership survives add-on/browser tab restore cycles.

Default cleanup policy:

- title/tag/follow-up and other ephemeral helper tabs close **2 seconds after the job finishes**;
- normal Open WebUI session tabs stay available for follow-up messages;
- an inactive managed session tab closes after **20 minutes**;
- at most **6 managed Open WebUI session tabs** are kept open; oldest inactive sessions are closed first;
- a tab with a running browser job is never closed;
- the stored `session_id -> https://chatgpt.com/c/...` mapping remains in the bridge, so a later message can reopen a cleaned-up conversation.

All limits can be changed under **Extension -> Settings -> Automatic tab cleanup**. The popup also shows the current managed-tab count and has a **Close managed tabs now** button for manual cleanup.

### v0.2.6 fresh-tab / Open WebUI first-turn fix

A newly opened ChatGPT tab can expose the server-rendered composer before ProseMirror/React has attached the real editor handlers. v0.2.6 waits until the composer DOM is stable before typing, reacquires the current composer before every submission attempt, and keeps the target tab active during this phase. This prevents a prompt from being written into an SSR node that ChatGPT replaces a moment later.

Open WebUI can also start its title-generation request almost at the same time as the first real chat request. Utility jobs (`title`, `tags`, `follow_ups`) now receive a short debounce and the queue always prefers the real chat job. The visible order is therefore: real user message is committed/sent first, then the isolated title helper chat runs.

The bridge prints the browser pipeline to the terminal. A healthy send contains statuses similar to:

```text
browser job ... task=chat status=opening_tab
browser job ... task=chat status=tab_loaded
browser job ... task=chat status=waiting_for_hydrated_composer
browser job ... task=chat status=typing
browser job ... task=chat status=prompt_committed
browser job ... task=chat status=clicking_send
browser job ... task=chat status=verifying_send
browser job ... task=chat status=sent
```

If a live ChatGPT DOM change still prevents submission, the terminal now shows the exact stage before the diagnostic error.

### v0.2.5 confirmed-send pipeline

Fresh ChatGPT tabs can finish the browser `load` event before the ProseMirror composer has fully hydrated. v0.2.5 therefore no longer assumes that `button.click()` means a prompt was sent. The content script waits for the composer, inserts the prompt, waits for the send control, submits it, and then confirms success from the conversation DOM. A job reaches `sent` only after one of these signals is observed:

- a new `data-message-author-role="user"` message appears, or
- the composer is cleared and ChatGPT starts generating / navigates to a conversation URL.

If the first click is not confirmed, the extension retries with `form.requestSubmit()` and an Enter fallback. If all attempts fail, the API job fails with detailed composer/button diagnostics instead of starting the response scraper on an unsent prompt.

### v0.2.4 routing + long-stream fixes

- Every Open WebUI chat ID is routed to its own dedicated Firefox ChatGPT tab while the extension is running.
- Persisted `/c/...` URLs recreate the correct dedicated tab after an extension/browser restart.
- Title/tag/follow-up helper requests are opened in fresh isolated ChatGPT tabs, so their instructions cannot contaminate the user's real thread.
- Common Open WebUI utility prompts are also detected when `X-OpenWebUI-Task` is missing.
- The normal browser composer receives only the newest user turn after the first request; it no longer receives a literal role transcript such as `[system] ... [assistant] ...`.
- During generation the content script automatically follows the bottom of the active assistant message. This keeps long answers, external-link previews, citations and dynamically expanding blocks rendered and observable.
- Completion waits through longer short pauses so citation/link rendering is less likely to end the SSE stream too early.

### v0.2.3 reasoning/Markdown fixes

- Filters ChatGPT reasoning/status UI such as `Denkt nach ...` / `Thinking` out of the assistant stream.
- Captures the final ChatGPT markdown block instead of falling back to the whole assistant wrapper while reasoning is active.
- Converts the rendered answer DOM back to Markdown, preserving common formatting such as `**bold**`, emphasis, links, lists, headings, blockquotes, code and tables.
- Uses stable-prefix SSE buffering so DOM rewrites cannot swallow the beginning of the final answer or concatenate an obsolete reasoning prefix.
- Flushes the exact final Markdown answer before the OpenAI-style `finish_reason: stop` and `[DONE]`.
- Keeps the v0.2.2 Firefox token/auth and current ProseMirror composer fixes.

## Requirements

- Firefox Desktop
- Python 3.10+
- A logged-in ChatGPT session in Firefox
- Optional: Open WebUI

Python dependencies are pinned in `bridge/requirements.txt` / `pyproject.toml`.

# 1. Install

Linux/macOS:

```bash
./scripts/install.sh
```

Windows PowerShell:

```powershell
.\scripts\install.ps1
```

# 2. Start the bridge

## Open WebUI runs directly on the same host

You can keep the bridge loopback-only:

```bash
./scripts/start.sh
```

It listens on:

```text
http://127.0.0.1:8765
```

OpenAI-compatible base URL:

```text
http://127.0.0.1:8765/v1
```

## Open WebUI runs in Docker

A Docker container normally cannot reach a service that only binds to the host's `127.0.0.1`.

Use:

```bash
export BRIDGE_TOKEN='replace-with-a-long-random-token'
./scripts/start-openwebui.sh
```

This defaults `BRIDGE_HOST` to `0.0.0.0` and keeps port `8765`.

PowerShell:

```powershell
$env:BRIDGE_TOKEN='replace-with-a-long-random-token'
.\scripts\start-openwebui.ps1
```

**Important:** binding to `0.0.0.0` can expose the bridge to other machines/interfaces. Use `BRIDGE_TOKEN` and firewall rules appropriate for your network.

The Firefox extension still connects locally to:

```text
ws://127.0.0.1:8765/ws/extension
```

If `BRIDGE_TOKEN` is set, enter the same token in the extension settings.

### Important: WebSocket 403 / yellow `Bridge: connecting`

If the server log shows repeated `WebSocket /ws/extension` rejections while `/v1/models` still returns `200`, the Open WebUI HTTP token is working but the Firefox extension does not have the same token. Open the extension popup -> **Settings** -> **Bridge token**, enter the same value as `BRIDGE_TOKEN`, save, then press **Reconnect Bridge**.

v0.2.4 reports a token mismatch as **Bridge: authentication failed** instead of reconnecting forever. The extension sends the token as the `token=` query parameter on the localhost WebSocket.

# 3. Load/reload the Firefox extension

1. Open Firefox.
2. Open `about:debugging`.
3. Choose **This Firefox**.
4. If upgrading from v0.1.0, click **Reload** on the existing temporary extension, or remove and re-add it.
5. For a fresh install choose **Load Temporary Add-on...**.
6. Select `extension/manifest.json`.
7. Open the extension popup and confirm `Bridge: connected`.
8. Make sure you are logged in at `https://chatgpt.com/`.

Temporary extensions disappear after Firefox restarts.

# 4. Verify the OpenAI-compatible API

Model list:

```bash
curl http://127.0.0.1:8765/v1/models
```

Expected shape:

```json
{
  "object": "list",
  "data": [
    {
      "id": "chatgpt-browser",
      "object": "model",
      "created": 1760000000,
      "owned_by": "firefox-browser"
    }
  ]
}
```

Streaming completion:

```bash
./examples/openai_compatible.sh
```

Or manually:

```bash
curl -N http://127.0.0.1:8765/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -H 'X-OpenWebUI-Chat-Id: curl-demo-chat' \
  -d '{
    "model": "chatgpt-browser",
    "messages": [
      {"role": "user", "content": "Antworte nur mit: Verbindung funktioniert"}
    ],
    "stream": true
  }'
```

If a token is configured add:

```text
Authorization: Bearer <BRIDGE_TOKEN>
```

# 5. Connect Open WebUI

Open WebUI is protocol-oriented and supports OpenAI-compatible Chat Completions providers.

Open:

```text
Admin Settings -> Connections -> OpenAI -> Manage -> Add New Connection
```

Use **Connection Type: External**.

## If Open WebUI is not in Docker

Base URL:

```text
http://127.0.0.1:8765/v1
```

## If Open WebUI is in Docker

Base URL:

```text
http://host.docker.internal:8765/v1
```

API Key:

```text
<your BRIDGE_TOKEN>
```

If you intentionally run without authentication, Open WebUI may allow an empty API key depending on its current configuration. A token is strongly recommended when the bridge binds beyond loopback.

### Linux Docker note

If `host.docker.internal` is not available in your Open WebUI container, add a host-gateway entry when creating the container/compose service:

```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```

## Model discovery

Leave **Model IDs (Filter)** empty to let Open WebUI call `/v1/models`, or explicitly allow:

```text
chatgpt-browser
```

After saving, `chatgpt-browser` should appear in Open WebUI's model selector.

# 6. Recommended Open WebUI custom headers

For proper conversation routing, add these **Custom Headers** to the OpenAI connection:

```json
{
  "X-OpenWebUI-Chat-Id": "{{CHAT_ID}}",
  "X-OpenWebUI-Message-Id": "{{MESSAGE_ID}}",
  "X-OpenWebUI-User-Message-Id": "{{USER_MESSAGE_ID}}",
  "X-OpenWebUI-User-Message-Parent-Id": "{{USER_MESSAGE_PARENT_ID}}",
  "X-OpenWebUI-Task": "{{TASK}}"
}
```

The bridge currently uses `X-OpenWebUI-Chat-Id` for conversation mapping and `X-OpenWebUI-Task` to keep background utility tasks separate from the real chat. The additional IDs are included so the connection is ready for later branch/regeneration support.

Open WebUI versions supporting the newer message/task placeholders provide the most reliable routing. Without `X-OpenWebUI-Chat-Id`, v0.2.4 derives a best-effort local session key from the first user message; this prevents the old "everything goes to the active ChatGPT tab" behavior, but explicit chat IDs are still recommended for unambiguous routing.

# How Open WebUI conversation continuity works

First Open WebUI message for chat ID `abc`:

```text
X-OpenWebUI-Chat-Id: abc
        |
        v
bridge has no mapping
        |
        v
Firefox opens a fresh ChatGPT conversation
        |
        v
answer completes at https://chatgpt.com/c/123
        |
        v
bridge stores:
abc -> https://chatgpt.com/c/123
```

Second message in the same Open WebUI chat:

```text
X-OpenWebUI-Chat-Id: abc
        |
        v
bridge resolves https://chatgpt.com/c/123
        |
        v
Firefox navigates to that exact visible thread
        |
        v
only the newest Open WebUI user message is typed
```

Mappings are persisted in:

```text
.bridge_sessions.json
```

Override with:

```bash
export BRIDGE_SESSION_FILE=/path/to/sessions.json
```

The file stores only external chat IDs and ChatGPT conversation URLs.

# Open WebUI background tasks

Open WebUI can generate titles, tags, follow-up suggestions and similar housekeeping requests. When `X-OpenWebUI-Task` is configured, the bridge recognizes these as separate requests and deliberately does **not** bind them to the main conversation ID. v0.2.4 also recognizes common Open WebUI title/tag/follow-up task prompts conservatively when that header is missing.

They still run through the visible browser, but each helper request is opened in its own fresh ChatGPT tab. The mapped main conversation tab is left untouched. Since v0.2.7 these utility tabs are automatically closed after completion (2 seconds by default).

If you prefer different behavior, change the automatic tab-cleanup settings in the extension. You can also configure Open WebUI to use another task model or disable its background features.

# API reference

## `GET /v1/models`

OpenAI-compatible model discovery.

## `GET /v1/models/chatgpt-browser`

Retrieve the bridge model descriptor.

## `POST /v1/chat/completions`

Example request:

```json
{
  "model": "chatgpt-browser",
  "messages": [
    {"role": "system", "content": "Answer concisely."},
    {"role": "user", "content": "Hello"}
  ],
  "stream": false
}
```

Non-streaming response:

```json
{
  "id": "chatcmpl-browser-...",
  "object": "chat.completion",
  "created": 0,
  "model": "chatgpt-browser",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "..."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 0,
    "completion_tokens": 0,
    "total_tokens": 0
  }
}
```

Token counts are `0` because the bridge observes the browser DOM and does not receive tokenizer accounting from ChatGPT.

Streaming uses OpenAI-style SSE chunks:

```text
data: {"object":"chat.completion.chunk",...}

data: {"object":"chat.completion.chunk",...}

data: [DONE]
```

## `POST /v1/chat`

Original simple browser-specific endpoint from v0.1.0. Still supported.

## `GET /v1/jobs/{job_id}`

Inspect the canonical browser job state/final DOM snapshot.

## `POST /v1/jobs/{job_id}/cancel`

Cancel a queued or active browser job.

## `GET /health`

Shows extension connectivity, current job, queue size and mapped session count.

# Mock page

The built-in mock verifies the complete API -> WebSocket -> extension -> DOM -> bridge path without depending on ChatGPT's current DOM.

Open:

```text
http://127.0.0.1:8765/mock
```

Then:

```bash
python examples/client.py --mock "Hello from the API"
```

or:

```bash
python examples/stream.py --mock "Stream this test"
```

# Authentication

Set:

```bash
export BRIDGE_TOKEN='choose-a-long-random-string'
```

HTTP clients send:

```text
Authorization: Bearer choose-a-long-random-string
```

The extension sends the token as a WebSocket query parameter. Enter the same token on its Settings page.

# Limitations

- Firefox/ChatGPT DOM automation is inherently fragile compared with a documented API.
- Text chat is the primary supported path.
- OpenAI multimodal content arrays are accepted, but image parts are currently represented as an omitted-attachment marker; the extension does not upload Open WebUI files into ChatGPT.
- OpenAI function/tool calling is accepted in request JSON for compatibility but is not translated into `tool_calls` responses. Open WebUI tools therefore do not become ChatGPT browser tool calls through this bridge.
- Exact Open WebUI edit/regeneration branch mirroring is not implemented yet. The main `X-OpenWebUI-Chat-Id` stays attached to one ChatGPT thread.
- Only one visible browser generation is processed at a time. Requests are FIFO queued.
- DOM revisions cannot be retracted in OpenAI SSE. v0.2.8 therefore delays live deltas using multi-snapshot stability checks and a mutable safety tail; `/v1/jobs/{id}` remains the canonical final snapshot.

# Firefox extension internals

- `extension/background.js`
  - persistent Firefox MV2 background page
  - reconnecting localhost WebSocket
  - routes a stored Open WebUI session back to its exact ChatGPT conversation URL
  - selects/opens/reuses the visible target tab
  - marks extension-owned tabs using Firefox session tab values
  - auto-closes finished utility tabs and stale/excess session tabs
  - forwards commands to content scripts
- `extension/content.js`
  - finds the visible composer
  - inserts text through native input/contenteditable events
  - clicks Send
  - identifies the newly generated assistant message
  - emits visible text snapshots while ChatGPT generates
  - detects completion from generation UI + text stability
- `extension/popup.*`
  - connection status/reconnect/open target
- `extension/options.*`
  - bridge URL/token and target URLs

# Development checks

```bash
python -m pytest -q
node --check extension/background.js
node --check extension/content.js
node --check extension/popup.js
node --check extension/options.js
python -m json.tool extension/manifest.json >/dev/null
```

# Packaging only the extension

```bash
./scripts/build-extension.sh
```

For `about:debugging`, loading `extension/manifest.json` directly is simpler.


## Nur Extension-Hotfix

Die v0.2.5-Extension bleibt mit der v0.2.x-Bridge kompatibel. Für die verbesserte Token-Fehlermeldung (`1008 invalid bridge token`) sollte aber auch die Bridge auf v0.2.4 aktualisiert werden. Wenn du nur die DOM-/Composer-Anpassung testen willst, kannst du zunächst nur das neue Extension-ZIP laden bzw. die Dateien im `extension/`-Ordner ersetzen und das Add-on unter `about:debugging` neu laden.

## Firefox-Diagnose (v0.2.5)

Wenn die Mock-Seite funktioniert, aber ein bereits geöffneter ChatGPT-Tab nicht reagiert, öffne das Add-on-Popup und klicke **Test ChatGPT tab**. v0.2.5 injiziert `content.js` bei Bedarf automatisch in den vorhandenen Tab. Ein manuelles Neuladen von chatgpt.com sollte dadurch normalerweise nicht mehr nötig sein.

Der Test meldet getrennt, ob ein ChatGPT-Tab gefunden wurde, ob das Content-Script erreichbar ist und ob der Composer im aktuellen DOM erkannt wurde.
