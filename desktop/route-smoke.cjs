'use strict';

// Local HTML only. A single ChatGPT-like page changes its URL while the
// existing renderer is already displaying the submitted question and answer.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {createBrowser}=require('./src/browser.cjs');
const {startBridge}=require('./src/server.cjs');
const {html}=require('./page-smoke.cjs');

const first='/c/1dea975f-a0de-411b-8cef-b4c53412f723';
const second='/c/e625451e-18dc-4651-96ae-29ce39a642fc';
const fixture=html.replace(/<main>[\s\S]*?<\/main>/,
  '<nav><a href="/">Neuer Chat</a></nav><main></main>').replace('</script>',`
  const turns=document.querySelector('main');
  const move=value=>history.replaceState(null,'',value);
  window.submissions=[];
  document.querySelector('nav a').onclick=event=>{
    event.preventDefault();
    move('/');
    turns.replaceChildren();
  };
  document.querySelector('[aria-label="Nachricht senden"]').addEventListener('click',()=>{
    const prompt=editor.innerText;
    submissions.push([location.pathname,prompt]);
    if (prompt==='Wechsel') move('${first}');
    if (prompt==='Anmeldung') document.body.insertAdjacentHTML('beforeend','<button data-testid="login-button">Anmelden</button>');
    if (prompt==='Prüfung') document.body.insertAdjacentHTML('beforeend','<div id="challenge-form">Prüfung</div>');
    if (location.pathname==='/') {
      move('/c/');
      // The fixture renders its completed answer after 1300 ms. Exercise
      // both orders of the URL and the final text becoming available.
      const json=prompt==='Frage eins';
      setTimeout(()=>move(json?'${first}':'${second}'),json?1050:1850);
    }
  },true);
</script>`);

async function run() {
  const executablePath=process.env.TMP_BRIDGE_BROWSER;
  const chrome=await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-route-'));
  const documents=[],tabs=[];
  let server;
  const browser=createBrowser({home,headless:true,launcher:async()=>{
    const context=await chrome.newContext({serviceWorkers:'block'});
    context.on('page',p=>tabs.push(p));
    await context.route('**/*',route=>{
      if (!route.request().isNavigationRequest()) return route.abort();
      documents.push(route.request().url());
      if (documents.length!==1 || documents[0]!=='https://chatgpt.com/') return route.abort();
      return route.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
    });
    return context;
  }});
  try {
    await browser.open();
    const [page]=tabs;
    const localKey='fixture-only-transition';
    server=await startBridge({browser,localKey,port:0,initialModels:await browser.listModels()});
    const send=(id,prompt,stream=false)=>fetch('http://127.0.0.1:'+server.port+'/v1/chat/completions',{
      method:'POST',signal:AbortSignal.timeout(35000),
      headers:{'X-OpenWebUI-Chat-Id':id,'Authorization':'Bearer '+localKey,'Content-Type':'application/json'},
      body:JSON.stringify({model:'chatgpt-browser',stream,messages:[{role:'user',content:prompt}]})
    });
    const answer='Antwort **ChatGPT Auto**';
    const json=await (await send('a','Frage eins')).json();
    assert.equal(json.choices?.[0]?.message.content,answer,JSON.stringify(json));
    assert.equal(page.url(),'https://chatgpt.com'+first);
    const follow=await (await send('a','Rückfrage')).json();
    assert.equal(follow.choices?.[0]?.message.content,answer,JSON.stringify(follow));

    const sse=await (await send('b','Frage zwei',true)).text();
    const lines=sse.split('\n').filter(line=>line.startsWith('data: '));
    assert.equal(lines.pop(),'data: [DONE]',sse);
    const deltas=lines.map(line=>JSON.parse(line.slice(6)).choices[0].delta.content || '');
    assert.equal(deltas.join(''),answer);
    assert.equal(page.url(),'https://chatgpt.com'+second);
    console.log('Reply transition passed: JSON, follow-up, SSE and delayed conversation IDs in one tab.');

    // A settled chat must stay pinned. Never return another conversation's
    // answer or treat a real login or security notice as a pending URL.
    const rejected=async(prompt,code)=>{
      const response=await send('b',prompt);
      const data=await response.json();
      assert.equal(response.status,409,JSON.stringify(data));
      assert.equal(data.error?.code,code,JSON.stringify(data));
      assert.equal(data.choices,undefined);
      await page.getByTestId('stop-button').waitFor({state:'hidden',timeout:5000});
    };
    await rejected('Wechsel','browser_navigation');
    await page.evaluate(url=>history.replaceState(null,'',url),second);
    await rejected('Anmeldung','browser_login');
    await page.getByTestId('login-button').evaluate(el=>el.remove());
    await rejected('Prüfung','browser_challenge');
    assert.equal(browser.pausedCode(),'browser_challenge');
    assert.equal((await send('b','Nicht erneut senden')).status,409);
    assert.deepEqual(await page.evaluate(()=>window.submissions),[
      ['/','Frage eins'],[first,'Rückfrage'],['/','Frage zwei'],
      [second,'Wechsel'],[second,'Anmeldung'],[second,'Prüfung']
    ]);
    assert.deepEqual(documents,['https://chatgpt.com/']);
    assert.equal(tabs.length,1);
    console.log('Reply isolation passed: wrong thread, login and challenge stopped, no reload or replay.');
  } finally {
    await server?.close();
    await browser.close();
    await chrome.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
  }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
