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

async function load() {
  const values = await browser.storage.local.get(DEFAULTS);
  for (const key of ["wsUrl", "token", "chatgptUrl", "mockUrl"]) document.getElementById(key).value = values[key];
  document.getElementById("focusTab").checked = Boolean(values.focusTab);
  document.getElementById("autoCloseUtilityTabs").checked = Boolean(values.autoCloseUtilityTabs);
  document.getElementById("utilityCloseDelaySeconds").value = values.utilityCloseDelaySeconds;
  document.getElementById("autoCloseSessionTabs").checked = Boolean(values.autoCloseSessionTabs);
  document.getElementById("sessionIdleMinutes").value = values.sessionIdleMinutes;
  document.getElementById("maxManagedSessionTabs").value = values.maxManagedSessionTabs;
}

async function save() {
  const values = {
    wsUrl: document.getElementById("wsUrl").value.trim(),
    token: document.getElementById("token").value,
    chatgptUrl: document.getElementById("chatgptUrl").value.trim(),
    mockUrl: document.getElementById("mockUrl").value.trim(),
    focusTab: document.getElementById("focusTab").checked,
    autoCloseUtilityTabs: document.getElementById("autoCloseUtilityTabs").checked,
    utilityCloseDelaySeconds: Math.max(0, Number(document.getElementById("utilityCloseDelaySeconds").value) || 0),
    autoCloseSessionTabs: document.getElementById("autoCloseSessionTabs").checked,
    sessionIdleMinutes: Math.max(1, Number(document.getElementById("sessionIdleMinutes").value) || 20),
    maxManagedSessionTabs: Math.max(1, Math.floor(Number(document.getElementById("maxManagedSessionTabs").value) || 6))
  };
  await browser.storage.local.set(values);
  document.getElementById("status").textContent = "Saved. The bridge connection will reconnect automatically.";
}

document.getElementById("save").addEventListener("click", save);
document.getElementById("reset").addEventListener("click", async () => { await browser.storage.local.set(DEFAULTS); await load(); document.getElementById("status").textContent = "Defaults restored."; });
load();
