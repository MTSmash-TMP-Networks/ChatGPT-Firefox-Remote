'use strict';

const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {html}=require('./page-smoke.cjs');
const {chat,discover}=require('./src/page.cjs');

async function run() {
  const executablePath=process.env.TMP_BRIDGE_BROWSER;
  const browser=await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',route=>route.request().url()==='https://chatgpt.com/' ?
      route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort());
    await page.goto('https://chatgpt.com/');
    await page.evaluate(()=>{
      const editor=document.querySelector('#prompt-textarea');
      editor.removeAttribute('id');
      editor.contentEditable='plaintext-only';
      editor.setAttribute('role','textbox');
      editor.className='ProseMirror';
      editor.firstElementChild.setAttribute('data-placeholder','ChatGPT fragen');
      document.body.insertAdjacentHTML('afterbegin',
        '<aside><textarea placeholder="ChatGPT fragen">Sidebar</textarea></aside>'+
        '<div role="search"><div role="textbox" contenteditable="true">Suche</div></div>'+
        '<textarea id="prompt-textarea" style="position:absolute;opacity:0">Shadow</textarea>'+
        '<textarea name="prompt-textarea" disabled>Disabled</textarea>'+
        '<div data-testid="login-button">Anmelden</div>');
      setTimeout(()=>document.querySelector('[data-testid="login-button"]').remove(),1050);
    });
    const result=await chat(page,{model:null,prompt:'Hallo',signal:AbortSignal.timeout(25000)});
    assert.equal(result,'Antwort **ChatGPT Auto**');
    assert.equal(await page.locator('aside textarea').inputValue(),'Sidebar');
    assert.equal(await page.locator('[role="search"]').innerText(),'Suche');
    assert.equal(await page.locator('#prompt-textarea').inputValue(),'Shadow');
    await page.evaluate(()=>{
      document.querySelector('.ProseMirror').outerHTML='<textarea placeholder="Ask anything">Draft</textarea>';
    });
    await assert.rejects(chat(page,{prompt:'Hallo'}),{code:'browser_draft'});
    await page.evaluate(()=>{
      const area=document.querySelector('[data-composer-surface] textarea');
      area.after(area.cloneNode(true));
    });
    await assert.rejects(discover(page),{code:'browser_editor_ambiguous'});
    await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<section id="challenge-form">Bitte bestätigen</section>'));
    await assert.rejects(discover(page),{code:'browser_challenge'});
    assert.deepEqual(await page.locator('[data-composer-surface] textarea').evaluateAll(nodes=>nodes.map(el=>el.value)),['Draft','Draft']);
    console.log('Composer detection passed: DE/EN, hydration, plaintext-only, shadow controls, drafts, ambiguity and verification.');
  } finally { await browser.close(); }
}

run().catch(e=>{console.error(e);process.exitCode=1;});
