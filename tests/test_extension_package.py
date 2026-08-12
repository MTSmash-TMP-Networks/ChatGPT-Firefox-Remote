from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_extension_tab_cleanup_is_packaged():
    manifest = json.loads((ROOT / "extension" / "manifest.json").read_text())
    assert manifest["version"] == "0.2.8"
    assert "tabs" in manifest["permissions"]
    assert "sessions" in manifest["permissions"]

    background = (ROOT / "extension" / "background.js").read_text()
    assert 'autoCloseUtilityTabs: true' in background
    assert 'autoCloseSessionTabs: true' in background
    assert 'maxManagedSessionTabs: 6' in background
    assert 'MANAGED_TAB_KEY = "tmpRemoteControlManagedTab"' in background
    assert 'browser.sessions.setTabValue' in background
    assert 'browser.tabs.remove(tabId)' in background
    assert 'tabHasRunningJob(tabId)' in background

    options = (ROOT / "extension" / "options.html").read_text()
    assert 'id="autoCloseUtilityTabs"' in options
    assert 'id="sessionIdleMinutes"' in options
    assert 'id="maxManagedSessionTabs"' in options
