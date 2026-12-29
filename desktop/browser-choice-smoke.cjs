'use strict';

// Linux CI: xvfb-run -a node browser-choice-smoke.cjs firefox|chromium|chrome
// The regular login window sees a loopback site. The controlled window uses
// the same temporary profile and an in-memory HTML fixture, never an account.
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {createBrowser,launch}=require('./src/browser.cjs');
const {startBridge}=require('./src/server.cjs');
const {html}=require('./page-smoke.cjs');

const HOME='https://chatgpt.com/';
const fixture=html.replace(/<main>[\s\S]*?<\/main>/,
  '<nav><a href="/">Neuer Chat</a></nav><main></main>').replace('</script>',`
  window.submissions=[];
  document.querySelector('nav a').onclick=event=>{
    event.preventDefault();
    document.querySelector('main').replaceChildren();
    history.pushState(null,'','/');
  };
  document.querySelector('[aria-label="Nachricht senden"]').addEventListener('click',()=>{
    submissions.push([editor.innerText,location.pathname]);
    if(location.pathname==='/') history.replaceState(null,'','/c/fixture0'+submissions.length);
  },true);
</script>`);

async function run(browserId) {
  assert.ok(['firefox','chromium','chrome'].includes(browserId));
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-choice-'));
  const ready=Promise.withResolvers();
  let child,exited,browser,context,api,served=false;
  const documents=[];
  const site=http.createServer((request,response)=>{
    response.setHeader('Cache-Control','no-store');
    response.setHeader('Content-Type','text/html');
    if(request.url==='/login' && !served) {
      served=true;
      response.end(`<!doctype html><title>Bridge Login Fixture</title><script>
        localStorage.setItem('test-browser', '${browserId}');
        if(localStorage.getItem('test-browser')==='${browserId}') {
          setTimeout(()=>fetch('/ready',{method:'POST'}),2500);
        }
      </script>`);
    } else if(request.url==='/ready' && request.method==='POST') {
      response.writeHead(204).end();
      ready.resolve();
    } else if(request.url==='/probe') {
      response.end('<!doctype html><title>Check isolated storage</title>');
    } else response.writeHead(404).end();
  });
  const timeout=AbortSignal.timeout(60000);
  try {
    site.listen(0,'127.0.0.1');
    await once(site,'listening',{signal:timeout});
    const origin='http://127.0.0.1:'+site.address().port;
    process.env.http_proxy=process.env.https_proxy=process.env.all_proxy=origin;
    process.env.no_proxy='127.0.0.1,localhost';
    browser=createBrowser({
      home,browserId,headless:true,
      loginSpawn(executable,args,options) {
        const directory=path.join(home,'profiles',browserId);
        assert.ok(args.includes(browserId==='firefox' ? directory : '--user-data-dir='+directory));
        const override=process.env['TMP_BRIDGE_'+browserId.toUpperCase()];
        if(override) assert.equal(executable,override);
        assert.deepEqual(args.filter(a=>/^https?:/.test(a)),[HOME]);
        assert.doesNotMatch(args.join(' '),/debugging|automation|--headless|--no-sandbox|--disable-web-security/i);
        child=spawn(executable,args.map(a=>a===HOME ? origin+'/login' : a),{...options,stdio:['ignore','ignore','inherit']});
        exited=once(child,'exit',{signal:timeout});
        exited.catch(()=>{});
        return child;
      },
      async launcher(dir,headless,id) {
        try {
          assert.equal(id,browserId);
          console.log('Launching the controlled '+id+' window.');
          // Check both the visible desktop and the headless CLI against
          // the same login profile. Only the login fixture writes the marker.
          for (const hidden of [false,headless]) {
            context=await launch(dir,hidden,id);
            const probe=context.pages().find(p=>p.url()==='about:blank') || await context.newPage();
            await probe.goto(origin+'/probe');
            assert.equal(await probe.title(),'Check isolated storage');
            assert.equal(await probe.evaluate(()=>localStorage.getItem('test-browser')),browserId);
            assert.equal(await probe.evaluate(()=>/Firefox\//.test(navigator.userAgent)),id==='firefox');
            console.log(id+' profile passed: local login marker retained across restart. Headless: '+hidden);
            await probe.goto('about:blank');
            if(!hidden) await context.close();
          }
          await context.route('**/*',route=>{
            const request=route.request();
            if(!request.isNavigationRequest()) return route.abort();
            documents.push(request.url());
            if(request.url()!==HOME) return route.abort();
            return route.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
          });
          return context;
        } catch(error) {
          // Expose errors only in this offline fixture. The app deliberately
          // suppresses raw Playwright output to protect real account data.
          console.error('Test profile setup failed',error);
          throw error;
        }
      }
    });
    console.log('Testing '+browserId+' with a disposable profile.');
    await browser.login();
    assert.equal(browser.isSigningIn(),true);
    await assert.rejects(browser.open(),{code:'browser_profile_busy'});
    await Promise.race([ready.promise,exited.then(()=>assert.fail('Login window exited before marker was written'))]);
    // Close just the fixture window normally to flush profile data on exit.
    // Killing the browser here could discard pending storage writes.
    execFileSync('xdotool',['search','--onlyvisible','--name','^Bridge Login Fixture',
      'windowfocus','--sync','key','--clearmodifiers','ctrl+shift+w'],{timeout:10000});
    const [exitCode,signal]=await exited;
    assert.equal(signal,null);
    assert.equal(exitCode,0);
    assert.equal(browser.isSigningIn(),false);

    await browser.open();
    const page=context.pages().find(p=>p.url()===HOME);
    assert.ok(page);
    const created=[];
    context.on('page',p=>created.push(p));
    const localKey='local-browser-choice-test';
    const initialModels=await browser.listModels(AbortSignal.timeout(30000));
    api=await startBridge({browser,localKey,port:0,initialModels});
    const base='http://127.0.0.1:'+api.port+'/v1';
    const headers={'Authorization':'Bearer '+localKey,'Content-Type':'application/json'};
    const models=await (await fetch(base+'/models',{headers,signal:AbortSignal.timeout(10000)})).json();
    for(const id of ['chatgpt-auto','chatgpt-thinking']) assert.ok(models.data.some(m=>m.id===id));
    const ask=async(chat_id,content,model,answer)=>{
      const result=await fetch(base+'/chat/completions',{method:'POST',headers,signal:AbortSignal.timeout(60000),
        body:JSON.stringify({chat_id,model,messages:[{role:'user',content}]})});
      const data=await result.json();
      assert.equal(data.choices?.[0]?.message?.content,'Antwort **ChatGPT '+answer+'**',JSON.stringify(data));
    };
    await ask('a','Frage eins','chatgpt-thinking','Thinking');
    await ask('a','Weiter','chatgpt-auto','Auto');
    await ask('b','Neues Thema','chatgpt-thinking','Thinking');
    assert.deepEqual(await page.evaluate(()=>window.submissions),
      [['Frage eins','/'],['Weiter','/c/fixture01'],['Neues Thema','/']]);
    assert.deepEqual(documents,[HOME]);
    assert.equal(created.length,0);
    console.log(browserId+' HTTP passed: model selection and switch, rendered replies, follow-up and new chat in one tab.');
  } finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null) {
      const stopped=once(child,'exit',{signal:AbortSignal.timeout(5000)});
      child.kill('SIGKILL');
      await stopped.catch(()=>{});
    }
    await api?.close();
    await browser?.close();
    await context?.close();
    site.close();
    site.closeAllConnections();
    await fs.rm(home,{recursive:true,force:true,maxRetries:5});
  }
}

run(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
