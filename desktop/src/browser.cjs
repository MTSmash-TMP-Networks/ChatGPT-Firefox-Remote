'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {createHash,randomUUID} = require('node:crypto');
const {spawn} = require('node:child_process');
const {read,write} = require('./profile.cjs');
const pageAdapter = require('./page.cjs');

const HOME = 'https://chatgpt.com/';
const AUTO = 'chatgpt-browser';
const problem = (code,message,status=503)=>Object.assign(new Error(message), {code:'browser_'+code,status});
const profileDir = home=>path.join(home,'browser');
const profileArg = '--profile-directory=Default';
const inUse = ()=>problem('profile_busy','Das Browserprofil wird bereits verwendet. Schließe zuerst das Anmeldefenster oder die andere Bridge-Instanz. Auf dem Mac mit ⌘Q beenden.',409);

// Chromium can forward a second launch to an existing process. Never open
// a manual sign-in tab in another Bridge instance's controlled browser.
function reserve(home) {
  const file=path.join(home,'browser.lock');
  const nonce=randomUUID();
  const previous=read(file);
  if (previous!==undefined) {
    const pid=Number(previous.split(':')[0]);
    if (!Number.isSafeInteger(pid) || pid<=0) throw inUse();
    try { process.kill(pid,0); throw inUse(); }
    catch(e) { if (e.code!=='ESRCH') throw inUse(); }
    if (read(file)!==previous) throw inUse();
    fs.unlinkSync(file);
  }
  let owner=process.pid+':'+nonce;
  write(file,owner,true);
  if (read(file)!==owner) throw inUse();
  return {
    handOff(pid) {
      if (!Number.isInteger(pid) || pid<=0) return;
      const next=pid+':'+nonce;
      write(file,next);
      owner=next;
    },
    release() {
      try { if (read(file)===owner) fs.unlinkSync(file); }
      catch { /* A stale lock is checked on the next launch. */ }
    }
  };
}

function findBrowser() {
  const env = process.env;
  const candidates = process.platform === 'win32' ?
    [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean).flatMap(root=>
      ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe','Chromium/Application/chrome.exe']
        .map(bin=>path.join(root,bin))) :
    process.platform === 'darwin' ? ['/Applications',path.join(os.homedir(),'Applications')].flatMap(root=>
      ['Google Chrome','Microsoft Edge','Chromium'].map(app=>path.join(root,app+'.app','Contents/MacOS',app))) :
    ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/usr/bin/microsoft-edge-stable','/usr/bin/microsoft-edge',
      '/usr/bin/chromium','/usr/bin/chromium-browser','/snap/bin/chromium'];
  const file = (env.TMP_BRIDGE_BROWSER ? [env.TMP_BRIDGE_BROWSER] : candidates).find(f=>path.isAbsolute(f) && fs.existsSync(f));
  if (!file) throw problem('missing','Bitte Chrome, Edge oder Chromium installieren oder TMP_BRIDGE_BROWSER auf die Programmdatei setzen.');
  return file;
}
async function launch(home,headless) {
  const executablePath = findBrowser();
  try {
    const {chromium} = require('playwright-core');
    // A private pipe, no network debugging port, no attachment to an everyday profile.
    return await chromium.launchPersistentContext(profileDir(home), {
      executablePath, headless, chromiumSandbox:true, viewport:null, acceptDownloads:false,
      args:[profileArg],
      ignoreDefaultArgs:['--password-store=basic','--use-mock-keychain'],
      handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false
    });
  } catch {
    throw problem('start','Browserstart fehlgeschlagen. Prüfe Installation, grafische Sitzung und ob das Bridge-Profil bereits geöffnet ist.');
  }
}

// Only validated conversation paths are ever reopened. No client-supplied URLs.
function conversation(url) {
  try {
    const u = new URL(url);
    if (u.origin===new URL(HOME).origin && /^\/c\/[a-zA-Z0-9_-]{6,128}$/.test(u.pathname)) return u.pathname;
  } catch {}
  return '';
}
function usableTab(page) {
  return page && !page.isClosed() && (/^https:\/\/chatgpt\.com\/(?:[?#].*)?$/.test(page.url()) || Boolean(conversation(page.url())));
}
function makePrompt(messages, followUp) {
  if (followUp || messages.length===1) return messages.at(-1).content;
  const labels={user:'Nutzer',assistant:'Assistent',system:'Anweisung',developer:'Anweisung'};
  return messages.map(({role,content})=>labels[role]+':\n'+content).join('\n\n');
}

function createBrowser({home,headless=false,launcher=launch,adapter=pageAdapter,loginSpawn=spawn}) {
  const location = path.join(home,'conversations.json');
  let context, landing, opening, manual, catalog = [], tail=Promise.resolve(), lifetime;
  let held;
  const pausedCode = ()=>held?.error.code || '';
  function holdForReview(page,error) {
    if (!['browser_challenge','browser_blocked','browser_rate_limit'].includes(error?.code)) return false;
    // Keep only the page and a public error. Never save a pending prompt for replay.
    const reason = error.code==='browser_challenge' ? 'Sicherheitsprüfung' :
      error.code==='browser_blocked' ? 'Zugriff verweigert (403)' : 'Anfragelimit erreicht (429)';
    const action = headless ? 'Bitte den Terminaldienst stoppen und den Zugang manuell prüfen.' :
      'Bitte den betroffenen Tab in der Bridge prüfen.';
    held={page,error:problem(error.code.slice('browser_'.length),reason+'. Chats pausiert. '+action+' Keine automatische Wiederholung.',error.status)};
    if (!headless && !page.isClosed()) page.bringToFront().catch(()=>{});
    return true;
  }
  function reviewPage() {
    if (held.page.isClosed()) throw problem('review_closed','Der betroffene Tab wurde geschlossen. Bitte die Bridge beenden und neu starten.',409);
    return held.page;
  }
  const isOpen = ()=>Boolean(context);
  const isSigningIn = ()=>Boolean(manual);
  const closed = ()=>problem('closed','Bitte nach der Anmeldung die Bridge öffnen.');
  // The user signs in directly in a regular browser. No Playwright, debugging
  // endpoint, credential entry, cookie import, page inspection or login polling.
  async function login() {
    if (manual || context || opening) throw inUse();
    const executable=findBrowser();
    const lock=reserve(home);
    const failed=()=>problem('login_start','Anmeldefenster konnte nicht geöffnet werden. Prüfe Browser und grafische Sitzung.');
    try {
      const child=loginSpawn(executable,[
        '--user-data-dir='+profileDir(home),profileArg,'--no-first-run','--no-default-browser-check',
        '--disable-background-mode','--new-window',HOME
      ],{stdio:'ignore',shell:false});
      manual=child;
      let finish;
      const closed=new Promise(resolve=>{finish=resolve;});
      function done(code) {
        if (manual!==child) return;
        manual=undefined;
        lock.release();
        finish(code);
      }
      child.once('exit',done);
      child.once('error',()=>done(null));
      await new Promise((resolve,reject)=>{
        child.once('spawn',resolve);
        child.once('error',reject);
      });
      if (manual===child) lock.handOff(child.pid);
      return {closed};
    } catch {
      if (!manual) lock.release();
      throw failed();
    }
  }
  function accessError(response) {
    if (response?.headers?.()['cf-mitigated']==='challenge')
      return problem('challenge','Cloudflare fordert eine Sicherheitsprüfung an. Bitte prüfe das Browserfenster.',409);
    if (response?.status?.()===403)
      return problem('blocked','Zugriff verweigert (HTTP 403). Beachte den Hinweis auf der Seite. Die Bridge hält an.',403);
    if (response?.status?.()===429)
      return problem('rate_limit','Anfragelimit erreicht (HTTP 429). Bitte beachte die angezeigte Wartezeit.',429);
  }
  async function navigate(page,url) {
    const error=accessError(await page.goto(url,{waitUntil:'domcontentloaded', timeout:45000}));
    if (error) throw error;
  }
  async function open({focusOnly=false}={}) {
    if (manual) throw inUse();
    if (opening) return opening;
    opening = (async()=>{
      if (held) return reviewPage().bringToFront();
      if (focusOnly) {
        if (!context || !landing || landing.isClosed()) throw closed();
        return landing.bringToFront();
      }
      if (!context) {
        const lock=reserve(home);
        let session;
        try { session=await launcher(home,headless); }
        catch(e) { lock.release(); throw e; }
        lifetime = new AbortController();
        context = session;
        session.on('close',()=>{
          lock.release();
          if (context===session) {
            lifetime.abort();
            context=landing=held=undefined;
            catalog=[];
          }
        });
        // Only the dedicated Bridge profile is in scope. Bind once and never
        // adopt a different tab while processing client requests.
        const pages=session.pages();
        const restored=pages.filter(usableTab);
        landing=restored.length===1 ? restored[0] : pages.find(p=>p.url()==='about:blank');
        if (!landing) landing=await session.newPage();
        await landing.bringToFront();
        if (landing.url()==='about:blank') await navigate(landing,HOME);
        return;
      }
      if (!landing || landing.isClosed()) throw problem('closed','Der Bridge-Tab wurde geschlossen. Bitte die Bridge neu starten.',409);
      await landing.bringToFront();
    })().catch(e=>{
      if (/^browser_/.test(e?.code)) throw e;
      throw problem('open','ChatGPT konnte nicht geöffnet werden. Prüfe Netzwerk und Browserfenster.');
    }).finally(()=>{opening=undefined;});
    return opening;
  }
  async function close() {
    await opening?.catch(()=>{});
    lifetime?.abort();
    const old = context;
    context=landing=held=undefined;
    catalog=[];
    await old?.close().catch(()=>{});
  }

  // Every operation uses the same dedicated tab. Hold the queue through
  // navigation, model selection, submission and the last rendered answer.
  function enqueue(signal,work,reviewing) {
    if (!context) return Promise.reject(closed());
    const session=context, page=landing;
    const notice=new AbortController();
    const stop=AbortSignal.any([lifetime.signal,notice.signal,...(signal ? [signal] : [])]);
    const result=tail.then(async()=>{
      if (session!==context || page!==landing) throw closed();
      stop.throwIfAborted();
      if (held) {
        // A refresh queued before a pause cannot release it.
        if (held!==reviewing) throw held.error;
        reviewPage();
      }
      if (!usableTab(page))
        throw problem('page','Öffne ChatGPT im Bridge-Tab. Falls du ihn geschlossen hast, starte die Bridge neu.',409);

      // A click can also cause a document navigation. Apply the same stop
      // conditions as goto, ignoring subresources, frames and response bodies.
      const onResponse=response=>{
        if (!response.request().isNavigationRequest() || response.frame()!==page.mainFrame()) return;
        const error=accessError(response);
        if (error) notice.abort(error);
      };
      page.on('response',onResponse);
      try {
        const value=await work(page,stop);
        stop.throwIfAborted();
        return value;
      } catch(e) {
        const error=notice.signal.aborted ? notice.signal.reason : e;
        if (session===context && holdForReview(page,error)) throw held.error;
        if (stop.aborted || /^browser_/.test(error?.code)) throw error;
        throw problem('page','Die ChatGPT-Seite ist nicht bereit. Prüfe die Anmeldung und mögliche Hinweise im Browser.',502);
      } finally {
        page.off('response',onResponse);
      }
    });
    tail=result.catch(()=>{});
    return result;
  }

  function listModels(signal,{landingOnly=false,review=false}={}) {
    const reviewing=review && held;
    return enqueue(signal,async(page,stop)=>{
      // Discovery never navigates, even when only the default model exists.
      if (reviewing || landingOnly) await adapter.checkAccess(page,stop);
      const choices=await adapter.discover(page,stop);
      if (reviewing || landingOnly) await adapter.checkAccess(page,stop);
      stop.throwIfAborted();
      if (!usableTab(page)) throw problem('page','Der Bridge-Tab hat sich geändert. Bitte ChatGPT prüfen.',409);
      if (reviewing) held=undefined;
      catalog=[{id:AUTO,name:'Aktuelle Browserauswahl'},...choices];
      return catalog;
    },reviewing);
  }

  function chat({model,messages,task,chatId,signal,onSnapshot}) {
    if (held) return Promise.reject(held.error);
    return enqueue(signal,async(page,stop)=>{
      const choice = model===AUTO ? null : catalog.find(m=>m.id===model);
      if (choice===undefined) throw problem('model','Unbekannte Modell-ID. Bitte zuerst die Modellliste aktualisieren.',400);
      const id = chatId && !task ? createHash('sha256').update(chatId).digest('hex') : '';
      const mappings = id ? JSON.parse(read(location)||'{}') : {};
      const stored = mappings[id]?.route;
      const route = stored ? conversation(HOME.slice(0,-1)+stored) : '';
      // Check for drafts and running replies before leaving the current view.
      // Independent requests start via the site's own New Chat control.
      await adapter.prepareChat(page,{route,signal:stop});
      stop.throwIfAborted();
      if (route) {
        if (conversation(page.url())!==route) await navigate(page,HOME.slice(0,-1)+route);
        stop.throwIfAborted();
        // Wait for a restored thread to hydrate. Never send a follow-up to
        // an empty editor or to a different conversation after a redirect.
        const first=page.locator('[data-message-author-role="user"]').first();
        await first.waitFor({state:'visible', timeout:15000}).catch(()=>{});
        stop.throwIfAborted();
        if (conversation(page.url())!==route || !await first.isVisible())
          throw problem('conversation','Gespeicherter Chat nicht verfügbar. Anmeldung prüfen oder einen neuen Chat beginnen.',409);
      }
      stop.throwIfAborted();
      const text=await adapter.chat(page,{route,model:choice,prompt:makePrompt(messages,Boolean(route)),signal:stop,onSnapshot});
      stop.throwIfAborted();
      const next=conversation(page.url());
      if (id && next) {
        mappings[id]={route:next,time:Date.now()};
        const recent=Object.entries(mappings).sort((a,b)=>b[1].time-a[1].time).slice(0,500);
        write(location,JSON.stringify(Object.fromEntries(recent)));
      }
      return text;
    });
  }
  return {login,isSigningIn,open,close,isOpen,listModels,chat,pausedCode};
}

module.exports={createBrowser,findBrowser,conversation,makePrompt,launch};
