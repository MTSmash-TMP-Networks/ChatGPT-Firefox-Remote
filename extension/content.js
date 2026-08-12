"use strict";

(() => {
  const CONTENT_VERSION = "0.2.8";
  if (globalThis.__chatgptRemoteControlContentVersion === CONTENT_VERSION) return;
  globalThis.__chatgptRemoteControlContentVersion = CONTENT_VERSION;

  let active = null;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function visibleText(element) {
    if (!element) return "";
    return (element.innerText || element.textContent || "").replace(/\u00a0/g, " ").trim();
  }

  function isVisible(element) {
    if (!element) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function queryFirst(selectors, root = document) {
    for (const selector of selectors) {
      const found = root.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  function allAssistantNodes() {
    return Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
  }

  function allUserNodes() {
    return Array.from(document.querySelectorAll('[data-message-author-role="user"]'));
  }

  function normalizedVisibleText(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractUserText(node) {
    if (!node) return "";
    const likelyBody = queryFirst([
      '.whitespace-pre-wrap',
      '.markdown',
      '[class*="prose"]',
      '[class*="message"]'
    ], node);
    return normalizedVisibleText(visibleText(likelyBody || node));
  }

  function isChatGPTPage() {
    const host = String(location.hostname || "").toLowerCase();
    return host === "chatgpt.com" || host === "www.chatgpt.com" || host === "chat.openai.com";
  }

  function looksLikeReasoningContainer(element, assistantNode) {
    let current = element;
    while (current && current !== assistantNode) {
      const attrs = [
        current.id,
        typeof current.className === "string" ? current.className : "",
        current.getAttribute?.("data-testid"),
        current.getAttribute?.("data-state"),
        current.getAttribute?.("aria-label")
      ].filter(Boolean).join(" ").toLowerCase();
      if (/reasoning|thinking|thought|chain[-_ ]?of[-_ ]?thought|analysis/.test(attrs)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function finalAnswerRoot(node) {
    if (!node) return null;
    const candidates = Array.from(node.querySelectorAll([
      '.markdown',
      '[class~="markdown"]',
      '[class*="markdown"]',
      '.prose'
    ].join(','))).filter(element => isVisible(element) && !looksLikeReasoningContainer(element, node));

    if (candidates.length) {
      // Reasoning UIs may insert an earlier renderable block before the actual
      // final answer. The visible final response is normally the last markdown
      // block in the assistant message.
      return candidates[candidates.length - 1];
    }

    // On chatgpt.com, never fall back to the whole assistant wrapper. During
    // reasoning that wrapper temporarily contains UI text such as "Denkt nach"
    // / "Thinking". Streaming that text would corrupt an OpenAI SSE response
    // once ChatGPT replaces it with the final answer.
    if (isChatGPTPage()) return null;
    return node;
  }

  function normalizeMarkdown(markdown) {
    return String(markdown || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function markdownCodeFence(text, language = "") {
    const body = String(text || "").replace(/\n$/, "");
    const longestTicks = Math.max(0, ...Array.from(body.matchAll(/`+/g), match => match[0].length));
    const fence = "`".repeat(Math.max(3, longestTicks + 1));
    return `${fence}${language}\n${body}\n${fence}`;
  }

  function inlineCode(text) {
    const body = String(text || "");
    const longestTicks = Math.max(0, ...Array.from(body.matchAll(/`+/g), match => match[0].length));
    const fence = "`".repeat(Math.max(1, longestTicks + 1));
    const pad = /^\s|\s$/.test(body) ? " " : "";
    return `${fence}${pad}${body}${pad}${fence}`;
  }

  function languageFromCode(element) {
    const classes = String(element?.className || "").split(/\s+/);
    const languageClass = classes.find(value => /^language-/.test(value));
    return languageClass ? languageClass.slice("language-".length) : "";
  }

  function tableToMarkdown(table) {
    const rows = Array.from(table.querySelectorAll("tr"));
    if (!rows.length) return "";
    const matrix = rows.map(row => Array.from(row.querySelectorAll("th,td")).map(cell => {
      return domToMarkdown(cell, { inline: true }).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
    }));
    const width = Math.max(...matrix.map(row => row.length));
    if (!width) return "";
    const normalized = matrix.map(row => Array.from({ length: width }, (_, index) => row[index] || ""));
    const header = normalized[0];
    const separator = Array(width).fill("---");
    return [header, separator, ...normalized.slice(1)]
      .map(row => `| ${row.join(" | ")} |`)
      .join("\n");
  }

  function domToMarkdown(node, options = {}) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return "";

    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node;
      const tag = element.tagName.toLowerCase();
      if (["script", "style", "noscript", "svg", "button", "textarea", "input"].includes(tag)) return "";
      if (element.getAttribute("aria-hidden") === "true") return "";

      if (tag === "br") return "\n";
      if (tag === "hr") return "\n\n---\n\n";
      if (tag === "pre") {
        const code = element.querySelector("code") || element;
        return `\n\n${markdownCodeFence(code.textContent || "", languageFromCode(code))}\n\n`;
      }
      if (tag === "code") return inlineCode(element.textContent || "");

      const children = () => Array.from(element.childNodes).map(child => domToMarkdown(child, options)).join("");
      if (tag === "strong" || tag === "b") return `**${children()}**`;
      if (tag === "em" || tag === "i") return `*${children()}*`;
      if (tag === "del" || tag === "s" || tag === "strike") return `~~${children()}~~`;
      if (tag === "a") {
        const label = children().trim() || element.getAttribute("href") || "";
        const href = element.getAttribute("href") || "";
        return href ? `[${label}](${href})` : label;
      }
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        return `\n\n${"#".repeat(level)} ${children().trim()}\n\n`;
      }
      if (tag === "blockquote") {
        const body = normalizeMarkdown(children());
        return `\n\n${body.split("\n").map(line => `> ${line}`).join("\n")}\n\n`;
      }
      if (tag === "table") return `\n\n${tableToMarkdown(element)}\n\n`;
      if (tag === "ul" || tag === "ol") {
        const ordered = tag === "ol";
        const start = Number(element.getAttribute("start") || 1);
        const items = Array.from(element.children).filter(child => child.tagName?.toLowerCase() === "li");
        return `\n${items.map((item, index) => {
          const prefix = ordered ? `${start + index}. ` : "- ";
          const body = normalizeMarkdown(Array.from(item.childNodes).map(child => domToMarkdown(child, options)).join(""));
          return body.split("\n").map((line, lineIndex) => `${lineIndex ? "  " : prefix}${line}`).join("\n");
        }).join("\n")}\n`;
      }
      if (tag === "p") return `${children().trim()}\n\n`;
      if (tag === "li") return children();
      return children();
    }

    return Array.from(node.childNodes).map(child => domToMarkdown(child, options)).join("");
  }

  function extractAssistantText(node) {
    const root = finalAnswerRoot(node);
    if (!root) return "";
    return normalizeMarkdown(domToMarkdown(root));
  }

  function findComposer() {
    const direct = queryFirst([
      '[data-composer-surface="true"] #prompt-textarea[contenteditable="true"]',
      '#prompt-textarea[contenteditable="true"]',
      '#prompt-textarea',
      'textarea[name="prompt-textarea"]:not([style*="display: none"])',
      'textarea[data-id="root"]',
      'textarea[placeholder]',
      '[contenteditable="true"][data-lexical-editor="true"]',
      'main [contenteditable="true"]',
      'form [contenteditable="true"]'
    ]);
    if (direct && isVisible(direct)) return direct;
    const candidates = Array.from(document.querySelectorAll('textarea, [contenteditable]:not([contenteditable="false"])'));
    return candidates.find(isVisible) || null;
  }

  function composerDescriptor(element) {
    if (!element) return null;
    return {
      tag: element.tagName,
      id: element.id || null,
      contenteditable: element.getAttribute("contenteditable"),
      role: element.getAttribute("role"),
      className: typeof element.className === "string" ? element.className.slice(0, 180) : null
    };
  }

  function dispatchInput(element, value) {
    try {
      element.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        cancelable: false,
        inputType: "insertText",
        data: value
      }));
    } catch (_) {
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setNativeValue(element, value) {
    const proto = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) descriptor.set.call(element, value);
    else element.value = value;
    dispatchInput(element, value);
  }

  function replaceProseMirrorDom(element, value) {
    const fragment = document.createDocumentFragment();
    const lines = String(value).split("\n");
    for (const line of lines) {
      const paragraph = document.createElement("p");
      if (line) paragraph.textContent = line;
      else paragraph.appendChild(document.createElement("br"));
      fragment.appendChild(paragraph);
    }
    element.replaceChildren(fragment);
    dispatchInput(element, value);
  }

  function setContentEditableValue(element, value) {
    element.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);

    // ProseMirror reacts most reliably when the browser performs the edit and
    // produces the corresponding input event. Fresh ChatGPT tabs can still be
    // hydrating, so retain a DOM-shaped fallback instead of inserting a naked
    // text node that ProseMirror may immediately discard.
    let inserted = false;
    try {
      document.execCommand("delete", false, null);
      inserted = document.execCommand("insertText", false, String(value));
    } catch (_) {}

    if (!inserted || !normalizedVisibleText(visibleText(element))) {
      replaceProseMirrorDom(element, value);
    } else {
      dispatchInput(element, value);
    }
  }

  function syncHiddenFallbackTextarea(element, value) {
    const surface = element.closest('[data-composer-surface="true"]') || element.parentElement;
    const textarea = surface?.querySelector('textarea[name="prompt-textarea"]');
    if (textarea && textarea !== element) {
      try { setNativeValue(textarea, value); } catch (_) {}
    }
  }

  function setPrompt(element, value) {
    if (!element || !element.isConnected) return false;
    element.focus({ preventScroll: true });
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      setNativeValue(element, value);
    } else {
      setContentEditableValue(element, value);
      syncHiddenFallbackTextarea(element, value);
    }
    return true;
  }

  function buttonEnabled(button) {
    return Boolean(button) && isVisible(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true";
  }

  function looksLikeVoiceButton(button) {
    const label = String(button.getAttribute("aria-label") || "").toLowerCase();
    const href = String(button.querySelector("use")?.getAttribute("href") || "").toLowerCase();
    return /voice|diktat|dictat|microphone|mikrofon|speech/.test(`${label} ${href}`);
  }

  function findSendButton() {
    const selectors = [
      'button[data-testid="send-button"]',
      'button[data-testid*="send"]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Senden" i]',
      'button[aria-label*="senden" i]',
      'form button[type="submit"]'
    ];
    for (const selector of selectors) {
      const buttons = Array.from(document.querySelectorAll(selector));
      const found = buttons.find(button => buttonEnabled(button) && !looksLikeVoiceButton(button));
      if (found) return found;
    }

    // Current ChatGPT composer (2026) uses a single trailing action slot that
    // changes from voice to send after text is inserted. The button class stays
    // stable while the icon/label changes, so use it as a guarded fallback.
    const surface = document.querySelector('[data-composer-surface="true"]');
    if (surface) {
      const trailingButtons = Array.from(surface.querySelectorAll(
        '[data-composer-transition-slot="trailing"] button, button.composer-submit-button-color'
      ));
      const found = trailingButtons.find(button => buttonEnabled(button) && !looksLikeVoiceButton(button));
      if (found) return found;
    }
    return null;
  }

  function generationControlDescriptor(button) {
    if (!button) return "";
    return [
      button.getAttribute("aria-label"),
      button.getAttribute("data-testid"),
      button.id,
      button.querySelector("use")?.getAttribute("href"),
      typeof button.className === "string" ? button.className : ""
    ].filter(Boolean).join(" ").toLowerCase();
  }

  function findStopButton() {
    const selectors = [
      'button[data-testid="stop-button"]',
      'button[data-testid*="stop"]',
      'button[aria-label*="Stop" i]',
      'button[aria-label*="Stopp" i]',
      'button[aria-label*="anhalten" i]',
      'button[aria-label*="abbrechen" i]',
      'button[aria-label*="beenden" i]',
      'button[aria-label*="cancel" i]',
      '#mock-stop'
    ];
    for (const selector of selectors) {
      const found = Array.from(document.querySelectorAll(selector)).find(button => buttonEnabled(button));
      if (found) return found;
    }

    // ChatGPT occasionally changes the stop button test-id/label while browsing
    // or using tools. Inspect the current composer action slot as a guarded
    // fallback instead of concluding that generation ended merely because one
    // selector disappeared for a moment.
    const surface = document.querySelector('[data-composer-surface="true"]');
    if (surface) {
      const actions = Array.from(surface.querySelectorAll(
        '[data-composer-transition-slot="trailing"] button, button.composer-submit-button-color'
      ));
      const found = actions.find(button => {
        if (!buttonEnabled(button) || looksLikeVoiceButton(button)) return false;
        const descriptor = generationControlDescriptor(button);
        return /stop|stopp|cancel|abbrechen|anhalten|beenden|square|generation/.test(descriptor);
      });
      if (found) return found;
    }
    return null;
  }

  function findIdleComposerAction() {
    const composer = findComposer();
    if (!composer || composerValue(composer)) return null;
    const surface = composer.closest('[data-composer-surface="true"]') || document.querySelector('[data-composer-surface="true"]');
    if (!surface) return null;
    return Array.from(surface.querySelectorAll(
      '[data-composer-transition-slot="trailing"] button, button.composer-submit-button-color'
    )).find(button => buttonEnabled(button) && looksLikeVoiceButton(button)) || null;
  }

  function assistantHasExternalLinks(node) {
    if (!node) return false;
    return Array.from(node.querySelectorAll('a[href]')).some(link => {
      const href = String(link.getAttribute('href') || '');
      return /^https?:\/\//i.test(href);
    });
  }

  function assistantLooksFinalized(node) {
    if (!node) return false;
    const buttons = Array.from(node.querySelectorAll('button'));
    return buttons.some(button => {
      if (!isVisible(button) || button.closest('pre')) return false;
      const descriptor = [
        button.getAttribute('aria-label'),
        button.getAttribute('data-testid'),
        button.querySelector('use')?.getAttribute('href')
      ].filter(Boolean).join(' ').toLowerCase();
      return /copy-turn|turn-action|regenerate|neu generieren|try again|good response|bad response|read aloud|vorlesen|antwort kopieren|copy message/.test(descriptor);
    });
  }

  async function waitForStableComposer(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let candidate = null;
    let stableSince = 0;
    while (Date.now() < deadline) {
      const composer = findComposer();
      if (composer && composer.isConnected) {
        if (composer === candidate) {
          // A fresh chatgpt.com document exposes SSR composer markup before the
          // ProseMirror/React handlers are attached. Requiring a short stable
          // window avoids typing into a node that hydration is about to replace.
          if (Date.now() - stableSince >= 900) return composer;
        } else {
          candidate = composer;
          stableSince = Date.now();
        }
      } else {
        candidate = null;
        stableSince = 0;
      }
      await sleep(100);
    }
    throw new Error("Could not find a stable ChatGPT composer. The page may still be hydrating or the DOM changed.");
  }

  async function waitForSendButton(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const button = findSendButton();
      if (button) return button;
      await sleep(100);
    }
    return null;
  }

  function composerValue(composer) {
    if (!composer) return "";
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      return normalizedVisibleText(composer.value || "");
    }
    return normalizedVisibleText(visibleText(composer));
  }

  function messageLooksLikePrompt(messageText, prompt) {
    const message = normalizedVisibleText(messageText);
    const expected = normalizedVisibleText(prompt);
    if (!message || !expected) return false;
    if (message === expected) return true;
    // ChatGPT can normalize whitespace or wrap very long first-turn instruction
    // prompts. Matching a sizeable suffix is enough to confirm the intended
    // message reached the conversation while avoiding false positives.
    const suffix = expected.slice(-Math.min(expected.length, 180));
    return suffix.length >= 24 && message.endsWith(suffix);
  }

  function sendButtonDescriptor(button) {
    if (!button) return null;
    return {
      tag: button.tagName,
      id: button.id || null,
      testid: button.getAttribute('data-testid'),
      ariaLabel: button.getAttribute('aria-label'),
      type: button.getAttribute('type'),
      disabled: Boolean(button.disabled),
      className: typeof button.className === 'string' ? button.className.slice(0, 180) : null,
      iconHref: button.querySelector('use')?.getAttribute('href') || null
    };
  }

  async function waitForSubmissionConfirmation({ prompt, baselineUserCount, baselineUrl, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const users = allUserNodes();
      if (users.length > baselineUserCount) {
        const lastText = extractUserText(users[users.length - 1]);
        if (!lastText || messageLooksLikePrompt(lastText, prompt)) {
          return { ok: true, reason: 'user_message_dom', userCount: users.length, userText: lastText };
        }
      }

      const currentComposer = findComposer();
      const cleared = currentComposer ? !composerValue(currentComposer) : true;
      const urlChanged = location.href !== baselineUrl;
      const generating = Boolean(findStopButton());
      if (cleared && (urlChanged || generating || users.length > baselineUserCount)) {
        return { ok: true, reason: generating ? 'composer_cleared_generating' : (urlChanged ? 'composer_cleared_url_changed' : 'composer_cleared') };
      }
      await sleep(120);
    }
    return { ok: false, reason: 'timeout' };
  }

  function dispatchEnter(composer) {
    if (!composer || !composer.isConnected) return;
    composer.focus({ preventScroll: true });
    const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    composer.dispatchEvent(new KeyboardEvent('keydown', init));
    composer.dispatchEvent(new KeyboardEvent('keypress', init));
    composer.dispatchEvent(new KeyboardEvent('keyup', init));
  }

  function robustButtonClick(button) {
    if (!button || !button.isConnected) return false;
    try { button.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (_) {}
    try { button.focus({ preventScroll: true }); } catch (_) {}
    try {
      HTMLButtonElement.prototype.click.call(button);
      return true;
    } catch (_) {
      try {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  async function ensurePromptReady(job, prompt, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    let attempts = 0;
    let lastComposer = null;
    while (Date.now() < deadline) {
      const composer = await waitForStableComposer(Math.min(3500, Math.max(1000, deadline - Date.now())));
      lastComposer = composer;
      attempts += 1;
      await emit(job.id, 'status', { status: attempts === 1 ? 'typing' : 'retyping_after_hydration' });
      setPrompt(composer, prompt);
      await sleep(320);

      const current = findComposer();
      if (!current || !current.isConnected) {
        await emit(job.id, 'status', { status: 'composer_replaced_during_hydration' });
        continue;
      }
      const text = composerValue(current);
      if (!messageLooksLikePrompt(text, prompt)) {
        await emit(job.id, 'status', { status: 'composer_did_not_accept_prompt' });
        await sleep(250);
        continue;
      }

      // Do not immediately require the send button; ChatGPT transitions the
      // trailing Voice action to Send asynchronously after ProseMirror state
      // catches up. A form is also an acceptable submission path.
      const button = await waitForSendButton(1800);
      const form = current.closest('form');
      if (button || form) {
        return { composer: current, button, attempts };
      }
      await emit(job.id, 'status', { status: 'prompt_visible_waiting_for_app_state' });
      await sleep(350);
    }
    throw new Error(`Prompt could not be committed to the hydrated composer. Diagnostics: ${JSON.stringify({
      url: location.href,
      composer: composerDescriptor(findComposer() || lastComposer),
      composerText: composerValue(findComposer() || lastComposer).slice(0, 240),
      sendButton: sendButtonDescriptor(findSendButton()),
      attempts
    })}`);
  }

  async function submitPromptWithConfirmation(job, initialComposer, prompt, baselineUserCount) {
    const baselineUrl = location.href;
    const attempts = [];

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      let composer = findComposer();
      if (!composer || !composer.isConnected || !messageLooksLikePrompt(composerValue(composer), prompt)) {
        const ready = await ensurePromptReady(job, prompt, 7000);
        composer = ready.composer;
      }

      await emit(job.id, 'status', { status: attempt === 1 ? 'waiting_send_button' : `retrying_send_${attempt}` });
      let sendButton = await waitForSendButton(attempt === 1 ? 5000 : 2500);
      // React can replace the trailing action button while we are waiting. Always
      // re-resolve it immediately before clicking instead of retaining a stale node.
      sendButton = findSendButton() || sendButton;

      if (sendButton && sendButton.isConnected) {
        attempts.push({ attempt, method: 'click', button: sendButtonDescriptor(sendButton) });
        await emit(job.id, 'status', { status: 'clicking_send' });
        robustButtonClick(sendButton);
      } else {
        const form = composer.closest('form');
        if (form && typeof form.requestSubmit === 'function') {
          attempts.push({ attempt, method: 'requestSubmit', button: null });
          await emit(job.id, 'status', { status: 'submitting_form' });
          try { form.requestSubmit(); } catch (_) {}
        } else {
          attempts.push({ attempt, method: 'enter', button: null });
          await emit(job.id, 'status', { status: 'pressing_enter' });
          dispatchEnter(composer);
        }
      }

      await emit(job.id, 'status', { status: 'verifying_send' });
      let confirmed = await waitForSubmissionConfirmation({
        prompt,
        baselineUserCount,
        baselineUrl,
        timeoutMs: 5000
      });
      if (confirmed.ok) return { ...confirmed, attempts };

      // If the editor was replaced or cleared by a late hydration pass without a
      // real user message being created, put the prompt into the current live
      // editor before trying an alternate submission method.
      composer = findComposer();
      if (!composer || !messageLooksLikePrompt(composerValue(composer), prompt)) {
        const ready = await ensurePromptReady(job, prompt, 7000);
        composer = ready.composer;
      }

      const form = composer.closest('form');
      sendButton = findSendButton();
      if (form && typeof form.requestSubmit === 'function') {
        attempts.push({ attempt, method: 'requestSubmit_after_click', button: sendButtonDescriptor(sendButton) });
        await emit(job.id, 'status', { status: 'fallback_form_submit' });
        try { form.requestSubmit(sendButton || undefined); } catch (_) { try { form.requestSubmit(); } catch (_) {} }
        confirmed = await waitForSubmissionConfirmation({ prompt, baselineUserCount, baselineUrl, timeoutMs: 3000 });
        if (confirmed.ok) return { ...confirmed, attempts };
      }

      // Dispatch a cancellable submit event for SPA forms that listen at the
      // form level but do not expose a stable submit button. We intentionally do
      // not call form.submit(), which could navigate away from ChatGPT.
      if (form) {
        attempts.push({ attempt, method: 'submit_event', button: sendButtonDescriptor(sendButton) });
        await emit(job.id, 'status', { status: 'fallback_submit_event' });
        try {
          form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: sendButton || undefined }));
        } catch (_) {
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
        confirmed = await waitForSubmissionConfirmation({ prompt, baselineUserCount, baselineUrl, timeoutMs: 2500 });
        if (confirmed.ok) return { ...confirmed, attempts };
      }

      attempts.push({ attempt, method: 'enter_after_click', button: sendButtonDescriptor(sendButton) });
      await emit(job.id, 'status', { status: 'fallback_enter' });
      dispatchEnter(composer);
      confirmed = await waitForSubmissionConfirmation({ prompt, baselineUserCount, baselineUrl, timeoutMs: 2500 });
      if (confirmed.ok) return { ...confirmed, attempts };

      await sleep(400);
    }

    const latestComposer = findComposer() || initialComposer;
    const users = allUserNodes();
    throw new Error(`Prompt is visible but sending could not be confirmed. Diagnostics: ${JSON.stringify({
      url: location.href,
      composer: composerDescriptor(latestComposer),
      composerConnected: Boolean(latestComposer?.isConnected),
      composerText: composerValue(latestComposer).slice(0, 240),
      sendButton: sendButtonDescriptor(findSendButton()),
      userCount: users.length,
      baselineUserCount,
      attempts
    })}`);
  }

  function emit(jobId, event, extra = {}) {
    return browser.runtime.sendMessage({ type: "content_job_event", job_id: jobId, event, ...extra }).catch(() => {});
  }

  function candidateAssistant(baselineCount, baselineLastText) {
    const nodes = allAssistantNodes();
    if (nodes.length > baselineCount) {
      return nodes[nodes.length - 1];
    }
    if (nodes.length) {
      const last = nodes[nodes.length - 1];
      const text = extractAssistantText(last);
      if (text && text !== baselineLastText) return last;
    }
    return null;
  }

  function scrollableAncestor(element) {
    let current = element?.parentElement || null;
    while (current && current !== document.body && current !== document.documentElement) {
      const style = getComputedStyle(current);
      const overflowY = String(style.overflowY || '').toLowerCase();
      if (/(auto|scroll|overlay)/.test(overflowY) && current.scrollHeight > current.clientHeight + 8) {
        return current;
      }
      current = current.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function autoFollowLatest(node = null) {
    // ChatGPT can virtualize/offload response DOM when the user is not following
    // the bottom of a long answer. Keeping the active assistant message in view
    // prevents the scraper from losing the streaming node, especially while link
    // previews, citations, tables, or long code blocks expand the response.
    const assistants = allAssistantNodes();
    const assistant = node || (assistants.length ? assistants[assistants.length - 1] : null);
    const answerRoot = finalAnswerRoot(assistant);
    const target = answerRoot?.lastElementChild || answerRoot || assistant || findComposer();
    if (!target) return;

    try {
      target.scrollIntoView({ behavior: 'auto', block: 'end', inline: 'nearest' });
    } catch (_) {}

    try {
      const scroller = scrollableAncestor(target);
      if (scroller && scroller !== document.body && scroller !== document.documentElement) {
        scroller.scrollTop = scroller.scrollHeight;
      } else {
        const root = document.scrollingElement || document.documentElement;
        root.scrollTop = root.scrollHeight;
      }
    } catch (_) {}
  }

  async function settleFinalAnswer(job, baselineCount, baselineLastText, expectedText, settleMs) {
    const deadline = Date.now() + settleMs;
    let lastText = expectedText;
    let lastNode = null;
    let lastFollowAt = 0;

    while (Date.now() < deadline) {
      if (job.canceled) return { stable: false, canceled: true, content: lastText };

      const node = candidateAssistant(baselineCount, baselineLastText);
      lastNode = node || lastNode;
      const now = Date.now();
      if (now - lastFollowAt >= 220) {
        autoFollowLatest(lastNode);
        lastFollowAt = now;
      }

      const text = lastNode ? extractAssistantText(lastNode) : "";
      if (text && text !== lastText) {
        return { stable: false, content: text, reason: "answer_changed_during_settle" };
      }
      if (findStopButton()) {
        return { stable: false, content: lastText, reason: "generation_control_returned" };
      }
      await sleep(180);
    }

    // Reacquire once more after the settle window. ChatGPT can replace the
    // entire assistant subtree when a citation/link card finishes rendering.
    const finalNode = candidateAssistant(baselineCount, baselineLastText) || lastNode;
    autoFollowLatest(finalNode);
    await sleep(120);
    const finalText = finalNode ? extractAssistantText(finalNode) : lastText;
    if (finalText && finalText !== lastText) {
      return { stable: false, content: finalText, reason: "answer_changed_after_settle" };
    }
    return { stable: true, content: finalText || lastText, node: finalNode };
  }

  async function observeAnswer(job, baselineCount, baselineLastText) {
    const deadline = Date.now() + job.timeoutMs;
    let lastText = "";
    let lastChangeAt = Date.now();
    let lastFollowAt = 0;
    let lastGenerationSignalAt = 0;
    let sawAnswer = false;
    let sawGenerating = false;

    while (Date.now() < deadline) {
      if (job.canceled) {
        const stop = findStopButton();
        if (stop) stop.click();
        await emit(job.id, "canceled");
        return;
      }

      const node = candidateAssistant(baselineCount, baselineLastText);
      const now = Date.now();
      if (now - lastFollowAt >= 220) {
        autoFollowLatest(node);
        lastFollowAt = now;
      }
      if (node) {
        const text = extractAssistantText(node);
        if (text && text !== lastText) {
          lastText = text;
          lastChangeAt = now;
          sawAnswer = true;
          autoFollowLatest(node);
          await emit(job.id, "snapshot", { content: text });
        }
      }

      const stop = findStopButton();
      if (stop) {
        sawGenerating = true;
        lastGenerationSignalAt = now;
      }

      const stableFor = now - lastChangeAt;
      const hasLinks = assistantHasExternalLinks(node);
      const finalizedUi = assistantLooksFinalized(node);
      const idleComposer = Boolean(findIdleComposerAction());

      // Never decide completion from a short quiet period alone. During web
      // browsing, source-card expansion, link previews and tool calls ChatGPT can
      // pause visible text for several seconds and can even temporarily replace
      // the normal stop control. A finished response normally has returned the
      // empty composer to its idle/voice action and/or exposes turn actions such
      // as Copy/Regenerate. Keep a much longer fallback only for DOM variants
      // where those final UI affordances are not detectable.
      const strongFinalUi = !stop && (idleComposer || finalizedUi);
      const uiQuietMs = hasLinks ? 7000 : 5000;
      const fallbackQuietMs = hasLinks ? 22000 : 16000;
      const generationSignalGoneFor = lastGenerationSignalAt ? now - lastGenerationSignalAt : stableFor;
      const readyByUi = sawAnswer && strongFinalUi && stableFor >= uiQuietMs;
      const readyByFallback = sawAnswer && !stop && stableFor >= fallbackQuietMs && generationSignalGoneFor >= fallbackQuietMs;

      if (readyByUi || readyByFallback) {
        await emit(job.id, "status", {
          status: "verifying_final_answer",
          stable_ms: stableFor,
          has_external_links: hasLinks,
          final_ui: finalizedUi,
          idle_composer: idleComposer
        });

        const settled = await settleFinalAnswer(
          job,
          baselineCount,
          baselineLastText,
          lastText,
          hasLinks ? 3200 : 2200
        );
        if (settled.canceled) {
          await emit(job.id, "canceled");
          return;
        }
        if (!settled.stable) {
          if (settled.content && settled.content !== lastText) {
            lastText = settled.content;
            lastChangeAt = Date.now();
            sawAnswer = true;
            await emit(job.id, "snapshot", { content: lastText });
          }
          await emit(job.id, "status", { status: "generation_resumed_after_final_check", reason: settled.reason || "dom_changed" });
          continue;
        }

        const finalText = settled.content || lastText;
        if (finalText && finalText !== lastText) {
          lastText = finalText;
          await emit(job.id, "snapshot", { content: finalText });
        }
        await emit(job.id, "completed", { content: lastText, url: location.href });
        return;
      }
      await sleep(150);
    }
    throw new Error(`Timed out after ${Math.round(job.timeoutMs / 1000)}s while waiting for the assistant response.`);
  }

  async function runChat(command) {
    if (active) throw new Error(`Another browser job is already running: ${active.id}`);
    const job = {
      id: command.job_id,
      canceled: false,
      timeoutMs: Math.max(5000, Number(command.timeout_ms) || 300000)
    };
    active = job;
    try {
      await emit(job.id, "status", { status: "waiting_for_hydrated_composer" });
      const before = allAssistantNodes();
      const baselineCount = before.length;
      const baselineLastText = baselineCount ? extractAssistantText(before[baselineCount - 1]) : "";
      const baselineUserCount = allUserNodes().length;

      const prompt = String(command.prompt || "");
      const ready = await ensurePromptReady(job, prompt, Math.min(job.timeoutMs, 15000));
      const composer = ready.composer;
      await emit(job.id, "status", { status: "prompt_committed" });

      const confirmation = await submitPromptWithConfirmation(job, composer, prompt, baselineUserCount);
      await emit(job.id, "status", { status: "sent", confirmation: confirmation.reason });
      await sleep(150);
      autoFollowLatest();
      await emit(job.id, "status", { status: "generating" });
      await observeAnswer(job, baselineCount, baselineLastText);
    } catch (err) {
      if (!job.canceled) {
        await emit(job.id, "error", { error: String(err && err.message ? err.message : err) });
      }
    } finally {
      active = null;
    }
  }

  browser.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== "object") return undefined;
    if (message.type === "remote_control_ping") {
      const composer = findComposer();
      return Promise.resolve({
        ok: true,
        version: CONTENT_VERSION,
        url: location.href,
        readyState: document.readyState,
        composerFound: Boolean(composer),
        composer: composerDescriptor(composer),
        sendButtonFound: Boolean(findSendButton()),
        sendButton: sendButtonDescriptor(findSendButton()),
        userCount: allUserNodes().length,
        assistantCount: allAssistantNodes().length
      });
    }
    if (message.type !== "command") return undefined;
    if (message.action === "cancel") {
      if (active && active.id === message.job_id) {
        active.canceled = true;
        const stop = findStopButton();
        if (stop) stop.click();
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: false, error: "job not active in this tab" });
    }
    if (message.action === "chat") {
      if (active && active.id === message.job_id) return Promise.resolve({ ok: true, resumed: true });
      if (active) return Promise.resolve({ ok: false, error: `busy with ${active.id}` });
      runChat(message);
      return Promise.resolve({ ok: true });
    }
    return undefined;
  });
})();
