'use strict';

// No account, external requests or storage. Exercise the visible controls on
// one page, with the old messages deliberately present after the URL changes.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {prepareChat,chat}=require('./src/page.cjs');

const html=`<!doctype html><meta charset="utf-8">
  <nav><a target="_blank" href="/">Neuer Chat</a>
    <a href="/c/other123">Neuer Chat</a>
    <a href="https://example.com/">Neuer Chat</a>
  </nav>
  <main><article data-message-author-role="user">Alte Frage</article>
    <article data-message-author-role="assistant"><button data-testid="create-new-chat-button">New chat</button></article></main>
  <div data-composer-surface>
    <textarea id="prompt-textarea"></textarea>
    <button data-testid="send-button">Senden</button>
    <button data-testid="stop-button" hidden>Stopp</button>
    <button data-testid="remove-file" hidden>Datei entfernen</button>
  </div>
  <script>
    window.actions=[];
    document.onclick=e=>{
      e.preventDefault();
      actions.push(e.target.id || 'unexpected');
      if (e.target.id==='fresh') {
        history.replaceState(null,'','/');
        setTimeout(()=>document.querySelector('main').replaceChildren(),350);
      }
    };
  </script>`;

async function run() {
  const executablePath=process.env.TMP_BRIDGE_BROWSER;
  const browser=await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    const urls=[];
    await page.context().route('**/*',route=>{
      urls.push(route.request().url());
      return urls.length===1 ? route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort();
    });
    const previous='/c/old-123';
    await page.goto('https://chatgpt.com'+previous);
    const enter=(route='')=>prepareChat(page,{route,signal:AbortSignal.timeout(15000)});
    const editor=page.locator('#prompt-textarea');
    const events=()=>page.evaluate(()=>window.actions);
    await assert.rejects(enter(),{code:'browser_new_chat'});
    await page.locator('nav').evaluate(el=>el.insertAdjacentHTML('beforeend',
      '<a id="fresh" href="/">Neuer Chat<kbd>Ctrl+Shift+O</kbd></a><button id="duplicate">New chat</button>'));
    await assert.rejects(enter(),{code:'browser_new_chat'});
    await page.locator('#duplicate').evaluate(el=>el.remove());
    await editor.fill('Mein Entwurf');
    for (const route of ['','/c/other123']) await assert.rejects(enter(route),{code:'browser_draft'});
    assert.equal(await editor.inputValue(),'Mein Entwurf');
    await editor.fill('');
    for (const [test,code] of [['remove-file','browser_draft'],['stop-button','browser_busy']]) {
      const control=page.getByTestId(test);
      await control.evaluate(el=>el.hidden=false);
      await assert.rejects(enter(),{code});
      await control.evaluate(el=>el.hidden=true);
    }
    await enter(previous);
    assert.deepEqual(await events(),[]);
    await enter();
    assert.equal(await page.locator('article').count(),0);
    await enter(); // A second click while already on the home screen would be redundant.
    assert.deepEqual(await events(),['fresh']);
    await assert.rejects(chat(page,{route:previous,prompt:'Falscher Chat'}),{code:'browser_navigation'});
    await page.locator('main').evaluate(el=>el.innerHTML='<article data-message-author-role="user">Noch da</article>');
    await assert.rejects(chat(page,{route:'',prompt:'Alter Verlauf'}),{code:'browser_new_chat'});
    assert.equal(await editor.inputValue(),'');
    await page.locator('#fresh').evaluate(el=>el.outerHTML='<button id="fresh" data-testid="create-new-chat-button">+</button>');
    await enter();
    assert.deepEqual(await events(),['fresh','fresh']);
    await page.evaluate(()=>{
      history.replaceState(null,'','/c/second-123');
      document.getElementById('fresh').outerHTML='<button id="fresh" aria-label="New chat">+</button>';
    });
    await enter();
    await page.getByTestId('send-button').evaluate(el=>{
      el.id='send';
      el.onclick=()=>document.body.insertAdjacentHTML('beforeend','<div id="challenge-form">Prüfung</div>');
    });
    await assert.rejects(chat(page,{route:'',prompt:'Test',signal:AbortSignal.timeout(10000)}),{code:'browser_challenge'});
    await assert.rejects(enter(),{code:'browser_challenge'});
    assert.deepEqual(await events(),['fresh','fresh','fresh','send']);
    assert.deepEqual(urls,['https://chatgpt.com'+previous]);
    assert.equal(page.context().pages().length,1);
    console.log('Same-tab checks passed: DE/EN, drafts, attachments, busy state, old messages, unsafe links, routing and security notice.');
  } finally { await browser.close(); }
}

run().catch(e=>{console.error(e);process.exitCode=1;});
