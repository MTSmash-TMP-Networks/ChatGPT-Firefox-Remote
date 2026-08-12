"use strict";

async function refresh() {
  const state = await browser.runtime.sendMessage({ type: "get_state" });
  const label = document.getElementById("state");
  const dot = document.getElementById("dot");
  const error = document.getElementById("error");
  const readableState = state.state === "auth_failed" ? "authentication failed" : state.state;
  label.textContent = `Bridge: ${readableState}`;
  dot.className = state.state;
  const tabs = document.getElementById("tabs");
  const counts = state.managedTabs || {};
  tabs.textContent = `Managed tabs: ${counts.total || 0} (${counts.session || 0} sessions, ${counts.utility || 0} utility)`;
  if (state.lastError) {
    error.textContent = state.lastError;
  } else if (!state.tokenConfigured && state.state !== "connected") {
    error.textContent = "No Bridge token is saved in the extension. If BRIDGE_TOKEN is set on the server, open Settings and enter the same token.";
  } else {
    error.textContent = "";
  }
}

document.getElementById("open-chatgpt").addEventListener("click", () => browser.runtime.sendMessage({ type: "open_chatgpt" }));
document.getElementById("open-mock").addEventListener("click", () => browser.runtime.sendMessage({ type: "open_mock" }));
document.getElementById("diagnose-chatgpt").addEventListener("click", async () => {
  const error = document.getElementById("error");
  error.textContent = "Testing ChatGPT tab…";
  try {
    const result = await browser.runtime.sendMessage({ type: "diagnose_chatgpt" });
    if (!result.ok) {
      error.textContent = `ChatGPT test failed at ${result.stage}: ${result.error || "unknown error"}`;
      return;
    }
    error.textContent = result.composerFound
      ? `OK: content v${result.contentVersion}, composer found${result.sendButtonFound ? ", send button ready" : ""}.`
      : `Content script works, but no composer was found on ${result.tabUrl}.`;
  } catch (err) {
    error.textContent = `ChatGPT test error: ${String(err)}`;
  }
});
document.getElementById("reconnect").addEventListener("click", async () => { await browser.runtime.sendMessage({ type: "reconnect" }); setTimeout(refresh, 300); });
document.getElementById("cleanup-tabs").addEventListener("click", async () => {
  const error = document.getElementById("error");
  const result = await browser.runtime.sendMessage({ type: "cleanup_tabs" });
  error.textContent = `Closed ${result.closed || 0} managed tab(s). Running jobs were kept open.`;
  await refresh();
});
document.getElementById("options").addEventListener("click", () => browser.runtime.openOptionsPage());
refresh();
