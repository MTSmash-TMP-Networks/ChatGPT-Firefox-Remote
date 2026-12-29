'use strict';

// Exercise HTTP -> model menu -> composer -> rendered answer -> JSON/SSE.
// Only HTML from the local fixture is served. Never use a real user's profile.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {html}=require('./page-smoke.cjs');
const {profile}=require('./src/profile.cjs');
const {createBrowser,launch}=require('./src/browser.cjs');
const pageAdapter=require('./src/page.cjs');
const {startBridge}=require('./src/server.cjs');

async function run(launcher=launch) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-browser-'));
  const {key}=profile(home);
  let context,server,interstitial=false,dispatches=0;
  const requests=[];
  const adapter={...pageAdapter,chat(...args){dispatches++; return pageAdapter.chat(...args);}};
  const browser=createBrowser({home,headless:true,adapter,launcher:async(dir,headless)=>{
    context=await launcher(dir,headless);
    await context.route('**/*',async route=>{
      const url=route.request().url();
      if (!['https://chatgpt.com/','https://chatgpt.com/c/fixture01'].includes(url)) return route.abort();
      requests.push(url);
      if (interstitial) return route.fulfill({
        status:403,headers:{'cf-mitigated':'challenge'},contentType:'text/html; charset=utf-8',
        body:'<!doctype html><main id="challenge-form">Lokale Testprüfung</main>'
      });
      await route.fulfill({contentType:'text/html; charset=utf-8',body:html.replace(
        'stopBtn.hidden=false;', "history.replaceState(null,'','/c/fixture01'); stopBtn.hidden=false;")});
    });
    return context;
  }});
  try {
    await browser.open();
    const landing=context.pages().find(p=>p.url()==='https://chatgpt.com/');
    assert.ok(landing);
    const modelSelection={id:'chatgpt-thinking',only:true};
    const initialModels=await browser.listModels(AbortSignal.timeout(30000));
    server=await startBridge({browser,localKey:key,port:0,modelSelection,initialModels});
    const base='http://127.0.0.1:'+server.port+'/v1';
    const headers={'Authorization':'Bearer '+key,'Content-Type':'application/json','X-OpenWebUI-Chat-Id':'test-only'};
    const check=async()=>{
      const response=await fetch(base+'/models',{headers,signal:AbortSignal.timeout(5000)});
      assert.equal(response.status,200);
      const catalog=await response.json();
      assert.deepEqual(catalog.data.map(m=>m.id),['tmp-default','chatgpt-thinking']);
    };
    await Promise.all([check(),check()]);
    console.log('Concurrent Open WebUI model checks passed with the startup catalog.');
    const messages=[{role:'user',content:'Frage eins'}];
    const send=(model,stream=false)=>fetch(base+'/chat/completions',{method:'POST',headers,
      body:JSON.stringify({model,stream,messages}),signal:AbortSignal.timeout(60000)});
    assert.equal((await send('chatgpt-auto')).status,400);
    const response=await (await send('tmp-default')).json();
    assert.equal(response.choices?.[0]?.message.content,'Antwort **ChatGPT Thinking**',JSON.stringify(response));
    messages.push(response.choices[0].message,{role:'user',content:'Und weiter?'});
    server.setModelSelection({id:'chatgpt-auto',only:true});
    const sse=await (await send('tmp-default',true)).text();
    assert.match(sse,/Antwort \*\*ChatGPT Auto\*\*/);
    assert.match(sse,/data: \[DONE\]/);
    assert.equal(requests.at(-1),'https://chatgpt.com/c/fixture01');
    const page=context.pages().find(p=>p.url().endsWith('fixture01'));
    assert.equal(await page.locator('[data-message-author-role="user"]').last().innerText(),'Und weiter?');
    console.log('Chrome and HTTP passed: discovery, model lock, live switch, JSON, SSE, conversation routing.');

    // The landing tab is usable, but the next chat gets a security notice.
    // No browser input, resubmission, replacement tab or automatic retry.
    const before=requests.length, sent=dispatches, created=[];
    context.on('page',p=>created.push(p));
    interstitial=true;
    headers['X-OpenWebUI-Chat-Id']='new-chat-with-notice';
    const expectPause=async()=>{
      const r=await send('tmp-default');
      assert.equal(r.status,409);
      assert.equal((await r.json()).error.code,'browser_challenge');
      assert.equal(created.length,1);
      assert.equal(landing.isClosed(),false);
      assert.equal(created[0].isClosed(),false);
      assert.deepEqual(requests.slice(before),['https://chatgpt.com/']);
      assert.equal(dispatches,sent);
    };
    await expectPause();
    const held=created[0];
    assert.equal(await held.locator('#challenge-form').innerText({timeout:3000}),'Lokale Testprüfung');
    // Native focus is unreliable in headless mode. Observe the actual Page call.
    const focus=held.bringToFront.bind(held);
    let focused=false;
    held.bringToFront=async()=>{focused=true; return focus();};
    await browser.open({focusOnly:true});
    assert.equal(focused,true);
    headers['X-OpenWebUI-Chat-Id']='another-chat-during-pause';
    await expectPause();
    console.log('Security pause passed: original landing tab, retained request tab, manual focus and no prompt dispatch or retry.');
  } finally {
    await server?.close();
    await browser.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
  }
}
module.exports={run};
if (require.main===module) run().catch(e=>{console.error(e);process.exitCode=1;});
