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
const {startBridge}=require('./src/server.cjs');

// Simulate the single-page app. A route change can precede the removal of
// the old conversation. Record what the editor actually submitted and where.
const fixture=html.replace(/<main>[\s\S]*?<\/main>/,
  '<nav><a href="/">Neuer Chat</a></nav><main></main>').replace('</script>',`
  window.resets=0;
  window.submissions=[];
  const turns=document.querySelector('main');
  document.querySelector('nav a').onclick=event=>{
    event.preventDefault();
    window.resets++;
    history.pushState(null,'','/');
    setTimeout(()=>turns.replaceChildren(),250);
  };
  document.querySelector('[aria-label="Nachricht senden"]').addEventListener('click',()=>{
    window.submissions.push([location.pathname,turns.childElementCount,editor.innerText]);
    if (location.pathname==='/') history.replaceState(null,'','/c/fixture0'+(window.resets+1));
  },true);
</script>`);

async function run(launcher=launch) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-browser-'));
  const {key}=profile(home);
  let context,server;
  const requests=[],created=[];
  const browser=createBrowser({home,headless:true,launcher:async(dir,headless)=>{
    context=await launcher(dir,headless);
    await context.route('**/*',async route=>{
      const url=route.request().url();
      if (route.request().isNavigationRequest()) requests.push(url);
      if (url==='https://chatgpt.com/c/fixture01') return route.fulfill({
        status:403,headers:{'cf-mitigated':'challenge'},contentType:'text/html; charset=utf-8',
        body:'<!doctype html><main id="challenge-form">Lokale Testprüfung</main>'
      });
      if (url!=='https://chatgpt.com/') return route.abort();
      await route.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
    });
    return context;
  }});
  try {
    await browser.open();
    const landing=context.pages().find(p=>p.url()==='https://chatgpt.com/');
    assert.ok(landing);
    context.on('page',p=>created.push(p));
    const sameTab=async(resets,submissions)=>{
      assert.equal(landing.isClosed(),false);
      assert.equal(created.length,0);
      assert.deepEqual(requests,['https://chatgpt.com/']);
      assert.equal(await landing.evaluate(()=>window.resets),resets);
      assert.deepEqual(await landing.evaluate(()=>window.submissions),submissions);
    };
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
    let messages=[{role:'user',content:'Frage eins'}];
    const send=(model,stream=false)=>fetch(base+'/chat/completions',{method:'POST',headers,
      body:JSON.stringify({model,stream,messages}),signal:AbortSignal.timeout(60000)});
    assert.equal((await send('chatgpt-auto')).status,400);
    const response=await (await send('tmp-default')).json();
    assert.equal(response.choices?.[0]?.message.content,'Antwort **ChatGPT Thinking**',JSON.stringify(response));
    const submissions=[['/',0,'Frage eins']];
    await sameTab(0,submissions);
    messages.push(response.choices[0].message,{role:'user',content:'Und weiter?'});
    server.setModelSelection({id:'chatgpt-auto',only:true});
    const sse=await (await send('tmp-default',true)).text();
    assert.match(sse,/Antwort \*\*ChatGPT Auto\*\*/);
    assert.match(sse,/data: \[DONE\]/);
    submissions.push(['/c/fixture01',2,'Und weiter?']);
    await sameTab(0,submissions);
    console.log('Chrome and HTTP passed: discovery, model lock, live switch, JSON, SSE, conversation routing.');

    headers['X-OpenWebUI-Chat-Id']='independent-chat';
    messages=[{role:'user',content:'Anderes Thema'}];
    const editor=landing.locator('#prompt-textarea');
    await editor.fill('Mein Entwurf');
    const draft=await send('tmp-default');
    assert.equal(draft.status,409);
    assert.equal((await draft.json()).error.code,'browser_draft');
    assert.equal(await editor.innerText(),'Mein Entwurf');
    await sameTab(0,submissions);
    await editor.fill('');
    const fresh=await (await send('tmp-default')).json();
    assert.equal(fresh.choices?.[0]?.message.content,'Antwort **ChatGPT Auto**',JSON.stringify(fresh));
    submissions.push(['/',0,'Anderes Thema']);
    await sameTab(1,submissions);
    assert.equal(landing.url(),'https://chatgpt.com/c/fixture02');
    console.log('Same tab passed: draft preserved, continuation in place, one Neuer Chat click, no old turns or reload.');

    // The local fixture displays a security notice in the existing tab.
    // No browser input, resubmission, replacement tab or automatic retry.
    headers['X-OpenWebUI-Chat-Id']='new-chat-with-notice';
    messages=[{role:'user',content:'Nicht senden'}];
    await landing.evaluate(()=>document.body.insertAdjacentHTML('afterbegin',
      '<div id="challenge-form">Lokale Testprüfung</div>'));
    const expectPause=async()=>{
      const r=await send('tmp-default');
      assert.equal(r.status,409);
      assert.equal((await r.json()).error.code,'browser_challenge');
      await sameTab(1,submissions);
      assert.equal((await editor.innerText()).trim(),'');
    };
    await expectPause();
    assert.equal(await landing.locator('#challenge-form').innerText({timeout:3000}),'Lokale Testprüfung');
    // Native focus is unreliable in headless mode. Observe the actual Page call.
    const focus=landing.bringToFront.bind(landing);
    let focused=false;
    landing.bringToFront=async()=>{focused=true; return focus();};
    await browser.open({focusOnly:true});
    assert.equal(focused,true);
    await assert.rejects(browser.listModels(undefined,{review:true}),{code:'browser_challenge'});
    // Simulate manual completion in the fixture. The bridge must still wait
    // for the explicit refresh and must not replay the failed requests.
    await landing.evaluate(()=>document.getElementById('challenge-form').remove());
    headers['X-OpenWebUI-Chat-Id']='another-chat-during-pause';
    await expectPause();
    await browser.listModels(undefined,{review:true});
    assert.equal(browser.pausedCode(),'');
    await sameTab(1,submissions);
    console.log('Security pause passed: same tab, manual focus and review, no prompt dispatch or retry.');

    // Switching back to a mapped thread requires loading its validated URL.
    // The local HTTP notice must stop that navigation in the very same tab.
    headers['X-OpenWebUI-Chat-Id']='test-only';
    const restored=await send('tmp-default');
    assert.equal(restored.status,409);
    assert.equal((await restored.json()).error.code,'browser_challenge');
    assert.equal(browser.pausedCode(),'browser_challenge');
    assert.equal(created.length,0);
    assert.deepEqual(requests,['https://chatgpt.com/','https://chatgpt.com/c/fixture01']);
    assert.equal(await landing.locator('#challenge-form').innerText({timeout:3000}),'Lokale Testprüfung');
    console.log('Restoring a mapped chat passed: HTTP security notice retained in the same tab.');
  } finally {
    await server?.close();
    await browser.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4});
  }
}
module.exports={run};
if (require.main===module) run().catch(e=>{console.error(e);process.exitCode=1;});
