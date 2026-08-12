# Test report - v0.2.8

Tested in the build environment on 2026-08-12.

## Automated tests

```text
PYTHONPATH=. pytest -q
.................                                                        [100%]
```

Coverage exercised by the tests includes:

- root and mock endpoints
- OpenAI-compatible `/v1/models`
- model retrieval
- WebSocket extension attach/hello
- WebSocket token rejection with close code `1008` and reason `invalid bridge token`
- successful authenticated WebSocket attachment
- browser job dispatch
- DOM answer snapshots
- final completion handling
- FIFO queue behavior
- Open WebUI utility-job debounce / main-chat priority when a title request arrives first
- queued-job cancellation
- persistent external-chat-ID -> ChatGPT URL mapping
- dedicated Firefox-tab routing per Open WebUI chat/session
- fresh isolated browser tabs for title/tag/follow-up utility requests
- utility-task inference when `X-OpenWebUI-Task` is absent
- first-turn prevention of literal `[system]` / `[user]` / `[assistant]` transcript injection
- fallback session continuity when Open WebUI custom chat headers are absent
- Open WebUI first-turn routing to a fresh thread
- Open WebUI second-turn routing to the saved ChatGPT URL
- second-turn prompt reduction to only the newest user message
- non-streaming OpenAI Chat Completions response
- OpenAI-style SSE chunks and `[DONE]`
- stable-prefix buffering for renderer rewrites
- simulated `Denkt nach ...` -> final-answer DOM replacement
- exact reconstruction of the final SSE answer after that replacement
- preservation of Markdown markers such as `**Optionshandel**`
- v0.2.8 extension source/version checks for managed-tab cleanup configuration
- delayed 3-snapshot SSE prefix commitment with a 512-character mutable tail
- simulated partial external-link DOM rewrite (`...gith`) followed by continued output and exact final SSE reconstruction
- SSE heartbeat delivery during a browser event pause

## Static checks

Passed:

```text
python -m compileall -q bridge
node --check extension/background.js
node --check extension/content.js
node --check extension/popup.js
node --check extension/options.js
python -m json.tool extension/manifest.json
```

## v0.2.3 reasoning/Markdown fixes

The regression scenario supplied during live testing was reproduced at the bridge protocol level:

```text
DOM snapshot 1: Denkt nach ...
DOM snapshot 2: Wenn Sie Aktien kaufen, ...
DOM snapshot 3: Wenn Sie Aktien kaufen, ... Beim **Optionshandel** ...
final:          Wenn Sie Aktien kaufen, ... **Recht auf ... Aktienhandel**.
```

The concatenated OpenAI SSE `delta.content` output is now exactly the final answer. It contains no `Denkt nach ...` prefix and does not lose `Wenn Sie` from the beginning.

The Firefox content script additionally avoids emitting the whole ChatGPT assistant wrapper before the final markdown block exists, and converts the final rendered DOM back to Markdown so common formatting is retained.

## v0.2.4 browser routing / auto-follow changes

The Firefox background script now maintains a `session_id -> tab_id` map so different Open WebUI conversations do not reuse one active ChatGPT tab. Utility/title requests use fresh tabs and cannot replace the persistent main-session `/c/...` mapping.

The content script also calls `scrollIntoView()` plus the nearest vertical scroll container while an answer is active. This is intentionally repeated during generation so ChatGPT cannot virtualize the growing assistant response merely because it moved below the current viewport. The final quiet-window check is wider for citation/link-rendering pauses.

These browser-DOM behaviors are syntax/static checked in the build environment; final graphical verification still requires the logged-in Firefox session.

## Environment limitation

The build container does not contain the user's logged-in graphical Firefox/ChatGPT session. The server/protocol/auth paths and JavaScript syntax are tested here; the final live DOM interaction is performed in the user's Firefox session.

## v0.2.6 fresh composer hydration test

A headless Chromium smoke test was run during the build to emulate the failure seen on a fresh ChatGPT tab:

1. an SSR `#prompt-textarea.ProseMirror` is visible immediately but has no application input handlers,
2. 700 ms later hydration replaces that composer node with a new live editor,
3. the trailing action starts as `Voice starten` and only switches to `Nachricht senden` after the live editor accepts an input event,
4. only a successful send creates a `data-message-author-role="user"` DOM node.

The v0.2.6 content script waited through the replacement and produced this verified sequence:

```text
waiting_for_hydrated_composer
typing
prompt_committed
waiting_send_button
clicking_send
verifying_send
sent (user_message_dom)
generating
completed
```

The created user message contained the exact test prompt. This specifically exercises the SSR-to-ProseMirror hydration race that the simple mock page could not reproduce.


## v0.2.7 managed-tab lifecycle test

A Node VM test loaded the real `extension/background.js` with mocked Firefox `tabs`, `sessions`, storage and runtime APIs. It verified:

- a completed utility/title tab is removed automatically;
- an unmanaged/manual ChatGPT tab is left open;
- idle/excess managed session tabs are removed;
- a tab that still owns a running browser job is protected even during forced cleanup;
- managed-tab metadata is written through Firefox session tab values.

The behavior test completed with `tab cleanup behavior OK`. The full Python bridge/Open-WebUI/packaging suite now contains 17 green tests.

## v0.2.8 long-pause / external-link browser regression

A headless Chromium run loaded the real `extension/content.js` into a simulated ChatGPT-like DOM. The test intentionally:

1. starts a normal assistant generation with a visible stop control;
2. renders a partial tail ending in `gith`;
3. removes the stop control for **6 seconds** without completing the response (simulating browsing/source-card work);
4. resumes generation and replaces the partial text with a real `https://github.com/...` link plus a final paragraph;
5. returns the composer to its idle voice action and exposes a final turn-action button.

The old v0.2.7 quiet-window logic would have completed during step 3. v0.2.8 did not emit `completed` during that pause. It entered `verifying_final_answer` only after the actual final DOM arrived and completed at about 18.9 seconds with the full link and closing paragraph present.

Verified status tail:

```text
generating
verifying_final_answer
completed
```

