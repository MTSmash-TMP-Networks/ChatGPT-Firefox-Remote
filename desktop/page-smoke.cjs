'use strict';

// This fixture is completely local. No request goes to ChatGPT or an account.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {discover,chat} = require('./src/page.cjs');

const html = `<!DOCTYPE html><html lang="de"><meta charset="utf-8">
<header><button data-testid="model-switcher-dropdown-button" aria-expanded="false">ChatGPT Auto</button></header>
<div id="choices" role="menu" hidden>
 <button role="menuitemradio" data-testid="model-switcher-auto" aria-checked="true">Auto</button>
 <button role="menuitemradio" data-testid="model-switcher-thinking" aria-checked="false">Thinking<div>Ausführlich</div></button>
 <button role="menuitem" disabled data-testid="model-switcher-pro">Pro</button>
 <button role="menuitem">Einstellungen</button>
</div>
<main>
 <article data-message-author-role="user">Alte Frage</article>
 <article data-message-author-role="assistant"><div class="markdown">Alte Antwort</div></article>
</main>
<div data-composer-surface="true">
 <div id="prompt-textarea" contenteditable="true"><p><br></p></div>
 <button aria-label="Nachricht senden">Senden</button>
 <button data-testid="stop-button" hidden>Stopp</button>
</div>
<script>
const picker = document.querySelector('header button'), menu = document.getElementById('choices');
function toggle(open) {menu.hidden=!open; picker.setAttribute('aria-expanded',String(open))}
picker.onclick = ()=>toggle(menu.hidden);
document.addEventListener('keydown', e=>{if(e.key==='Escape') toggle(false)});
menu.onclick=e=>{
  const selected = e.target.closest('button');
  for (const item of menu.children) item.setAttribute('aria-checked',String(item===selected));
  picker.innerText='ChatGPT '+selected.firstChild.textContent;
  toggle(false);
};
const editor=document.getElementById('prompt-textarea');
const stopBtn=document.querySelector('[data-testid="stop-button"]');
document.querySelector('[aria-label="Nachricht senden"]').onclick=()=>{
  const u=document.createElement('article');
  u.dataset.messageAuthorRole='user';
  u.innerText=editor.innerText;
  editor.innerHTML='<p><br></p>';
  const a=document.createElement('article');
  a.dataset.messageAuthorRole='assistant';
  a.innerHTML='<div class="reasoning"><div class="markdown">Denkt nach</div></div>';
  stopBtn.hidden=false;
  document.querySelector('main').append(u,a);
  setTimeout(()=>a.insertAdjacentHTML('beforeend','<div class="markdown">Antwort</div>'),400);
  setTimeout(()=>{
    a.querySelector(':scope > .markdown').innerHTML='Antwort <strong>'+picker.innerText+'</strong><span hidden>intern</span>';
    a.insertAdjacentHTML('beforeend','<button data-testid="copy-turn-action-button">Kopieren</button>');
    stopBtn.hidden=true;
  },1300);
};
</script></html>`;

async function smoke() {
  const executablePath = process.env.TMP_BRIDGE_BROWSER;
  const browser = await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',route=>route.request().url()==='https://chatgpt.com/' ?
      route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort());
    await page.goto('https://chatgpt.com/');
    const models = await discover(page);
    assert.deepEqual(models,[{id:'chatgpt-auto',name:'Auto'},{id:'chatgpt-thinking',name:'Thinking'}]);
    const prompt = 'Hallo, Welt!\nEin Test mit ä und ß.';
    await assert.rejects(chat(page,{prompt,model:{id:'chatgpt-absent',name:'Not offered'}}),{code:'browser_model_missing'});
    assert.equal(await page.locator('#prompt-textarea').innerText().then(x=>x.trim()),'');
    const seen = [];
    const result = await chat(page,{model:models[1],prompt,signal:AbortSignal.timeout(25000),onSnapshot:text=>seen.push(text)});
    assert.equal(result,'Antwort **ChatGPT Thinking**');
    assert.equal(seen.at(-1),result);
    assert.ok(seen.every(s=>['Antwort',result].includes(s)));
    assert.equal(await page.locator('[data-message-author-role="user"]').count(),2);
    await page.locator('#prompt-textarea').fill('Entwurf');
    await assert.rejects(chat(page,{prompt,model:null}),{code:'browser_draft'});
    assert.equal(await page.locator('#prompt-textarea').innerText(),'Entwurf');
    await page.evaluate(()=>{
      document.querySelector('#prompt-textarea').replaceChildren();
      document.querySelector('#choices').onclick=()=>{};
    });
    await assert.rejects(chat(page,{prompt,model:models[0]}),{code:'browser_unverified'});
    assert.equal(await page.locator('[data-message-author-role="user"]').count(),2);
    await page.evaluate(()=>document.querySelector('header').remove());
    assert.deepEqual(await discover(page),[]);
    await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<button data-testid="login-button">Anmelden</button>'));
    await assert.rejects(discover(page),{code:'browser_login'});
    console.log('Browser fixture passed: login-free local simulation, model menu, multiline prompt, new answer, draft protection');
  } finally { await browser.close(); }
}

module.exports = {html};
if (require.main===module) smoke().catch(e=>{console.error(e);process.exitCode=1;});
