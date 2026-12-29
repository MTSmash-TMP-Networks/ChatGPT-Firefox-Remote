'use strict';

const {setTimeout: sleep} = require('node:timers/promises');

// Restrict input to the normal chat composer on the official site. Never drive
// sign-in forms or enter anything into a generic editable element.
const composer = '#prompt-textarea[contenteditable="true"]:visible, textarea#prompt-textarea:visible, textarea[name="prompt-textarea"]:visible';
const login = '[data-testid="login-button"]:visible, [data-testid="signup-button"]:visible, a[href*="/auth/login"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';
const stop = 'button[data-testid*="stop"]:visible, button[aria-label*="stop" i]:visible, button[aria-label*="anhalten" i]:visible, [data-composer-surface] button[aria-label*="abbrechen" i]:visible';
const send = [
  'button[data-testid="send-button"]', 'button[aria-label*="Send prompt" i]',
  'button[aria-label="Send" i]', 'button[aria-label="Senden" i]',
  'button[aria-label="Nachricht senden" i]', 'button[aria-label="Prompt senden" i]',
  '[data-composer-surface] button[aria-label*="senden" i]',
  '[data-composer-surface] button[aria-label*="Send" i]',
  'form:has(#prompt-textarea) button[type="submit"]:not([aria-label*="voice" i]):not([aria-label*="sprach" i])'
].map(x=>x+':visible').join(',');
const picker = [
  '[data-testid="model-switcher-dropdown-button"]', 'button[data-testid="model-switcher"]',
  'button[data-testid="model-selector"]','button[aria-label*="model selector" i]',
  'button[aria-label*="model switch" i]', 'button[aria-label*="modell wechseln" i]',
  'button[aria-label*="modellauswahl" i]', 'button[aria-label*="modell auswählen" i]',
  'header button[aria-haspopup="menu"]:text-matches("^(ChatGPT|GPT-)","i")'
].map(x=>x+':visible').join(',');
const rows = [
  '[data-testid^="model-switcher-"]:not([data-testid*="dropdown"]):not(button[aria-haspopup])',
  '[role="menuitem"]', '[role="option"]', '[role="menuitemradio"]', '[role="menuitemcheckbox"]',
  '[role="menu"] button'
].map(x=>x+':visible').join(',');

function problem(status, code, message) {
  return Object.assign(new Error(message), {status, code:'browser_'+code});
}
function guard(page, signal) {
  signal?.throwIfAborted();
  if (page.isClosed()) throw problem(503,'closed','Das ChatGPT-Fenster wurde geschlossen.');
  if (!/^https:\/\/chatgpt\.com\/(?:c\/[\w-]+\/?)?(?:[?#].*)?$/.test(page.url()))
    throw problem(409,'page','Prüfe deine Sitzung mit „Im Browser anmelden“ oder dem Terminalbefehl login.');
}
function clean(e, signal) {
  signal?.throwIfAborted();
  if (e?.code?.startsWith('browser_')) return e;
  // Playwright errors can include the entered prompt or page text.
  return problem(502,'ui','Die Bedienung von ChatGPT ist fehlgeschlagen. Prüfe das Browserfenster und die Anmeldung.');
}
function normalize(text) { return text.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim(); }

async function ready(page, signal) {
  const end = Date.now()+25000;
  while (Date.now()<end) {
    guard(page,signal);
    if (await page.locator(composer).count()===1) {
      // Wait until the SSR form has been replaced by an interactive editor.
      await sleep(900, null, {signal});
      guard(page,signal);
      if (await page.locator(login).count()) break;
      if (await page.locator(composer).count()===1) return;
    }
    await sleep(250,null,{signal});
  }
  throw problem(409,'login','ChatGPT ist nicht bereit. Stoppe den Server und nutze „Im Browser anmelden“ oder im Terminal login.');
}

function option({label, test, disabled, checked}, index) {
  const name = normalize(label.trim().split('\n')[0]).replace(/\s*[✓✔]$/,'').trim();
  if (disabled || !name || name.length>90 ||
      /upgrade|upgraden|konfigur|configur|legacy models|ältere modelle|weitere modelle|more models|settings|einstellungen|kaufen|subscribe|abonnieren|unlock|freischalten/i.test(label)) return;
  if (/^model-switcher-(dropdown|button|label|menu|group|content|config|settings|legacy$|more$)/i.test(test)) return;
  const specific = /^model-switcher-(?!item$)/i.test(test);
  if (!specific && !/^(?:chatgpt\b|gpt[- .\d]|o\d|auto\b|instant\b|thinking\b|pro\b|fast\b|schnell\b|nachdenken\b|sofort\b)/i.test(name)) return;
  const token = (specific ? test.replace(/^model-switcher-/i,'') : name).normalize('NFKD')
    .toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  if (token && token!=='browser' && token.length<=100) return {id:'chatgpt-'+token, name, checked, index};
}

function describe(elements) {
  function row(el) {
    const label = el.innerText || el.getAttribute('aria-label') || '';
    return {label, test:el.dataset.testid || '',
      disabled:!!el.closest(':disabled,[aria-disabled="true"],[data-disabled]:not([data-disabled="false"])') ||
        el.getAttribute('aria-haspopup')==='menu' ||
        !!el.parentElement?.closest('[role^="menuitem"][data-testid^="model-switcher-"]'),
      checked:el.matches('[aria-checked="true"], [aria-selected="true"], [data-state="checked"], [data-selected="true"]') ||
        !!el.querySelector('[data-testid*="checkmark"], [data-icon="check"], svg.lucide-check') || /[✓✔]/.test(label)};
  }
  return Array.isArray(elements) ? elements.map(row) : row(elements);
}

async function menu(page,signal,choose) {
  guard(page,signal);
  const control = page.locator(picker).first();
  if (!await control.count()) return [];
  const visible = page.locator(rows);
  if (await control.getAttribute('aria-expanded')!=='true') await control.click({timeout:3500});
  try {
    let list = [];
    for (let attempt=0;attempt<14;attempt++) {
      await sleep(140,null,{signal});
      guard(page,signal);
      const details = await visible.evaluateAll(describe);
      list = details.map(option).filter(Boolean);
      if (list.length) break;
    }
    // Omit ambiguous IDs rather than choosing an arbitrary entry.
    const unique = list.filter(m=>list.filter(other=>m.id===other.id).length===1);
    if (choose) {
      const match = unique.find(m=>m.id===choose.id && m.name===choose.name);
      if (!match) throw problem(400,'model_missing','Das gewählte Modell ist im ChatGPT-Menü nicht verfügbar.');
      if (!match.checked) {
        const handle = await visible.nth(match.index).elementHandle({timeout:2000});
        const current = option(await handle.evaluate(describe),match.index);
        if (current?.id!==match.id || current.name!==match.name) throw problem(409,'model_changed','Das Modellmenü hat sich geändert. Bitte aktualisieren.');
        guard(page,signal);
        await handle.click({timeout:3500});
        await sleep(350,null,{signal});
      }
    }
    return unique;
  } finally {
    if (!page.isClosed() && await control.count() && await control.getAttribute('aria-expanded',{timeout:1500})!=='false' && await visible.count())
      await page.keyboard.press('Escape');
  }
}

async function discover(page,signal) {
  try {
    await ready(page,signal);
    return (await menu(page,signal)).map(({id,name})=>({id,name}));
  } catch (e) { throw clean(e,signal); }
}

async function select(page,model,signal) {
  const list = await menu(page,signal,model);
  const selected = list.find(m=>m.id===model.id);
  if (!selected) throw problem(400,'model_missing','ChatGPT bietet das Modell nicht an.');
  if (selected.checked) return;
  guard(page,signal);
  const label = normalize(await page.locator(picker).first().innerText({timeout:2000})).replace(/^ChatGPT\s*/i,'');
  if (label && list.filter(m=>m.name===model.name).length===1 &&
      label.toLowerCase()===model.name.replace(/^ChatGPT\s*/i,'').toLowerCase()) return;
  const refreshed = await menu(page,signal);
  if (!refreshed.some(m=>m.id===model.id && m.checked))
    throw problem(409,'unverified','ChatGPT hat die Modellwahl nicht bestätigt. Keine Nachricht gesendet.');
}

// As in extension/content.js, inspect only rendered assistant Markdown. The
// surrounding turn may contain temporary status text, reasoning or tool UIs.
function inspect({baseline,prompt}) {
  if (location.origin!=='https://chatgpt.com') return {changed:true};
  const users = [...document.querySelectorAll('[data-message-author-role="user"]')];
  const last = users.at(-1);
  const key = last?.getAttribute('data-message-id');
  if (!baseline) return {count:users.length,key};
  if (!last || (users.length<=baseline.count && (!key || key===baseline.key))) return {};
  const userText = (last.querySelector('.whitespace-pre-wrap')||last).innerText;
  const normalize = value=>value.replace(/[\u200b\ufeff]/g,"").replace(/\s+/g," ").trim();
  if (normalize(userText)!==prompt) return {mismatch:true};
  const answer = [...document.querySelectorAll('[data-message-author-role="assistant"]')].filter(el=>
    last.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
  if (!answer) return {submitted:true};
  function isVisible(el) {
    const css = getComputedStyle(el);
    return css.visibility!=='hidden' && css.display!=='none' && el.getClientRects().length;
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
    return null;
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
      if (element.getAttribute("aria-hidden") === "true" || !isVisible(element)) return "";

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
        const href = /^https?:/.test(element.href) ? element.href : "";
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
  const turn = answer.closest('article, [data-testid^="conversation-turn-"], [data-turn="assistant"]') || answer;
  if ([...turn.querySelectorAll('[data-testid="error-message"],[role="alert"]')].some(isVisible)) return {error:true};
  const root = finalAnswerRoot(answer);
  if (!root) return {submitted:true};
  const done = [...turn.querySelectorAll('button:not(pre button)')].some(b=>isVisible(b) &&
    /copy-turn|turn-action|regenerate|neu generieren|good response|bad response|read aloud|vorlesen|antwort kopieren|copy message/i.test(
      [b.dataset.testid,b.getAttribute('aria-label')].join(' ')));
  const busy = !!turn.querySelector('.result-streaming, [aria-busy="true"], [data-is-streaming="true"]');
  const idle = [...document.querySelectorAll('[data-composer-surface] button')].some(b=>isVisible(b) &&
    /voice|sprache|diktiere|diktat|microphone|mikrofon/i.test([b.dataset.testid,b.getAttribute('aria-label')].join(' ')));
  return {submitted:true, text:normalizeMarkdown(domToMarkdown(root)), done, busy, idle, links:!!root.querySelector('a[href]')};
}

async function checkDraft(page) {
  const editor = await page.locator(composer).elementHandle({timeout:2500});
  const draft = await editor.evaluate(el=>el.value??el.innerText);
  if (normalize(draft) || await page.locator('[data-composer-surface] [data-testid*="remove-file"]:visible, [data-composer-surface] [data-testid*="attachment"]:visible:not(button)').count())
    throw problem(409,'draft','Im Chat ist bereits ein Entwurf vorhanden. Bitte zuerst prüfen.');
  return editor;
}

async function chat(page, {model, prompt, signal, onSnapshot}) {
  try {
    if (!normalize(prompt)) throw problem(400,'empty','Die Nachricht ist leer.');
    guard(page,signal);
    let path = new URL(page.url()).pathname;
    function checkChat(sent=false) {
      guard(page,signal);
      const current = new URL(page.url()).pathname;
      if (sent && path==='/') path = current; // First message creates the chat.
      if (current!==path) throw problem(409,'navigation','Der aktive Chat hat sich geändert. Bitte den Verlauf prüfen.');
    }
    await ready(page,signal);
    checkChat();
    if (await page.locator(stop).count()) throw problem(409,'busy','In diesem Chat läuft bereits eine Antwort.');
    if (model) {
      await checkDraft(page);
      await select(page,model,signal);
    }
    checkChat();
    const editor = await checkDraft(page);
    const baseline = await page.evaluate(inspect,{});
    checkChat();
    await editor.fill(prompt,{timeout:3500});
    await sleep(300,null,{signal});
    const wanted = normalize(prompt);
    const submit = await page.locator(send).first().elementHandle({timeout:5000});
    if (normalize(await editor.evaluate(el=>el.value??el.innerText))!==wanted ||
        await page.locator(login).count() || await page.locator(stop).count())
      throw problem(409,'input','Die Eingabe konnte nicht bestätigt werden. Keine Nachricht gesendet.');
    checkChat();
    await submit.click({timeout:3500});
    const started = Date.now();
    let prior = '', submitted = false, stable = 0, idle = 0;
    while (Date.now()-started<10*60*1000) {
      await sleep(250,null,{signal});
      checkChat(true);
      const now = Date.now();
      const state = await page.evaluate(inspect,{baseline,prompt:wanted});
      checkChat(true);
      if (state.error) throw problem(502,'answer','ChatGPT meldet einen Fehler. Bitte den Verlauf im Browser prüfen.');
      if (state.changed || state.mismatch) throw problem(409,'changed','Der Chat hat sich unerwartet geändert. Bitte den Verlauf prüfen.');
      submitted ||= state.submitted;
      if (!submitted && now-started>20000) throw problem(504,'submit','Senden nicht bestätigt. Prüfe den Verlauf vor einem erneuten Versuch.');
      if (!state.text) { idle = stable = 0; continue; }
      if (state.text!==prior) {
        prior = state.text;
        stable = now;
        await onSnapshot?.(prior);
      }
      stable ||= now;
      if (state.busy || await page.locator(stop).count() || !await page.locator(composer).count()) idle = 0;
      else idle ||= now;
      const settle = Math.max(state.links ? 8500 : 0, state.done ? 3000 : state.idle ? 6500 : 18000);
      if (idle && now-Math.max(idle,stable)>=settle) return prior;
    }
    throw problem(504,'timeout','Zeitlimit für die ChatGPT-Antwort überschritten.');
  } catch(e) { throw clean(e,signal); }
}

module.exports = {discover,chat,option,guard};
