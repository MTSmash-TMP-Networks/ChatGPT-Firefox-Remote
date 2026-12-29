'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {read,write} = require('./profile.cjs');
const pageAdapter = require('./page.cjs');

const HOME = 'https://chatgpt.com/';
const AUTO = 'chatgpt-browser';
const problem = (code,message,status=503)=>Object.assign(new Error(message), {code:'browser_'+code,status});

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
    return await chromium.launchPersistentContext(path.join(home,'browser'), {
      executablePath, headless, chromiumSandbox:true, viewport:null, acceptDownloads:false,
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
function makePrompt(messages, followUp) {
  if (followUp || messages.length===1) return messages.at(-1).content;
  const labels={user:'Nutzer',assistant:'Assistent',system:'Anweisung',developer:'Anweisung'};
  return messages.map(({role,content})=>labels[role]+':\n'+content).join('\n\n');
}

function createBrowser({home,headless=false,launcher=launch,adapter=pageAdapter}) {
  const location = path.join(home,'conversations.json');
  let context, login, last, opening, catalog = [], tail=Promise.resolve(), lifetime;
  const isOpen = ()=>Boolean(context);
  const closed = ()=>problem('closed','Bitte den Bridge-Browser öffnen und bei ChatGPT anmelden.');
  async function navigate(page,url) {
    await page.goto(url,{waitUntil:'domcontentloaded', timeout:45000});
  }
  async function open() {
    if (opening) return opening;
    opening = (async()=>{
      if (!context) {
        const session = await launcher(home,headless);
        lifetime = new AbortController();
        context = session;
        session.on('close',()=>{
          if (context===session) {
            lifetime.abort();
            context=login=last=undefined;
            catalog=[];
          }
        });
        login=context.pages().find(p=>p.url()==='about:blank');
      }
      if (!login || login.isClosed()) login=await context.newPage();
      await login.bringToFront();
      if (login.url()==='about:blank') await navigate(login,HOME);
    })().catch(e=>{
      if (e.code?.startsWith('browser_')) throw e;
      throw problem('open','ChatGPT konnte nicht geöffnet werden. Prüfe Netzwerk und Browserfenster.');
    }).finally(()=>{opening=undefined;});
    return opening;
  }
  async function close() {
    await opening?.catch(()=>{});
    lifetime?.abort();
    const old = context;
    context=login=last=undefined;
    catalog=[];
    await old?.close().catch(()=>{});
  }

  // Model selection and sending form one operation. Two requests must never
  // race over ChatGPT's account-wide model picker or the same conversation.
  function enqueue(signal,work) {
    if (!context) return Promise.reject(closed());
    const session=context;
    const stop = signal ? AbortSignal.any([signal,lifetime.signal]) : lifetime.signal;
    const result = tail.then(async()=>{
      if (session!==context) throw closed();
      stop.throwIfAborted();
      try { return await work(session,stop); }
      catch(e) {
        if (e.code?.startsWith('browser_') || stop.aborted) throw e;
        throw problem('page','Die ChatGPT-Seite ist nicht bereit. Prüfe die Anmeldung und mögliche Hinweise im Browser.',502);
      }
    });
    tail=result.catch(()=>{});
    return result;
  }
  function listModels(signal) {
    return enqueue(signal,async(session,stop)=>{
      const page = await session.newPage();
      const cancel = ()=>page.close().catch(()=>{});
      stop.addEventListener('abort',cancel,{once:true});
      try {
        await navigate(page,HOME);
        const choices=await adapter.discover(page,stop);
        catalog=[{id:AUTO,name:'Aktuelle Browserauswahl'},...choices];
        return catalog;
      } finally {
        stop.removeEventListener('abort',cancel);
        await cancel();
      }
    });
  }
  function chat({model,messages,task,chatId,signal,onSnapshot}) {
    return enqueue(signal,async(session,stop)=>{
      const choice = model===AUTO ? null : catalog.find(m=>m.id===model);
      if (choice===undefined) throw problem('model','Unbekannte Modell-ID. Bitte zuerst die Modellliste aktualisieren.',400);
      const id = chatId && !task ? createHash('sha256').update(chatId).digest('hex') : '';
      const mappings = id ? JSON.parse(read(location)||'{}') : {};
      const stored = mappings[id]?.route;
      const route = id && stored && conversation(HOME.slice(0,-1)+stored);
      const page=await session.newPage();
      const cancel=()=>page.close().catch(()=>{});
      stop.addEventListener('abort',cancel,{once:true});
      let keep=false;
      try {
        await navigate(page,route ? HOME.slice(0,-1)+route : HOME);
        if (route) {
          // A SPA can hydrate after DOMContentLoaded. Do not send into an empty or redirected thread.
          await page.locator('[data-message-author-role="user"]').first().waitFor({state:'visible', timeout:15000}).catch(()=>{});
          if (conversation(page.url())!==route || !await page.locator('[data-message-author-role="user"]').first().isVisible())
            throw problem('conversation','Gespeicherter Chat nicht verfügbar. Anmeldung prüfen oder einen neuen Chat beginnen.',409);
        }
        stop.throwIfAborted();
        const text=await adapter.chat(page,{model:choice,prompt:makePrompt(messages,Boolean(route)),signal:stop,onSnapshot});
        stop.throwIfAborted();
        const next=conversation(page.url());
        if (id && next) {
          mappings[id]={route:next,time:Date.now()};
          const recent=Object.entries(mappings).sort((a,b)=>b[1].time-a[1].time).slice(0,500);
          write(location,JSON.stringify(Object.fromEntries(recent)));
        }
        if (!task) {
          const previous=last;
          last={page,url:page.url()};
          keep=true;
          if (previous && !previous.page.isClosed() && previous.page.url()===previous.url) {
            const empty=await previous.page.locator('#prompt-textarea').first().evaluate(
              el=>!(el.value ?? el.innerText).trim(),undefined,{timeout:1000}).catch(()=>false);
            if (empty) await previous.page.close().catch(()=>{});
          }
        }
        return text;
      } finally {
        stop.removeEventListener('abort',cancel);
        if (!keep) await cancel();
      }
    });
  }
  return {open,close,isOpen,listModels,chat};
}

module.exports={createBrowser,findBrowser,conversation,makePrompt,launch};
