'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter,getEventListeners}=require('node:events');
const {options}=require('../src/cli.cjs');
const {profile}=require('../src/profile.cjs');
const {createBrowser,makePrompt,conversation}=require('../src/browser.cjs');

function temporary(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-test-'));
  t.after(()=>fs.rmSync(home,{force:true,recursive:true,maxRetries:4}));
  return home;
}
test('desktop and CLI share a private local key and saved settings, rotation survives restart',t=>{
  const dir=temporary(t);
  const a=profile(dir);
  const modelSelection={id:'chatgpt-thinking',only:true};
  a.save({port:8767,modelSelection});
  const b=profile(dir);
  assert.equal(b.key,a.key);
  assert.equal(b.port,8767);
  assert.deepEqual(b.modelSelection,modelSelection);
  const next=b.rotate();
  assert.notEqual(a.key,next);
  assert.equal(profile(dir).key,next);
  if (process.platform!=='win32') {
    fs.chmodSync(path.join(dir,'local.key'),0o644);
    assert.throws(()=>profile(dir),/Unsicheres Profil/);
  }
});
test('CLI validates headless mode, addresses, ports and model restrictions',()=>{
  const flags=options(['serve','--headless','--model','chatgpt-thinking','--only-model','--port','9999']);
  assert.deepEqual(flags.modelSelection,{id:'chatgpt-thinking',only:true});
  assert.equal(flags.port,9999);
  assert.equal(flags.headless,true);
  assert.equal(options(['serve']).host,'127.0.0.1');
  assert.equal(options(['networks']).command,'networks');
  assert.throws(()=>options(['networks','--host','127.0.0.1']));
  for (const host of ['192.168.1.50','10.25.0.9','172.16.0.1','172.31.255.254'])
    assert.equal(options(['serve','--host',host,'--headless']).host,host);
  for (const host of ['172.15.0.1','172.32.0.1','192.169.1.1','::','127.0.0.2','10.0.1.987','203.0.113.1'])
    assert.throws(()=>options(['serve','--host',host]));
  for (const args of [['login','--headless'],['serve','--host','0.0.0.0'],['serve','--port','65536'],
      ['serve','--only-model'],['serve','--model','tmp-default'],['serve','--mode','api']]) assert.throws(()=>options(args));
});
test('only normal conversations may be stored and reopened',()=>{
  assert.equal(conversation('https://chatgpt.com/c/abc-12345?q=1'),'/c/abc-12345');
  for (const url of ['https://example.com/c/abc-12345','https://chatgpt.com.evil.example/c/abc-12345',
    'http://chatgpt.com/c/abc-12345','https://chatgpt.com/auth/login','file:///c/abc-12345']) assert.equal(conversation(url),'');
  const messages=[{role:'system',content:'kurz'},{role:'user',content:'Hallo'}];
  assert.equal(makePrompt(messages,true),'Hallo');
  assert.match(makePrompt(messages,false),/kurz[\s\S]+Hallo/);
});

async function discoveryFixture(t,scan) {
  const pages=[], scans=[], signals=[];
  const session=new EventEmitter();
  session.pages=()=>pages;
  session.close=async()=>session.emit('close');
  session.newPage=async()=>{
    const page={address:'about:blank',navigations:0,closes:0,
      url:()=>page.address, isClosed:()=>page.closes>0,
      goto:async url=>{page.address=url; page.navigations++;},
      close:async()=>{page.closes++;},bringToFront:async()=>{}};
    pages.push(page);
    return page;
  };
  const adapter={discover:async(page,signal)=>{
    scans.push(pages.indexOf(page));
    signals.push(signal);
    return scan(page,signal,scans.length);
  }};
  const browser=createBrowser({home:temporary(t),launcher:async()=>session,adapter});
  t.after(()=>browser.close());
  await browser.open();
  return {browser,pages,scans,signals};
}

test('opening a challenge, blocked or rate-limited page stops before interaction and keeps the original tab',async t=>{
  for (const [status,headers,code] of [
    [403,{'cf-mitigated':'challenge'},'browser_challenge'],
    [403,{},'browser_blocked'],
    [429,{},'browser_rate_limit']
  ]) {
    const calls=[];
    let url='about:blank';
    const tab={
      url:()=>url, isClosed:()=>false, bringToFront:async()=>{},
      goto:async target=>{
        calls.push(target);
        url=target;
        return {headers:()=>headers,status:()=>status};
      },
      close:async()=>calls.push('close'),
      evaluate:async()=>calls.push('inspect'),
      evaluateHandle:async()=>calls.push('inspect')
    };
    const session=new EventEmitter();
    session.pages=()=>[tab];
    session.newPage=async()=>{calls.push('new tab'); return tab;};
    session.close=async()=>session.emit('close');
    const adapter={discover:async()=>calls.push('discover'),chat:async()=>calls.push('send')};
    const browser=createBrowser({home:temporary(t),launcher:async()=>session,adapter});
    try {
      await assert.rejects(browser.open(),{code});
      assert.equal(browser.isOpen(),true);
      await browser.open({focusOnly:true});
      assert.deepEqual(calls,['https://chatgpt.com/']);
    } finally { await browser.close(); }
  }
});

test('checking the original tab after a pause never creates a replacement tab',async t=>{
  const {browser,pages}=await discoveryFixture(t,()=>[]);
  const models=await browser.listModels(undefined,{landingOnly:true});
  assert.deepEqual(models.map(m=>m.id),['chatgpt-browser']);
  await pages[0].close();
  await assert.rejects(browser.listModels(undefined,{landingOnly:true}),{code:'browser_page'});
  await assert.rejects(browser.open({focusOnly:true}),{code:'browser_closed'});
  assert.equal(pages.length,1);
  assert.equal(pages[0].navigations,1);
});

test('refresh reads the visible picker in the original tab without reloading it',async t=>{
  const {browser,pages,scans}=await discoveryFixture(t,page=>page.options);
  const tab=pages[0];
  tab.address='https://chatgpt.com/?model=auto';
  tab.options=[{id:'chatgpt-standard',name:'Standard'}];
  assert.deepEqual((await browser.listModels()).slice(1),tab.options);
  tab.options=[{id:'chatgpt-fast',name:'Fast'}];
  assert.deepEqual((await browser.listModels()).slice(1),tab.options);
  assert.deepEqual(scans,[0,0]);
  assert.equal(pages.length,1);
  assert.equal(tab.navigations,1);
  assert.equal(tab.closes,0);
});

test('absent picker, stale editor, unrelated page and closed tab use a temporary home tab',async t=>{
  const entry={id:'chatgpt-pro',name:'Pro'};
  const {browser,pages,scans,signals}=await discoveryFixture(t,(page,signal,n)=>{
    if (n===1) return [];
    if (n===3) throw Object.assign(Error(),{code:'browser_editor_missing'});
    return [entry];
  });
  const refresh=async()=>assert.deepEqual((await browser.listModels()).slice(1),[entry]);
  await refresh();
  await refresh();
  pages[0].address='https://chatgpt.com/c/abc-12345';
  await refresh();
  pages[0].address='https://chatgpt.com.example/';
  await refresh();
  assert.equal(pages[0].closes,0);
  await pages[0].close();
  await refresh();
  assert.deepEqual(scans,[0,1,0,2,3,4,5]);
  assert.equal(pages[0].navigations,1);
  for (const page of pages.slice(1)) {
    assert.equal(page.address,'https://chatgpt.com/');
    assert.equal(page.closes,1);
  }
  for (const signal of signals) assert.equal(getEventListeners(signal,'abort').length,0);
});

test('login and security notices are surfaced without retry and a later refresh can recover',async t=>{
  const {browser,pages}=await discoveryFixture(t,(_page,_signal,n)=>{
    if (n<=2) throw Object.assign(Error(),{code:n===1?'browser_login':'browser_challenge'});
    return [{id:'chatgpt-standard',name:'Standard'}];
  });
  await assert.rejects(browser.listModels(),{code:'browser_login'});
  await assert.rejects(browser.listModels(),{code:'browser_challenge'});
  assert.equal((await browser.listModels())[1].name,'Standard');
  assert.equal(pages.length,1);
  assert.equal(pages[0].closes,0);
});

test('aborting discovery closes only the temporary tab and leaves no abort listeners',async t=>{
  let cancel=new AbortController();
  const {browser,pages,signals}=await discoveryFixture(t,(page,signal,n)=>{
    if (n===2) return [];
    cancel.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(browser.listModels(cancel.signal),{name:'AbortError'});
  assert.equal(pages.length,1);
  cancel=new AbortController();
  await assert.rejects(browser.listModels(cancel.signal),{name:'AbortError'});
  assert.equal(pages[0].closes,0);
  assert.equal(pages[1].closes,1);
  for (const signal of signals) assert.equal(getEventListeners(signal,'abort').length,0);
});

test('model picker operations are serialized, tasks isolated, profiles reopened with no prompt storage',async t=>{
  const home=temporary(t);
  const urls=[],prompts=[];
  let active=0, maximum=0;
  const launcher=async()=>{
    const context=new EventEmitter();
    context.pages=()=>[];
    context.close=async()=>context.emit('close');
    context.newPage=async()=>{
      let url='about:blank',closed=false;
      return {url:()=>url,bringToFront:async()=>{},isClosed:()=>closed,
        close:async()=>{closed=true;},goto:async u=>{url=u;urls.push(u);},advance:id=>{url='https://chatgpt.com/c/'+id;},
        locator:()=>({first:()=>({waitFor:async()=>{},isVisible:async()=>true,evaluate:async()=>true})})};
    };
    return context;
  };
  const adapter={discover:async()=>[{id:'chatgpt-fast',name:'Fast'}],chat:async(page,{model,prompt})=>{
    maximum=Math.max(maximum,++active);
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(model.id,'chatgpt-fast');
    prompts.push(prompt);
    page.advance(prompt==='background'?'helper123':'original123');
    active--;
    return 'ok';
  }};
  const browser=createBrowser({home,launcher,adapter});
  const request={model:'chatgpt-fast',chatId:'example-client-chat',messages:[{role:'user',content:'private prompt'}]};
  await browser.open();
  await browser.listModels();
  await assert.rejects(browser.chat({...request,model:'other'}),{code:'browser_model'});
  await Promise.all([browser.chat(request),browser.chat({...request,task:true,messages:[{role:'user',content:'background'}]})]);
  assert.equal(maximum,1);
  assert.equal(urls.at(-1),'https://chatgpt.com/');
  await browser.close();
  assert.equal(browser.isOpen(),false);
  await assert.rejects(browser.listModels(),{code:'browser_closed'});
  await browser.open();
  await browser.listModels();
  const msgs=[...request.messages,{role:'assistant',content:'ok'},{role:'user',content:'follow up'}];
  await browser.chat({...request,messages:msgs});
  assert.equal(prompts.at(-1),'follow up');
  assert.equal(urls.at(-1),'https://chatgpt.com/c/original123');
  assert.doesNotMatch(fs.readFileSync(path.join(home,'conversations.json'),'utf8'),/private prompt|example-client-chat|helper123/);
  await browser.close();
});

test('a chat notice pauses queued work until explicit review of that exact tab, without replay',async t=>{
  const pages=[], inspected=[], sent=[];
  const home=temporary(t);
  const started=Promise.withResolvers(), proceed=Promise.withResolvers();
  let permitted=false;
  const notice=()=>Object.assign(Error('test notice'),{code:'browser_challenge',status:409});
  const session=new EventEmitter();
  session.pages=()=>pages;
  session.close=async()=>session.emit('close');
  session.newPage=async()=>{
    const i=pages.length;
    const page={href:'about:blank',url:()=>page.href,closed:false,isClosed:()=>page.closed,
      close:async()=>{page.closed=true;},focus:0,bringToFront:async()=>{page.focus++;},
      goto:async url=>{
        page.href=url;
        if (i===1) {
          started.resolve();
          await proceed.promise;
          return {status:()=>403,headers:()=>({'cf-mitigated':'challenge'})};
        }
      }};
    pages.push(page);
    return page;
  };
  const adapter={
    async checkAccess(page) { inspected.push(pages.indexOf(page)); if (!permitted) throw notice(); },
    async discover() {return [{id:'chatgpt-test',name:'Test'}];},
    async chat(page,{prompt}) { sent.push(prompt); return 'OK'; }
  };
  const browser=createBrowser({home,launcher:async()=>session,adapter});
  t.after(()=>browser.close());
  await browser.open();
  const ask=content=>browser.chat({model:'chatgpt-browser',messages:[{role:'user',content}]});
  const blocked={code:'browser_challenge',status:409};
  const first=assert.rejects(ask('first'),blocked);
  await started.promise;
  const second=assert.rejects(ask('already queued'),blocked);
  const earlyRefresh=assert.rejects(browser.listModels(undefined,{review:true}),blocked);
  proceed.resolve();
  await Promise.all([first,second,earlyRefresh]);
  assert.equal(browser.pausedCode(),'browser_challenge');
  assert.equal(pages.length,2);
  assert.equal(pages[1].closed,false);
  assert.equal(pages[1].focus,1);
  assert.deepEqual(inspected,[]);
  await assert.rejects(browser.listModels(),blocked);
  await assert.rejects(browser.listModels(undefined,{review:true}),blocked);
  assert.deepEqual(inspected,[1]);
  await assert.rejects(ask('paused'),blocked);
  permitted=true;
  await browser.open({focusOnly:true});
  assert.equal(pages[1].focus,2);
  await assert.rejects(ask('not reviewed yet'),blocked);
  await browser.listModels(undefined,{review:true});
  assert.equal(browser.pausedCode(),'');
  assert.ok(inspected.every(i=>i===1));
  assert.deepEqual(sent,[]);
  assert.equal(pages.length,2);
  assert.equal(await ask('new request'),'OK');
  assert.deepEqual(sent,['new request']);
});

test('a security notice in a temporary discovery tab cannot be cleared via the landing tab',async t=>{
  const {browser,pages}=await discoveryFixture(t,(_page,_signal,n)=>{
    if (n===1) return [];
    throw Object.assign(Error('blocked'),{code:'browser_blocked',status:403});
  });
  await assert.rejects(browser.listModels(),{code:'browser_blocked'});
  assert.equal(pages.length,2);
  assert.equal(pages[1].closes,0);
  assert.equal(browser.pausedCode(),'browser_blocked');
  await pages[1].close();
  await assert.rejects(browser.open({focusOnly:true}),{code:'browser_review_closed'});
  await assert.rejects(browser.listModels(undefined,{review:true}),{code:'browser_review_closed'});
  assert.equal(pages.length,2);
  assert.equal(pages[0].closes,0);
  await browser.close();
  assert.equal(browser.pausedCode(),'');
});
