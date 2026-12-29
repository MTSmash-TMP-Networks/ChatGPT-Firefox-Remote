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
    const page=Object.assign(new EventEmitter(),{address:'about:blank',navigations:0,closes:0,
      url:()=>page.address, isClosed:()=>page.closes>0,
      goto:async url=>{page.address=url; page.navigations++;},
      close:async()=>{page.closes++;},bringToFront:async()=>{}});
    pages.push(page);
    return page;
  };
  const adapter={checkAccess:async()=>{},discover:async(page,signal)=>{
    scans.push(pages.indexOf(page));
    signals.push(signal);
    return scan(page,signal,scans.length);
  }};
  const browser=createBrowser({home:temporary(t),launcher:async()=>session,adapter});
  t.after(()=>browser.close());
  await browser.open();
  return {browser,pages,scans,signals,adapter};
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
      assert.equal(browser.pausedCode(),code);
      await assert.rejects(browser.listModels(),{code});
      await assert.rejects(browser.chat({model:'chatgpt-browser',messages:[{content:'blocked'}]}),{code});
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

test('discovery never replaces the Bridge tab, even without a model menu or editor',async t=>{
  const entry={id:'chatgpt-pro',name:'Pro'};
  const {browser,pages,scans}=await discoveryFixture(t,(page,signal,n)=>{
    if (n===1) return [];
    if (n===2) throw Object.assign(Error(),{code:'browser_editor_missing'});
    return [entry];
  });
  assert.deepEqual((await browser.listModels()).map(m=>m.id),['chatgpt-browser']);
  await assert.rejects(browser.listModels(),{code:'browser_editor_missing'});
  pages[0].address='https://chatgpt.com/c/abc-12345';
  assert.deepEqual((await browser.listModels()).slice(1),[entry]);
  pages[0].address='https://chatgpt.com.example/';
  await assert.rejects(browser.listModels(),{code:'browser_page'});
  await assert.rejects(browser.chat({model:'chatgpt-browser'}),{code:'browser_page'});
  assert.equal(pages[0].closes,0);
  await pages[0].close();
  await assert.rejects(browser.listModels(),{code:'browser_page'});
  await assert.rejects(browser.chat({model:'chatgpt-browser'}),{code:'browser_page'});
  assert.deepEqual(scans,[0,0,0]);
  assert.equal(pages[0].navigations,1);
  assert.equal(pages.length,1);
});

test('login and security notices are surfaced without retry and a later refresh can recover',async t=>{
  const {browser,pages}=await discoveryFixture(t,(_page,_signal,n)=>{
    if (n<=2) throw Object.assign(Error(),{code:n===1?'browser_login':'browser_challenge'});
    return [{id:'chatgpt-standard',name:'Standard'}];
  });
  await assert.rejects(browser.listModels(),{code:'browser_login'});
  await assert.rejects(browser.listModels(),{code:'browser_challenge'});
  await assert.rejects(browser.listModels(),{code:'browser_challenge'});
  assert.equal((await browser.listModels(undefined,{review:true}))[1].name,'Standard');
  assert.equal(pages.length,1);
  assert.equal(pages[0].closes,0);
});

test('aborting discovery or an active request never closes the shared tab or leaks response handlers',async t=>{
  const cancel=new AbortController(), chatCancel=new AbortController();
  const {browser,pages,signals,adapter}=await discoveryFixture(t,(page,signal)=>{
    cancel.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(browser.listModels(cancel.signal),{name:'AbortError'});
  adapter.prepareChat=async()=>{};
  adapter.chat=async(page,{signal})=>{chatCancel.abort(); signal.throwIfAborted();};
  await assert.rejects(browser.chat({signal:chatCancel.signal,model:'chatgpt-browser',messages:[{content:'stop'}]}),{name:'AbortError'});
  assert.equal(pages[0].closes,0);
  assert.equal(pages.length,1);
  assert.equal(pages[0].listenerCount('response'),0);
  for (const signal of signals) assert.equal(getEventListeners(signal,'abort').length,0);
});

test('model picker operations are serialized, tasks isolated, profiles reopened with no prompt storage',async t=>{
  // Exercise the legacy profile independently of the test host's browsers.
  const prev=process.env.TMP_BRIDGE_BROWSER;
  process.env.TMP_BRIDGE_BROWSER=process.execPath;
  t.after(()=>{if (prev===undefined) delete process.env.TMP_BRIDGE_BROWSER; else process.env.TMP_BRIDGE_BROWSER=prev;});
  const home=temporary(t);
  const urls=[],prompts=[],prepared=[],tabs=[];
  let active=0, maximum=0;
  const launcher=async()=>{
    const context=new EventEmitter();
    context.pages=()=>[];
    context.close=async()=>context.emit('close');
    context.newPage=async()=>{
      let url='about:blank',closed=false;
      const page=Object.assign(new EventEmitter(),{url:()=>url,bringToFront:async()=>{},isClosed:()=>closed,
        close:async()=>{closed=true;},goto:async u=>{url=u;urls.push(u);},advance:id=>{url='https://chatgpt.com/'+(id?'c/'+id:'');},
        locator:()=>({first:()=>({waitFor:async()=>{},isVisible:async()=>true})})});
      tabs.push(page);
      return page;
    };
    return context;
  };
  const adapter={discover:async()=>[{id:'chatgpt-fast',name:'Fast'}],
    prepareChat:async(page,{route})=>{
      prepared.push(route);
      if (!route) page.advance('');
    },
    chat:async(page,{model,prompt,route})=>{
      assert.equal(conversation(page.url()),route);
      maximum=Math.max(maximum,++active);
      await new Promise(resolve=>setTimeout(resolve,10));
      assert.equal(model.id,'chatgpt-fast');
      prompts.push(prompt);
      page.advance(prompt==='background'?'helper123':'original123');
      active--;
      return 'ok';
    }
  };
  const browser=createBrowser({home,launcher,adapter});
  const request={model:'chatgpt-fast',chatId:'example-client-chat',messages:[{role:'user',content:'private prompt'}]};
  await browser.open();
  await browser.listModels();
  await assert.rejects(browser.chat({...request,model:'other'}),{code:'browser_model'});
  const msgs=[...request.messages,{role:'assistant',content:'ok'},{role:'user',content:'follow up'}];
  await Promise.all([browser.chat(request),browser.chat({...request,messages:msgs}),
    browser.chat({...request,task:true,messages:[{role:'user',content:'background'}]})]);
  assert.equal(maximum,1);
  assert.deepEqual(urls,['https://chatgpt.com/']);
  assert.deepEqual(prompts,['private prompt','follow up','background']);
  assert.deepEqual(prepared,['','/c/original123','']);
  assert.equal(tabs.length,1);
  assert.equal(tabs[0].isClosed(),false);
  await browser.close();
  assert.equal(browser.isOpen(),false);
  await assert.rejects(browser.listModels(),{code:'browser_closed'});
  await browser.open();
  await browser.listModels();
  await browser.chat({...request,messages:msgs});
  assert.equal(prompts.at(-1),'follow up');
  assert.equal(tabs.length,2);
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
    const page=Object.assign(new EventEmitter(),{href:'about:blank',url:()=>page.href,closed:false,isClosed:()=>page.closed,
      close:async()=>{page.closed=true;},focus:0,bringToFront:async()=>{page.focus++;},
      goto:async url=>{page.href=url;}});
    pages.push(page);
    return page;
  };
  const adapter={
    async prepareChat() {
      if (permitted) return;
      started.resolve();
      await proceed.promise;
      throw notice();
    },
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
  assert.equal(pages.length,1);
  assert.equal(pages[0].closed,false);
  assert.equal(pages[0].focus,2);
  assert.deepEqual(inspected,[]);
  await assert.rejects(browser.listModels(),blocked);
  await assert.rejects(browser.listModels(undefined,{review:true}),blocked);
  assert.deepEqual(inspected,[0]);
  await assert.rejects(ask('paused'),blocked);
  permitted=true;
  const before=pages[0].focus;
  await browser.open({focusOnly:true});
  assert.equal(pages[0].focus,before+1);
  await assert.rejects(ask('not reviewed yet'),blocked);
  await browser.listModels(undefined,{review:true});
  assert.equal(browser.pausedCode(),'');
  assert.ok(inspected.every(i=>i===0));
  assert.deepEqual(sent,[]);
  assert.equal(pages.length,1);
  assert.equal(await ask('new request'),'OK');
  assert.deepEqual(sent,['new request']);
});

test('a security notice during model discovery cannot be cleared after closing the tab',async t=>{
  const {browser,pages}=await discoveryFixture(t,()=>{
    throw Object.assign(Error('blocked'),{code:'browser_blocked',status:403});
  });
  await assert.rejects(browser.listModels(),{code:'browser_blocked'});
  assert.equal(pages.length,1);
  assert.equal(pages[0].closes,0);
  assert.equal(browser.pausedCode(),'browser_blocked');
  await pages[0].close();
  await assert.rejects(browser.open({focusOnly:true}),{code:'browser_review_closed'});
  await assert.rejects(browser.listModels(undefined,{review:true}),{code:'browser_review_closed'});
  assert.equal(pages.length,1);
  await browser.close();
  assert.equal(browser.pausedCode(),'');
});

test('a single restored ChatGPT tab is reused throughout the session, even with other tabs open',async t=>{
  const session=new EventEmitter();
  const used=[];
  const page=address=>Object.assign(new EventEmitter(),{
    url:()=>address,isClosed:()=>false,bringToFront:async()=>used.push(address),
    goto:async()=>assert.fail('restored tab must not be reloaded')
  });
  const url='https://chatgpt.com/c/previous-123';
  const restored=page(url);
  const tabs=[page('about:blank'),page('https://chatgpt.com.example/'),restored];
  session.pages=()=>tabs;
  session.newPage=async()=>assert.fail('unexpected new tab');
  session.close=async()=>session.emit('close');
  const adapter={
    async discover(active) {used.push(active.url()); return [];},
    async prepareChat(active,{route}) {used.push(active.url()); assert.equal(route,'');},
    async chat(active) {used.push(active.url()); return 'ok';}
  };
  const browser=createBrowser({home:temporary(t),launcher:async()=>session,adapter});
  t.after(()=>browser.close());
  await browser.open();
  await browser.listModels();
  tabs.unshift(page('https://chatgpt.com/'));
  await browser.open();
  await browser.chat({model:'chatgpt-browser',messages:[{content:'test'}]});
  assert.deepEqual(used,Array(5).fill(url));
  assert.equal(restored.listenerCount('response'),0);
});

test('same-tab main document notices block submission and hold the queue, subresources do not',async t=>{
  for (const [status,headers,code] of [
    [403,{'cf-mitigated':'challenge'},'browser_challenge'],
    [403,{},'browser_blocked'],[429,{},'browser_rate_limit']
  ]) {
    const {browser,pages,adapter}=await discoveryFixture(t,()=>[]);
    const page=pages[0], main={};
    page.mainFrame=()=>main;
    let sends=0;
    adapter.prepareChat=async(active,{signal})=>{
      const emit=(navigation,frame)=>active.emit('response',{
        request:()=>({isNavigationRequest:()=>navigation,resourceType:()=>'image'}),frame:()=>frame,status:()=>status,headers:()=>headers
      });
      emit(false,main);
      emit(true,{});
      signal.throwIfAborted();
      emit(true,main);
      signal.throwIfAborted();
    };
    adapter.chat=async()=>{sends++; return 'unexpected';};
    const request={model:'chatgpt-browser',messages:[{content:'test'}]};
    await assert.rejects(browser.chat(request),{code});
    await assert.rejects(browser.chat(request),{code});
    assert.equal(browser.pausedCode(),code);
    assert.equal(sends,0);
    assert.equal(pages.length,1);
    assert.equal(page.listenerCount('response'),0);
  }
});

test('only an explicit same-origin challenge during fetch or XHR pauses the chat without replay',async t=>{
  for (const type of ['fetch','xhr']) {
    const {browser,pages,adapter}=await discoveryFixture(t,()=>[]);
    const page=pages[0],main={};
    page.mainFrame=()=>main;
    const emit=(url,frame,headers={'cf-mitigated':'challenge'})=>page.emit('response',{
      request:()=>({isNavigationRequest:()=>false,resourceType:()=>type}),
      url:()=>url, frame:()=>frame, status:()=>403, headers:()=>headers,
      body:()=>assert.fail('never read a response body')
    });
    const site='https://chatgpt.com/fixture';
    let clicks=0;
    adapter.prepareChat=async()=>{};
    adapter.chat=async(_page,{signal})=>{
      clicks++;
      emit(site,main,{});
      emit('https://example.com/',main);
      emit(site,{});
      emit(site,null);
      assert.equal(signal.aborted,false);
      emit(site,main);
      signal.throwIfAborted();
      assert.fail('challenge was ignored');
    };
    const ask=()=>browser.chat({model:'chatgpt-browser',messages:[{content:'test'}]});
    const error={code:'browser_challenge'};
    await Promise.all([assert.rejects(ask(),error),assert.rejects(ask(),error)]);
    await assert.rejects(ask(),error);
    await browser.open({focusOnly:true});
    assert.equal(page.navigations,1);
    assert.equal(browser.pausedCode(),error.code);
    assert.equal(page.listenerCount('response'),0);
    await browser.listModels(undefined,{review:true});
    assert.equal(browser.pausedCode(),'');
    assert.equal(clicks,1);
  }
});

test('browser switch isolates client chat IDs and refuses switching while connected',async t=>{
  const home=temporary(t), seen=[];
  let current;
  const launcher=async(_dir,_headless,id)=>{
    current=id;
    const session=new EventEmitter();
    let url='about:blank';
    const page=Object.assign(new EventEmitter(),{
      url:()=>url, isClosed:()=>false, bringToFront:async()=>{},
      goto:async target=>{url=target;},
      locator:()=>({first:()=>({waitFor:async()=>{},isVisible:async()=>true})})
    });
    session.pages=()=>[page];
    session.close=async()=>session.emit('close');
    return session;
  };
  const adapter={
    async prepareChat(page,{route}) {seen.push([current,route]);},
    async chat(page) {await page.goto('https://chatgpt.com/c/thread-'+current);return 'complete';}
  };
  const browser=createBrowser({home,launcher,adapter});
  t.after(()=>browser.close());
  for(const id of ['firefox','chromium','chrome','firefox','chrome','chromium']) {
    browser.setBrowser(id);
    await browser.open();
    assert.throws(()=>browser.setBrowser('auto'),{code:'browser_profile_busy'});
    await browser.chat({model:'chatgpt-browser',chatId:'same-client',messages:[{content:'synthetic'}]});
    await browser.close();
  }
  assert.deepEqual(seen,[['firefox',''],['chromium',''],['chrome',''],
    ['firefox','/c/thread-firefox'],['chrome','/c/thread-chrome'],['chromium','/c/thread-chromium']]);
  assert.equal(fs.existsSync(path.join(home,'conversations.json')),false);
  for (const id of ['firefox','chromium','chrome']) {
    const routes=JSON.parse(fs.readFileSync(path.join(home,'conversations-'+id+'.json')));
    assert.deepEqual(Object.values(routes).map(r=>r.route),['/c/thread-'+id]);
  }
});

test('legacy settings keep auto, selected ID survives port changes and invalid browser identifiers fail closed',t=>{
  const home=temporary(t);
  const old={port:8768,modelSelection:{id:'chatgpt-browser',only:false}};
  const file=path.join(home,'settings.json');
  fs.writeFileSync(file,JSON.stringify(old),{mode:0o600});
  const settings=profile(home);
  assert.equal(settings.browserId,'auto');
  settings.save({...old,browserId:'firefox'});
  settings.save({...old,port:8901});
  assert.equal(profile(home).browserId,'firefox');
  assert.equal(profile(home).key,settings.key);
  assert.equal(profile(home).port,8901);
  const invalid='../user';
  assert.throws(()=>settings.save({...old,browserId:invalid}));
  assert.throws(()=>createBrowser({home,browserId:invalid}),{code:'browser_choice'});
  fs.writeFileSync(file,JSON.stringify({...old,browserId:invalid}));
  assert.throws(()=>profile(home));
});
