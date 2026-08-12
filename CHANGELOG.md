# Changelog

## 0.2.8 - 2026-08-12

- Replace the short 2.2-3.2 second response-completion heuristic with a conservative final-answer state check.
- Detect more stop/cancel/generation controls, including localized composer actions.
- Require the composer/final-turn UI to return to an idle state before normal completion.
- Use longer completion quiet windows for responses containing external links/citations.
- Add a second final-settle DOM pass before emitting `completed` / OpenAI `[DONE]`; if the DOM changes, resume observation instead.
- Delay OpenAI SSE output until 3 snapshots agree on a stable prefix and keep a 512-character mutable tail by default.
- Add `BRIDGE_STREAM_SAFETY_TAIL` and `BRIDGE_STREAM_STABLE_SNAPSHOTS` tuning variables.
- Add SSE keepalive comments during long browser/tool/source pauses (`BRIDGE_SSE_HEARTBEAT_SECONDS`, default 8 seconds).
- Add regression coverage for a `...gith` partial-link DOM rewrite followed by continued output and a complete final answer.
- Add a headless Chromium DOM regression where the stop control disappears for six seconds during a simulated external-source pause; the job correctly waits and completes only after the final text arrives.

## 0.2.7 - 2026-08-12

- Add automatic lifecycle management for ChatGPT tabs created by the extension.
- Close title/tag/follow-up and other ephemeral tabs shortly after their browser job finishes.
- Close inactive managed Open WebUI session tabs after a configurable idle timeout.
- Enforce a configurable maximum number of managed session tabs, closing the oldest inactive tabs first.
- Never auto-close a tab while a browser job is running and never auto-close manually opened ChatGPT tabs.
- Mark extension-owned tabs with Firefox `sessions.setTabValue()` so ownership can survive add-on/browser restore cycles.
- Preserve bridge conversation URL mappings when a session tab is closed so later requests can reopen the same ChatGPT thread.
- Add cleanup controls/settings and managed-tab counts to the extension UI.

## 0.2.6 - 2026-08-12

- Fix fresh-chat send failures caused by writing into ChatGPT's SSR composer before ProseMirror/React hydration completed.
- Require a stable composer window before typing and reacquire the live composer before every send attempt.
- Preserve ProseMirror paragraph structure in the DOM fallback and synchronize ChatGPT's hidden fallback textarea.
- Keep the target Firefox tab active during composer hydration and submission.
- Prefer normal Open WebUI chat jobs over title/tag/follow-up helper jobs; utility jobs use a short debounce so a title request cannot steal the first browser dispatch.
- Add browser-stage status logging (`tab_loaded`, `waiting_for_hydrated_composer`, `prompt_committed`, `clicking_send`, `verifying_send`, etc.) to the bridge terminal.
- Add a realistic headless-browser hydration regression test where the initial SSR composer is replaced before the real input handlers are attached.

## 0.2.5 - 2026-08-12

- Do not report `sent` before ChatGPT actually accepted the prompt.
- Confirm submission by observing a new user-message DOM node or a cleared composer plus generation/navigation evidence.
- Retry failed sends with guarded send-button click, `form.requestSubmit()` and Enter fallbacks.
- Reinsert text when a freshly hydrated ProseMirror composer displayed text without switching its internal send state.
- Return explicit send diagnostics instead of silently starting the response scraper after an unconfirmed click.

## 0.2.4 - 2026-08-12

- Each Open WebUI chat/session now gets its own dedicated Firefox ChatGPT tab instead of reusing whichever ChatGPT tab is active.
- Open WebUI utility requests such as title, tag and follow-up generation always use fresh isolated ChatGPT tabs and never overwrite the real chat/session mapping.
- Added conservative inference for common Open WebUI title/tag/follow-up prompts when `X-OpenWebUI-Task` is not configured.
- First-turn browser input no longer serializes the full OpenAI message list as literal `[system]`, `[user]`, `[assistant]` transcript text. Follow-up turns type only the newest user message.
- Added a best-effort fallback session key when `X-OpenWebUI-Chat-Id` is missing, based on the first user message.
- Added active response auto-follow: while ChatGPT is generating, the content script continuously scrolls the newest assistant response into view to prevent virtualized/off-screen DOM from disappearing from the scraper.
- Increased the final-response quiet window so link previews, citations and short browsing pauses do not prematurely terminate SSE output.

## 0.2.3 - 2026-08-12

- Fixed reasoning/status text such as `Denkt nach ...` leaking into OpenAI/Open WebUI SSE output.
- Fixed the first words of the final answer being lost when ChatGPT replaced its temporary reasoning DOM with the final response.
- The content script now waits for the actual final markdown/prose answer block on chatgpt.com instead of falling back to the complete assistant wrapper.
- Added DOM-to-Markdown conversion for common ChatGPT output formatting, including bold, emphasis, links, lists, headings, blockquotes, inline code, fenced code blocks and tables.
- Added stable-prefix SSE buffering with a mutable safety tail so renderer rewrites are not emitted as irreversible OpenAI deltas.
- The exact remaining final Markdown content is flushed before `finish_reason: stop` and `[DONE]`.

## 0.2.2 - 2026-08-12

- Fixed Firefox WebSocket authentication diagnostics when `BRIDGE_TOKEN` is enabled.
- The bridge now accepts the WebSocket handshake before closing invalid tokens with code `1008` and reason `invalid bridge token`, so Firefox can show a useful auth error instead of looping on HTTP 403.
- The extension stops reconnect-spam on authentication failure and clearly asks for the matching token in Settings.
- Token input is trimmed before it is added to the WebSocket query string.
- Updated ChatGPT composer detection for the current `data-composer-surface` + ProseMirror `#prompt-textarea` structure.
- Added a guarded fallback for ChatGPT's trailing action button that changes from voice to send after text is inserted.

## 0.2.0 - 2026-08-11

- Added Open WebUI/OpenAI-compatible model discovery.
- Added robust Chat Completions JSON + SSE protocol support.
- Added `X-OpenWebUI-Chat-Id` conversation routing.
- Added persistent ChatGPT conversation URL mappings.
- Added mapped-thread navigation in the Firefox background extension.
- Prevented full-history duplication on mapped follow-up turns.
- Isolated `X-OpenWebUI-Task` housekeeping requests from the main chat mapping.
- Added Docker/Open WebUI startup helpers and setup documentation.
- Added protocol/session/streaming tests.

## 0.1.0

- Initial local FastAPI -> Firefox WebExtension -> visible ChatGPT prototype.
