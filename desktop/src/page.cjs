'use strict';

const {setTimeout: sleep} = require('node:timers/promises');

const stop = 'button[data-testid*="stop"]:visible, button[aria-label*="stop" i]:visible, button[aria-label*="anhalten" i]:visible, [data-composer-surface] button[aria-label*="abbrechen" i]:visible';
const send = [
  'button[data-testid="send-button"]', 'button[aria-label*="Send prompt" i]',
  'button[aria-label="Send" i]', 'button[aria-label="Senden" i]',
  'button[aria-label="Nachricht senden" i]', 'button[aria-label="Prompt senden" i]',
  '[data-composer-surface] button[aria-label*="senden" i]',
  '[data-composer-surface] button[aria-label*="Send" i]',
  'form:has(#prompt-textarea) button[type="submit"]:not([aria-label*="voice" i]):not([aria-label*="sprach" i])'
].map(x=>x+':visible').join(',');
const {createPicker,option} = require('./picker.cjs');
const {menu,select,hasTrigger} = createPicker({guard,problem});

function problem(status, code, message) {
  return Object.assign(new Error(message), {status, code:'browser_'+code});
}
// Use a single definition for selecting, reading and saving conversations.
// Ignore query/fragment changes. Never persist an in-progress client route.
function address(value) {
  const url=URL.parse(value);
  return url?.protocol==='https:' && url.origin==='https://chatgpt.com' &&
    !url.username && !url.password ? url : null;
}
function chatPath(url) {
  if (!url) return '';
  if (url.pathname==='/') return '/';
  const id=/^\/c\/([a-zA-Z0-9_-]{6,128})\/?$/.exec(url.pathname)?.[1];
  if (!id || /^(?:(?:local|temp|pending|draft)(?:[-_]|$)|undefined$|null$)/i.test(id)) return '';
  return '/c/'+id;
}
function conversation(value) {
  const path=chatPath(address(value));
  return path==='/' ? '' : path;
}
function checkedAddress(page,signal) {
  signal?.throwIfAborted();
  if (page.isClosed()) throw problem(503,'closed','Das ChatGPT-Fenster wurde geschlossen.');
  const url=address(page.url());
  if (!url) throw problem(409,'page','Der Bridge-Tab zeigt keine ChatGPT-Seite. Bitte den Tab und den Verlauf prüfen.');
  return url;
}
function guard(page,signal) {
  const path=chatPath(checkedAddress(page,signal));
  if (!path) throw problem(409,'page','Öffne im Bridge-Tab die ChatGPT-Startseite oder einen normalen Chat.');
  return path;
}
const moved=()=>problem(409,'navigation','Der aktive Chat hat sich geändert. Bitte den Verlauf prüfen.');
// Only after the single click on Send may a new chat be between routes.
// During this interval wait for the URL alone, without inspecting the DOM,
// streaming text, clicking again or associating the pending path with an ID.
function replyRoute(initial,started) {
  let pinned=initial;
  return (page,signal,now)=>{
    const url=checkedAddress(page,signal);
    const path=chatPath(url);
    if (!path) {
      if (/^\/(?:auth|login|signup|log-in|sign-up)(?:\/|$)/i.test(url.pathname)) throw notReady('login');
      if (pinned==='/' && now-started<15000) return '';
      throw problem(409,'reply_route','Die Chatadresse konnte nach dem Senden nicht bestätigt werden. Prüfe die Antwort im Bridge-Tab, bevor du erneut sendest.');
    }
    if (pinned==='/' && path!=='/') pinned=path;
    if (path!==pinned) throw moved();
    return path;
  };
}
function clean(e, signal) {
  signal?.throwIfAborted();
  if (e?.code?.startsWith('browser_')) return e;
  // Playwright errors can include the entered prompt or page text.
  return problem(502,'ui','Die Bedienung von ChatGPT ist fehlgeschlagen. Prüfe das Browserfenster und die Anmeldung.');
}
function normalize(text) { return text.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim(); }

// Runs in the page. Return only the editor handle or a state identifier, never
// the draft, account text, or the surrounding page. A placeholder can belong
// to the nested paragraph, while the ProseMirror parent is the actual editor.
function editorProbe({discovering,expectedPath}) {
  if (expectedPath && (location.origin!=='https://chatgpt.com' ||
      (location.pathname.replace(/\/$/,'') || '/')!==expectedPath)) return 'transition';
  function visible(el) {
    const rect=el.getBoundingClientRect();
    if (rect.width<3 || rect.height<3 || rect.right<=0 || rect.bottom<=0 ||
        rect.left>=innerWidth || rect.top>=innerHeight || getComputedStyle(el).visibility!=='visible') return false;
    for (let node=el;node;node=node.parentElement) {
      if (node.hidden || getComputedStyle(node).opacity==='0') return false;
    }
    return true;
  }
  const any=selector=>Array.from(document.querySelectorAll(selector)).some(visible);
  if (any('#challenge-form,#cf-challenge-running,#challenge-running,#challenge-stage,iframe[src^="https://challenges.cloudflare.com/"]')) return 'challenge';
  if (any('[data-testid="login-button"],[data-testid="signup-button"],a[href^="/auth/login"],form[action*="/auth/login"]')) return 'login';

  // An open model popover can temporarily make the composer inert. It is
  // sufficient for read-only discovery but never authorizes typing.
  if (discovering && Array.from(document.querySelectorAll(
      '[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[popover]')).some(el=>
      visible(el) && /(?:Modell auswählen|Select (?:a )?model|GPT[- ]?\d)/i.test(el.innerText))) return 'menu';

  let best, priority=0, ambiguous=false;
  for (const el of document.querySelectorAll('textarea,input[role="textbox"],[contenteditable]')) {
    if (!visible(el) || el.closest('aside,nav,article,[role="navigation"],[role="search"],[role="searchbox"],[role="dialog"],[role="alertdialog"],[data-message-author-role],[data-testid*="sidebar"],[aria-hidden="true"],[inert],[aria-disabled="true"],[aria-readonly="true"],[readonly],:disabled')) continue;
    if (!el.matches('textarea,input[type="text"],input:not([type])') && !el.isContentEditable) continue;
    if (el.parentElement?.isContentEditable || el.closest('form')?.querySelector('input[type="password"],input[type="email"]')) continue;
    const attr=['aria-label','placeholder','data-placeholder','aria-placeholder'];
    const hints=attr.map(name=>el.getAttribute(name) || '');
    hints.push(el.querySelector('[data-placeholder]')?.getAttribute('data-placeholder') || '');
    if (hints.some(s=>/search|suche|umbenennen|rename|password|passwort/i.test(s))) continue;
    const prompt=!!el.closest('#prompt-textarea,[name="prompt-textarea"],[data-testid="prompt-textarea"],[data-testid="composer-text-input"]');
    const surface=!!el.closest('[data-composer-surface],#composer-background,#composer,[data-testid="composer"],[data-testid="composer-container"],[data-testid="chat-composer"]');
    const hint=hints.some(s=>/^(?:chatgpt fragen|mit chatgpt arbeiten|work with chatgpt|frag(?:e)? chatgpt|nachricht an chatgpt|ask chatgpt|message chatgpt|ask anything|frag mich etwas)\b/i.test(s.trim()));
    const editor=el.matches('.ProseMirror,textarea,[role="textbox"],[data-lexical-editor="true"]');
    if (!prompt && !hint && !(surface && editor)) continue;
    const score=(prompt ? 8 : 0)+(surface ? 4 : 0)+(hint ? 2 : 0)+(el.isContentEditable ? 1 : 0);
    if (score>priority) { priority=score; best=el; ambiguous=false; }
    else if (score===priority) ambiguous=true;
  }
  return ambiguous ? 'ambiguous' : best || 'missing';
}

async function probe(page,discovering=false,expectedPath) {
  const handle=await page.evaluateHandle(editorProbe,{discovering,expectedPath});
  if (handle.asElement()) return handle.asElement();
  try { return await handle.jsonValue(); }
  finally { await handle.dispose(); }
}

// Explicit user review only. Require a real, visible composer in the affected
// tab before releasing a pause. Do not interact with the verification page.
async function checkAccess(page,signal) {
  guard(page,signal);
  const editor=await probe(page);
  if (typeof editor==='string') throw notReady(editor);
  await editor.dispose();
  guard(page,signal);
}

function notReady(state) {
  switch (state) {
    case 'login': return problem(409,'login','ChatGPT zeigt die Anmeldung. Stoppe den Server und nutze „Im Browser anmelden“ oder im Terminal login.');
    case 'challenge': return problem(409,'challenge','ChatGPT erwartet eine Sicherheitsprüfung. Prüfe das Browserfenster und aktualisiere danach die Modelle.');
    case 'ambiguous': return problem(409,'editor_ambiguous','Mehrere Chat-Eingabefelder erkannt. Schließe offene Dialoge und aktualisiere die Modelle.');
    default: return problem(409,'editor_missing','Das Chat-Eingabefeld ist nicht sichtbar. Öffne einen neuen Chat und aktualisiere die Modelle.');
  }
}

async function blankThread(page) {
  const view=await page.evaluate(inspect,{expectedPath:'/'});
  return view.empty===true;
}
const newChatError=()=>problem(409,'new_chat','Kein leerer Chat bestätigt. Bitte im Bridge-Tab „Neuer Chat“ öffnen und die Anfrage erneut senden.');

async function ready(page, signal, discovering=false, fresh=false) {
  const end=Date.now()+(fresh ? 9000 : 25000);
  let previous, since, state;
  while (Date.now()<end) {
    guard(page,signal);
    const value=await probe(page,discovering);
    state=typeof value==='string' ? value : 'editor';
    if (state==='editor') {
      await value.dispose();
      // On a client-side navigation the URL can change before the old
      // messages or editor disappear. Require the whole view to settle.
      if (fresh && !await blankThread(page)) state='previous';
    }
    if (state==='challenge') throw notReady(state);
    if (previous!==state) { previous=state; since=Date.now(); }
    const age=Date.now()-since;
    if (state==='menu' || (state==='editor' && age>=800)) { guard(page,signal); return; }
    // Reading a model menu does not require entering text. The chat action
    // independently requires a single verified editor before filling it.
    if (discovering && state==='missing' && age>=800 && await hasTrigger(page)) {
      guard(page,signal);
      return;
    }
    // Logged-out markup and duplicate editors can briefly coexist with the
    // real composer while the browser hydrates a signed-in session.
    if (state!=='missing' && state!=='previous' && age>=3000) throw notReady(state);
    await sleep(220,null,{signal});
  }
  if (state==='previous') throw newChatError();
  throw notReady(state);
}

async function discover(page,signal) {
  try {
    await ready(page,signal,true);
    return (await menu(page,signal)).map(({id,name})=>({id,name}));
  } catch (e) { throw clean(e,signal); }
}

// As in extension/content.js, inspect only rendered assistant Markdown. The
// surrounding turn may contain temporary status text, reasoning or tool UIs.
function inspect({baseline,prompt,expectedPath,cleared}) {
  if (location.origin!=='https://chatgpt.com') return {changed:true};
  if (expectedPath && (location.pathname.replace(/\/$/,'') || '/')!==expectedPath) return {transition:true};
  // One logical turn can have several nested markers, or a marker only
  // on the enclosing article/section. Do not depend on message parity.
  // A long reply can scroll the question outside the viewport.
  const excluded='[hidden],[inert],[aria-hidden="true"],.sr-only';
  const outsideChat='nav,aside,[role="navigation"],[role="dialog"],[data-testid*="sidebar"]:not(:has(main,[role="main"])), '+
    '[data-composer-surface],#prompt-textarea,[contenteditable="true"]';
  const user='[data-message-author-role="user"],[data-turn="user"],[data-author-role="user"],[data-testid="user-message"]';
  const assistant='[data-message-author-role="assistant"],[data-turn="assistant"],[data-author-role="assistant"],[data-testid="assistant-message"]';
  const wrapper='[data-testid^="conversation-turn-"],[data-turn-id]';
  const bubble='.user-message-bubble-color,[data-testid="user-message-bubble"]';
  const timeline=':is(main,[role="main"],#thread,[data-testid="conversation"])';
  const flatUser='.whitespace-pre-wrap';
  const flatAnswer='.markdown,.prose';
  const ignore='button,[role="button"],[role="toolbar"],[role="menu"],[role="tooltip"],pre,code,blockquote';
  const markers=[user,assistant,wrapper,bubble,timeline+' article',
    timeline+' section:has(> :is(h5,h6).sr-only)',timeline+' :is('+flatUser+','+flatAnswer+')'].join(',');
  function isVisible(el) {
    if (el.closest(excluded)) return false;
    if (el.checkVisibility({opacityProperty:true,visibilityProperty:true})) return true;
    // display:contents has no box of its own. Only accept it if an actual
    // text run or a child is rendered. Never promote a hidden subtree.
    const style=getComputedStyle(el);
    if (style.display!=='contents' || style.visibility!=='visible' || style.opacity==='0') return false;
    let parent=el.parentElement;
    while (parent && getComputedStyle(parent).display==='contents') {
      if (getComputedStyle(parent).opacity==='0') return false;
      parent=parent.parentElement;
    }
    if (parent && !parent.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
    return Array.from(el.childNodes).some(child=>{
      if (child.nodeType===Node.ELEMENT_NODE) return isVisible(child);
      if (child.nodeType!==Node.TEXT_NODE || !child.textContent.trim()) return false;
      const range=document.createRange();
      range.selectNodeContents(child);
      return range.getClientRects().length>0;
    });
  }
  function inside(node,selector) {
    if (node.matches(selector)) return node;
    return Array.from(node.querySelectorAll(selector)).find(isVisible);
  }
  const normalize=value=>value.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();
  function turnRole(node) {
    const u=inside(node,user), a=inside(node,assistant);
    if (u || a) return u && a ? '' : u ? 'user' : 'assistant';
    if (inside(node,bubble)) return 'user';
    if (node.matches(flatAnswer) && !looksLikeReasoningContainer(node,node.closest(timeline))) return 'assistant';
    if (node.matches(flatUser) && !node.closest(flatAnswer) && !looksLikeReasoningContainer(node,node.closest(timeline))) return 'user';
    // Some views only identify the speaker with an accessible heading.
    const heading=node.querySelector('h5.sr-only,h6.sr-only,.sr-only[role="heading"]');
    const label=normalize(heading?.textContent || node.getAttribute('aria-label') || '');
    if (/^(?:du(?: hast gesagt)?|you(?: said)?|user|nutzer)\s*:?$/i.test(label)) return 'user';
    if (/^(?:chatgpt(?: hat gesagt| said)?|assistant|assistent)\s*:?$/i.test(label)) return 'assistant';
    if (node.matches(wrapper)) {
      if (inside(node,'.markdown,.prose')) return 'assistant';
      if (inside(node,'.whitespace-pre-wrap')) return 'user';
    }
    return '';
  }
  const turns=[];
  let occupied=false;
  for (const node of document.querySelectorAll(markers)) {
    if (turns.at(-1)?.node.contains(node) || node.closest(outsideChat) || node.closest(ignore) || !isVisible(node)) continue;
    const role=turnRole(node);
    if (role || node.matches(wrapper)) occupied=true;
    if (!role) continue;
    const keys=[node.dataset.turnId,inside(node,'[data-message-id]')?.dataset.messageId,
      node.dataset.testid?.startsWith('conversation-turn-') ? node.dataset.testid : ''].filter(Boolean);
    turns.push({role,node,keys});
  }
  function messageText(node) {
    if (node.nodeType===Node.TEXT_NODE) return node.textContent;
    if (node.nodeType!==Node.ELEMENT_NODE || node.matches('button,svg,style,script,[role="button"],[role="toolbar"]') ||
        node.matches(excluded) || getComputedStyle(node).display==='none' || getComputedStyle(node).visibility==='hidden') return '';
    if (node.matches('br')) return ' ';
    const text=Array.from(node.childNodes,messageText).join('');
    return node.matches('div,p,li') ? ' '+text+' ' : text;
  }
  const users=turns.filter(turn=>turn.role==='user');
  const answers=turns.filter(turn=>turn.role==='assistant');
  // If the site gives the user bubble no semantic attributes, look for the
  // complete, visible prompt in a *separate* block in the main transcript.
  // Never search response text, controls, a draft or the rest of the page.
  function unmarkedQuestions() {
    const matches=new Set();
    if (!prompt) return [];
    for (const main of document.querySelectorAll(timeline)) {
      if (!isVisible(main) || main.parentElement?.closest(timeline)) continue;
      const walker=document.createTreeWalker(main,NodeFilter.SHOW_TEXT);
      for (let text; (text=walker.nextNode());) {
        const part=normalize(text.nodeValue);
        if (!part || !prompt.startsWith(part)) continue;
        const node=text.parentElement;
        if (!node || node.closest(outsideChat+','+ignore+',textarea,script,style,'+excluded+','+flatAnswer+','+user+','+assistant+','+bubble+','+flatUser)) continue;
        if (!isVisible(node) || turns.some(t=>t.node.contains(node)) || looksLikeReasoningContainer(node,main)) continue;
        for (let el=node; el && el!==main; el=el.parentElement) {
          if (el.querySelector(flatAnswer+','+user+','+assistant+','+outsideChat)) break;
          const value=normalize(messageText(el));
          if (value===prompt) { matches.add(el); break; }
          if (value.length>=prompt.length) break;
        }
      }
    }
    return [...matches];
  }
  // Record only metadata, never old answers, user messages or editor text.
  if (!baseline) return {count:users.length,answers:answers.length,bare:unmarkedQuestions().length,
    keys:turns.flatMap(t=>t.keys),empty:!occupied};
  const alreadyPresent=turn=>turn.keys.some(key=>baseline.keys.includes(key));
  const last=users.at(-1);
  const fresh=last && !alreadyPresent(last) && (users.length>baseline.count ||
      (last.keys.length && baseline.keys.length));
  const evidence={question:!!fresh,answer:answers.length>baseline.answers,
    markdown:!!document.querySelector(timeline+' :is(.markdown,.prose)')};
  let question;
  if (fresh) {
    if (users.length>baseline.count+1) return {mismatch:true};
    const content=inside(last.node,bubble) || inside(last.node,user) || last.node;
    const body=inside(content,flatUser) || content;
    const userText=normalize(messageText(body));
    if (!userText) return evidence; // empty container still hydrating
    if (userText!==prompt) return {mismatch:true};
    question=last.node;
  } else {
    if (!cleared || !evidence.answer) return evidence;
    const bare=unmarkedQuestions();
    if (bare.length!==baseline.bare+1) return evidence;
    question=bare.at(-1);
    evidence.question=true;
  }
  const after=node=>!!(question.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING);
  const following=answers.filter(a=>after(a.node) && !alreadyPresent(a));
  if (following.length>1) return {mismatch:true};
  const waiting={...evidence,submitted:true};
  if (!following.length) return waiting;
  const turn=following[0].node;
  if (question.closest(timeline)!==turn.closest(timeline) || question.contains(turn) || turn.contains(question)) return {mismatch:true};
  if (!fresh && (answers.length!==baseline.answers+1 || turn!==answers.at(-1).node)) return {mismatch:true};
  function looksLikeReasoningContainer(element, assistantNode) {
    let current = element;
    while (current) {
      const attrs = [
        current.id,
        typeof current.className === "string" ? current.className : "",
        current.getAttribute?.("data-testid"),
        current.getAttribute?.("data-state"),
        current.getAttribute?.("aria-label")
      ].filter(Boolean).join(" ").toLowerCase();
      if (/reasoning|thinking|thought|chain[-_ ]?of[-_ ]?thought|analysis/.test(attrs)) return true;
      if (current===assistantNode) break;
      current = current.parentElement;
    }
    return false;
  }

  function finalAnswerRoot(node) {
    if (!node) return null;
    const markdown = [
      '.markdown',
      '[class~="markdown"]',
      '[class*="markdown"]',
      '.prose'
    ].join(',');
    const matches = [node,...node.querySelectorAll(markdown)].filter(element =>
      element.matches(markdown) && isVisible(element) && !looksLikeReasoningContainer(element,node));
    const standard=matches.filter(element=>element.matches(flatAnswer));
    const candidates=standard.length ? standard : matches;
    // Components inside Markdown may themselves use markdown classes.
    // Select a top-level answer rather than returning only its last child.
    const blocks=candidates.filter(element=>!candidates.some(other=>other!==element && other.contains(element)));

    if (blocks.length) {
      // Reasoning UIs may insert an earlier renderable block before the actual
      // final answer. The visible final response is normally the last markdown
      // block in the assistant message.
      return blocks.at(-1);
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
      if (element.getAttribute("aria-hidden") === "true" || !isVisible(element) ||
          looksLikeReasoningContainer(element,element)) return "";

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
  if ([...turn.querySelectorAll('[data-testid="error-message"],[role="alert"]')].some(isVisible)) return {error:true};
  const root = finalAnswerRoot(turn);
  if (!root) return waiting;
  // A standalone Markdown block can have its controls immediately beside it.
  // Only inspect those siblings for completion, never as response text.
  const controls=turn.matches(flatAnswer) && turn.parentElement && !turn.parentElement.contains(question)
    ? turn.parentElement : turn;
  const done = [...controls.querySelectorAll('button:not(pre button)')].some(b=>isVisible(b) &&
    /copy-turn|turn-action|regenerate|neu generieren|good response|bad response|read aloud|vorlesen|antwort kopieren|copy message/i.test(
      [b.dataset.testid,b.getAttribute('aria-label')].join(' ')));
  const busy = !!controls.querySelector('.result-streaming, [aria-busy="true"], [data-is-streaming="true"]') ||
    controls.matches('.result-streaming, [aria-busy="true"], [data-is-streaming="true"]');
  const idle = [...document.querySelectorAll('[data-composer-surface] button')].some(b=>isVisible(b) &&
    /voice|sprache|diktiere|diktat|microphone|mikrofon/i.test([b.dataset.testid,b.getAttribute('aria-label')].join(' ')));
  return {submitted:true, text:normalizeMarkdown(domToMarkdown(root)), done, busy, idle, links:!!root.querySelector('a[href]')};
}

// Only an actual navigation control can start a chat. Exclude buttons in
// responses, links to older conversations named "New chat" and popup links.
function newChatControl() {
  const named=/^(?:Neuer Chat|New chat)$/i;
  const known=/^(?:create-)?new-chat(?:-button|-link)?$/;
  let best,score=0,ambiguous=false;
  for (const el of document.querySelectorAll('a[href],button,[role="button"],[role="link"]')) {
    if (el.closest('article,[data-message-author-role],[data-turn],[data-testid^="conversation-turn-"],[contenteditable],[role="dialog"],[role="menu"],form,[hidden],[inert],[aria-hidden="true"],:disabled,[aria-disabled="true"],[download]')) continue;
    if (!el.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
    const link=el.closest('a');
    if (link) {
      const target=link.target || document.querySelector('base[target]')?.target;
      if (link.href!=='https://chatgpt.com/' || target && target.toLowerCase()!=='_self') continue;
    }
    const explicit=known.test(el.dataset.testid || '');
    const nav=el.closest('nav,aside,header,[role="navigation"],[data-testid*="sidebar"],[id*="sidebar"]');
    if (!explicit && !nav && el.closest('main')) continue;
    // The accessible name may include a <kbd> shortcut on a single line.
    const text=el.cloneNode(true);
    for (const key of text.querySelectorAll('kbd,[aria-hidden="true"]')) key.remove();
    const labels=[el.getAttribute('aria-label'),el.title,(el.innerText||'').trim().split('\n')[0],text.textContent];
    if (!explicit && !labels.some(text=>text && named.test(text.trim()))) continue;
    const points=explicit ? 3 : nav ? 2 : 1;
    if (points>score) {best=el; score=points; ambiguous=false;}
    else if (points===score) ambiguous=true;
  }
  return ambiguous ? null : best || null;
}

async function checkIdle(page) {
  if (await page.locator(stop+', .result-streaming:visible, [data-is-streaming="true"]:visible').count())
    throw problem(409,'busy','In diesem Chat läuft bereits eine Antwort.');
}

async function checkDraft(page) {
  const editor = await probe(page);
  if (typeof editor==='string') throw notReady(editor);
  const draft = await editor.evaluate(el=>{
    const box=el.closest('[data-composer-surface],#composer-background,#composer,[data-testid*="composer-container"],form');
    return !!(el.value??el.innerText).replace(/[\u200b\ufeff]/g,'').trim() ||
      [...box?.querySelectorAll('input[type="file"]') || []].some(input=>input.files?.length);
  });
  if (draft || await page.locator(':is([data-composer-surface],#composer-background,#composer,[data-testid="composer-container"],form) :is([data-testid*="remove-file"],[data-testid*="attachment"]:not(button),[aria-label*="Remove file" i],[aria-label*="Datei entfernen" i]):visible').count()) {
    await editor.dispose();
    throw problem(409,'draft','Im Chat ist bereits ein Entwurf vorhanden. Bitte zuerst prüfen.');
  }
  return editor;
}

// Both mapped follow-ups and fresh requests reuse the Bridge tab. Validate
// the current composer *before* any switch could discard somebody's draft.
async function prepareChat(page,{route,signal}) {
  try {
    guard(page,signal);
    const origin=page.url();
    await checkIdle(page);
    await (await checkDraft(page)).dispose();
    guard(page,signal);
    if (origin!==page.url()) throw problem(409,'navigation','Der aktive Chat hat sich geändert. Bitte den Verlauf prüfen.');
    if (route || await blankThread(page)) return;
    const control=await page.evaluateHandle(newChatControl);
    try {
      const button=control.asElement();
      if (!button) throw newChatError();
      guard(page,signal);
      if (origin!==page.url()) throw newChatError();
      await button.click({timeout:3000});
    } finally { await control.dispose(); }
    await ready(page,signal,false,true);
    await checkIdle(page);
    await (await checkDraft(page)).dispose();
    guard(page,signal);
    if (!await blankThread(page)) throw newChatError();
  } catch(e) { throw clean(e,signal); }
}

async function chat(page, {model, prompt, signal, onSnapshot, route}) {
  try {
    if (!normalize(prompt)) throw problem(400,'empty','Die Nachricht ist leer.');
    const initial=guard(page,signal);
    const path=route===undefined ? initial : route || '/';
    function checkChat() {
      if (guard(page,signal)!==path) throw moved();
    }
    async function checkTarget(wait=false,checkPrompt) {
      // Reuse the same rendered turn detection for hydration, draft
      // protection, the pre-click baseline and all subsequent reads.
      const end=Date.now()+(wait ? 15000 : 0);
      for (;;) {
        checkChat();
        const view=await page.evaluate(inspect,{expectedPath:path,prompt:checkPrompt});
        checkChat();
        if (view.changed || view.transition) throw moved();
        if (route==='' && !view.empty) throw newChatError();
        if (!route || view.count || view.answers) return view;
        if (Date.now()>=end) throw problem(409,'conversation','Der gespeicherte Chat ist nicht verfügbar. Bitte im Browser prüfen.');
        await sleep(250,null,{signal});
      }
    }
    checkChat();
    await ready(page,signal);
    await checkTarget(true);
    await checkIdle(page);
    if (model) {
      await (await checkDraft(page)).dispose();
      await select(page,model,signal);
    }
    checkChat();
    await checkIdle(page);
    await checkTarget();
    const wanted = normalize(prompt);
    const editor=await checkDraft(page);
    let submit,current,baseline;
    try {
      checkChat();
      await editor.fill(prompt,{timeout:3500});
      await sleep(300,null,{signal});
      submit=await page.locator(send).first().elementHandle({timeout:5000});
      current=await probe(page);
      if (typeof current==='string') throw notReady(current);
      if (!await current.evaluate((el,original)=>el===original,editor) ||
          normalize(await editor.evaluate(el=>el.value??el.innerText))!==wanted ||
          await page.locator(stop).count())
        throw problem(409,'input','Die Eingabe konnte nicht bestätigt werden. Keine Nachricht gesendet.');
      baseline=await checkTarget(false,wanted);
      await submit.click({timeout:3500});
    } finally {
      // The page can now outlive thousands of requests.
      await Promise.all([editor,submit,current].filter(handle=>handle?.dispose).map(handle=>handle.dispose()));
    }
    const started = Date.now();
    const readRoute=replyRoute(path,started);
    let prior = '', stable = 0, idle = 0;
    let cleared=false, dispatchSeen=false, quietSince=started;
    let matched=false;
    while (Date.now()-started<10*60*1000) {
      await sleep(250,null,{signal});
      const expectedPath=readRoute(page,signal,Date.now());
      if (!expectedPath) { idle=stable=0; continue; }
      let state,editorPresent;
      try {
        const candidate=await probe(page,false,expectedPath);
        if (candidate==='challenge' || candidate==='login') throw notReady(candidate);
        if (candidate==='transition') { idle=stable=0; continue; }
        editorPresent=typeof candidate!=='string';
        if (editorPresent) {
          try {
            // Return a boolean, never the draft or an autocomplete suggestion.
            if (!cleared) cleared=await candidate.evaluate(el=>!(el.value??el.innerText).replace(/[\u200b\ufeff]/g,'').trim());
          } finally { await candidate.dispose(); }
        }
        state=await page.evaluate(inspect,{baseline,prompt:wanted,expectedPath,cleared});
      } catch(e) {
        // A document swap can invalidate Playwright's read handles. Never
        // repeat the submit operation. The next poll revalidates the origin.
        if (Date.now()-started<15000 && /execution context was destroyed|cannot find context with specified id/i.test(e?.message)) {
          readRoute(page,signal,Date.now());
          idle=stable=0;
          continue;
        }
        throw e;
      }
      const now=Date.now();
      if (readRoute(page,signal,now)!==expectedPath || state.transition) {
        idle=stable=0;
        continue;
      }
      if (state.error) throw problem(502,'answer','ChatGPT meldet einen Fehler. Bitte den Verlauf im Browser prüfen.');
      if (state.changed || state.mismatch) throw problem(409,'changed','Der Chat hat sich unerwartet geändert. Bitte den Verlauf prüfen.');
      // A cleared composer plus generation or a pinned conversation can
      // confirm dispatch even if the user wrapper has vanished. Never use
      // these signals alone to authorize returning text from the page.
      const generating=!!await page.locator(stop).count();
      if (readRoute(page,signal,Date.now())!==expectedPath) { idle=stable=0; continue; }
      dispatchSeen ||= cleared && (generating || expectedPath!==path);
      matched ||= !!state.submitted;
      if (generating) quietSince=now;
      if (!matched && now-quietSince>20000) {
        const info='Frage '+Number(!!state.question)+', Antwort '+Number(!!state.answer)+
          ', Markdown '+Number(!!state.markdown)+', Eingabe geleert '+Number(cleared)+'.';
        throw problem(504,dispatchSeen ? 'reply_unmatched' : 'submit',
          (dispatchSeen ? 'Versand erkannt. Die Antwort ließ sich nicht sicher zuordnen. ' :
          'Versand nicht bestätigt. ')+info+' Bitte den Chat prüfen. Keine automatische Wiederholung.');
      }
      if (!state.text) { idle = stable = 0; continue; }
      if (state.text!==prior) {
        prior = state.text;
        stable = now;
        await onSnapshot?.(prior);
      }
      stable ||= now;
      if (!editorPresent || state.busy || generating) idle = 0;
      else idle ||= now;
      const settle = Math.max(state.links ? 8500 : 0, state.done ? 3000 : state.idle ? 6500 : 18000);
      if (idle && now-Math.max(idle,stable)>=settle && readRoute(page,signal,Date.now())===expectedPath) return prior;
    }
    throw problem(504,'timeout','Zeitlimit für die ChatGPT-Antwort überschritten.');
  } catch(e) { throw clean(e,signal); }
}

module.exports = {discover,prepareChat,chat,option,guard,checkAccess,conversation,replyRoute};
