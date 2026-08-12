"use strict";

const DEFAULTS = {
  wsUrl: "ws://127.0.0.1:8765/ws/extension",
  token: "",
  focusTab: true,
  chatgptUrl: "https://chatgpt.com/",
  mockUrl: "http://127.0.0.1:8765/mock",
  autoCloseUtilityTabs: true,
  utilityCloseDelaySeconds: 2,
  autoCloseSessionTabs: true,
  sessionIdleMinutes: 20,
  maxManagedSessionTabs: 6
};

let socket = null;
let reconnectTimer = null;
let reconnectDelay = 1000;
let lastError = null;
let lastMessageAt = null;
let connectionState = "disconnected";
const outbox = [];
const jobTabs = new Map();
const sessionTabs = new Map();
const managedTabs = new Map();
let cleanupTimer = null;
const MANAGED_TAB_KEY = "tmpRemoteControlManagedTab";

async function getSettings() {
  const stored = await browser.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

function setState(state, error = null) {
  connectionState = state;
  lastError = error;
  browser.runtime.sendMessage({ type: "bridge_state", state, error }).catch(() => {});
}

function buildSocketUrl(base, token) {
  const url = new URL(base);
  const cleanToken = String(token || "").trim();
  if (cleanToken) url.searchParams.set("token", cleanToken);
  return url.toString();
}

async function connectBridge() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(reconnectTimer);
  const settings = await getSettings();
  const url = buildSocketUrl(settings.wsUrl, settings.token);
  setState("connecting");
  try {
    socket = new WebSocket(url);
  } catch (err) {
    scheduleReconnect(String(err));
    return;
  }

  socket.addEventListener("open", () => {
    reconnectDelay = 1000;
    setState("connected");
    flushOutbox();
    sendBridge({
      type: "hello",
      extension_version: browser.runtime.getManifest().version,
      user_agent: navigator.userAgent
    }, false);
  });

  socket.addEventListener("message", async (event) => {
    lastMessageAt = Date.now();
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch (err) {
      return;
    }
    if (payload.type === "command") {
      await handleBridgeCommand(payload);
    }
  });

  socket.addEventListener("close", (event) => {
    if (event.code === 1008) {
      socket = null;
      clearTimeout(reconnectTimer);
      const reason = event.reason || "bridge authentication rejected";
      setState(
        "auth_failed",
        `${reason}. Open Settings and enter the same Bridge token as BRIDGE_TOKEN, then save or press Reconnect.`
      );
      return;
    }
    scheduleReconnect(`bridge connection closed${event.code ? ` (code ${event.code})` : ""}`);
  });
  socket.addEventListener("error", () => {
    lastError = "WebSocket handshake/connection error";
  });
}

function scheduleReconnect(reason) {
  setState("disconnected", reason);
  if (socket) {
    try { socket.close(); } catch (_) {}
  }
  socket = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectBridge, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 1.7, 15000);
}

function enqueueOutbox(payload) {
  if (!payload || payload.type !== "job_event") return;
  outbox.push(payload);
  if (outbox.length > 500) outbox.splice(0, outbox.length - 500);
}

function flushOutbox() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  while (outbox.length) {
    const payload = outbox.shift();
    try {
      socket.send(JSON.stringify(payload));
    } catch (err) {
      outbox.unshift(payload);
      scheduleReconnect(String(err));
      return;
    }
  }
}

function sendBridge(payload, queueIfDisconnected = true) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    if (queueIfDisconnected) enqueueOutbox(payload);
    return false;
  }
  try {
    socket.send(JSON.stringify(payload));
    return true;
  } catch (err) {
    if (queueIfDisconnected) enqueueOutbox(payload);
    scheduleReconnect(String(err));
    return false;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForTabComplete(tabId, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const tab = await browser.tabs.get(tabId);
      if (tab.status === "complete") return tab;
    } catch (_) {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for tab to finish loading");
}

async function queryTargetTabs(target) {
  if (target === "mock") {
    return browser.tabs.query({ url: ["http://127.0.0.1/mock*", "http://localhost/mock*"] });
  }
  return browser.tabs.query({ url: ["https://chatgpt.com/*", "https://www.chatgpt.com/*", "https://chat.openai.com/*"] });
}

function safeChatGptConversationUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const allowed = new Set(["chatgpt.com", "www.chatgpt.com", "chat.openai.com"]);
    if (url.protocol !== "https:" || !allowed.has(url.hostname)) return null;
    return url.toString();
  } catch (_) {
    return null;
  }
}

function equivalentUrl(a, b) {
  try {
    const left = new URL(a);
    const right = new URL(b);
    left.hash = "";
    right.hash = "";
    return left.toString().replace(/\/$/, "") === right.toString().replace(/\/$/, "");
  } catch (_) {
    return false;
  }
}

async function focusTabIfRequested(tab, shouldFocus) {
  if (!shouldFocus || !tab || !tab.id) return tab;
  tab = await browser.tabs.update(tab.id, { active: true });
  if (typeof tab.windowId === "number") {
    try { await browser.windows.update(tab.windowId, { focused: true }); } catch (_) {}
  }
  return tab;
}

async function getTabIfAlive(tabId) {
  if (!tabId) return null;
  try {
    return await browser.tabs.get(tabId);
  } catch (_) {
    return null;
  }
}

function finiteNumber(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function persistManagedTabMeta(tabId, meta) {
  if (!browser.sessions || typeof browser.sessions.setTabValue !== "function") return;
  browser.sessions.setTabValue(tabId, MANAGED_TAB_KEY, meta).catch(() => {});
}

function registerManagedTab(tab, metadata = {}) {
  if (!tab || typeof tab.id !== "number") return tab;
  const now = Date.now();
  const previous = managedTabs.get(tab.id);
  const meta = {
    kind: metadata.kind || (previous && previous.kind) || "ephemeral",
    sessionId: metadata.sessionId || (previous && previous.sessionId) || null,
    task: metadata.task || (previous && previous.task) || null,
    createdAt: metadata.createdAt || (previous && previous.createdAt) || now,
    lastUsedAt: metadata.lastUsedAt || now
  };
  managedTabs.set(tab.id, meta);
  persistManagedTabMeta(tab.id, meta);
  return tab;
}

function touchManagedTab(tabId) {
  const meta = managedTabs.get(tabId);
  if (meta) {
    meta.lastUsedAt = Date.now();
    persistManagedTabMeta(tabId, meta);
  }
}

async function restoreManagedTabMarker(tab) {
  if (!tab || typeof tab.id !== "number" || !browser.sessions || typeof browser.sessions.getTabValue !== "function") return false;
  try {
    const meta = await browser.sessions.getTabValue(tab.id, MANAGED_TAB_KEY);
    if (!meta || !["session", "utility", "ephemeral"].includes(meta.kind)) return false;
    registerManagedTab(tab, meta);
    if (meta.kind === "session" && meta.sessionId) sessionTabs.set(meta.sessionId, tab.id);
    return true;
  } catch (_) {
    return false;
  }
}

async function restoreManagedTabs() {
  const tabs = await queryTargetTabs("chatgpt");
  for (const tab of tabs) await restoreManagedTabMarker(tab);
  await runTabCleanup();
}

function tabHasRunningJob(tabId) {
  for (const mappedTabId of jobTabs.values()) {
    if (mappedTabId === tabId) return true;
  }
  return false;
}

function removeSessionMappingForTab(tabId) {
  for (const [sessionId, mappedTabId] of sessionTabs.entries()) {
    if (mappedTabId === tabId) sessionTabs.delete(sessionId);
  }
}

async function closeManagedTab(tabId, reason = "cleanup") {
  const meta = managedTabs.get(tabId);
  if (!meta || tabHasRunningJob(tabId)) return false;
  managedTabs.delete(tabId);
  removeSessionMappingForTab(tabId);
  try {
    if (browser.sessions && typeof browser.sessions.removeTabValue === "function") {
      try { await browser.sessions.removeTabValue(tabId, MANAGED_TAB_KEY); } catch (_) {}
    }
    await browser.tabs.remove(tabId);
    console.info(`[remote-control] closed managed ${meta.kind} tab ${tabId}: ${reason}`);
    return true;
  } catch (err) {
    // The user may already have closed the tab. Treat a missing tab as cleaned.
    const alive = await getTabIfAlive(tabId);
    if (!alive) return true;
    managedTabs.set(tabId, meta);
    console.warn(`[remote-control] could not close managed tab ${tabId}:`, err);
    return false;
  }
}

async function runTabCleanup({ force = false } = {}) {
  const settings = await getSettings();
  const now = Date.now();
  let closed = 0;

  // Remove bookkeeping for tabs that no longer exist.
  for (const tabId of Array.from(managedTabs.keys())) {
    if (await getTabIfAlive(tabId)) continue;
    managedTabs.delete(tabId);
    removeSessionMappingForTab(tabId);
  }

  if (force) {
    for (const tabId of Array.from(managedTabs.keys())) {
      if (tabHasRunningJob(tabId)) continue;
      if (await closeManagedTab(tabId, "manual cleanup")) closed += 1;
    }
    return { closed, remaining: managedTabs.size };
  }

  if (settings.autoCloseUtilityTabs) {
    const utilityIdleMs = finiteNumber(settings.utilityCloseDelaySeconds, 2, 0, 120) * 1000;
    for (const [tabId, meta] of Array.from(managedTabs.entries())) {
      if (!["utility", "ephemeral"].includes(meta.kind) || tabHasRunningJob(tabId)) continue;
      if (now - meta.lastUsedAt < utilityIdleMs) continue;
      if (await closeManagedTab(tabId, "finished/orphan utility cleanup")) closed += 1;
    }
  }

  const idleMs = finiteNumber(settings.sessionIdleMinutes, 20, 1, 1440) * 60 * 1000;
  if (settings.autoCloseSessionTabs) {
    for (const [tabId, meta] of Array.from(managedTabs.entries())) {
      if (meta.kind !== "session" || tabHasRunningJob(tabId)) continue;
      if (now - meta.lastUsedAt < idleMs) continue;
      const tab = await getTabIfAlive(tabId);
      if (!tab || tab.active) continue;
      if (await closeManagedTab(tabId, "session idle timeout")) closed += 1;
    }
  }

  const maxSessions = Math.floor(finiteNumber(settings.maxManagedSessionTabs, 6, 1, 100));
  if (settings.autoCloseSessionTabs && maxSessions > 0) {
    const sessions = [];
    for (const [tabId, meta] of managedTabs.entries()) {
      if (meta.kind === "session") sessions.push([tabId, meta]);
    }
    sessions.sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
    let excess = Math.max(0, sessions.length - maxSessions);
    for (const [tabId] of sessions) {
      if (excess <= 0) break;
      if (tabHasRunningJob(tabId)) continue;
      const tab = await getTabIfAlive(tabId);
      if (!tab || tab.active) continue;
      if (await closeManagedTab(tabId, `session tab limit (${maxSessions})`)) {
        closed += 1;
        excess -= 1;
      }
    }
  }

  return { closed, remaining: managedTabs.size };
}

function scheduleFinishedTabCleanup(tabId) {
  const meta = managedTabs.get(tabId);
  if (!meta || !["utility", "ephemeral"].includes(meta.kind)) return;
  getSettings().then(settings => {
    if (!settings.autoCloseUtilityTabs) return;
    const seconds = finiteNumber(settings.utilityCloseDelaySeconds, 2, 0, 120);
    setTimeout(() => closeManagedTab(tabId, `${meta.kind} job completed`), seconds * 1000);
  }).catch(() => {});
}

function managedTabSummary() {
  const result = { total: managedTabs.size, session: 0, utility: 0, ephemeral: 0 };
  for (const meta of managedTabs.values()) {
    if (Object.prototype.hasOwnProperty.call(result, meta.kind)) result[meta.kind] += 1;
  }
  return result;
}

async function createTargetTab(url, shouldFocus, managedMetadata = null) {
  let tab = await browser.tabs.create({ url, active: shouldFocus });
  tab = await waitForTabComplete(tab.id);
  if (managedMetadata) registerManagedTab(tab, managedMetadata);
  return tab;
}

async function ensureTargetTab(command) {
  const settings = await getSettings();
  const target = command.target === "mock" ? "mock" : "chatgpt";
  const rootUrl = target === "mock" ? settings.mockUrl : settings.chatgptUrl;
  const shouldFocus = Boolean(command.focus ?? settings.focusTab);
  const routedConversationUrl = target === "chatgpt" ? safeChatGptConversationUrl(command.conversation_url) : null;
  const wantedUrl = routedConversationUrl || rootUrl;
  const sessionId = String(command.session_id || "").trim();
  const utilityTask = String(command.openwebui_task || "").trim();

  // Open WebUI title/tag/follow-up generations are intentionally isolated from
  // the real conversation. Always use a fresh ChatGPT tab so the helper prompt
  // cannot land in or navigate away from the user's mapped chat thread.
  if (target === "chatgpt" && utilityTask) {
    return createTargetTab(rootUrl, shouldFocus, { kind: "utility", task: utilityTask });
  }

  // Each Open WebUI conversation gets its own Firefox tab while the extension is
  // running. Across extension/browser restarts the persisted /c/... URL lets us
  // recreate that dedicated tab without touching an unrelated active ChatGPT tab.
  if (target === "chatgpt" && sessionId) {
    let tab = await getTabIfAlive(sessionTabs.get(sessionId));
    if (!tab) {
      tab = await createTargetTab(wantedUrl, shouldFocus, { kind: "session", sessionId });
      sessionTabs.set(sessionId, tab.id);
      touchManagedTab(tab.id);
      return tab;
    }

    touchManagedTab(tab.id);

    if (routedConversationUrl && !equivalentUrl(tab.url || "", routedConversationUrl)) {
      tab = await browser.tabs.update(tab.id, { url: routedConversationUrl, active: shouldFocus });
      tab = await waitForTabComplete(tab.id);
      sessionTabs.set(sessionId, tab.id);
      touchManagedTab(tab.id);
      return tab;
    }

    if (command.new_chat && !routedConversationUrl) {
      tab = await browser.tabs.update(tab.id, { url: rootUrl, active: shouldFocus });
      tab = await waitForTabComplete(tab.id);
      sessionTabs.set(sessionId, tab.id);
      touchManagedTab(tab.id);
      return tab;
    }

    touchManagedTab(tab.id);
    return focusTabIfRequested(tab, shouldFocus);
  }

  // Explicit stateless/new-chat calls also get a new browser tab rather than
  // hijacking whichever ChatGPT conversation the user is currently viewing.
  if (target === "chatgpt" && command.new_chat) {
    return createTargetTab(rootUrl, shouldFocus, { kind: "ephemeral" });
  }

  let tabs = await queryTargetTabs(target);
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  let tab = tabs.find(t => t.active) || tabs[0];

  if (!tab) {
    return createTargetTab(wantedUrl, shouldFocus, target === "chatgpt" ? { kind: "ephemeral" } : null);
  }

  if (routedConversationUrl && !equivalentUrl(tab.url || "", routedConversationUrl)) {
    tab = await browser.tabs.update(tab.id, { url: routedConversationUrl, active: shouldFocus });
    return waitForTabComplete(tab.id);
  }

  return focusTabIfRequested(tab, shouldFocus);
}

async function pingContent(tabId) {
  return browser.tabs.sendMessage(tabId, { type: "remote_control_ping" });
}

async function ensureContentScript(tabId) {
  try {
    const pong = await pingContent(tabId);
    if (pong && pong.ok) return pong;
  } catch (_) {}

  // A temporary Firefox add-on can be reloaded while a ChatGPT tab remains open.
  // In that case the manifest-declared content script may not be present in the
  // existing document. MV2 allows us to inject the packaged script on demand.
  await browser.tabs.executeScript(tabId, { file: "content.js", runAt: "document_idle" });
  await sleep(120);
  const pong = await pingContent(tabId);
  if (!pong || !pong.ok) throw new Error("Content script injection did not answer ping");
  return pong;
}

async function sendToContentWithRetry(tabId, message, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let error = null;
  let injected = false;
  while (Date.now() < deadline) {
    try {
      if (!injected) {
        await ensureContentScript(tabId);
        injected = true;
      }
      return await browser.tabs.sendMessage(tabId, message);
    } catch (err) {
      error = err;
      injected = false;
      await sleep(300);
    }
  }
  throw new Error(`Content script not reachable after auto-injection: ${String(error)}`);
}

async function diagnoseChatGpt() {
  const tabs = await queryTargetTabs("chatgpt");
  if (!tabs.length) {
    return { ok: false, stage: "tab", error: "No chatgpt.com tab is open." };
  }
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  const tab = tabs.find(t => t.active) || tabs[0];
  try {
    const pong = await ensureContentScript(tab.id);
    return {
      ok: true,
      stage: "content",
      tabId: tab.id,
      tabUrl: tab.url,
      extensionVersion: browser.runtime.getManifest().version,
      contentVersion: pong.version,
      composerFound: Boolean(pong.composerFound),
      composer: pong.composer || null,
      sendButtonFound: Boolean(pong.sendButtonFound),
      assistantCount: pong.assistantCount || 0
    };
  } catch (err) {
    return { ok: false, stage: "content", tabId: tab.id, tabUrl: tab.url, error: String(err && err.message ? err.message : err) };
  }
}

async function handleBridgeCommand(command) {
  if (command.action === "cancel") {
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        const response = await browser.tabs.sendMessage(tab.id, command);
        if (response && response.ok) return;
      } catch (_) {}
    }
    sendBridge({ type: "job_event", job_id: command.job_id, event: "canceled" });
    return;
  }

  if (command.action !== "chat") return;
  try {
    sendBridge({ type: "job_event", job_id: command.job_id, event: "status", status: "opening_tab" });
    let tab = await ensureTargetTab(command);
    jobTabs.set(command.job_id, tab.id);
    touchManagedTab(tab.id);
    sendBridge({ type: "job_event", job_id: command.job_id, event: "status", status: "tab_loaded" });

    // The ChatGPT ProseMirror editor is much more reliable when its tab is the
    // active document during hydration/focus. Open WebUI helper jobs are already
    // serialized by the bridge, so keeping this job focused cannot race another
    // browser command anymore.
    if (command.target !== "mock" && command.focus !== false) {
      try {
        tab = await browser.tabs.update(tab.id, { active: true });
        if (typeof tab.windowId === "number") {
          try { await browser.windows.update(tab.windowId, { focused: true }); } catch (_) {}
        }
        await sleep(350);
      } catch (_) {}
    }

    sendBridge({ type: "job_event", job_id: command.job_id, event: "status", status: "starting_content_job" });
    const response = await sendToContentWithRetry(tab.id, command);
    if (!response || !response.ok) {
      throw new Error(response && response.error ? response.error : "Content script rejected the command");
    }
    sendBridge({ type: "job_event", job_id: command.job_id, event: "status", status: "content_job_started" });
  } catch (err) {
    sendBridge({ type: "job_event", job_id: command.job_id, event: "error", error: String(err && err.message ? err.message : err) });
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message !== "object") return undefined;
  if (message.type === "content_job_event") {
    const terminal = ["completed", "error", "canceled"].includes(message.event);
    const tabId = jobTabs.get(message.job_id) || (sender && sender.tab ? sender.tab.id : null);
    if (terminal) jobTabs.delete(message.job_id);
    if (tabId && terminal) touchManagedTab(tabId);
    sendBridge({
      type: "job_event",
      job_id: message.job_id,
      event: message.event,
      status: message.status,
      content: message.content,
      error: message.error,
      url: sender && sender.tab ? sender.tab.url : message.url
    });
    if (terminal && tabId) {
      scheduleFinishedTabCleanup(tabId);
      setTimeout(() => runTabCleanup().catch(() => {}), 100);
    }
    return Promise.resolve({ ok: true });
  }
  if (message.type === "get_state") {
    return getSettings().then(settings => ({
      ok: true,
      state: connectionState,
      lastError,
      lastMessageAt,
      socketReadyState: socket ? socket.readyState : null,
      tokenConfigured: Boolean(String(settings.token || "").trim()),
      wsUrl: settings.wsUrl,
      managedTabs: managedTabSummary()
    }));
  }
  if (message.type === "diagnose_chatgpt") {
    return diagnoseChatGpt();
  }
  if (message.type === "cleanup_tabs") {
    return runTabCleanup({ force: true }).then(result => ({ ok: true, ...result, managedTabs: managedTabSummary() }));
  }

  if (message.type === "reconnect") {
    if (socket) {
      try { socket.close(); } catch (_) {}
      socket = null;
    }
    reconnectDelay = 1000;
    connectBridge();
    return Promise.resolve({ ok: true });
  }
  if (message.type === "open_chatgpt") {
    getSettings().then(s => browser.tabs.create({ url: s.chatgptUrl, active: true }));
    return Promise.resolve({ ok: true });
  }
  if (message.type === "open_mock") {
    getSettings().then(s => browser.tabs.create({ url: s.mockUrl, active: true }));
    return Promise.resolve({ ok: true });
  }
  return undefined;
});

browser.tabs.onRemoved.addListener((tabId) => {
  managedTabs.delete(tabId);
  for (const [jobId, mappedTabId] of jobTabs.entries()) {
    if (mappedTabId !== tabId) continue;
    jobTabs.delete(jobId);
    sendBridge({ type: "job_event", job_id: jobId, event: "error", error: "Target tab was closed while the browser job was running." });
  }
  for (const [sessionId, mappedTabId] of sessionTabs.entries()) {
    if (mappedTabId === tabId) sessionTabs.delete(sessionId);
  }
});

browser.tabs.onCreated.addListener((tab) => {
  // Restored tabs receive a new tab ID, but Firefox keeps extension tab values.
  setTimeout(() => restoreManagedTabMarker(tab).catch(() => {}), 250);
});

browser.tabs.onActivated.addListener(({ tabId }) => {
  touchManagedTab(tabId);
});

cleanupTimer = setInterval(() => {
  runTabCleanup().catch(err => console.warn("[remote-control] tab cleanup failed:", err));
}, 30000);

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.wsUrl || changes.token) {
    if (socket) {
      try { socket.close(); } catch (_) {}
      socket = null;
    }
    reconnectDelay = 1000;
    connectBridge();
  }
});

restoreManagedTabs().catch(err => console.warn("[remote-control] could not restore managed tab markers:", err));
connectBridge();
