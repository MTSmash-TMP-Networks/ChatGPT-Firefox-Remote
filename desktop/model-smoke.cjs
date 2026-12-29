'use strict';

// Local German composer fixture. Only the button by the editor opens the
// model picker. Its caption abbreviates the selected model and includes effort.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {discover}=require('./src/page.cjs');
const {createBrowser}=require('./src/browser.cjs');
const {startBridge}=require('./src/server.cjs');

const names=['Standard','GPT-6.3 Astra','GPT-6.2 Sol','GPT-6.1 Terra','GPT-6 Luna','GPT-5.4'];
const html=`<!DOCTYPE html><html lang="de"><meta charset="utf-8">
<style>
[role="menu"] {position:absolute; top:160px; left:300px; width:180px}
#legacy {left:480px}
[role="menu"] > div {padding:6px}
</style>
<header><button aria-haspopup="menu" id="workspace">ChatGPT</button></header>
<nav><a data-testid="create-new-chat-button" href="/">Neuer Chat</a></nav>
<main><h1>Was steht heute an?</h1>
<div data-composer-surface>
  <button id="tools" aria-haspopup="menu">+</button>
  <div class="ProseMirror" role="textbox" data-placeholder="ChatGPT fragen" contenteditable="true"><p><br></p></div>
  <button id="choose" aria-haspopup="menu" aria-controls="choices" aria-expanded="false">6.2 Sol Hoch</button>
  <button id="mic" aria-label="Mikrofon">🎤</button>
  <button aria-label="Nachricht senden">Senden</button>
</div></main>
<div role="menu" id="choices" hidden>
  <div>Modell auswählen</div>
  <div role="menuitemradio" aria-checked="true">Standard</div>
  <div role="menuitemradio" aria-checked="false">GPT-6.3 Astra</div>
  <div role="menuitemradio" aria-checked="false">GPT-6.2 Sol</div>
  <div role="menuitemradio" aria-checked="false">GPT-6.1 Terra</div>
  <div role="menuitemradio" aria-checked="false">GPT-6 Luna</div>
  <div role="menuitem" id="more" aria-controls="legacy" aria-expanded="false" aria-haspopup="menu">Ältere Modelle</div>
</div>
<div role="menu" id="legacy" hidden>
  <div role="menuitemradio" aria-checked="false">GPT-5.4</div>
  <div role="menuitemradio" aria-disabled="true">GPT-5 Gesperrt</div>
  <div role="menuitem">Einstellungen</div>
</div>
<script>
  const byId=id=>document.getElementById(id);
  const picker=byId('choose'),menu=byId('choices'),sub=byId('legacy'),more=byId('more');
  for(const id of ['workspace','mic','tools']) byId(id).onclick=()=>report('wrong:'+id);
  function expand(button, popup, open) {
    popup.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
  }
  function toggle(open) {
    expand(more,sub,false);
    expand(picker,menu,open);
  }
  picker.onclick=()=>toggle(menu.hidden);
  more.onmouseenter=more.onclick=()=>expand(more,sub,true);
  document.onkeydown=e=>{
    if(e.key==='Escape') {
      if(!sub.hidden) expand(more,sub,false);
      else toggle(false);
    }
  };
  let active='Standard';
  const options=document.querySelectorAll('[role=menuitemradio]');
  for(const row of options) row.onclick=()=>{
    if(row.getAttribute('aria-disabled')==='true') return report('wrong:disabled');
    for(const other of options) other.setAttribute('aria-checked',String(other===row));
    active=row.innerText;
    picker.innerText=active==='Standard'?'6.2 Sol Hoch':active.replace(/^GPT-/,'')+' Hoch';
    toggle(false);
  };
  const editor=document.querySelector('.ProseMirror');
  window.newChats=0;
  document.querySelector('nav a').onclick=event=>{
    event.preventDefault();
    window.newChats++;
    history.pushState(null,'','/');
    document.querySelectorAll('main article').forEach(turn=>turn.remove());
  };
  document.querySelector('[aria-label="Nachricht senden"]').onclick=()=>{
    report('send:'+active);
    const user=document.createElement('article');
    user.dataset.messageAuthorRole='user';
    user.innerText=editor.innerText;
    editor.replaceChildren();
    const assistant=document.createElement('article');
    assistant.dataset.messageAuthorRole='assistant';
    assistant.innerHTML='<div class="markdown"></div><button data-testid="copy-turn-action-button">Kopieren</button>';
    assistant.firstChild.textContent='Aktiv '+active;
    document.querySelector('main').append(user,assistant);
  };
</script></html>`;

async function smoke() {
  const executablePath=process.env.TMP_BRIDGE_BROWSER;
  const chrome=await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-picker-'));
  const actions=[];
  let context,server;
  const browser=createBrowser({home,launcher:async()=>{
    context=await chrome.newContext({serviceWorkers:'block'});
    await context.exposeFunction('report',action=>actions.push(action));
    await context.route('**/*',route=>route.request().url()==='https://chatgpt.com/' ?
      route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort());
    return context;
  }});
  try {
    await browser.open();
    const page=context.pages()[0];
    const closed=await discover(page,AbortSignal.timeout(30000));
    assert.deepEqual(closed.map(m=>m.name).sort(),[...names].sort());
    assert.equal(new Set(closed.map(m=>m.id)).size,names.length);
    assert.deepEqual(actions,[]);
    if(await page.locator('#choices').isHidden()) await page.locator('#choose').click();
    const open=await discover(page,AbortSignal.timeout(30000));
    assert.deepEqual(open,closed);
    assert.deepEqual(actions,[]);

    const localKey='fixture-only-local-model-choices';
    server=await startBridge({browser,localKey,port:0});
    const base='http://127.0.0.1:'+server.port+'/v1';
    const headers={'Authorization':'Bearer '+localKey,'Content-Type':'application/json'};
    const catalog=await (await fetch(base+'/models',{headers,signal:AbortSignal.timeout(30000)})).json();
    assert.ok(catalog.data?.some(m=>m.id==='chatgpt-browser'),JSON.stringify(catalog));
    assert.deepEqual(catalog.data.filter(m=>m.id!=='chatgpt-browser').map(m=>m.name).sort(),[...names].sort());
    for(const name of names) {
      const model=catalog.data.find(m=>m.name===name).id;
      const res=await fetch(base+'/chat/completions',{method:'POST',headers,signal:AbortSignal.timeout(45000),
        body:JSON.stringify({model,messages:[{role:'user',content:'Welches Modell?'}]})});
      const answer=await res.json();
      assert.equal(answer.choices?.[0]?.message?.content,'Aktiv '+name,JSON.stringify(answer));
    }
    assert.deepEqual(actions,names.map(name=>'send:'+name));
    assert.equal(context.pages().length,1);
    assert.equal(await page.evaluate(()=>window.newChats),names.length-1);
    assert.equal(await page.locator('[data-message-author-role="user"]').count(),1);
    console.log('Verified HTTP selection in fixture', names);
    console.log('German composer passed: compact label, open/closed picker, older models, model list and explicit HTTP selection.');
  } finally {
    await server?.close();
    await browser.close();
    await chrome.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
  }
}

module.exports={html};
if(require.main===module) smoke().catch(e=>{console.error(e);process.exitCode=1;});
