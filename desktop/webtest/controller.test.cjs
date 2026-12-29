'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createController} = require('../src/controller.cjs');

const address = {host:'127.0.0.1', port:8766};
const choice = {id:'chatgpt-test', only:true};

function fixture(networkInterfaces,browserId='auto') {
  const events = [];
  const updates = [];
  let open = false, signingIn = false, config;
  const settings = {
    key:'fixture-local-key-00001', port:8765, modelSelection:{id:'',only:false},browserId,
    save(data){ events.push(['save',data]); },
    rotate(){ return 'fixture-local-key-00002'; }
  };
  const browser = {
    choices:()=>[
      {id:'auto',name:'Automatisch',available:true},
      {id:'firefox',name:'Firefox',available:true,path:'/secret/path'},
      {id:'chromium',name:'Chromium',available:true},
      {id:'chrome',name:'Google Chrome',available:false}
    ],
    setBrowser(id) {
      assert.equal(open || signingIn,false);
      events.push(['browser',id]);
    },
    async login(){ assert.equal(open,false); signingIn = true; events.push('login opened'); },
    isSigningIn:()=>signingIn,
    finishLogin(){ signingIn = false; },
    async open(){ open = true; },
    isOpen:()=>open,
    async close(){ open = false; events.push('browser closed'); },
    async listModels(){ return [{id:'chatgpt-browser',name:'Browser'},{id:'chatgpt-test',name:'Test'}]; }
  };
  const api = {
    async startBridge(opts) {
      config = opts;
      events.push('listening');
      return {
        close:async()=>events.push('server closed'),
        setModelSelection:next=>events.push(['live',next]),
        updateModelCatalog:models=>events.push(['models',models.length])
      };
    }
  };
  const ui = createController({settings,browser,api,networkInterfaces,update:state=>updates.push(state),copy:text=>events.push(text)});
  return {settings,browser,events,updates,ui,getConfig:()=>config};
}

test('Desktop browser selection persists, keeps the key and port, and requires consent before closing a profile',async()=>{
  const {ui,browser,events,settings}=fixture(undefined,'firefox');
  assert.equal(ui.view().browserId,'firefox');
  assert.equal(ui.view().browsers.length,4);
  assert.equal(ui.view().browsers.at(-1).available,false);
  assert.doesNotMatch(JSON.stringify(ui.view()),/secret/);
  await ui.command('open');
  await ui.command('model',choice);
  await ui.command('start',address);
  assert.ok((await ui.command('browser',{id:'chromium',confirmClose:true})).error);
  await ui.command('stop');
  for (const value of [{id:'chromium'},{id:'chromium',confirmClose:'yes'},{id:'chrome',confirmClose:true},{id:'/bin/sh',confirmClose:true}]) {
    assert.ok((await ui.command('browser',value)).error);
    assert.equal(browser.isOpen(),true);
    assert.equal(ui.view().browserId,'firefox');
    assert.deepEqual(ui.view().modelSelection,choice);
  }
  const selected=await ui.command('browser',{id:'chromium',confirmClose:true});
  assert.equal(selected.error,undefined);
  assert.equal(selected.state.browserId,'chromium');
  assert.equal(selected.state.connected,false);
  assert.equal(selected.state.port,address.port);
  assert.equal(selected.state.keyEnd,settings.key.slice(-5));
  assert.deepEqual(selected.state.modelSelection,{id:'',only:false});
  assert.deepEqual(selected.state.models,[]);
  assert.deepEqual(events.slice(-3),['browser closed',['browser','chromium'],['save',{
    port:address.port,modelSelection:{id:'',only:false},browserId:'chromium'
  }]]);
  await ui.command('open');
  await ui.command('model',choice);
  assert.equal(events.at(-1)[1].browserId,'chromium');
  await ui.shutdown();
});

test('Browser switching is locked during login and review and rolls back a failed save',async()=>{
  const {ui,browser,settings,events}=fixture();
  const change=()=>ui.command('browser',{id:'firefox',confirmClose:true});
  await ui.command('login');
  assert.ok((await change()).error);
  browser.finishLogin();
  await ui.check();
  await ui.command('open');
  browser.pausedCode=()=>'browser_challenge';
  assert.ok((await change()).error);
  assert.equal(browser.isOpen(),true);
  assert.equal(ui.view().accessIssue,'browser_challenge');
  browser.pausedCode=()=>'';
  await browser.close();
  await ui.check();
  settings.save=()=>{throw Error('private data');};
  const failed=await change();
  assert.match(failed.error,/Speichern/);
  assert.doesNotMatch(failed.error,/private/);
  assert.equal(failed.state.browserId,'auto');
  assert.deepEqual(events.slice(-2),[['browser','firefox'],['browser','auto']]);
  await ui.shutdown();
});

test('Manual login stays separate from the managed browser and requires an explicit open', async()=>{
  const {ui,browser,updates,events} = fixture();
  const login = await ui.command('login');
  assert.equal(login.state.signingIn,true);
  assert.equal(login.state.connected,false);
  assert.equal(login.state.models.length,0);
  assert.ok((await ui.command('login')).error);
  assert.ok((await ui.command('open')).error);
  assert.ok((await ui.command('start',address)).error);
  assert.deepEqual(events,['login opened']);
  browser.finishLogin();
  await ui.check();
  assert.equal(updates.at(-1).signingIn,false);
  assert.equal(updates.at(-1).connected,false);
  assert.equal(browser.isOpen(),false);
  assert.equal((await ui.command('open')).state.models.length,2);
  assert.equal((await ui.command('start',address)).state.running,true);
  assert.ok((await ui.command('login')).error);
  assert.equal(browser.isOpen(),true);
  await ui.command('stop');
  assert.equal((await ui.command('login')).state.models.length,0);
  assert.deepEqual(events.slice(-2),['browser closed','login opened']);
  await ui.shutdown();
  assert.equal(browser.isSigningIn(),true);
});

test('Browser control opens a dedicated window, checks the picker and updates the running server', async()=>{
  const {ui,browser,getConfig,events} = fixture();
  assert.ok((await ui.command('start',address)).error);
  assert.ok((await ui.command('model',choice)).error);
  assert.equal((await ui.command('open')).state.connected,true);
  assert.equal((await ui.command('catalog')).state.models.length,2);
  assert.ok((await ui.command('model',{id:'missing',only:true})).error);
  assert.deepEqual((await ui.command('model',choice)).state.modelSelection,choice);
  assert.equal((await ui.command('start',address)).state.running,true);
  assert.equal(getConfig().browser,browser);
  assert.deepEqual(getConfig().initialModels,ui.view().models);
  assert.deepEqual(getConfig().modelSelection,choice);
  assert.ok((await ui.command('rotate')).error);
  const next = {id:'chatgpt-browser',only:false};
  await ui.command('model',next);
  assert.deepEqual(events.slice(-2),[['save',{port:address.port,modelSelection:next,browserId:'auto'}],['live',next]]);
  await ui.command('catalog');
  assert.deepEqual(events.at(-1),['models',2]);
  getConfig().onEvent({type:'start'});
  getConfig().onEvent({type:'error'});
  assert.deepEqual(ui.view().stats,{total:1,failed:1,running:0});
  await ui.command('stop');
  assert.equal(browser.isOpen(),true);
  await ui.shutdown();
  assert.deepEqual(events.slice(-2),['server closed','browser closed']);
});

test('Closing the browser stops listening and clears stale model choices', async()=>{
  const {ui,browser,events} = fixture();
  await ui.command('open');
  await ui.command('start',address);
  await browser.close();
  await ui.check();
  assert.equal(events.at(-1),'server closed');
  assert.equal(ui.view().running,false);
  assert.equal(ui.view().connected,false);
  assert.equal(ui.view().models.length,0);
});

test('Unavailable stored models block startup, profile failures do not change the live selection', async()=>{
  const {ui,settings,browser,events} = fixture();
  await ui.command('open');
  await ui.command('catalog');
  await ui.command('model',choice);
  browser.listModels = async()=>[{id:'chatgpt-browser',name:'Browser'}];
  assert.ok((await ui.command('start',address)).error);
  assert.equal(ui.view().running,false);
  const reset = {id:'',only:false};
  await ui.command('model',reset);
  assert.equal((await ui.command('start',address)).state.running,true);
  settings.save = ()=>{ throw Error('private profile'); };
  const result = await ui.command('model',{id:'chatgpt-browser',only:true});
  assert.ok(result.error);
  assert.doesNotMatch(result.error,/private profile/);
  assert.deepEqual(result.state.modelSelection,reset);
  assert.equal(events.at(-1),'listening');
  await ui.shutdown();
});

test('Controller restricts addresses, keeps local key out of renderer state and shows safe browser errors', async()=>{
  const {ui,settings,browser,events} = fixture();
  assert.ok((await ui.command('start',{host:'0.0.0.0',port:8765})).error);
  assert.ok((await ui.command('copy',{host:'127.0.0.1',port:80})).error);
  assert.ok(!JSON.stringify(ui.view()).includes(settings.key));
  await ui.command('copy','key');
  assert.equal(events.at(-1),settings.key);
  await ui.command('rotate');
  assert.equal(ui.view().keyEnd,'00002');
  await ui.command('open');
  browser.listModels = async()=>{ throw Object.assign(Error('Bitte anmelden.'),{code:'browser_login'}); };
  assert.equal((await ui.command('start',address)).error,'Bitte anmelden.');
  browser.listModels = async()=>{ throw Error('sensitive browser data'); };
  assert.doesNotMatch((await ui.command('catalog')).error,/sensitive/);
  await ui.shutdown();
});

test('security notice at startup keeps the server off until an explicit, successful refresh', async()=>{
  const {ui,browser,getConfig}=fixture();
  const open=browser.open, list=browser.listModels;
  const issue=Object.assign(new Error('Sicherheitsprüfung'),{code:'browser_challenge'});
  const checks=[];
  browser.open=async({focusOnly})=>{
    if (focusOnly) return;
    await open();
    throw issue;
  };
  browser.listModels=async(_signal,{landingOnly})=>{
    checks.push(landingOnly);
    if (checks.length===1) throw issue;
    return list();
  };
  const first=await ui.command('open');
  assert.equal(first.state.accessIssue,issue.code);
  assert.equal(first.state.connected,true);
  await ui.check();
  await ui.command('open');
  assert.ok((await ui.command('start',address)).error);
  assert.equal(getConfig(),undefined);
  assert.deepEqual(checks,[]);
  assert.equal((await ui.command('catalog')).state.accessIssue,issue.code);
  assert.equal((await ui.command('catalog')).state.accessIssue,'');
  assert.deepEqual(checks,[true,true]);
  assert.equal(ui.view().running,false);
  assert.equal((await ui.command('start',address)).state.running,true);
  browser.listModels=async()=>{throw issue;};
  const paused=await ui.command('catalog');
  assert.equal(paused.state.running,false);
  assert.deepEqual(paused.state.models,[]);
  assert.equal(paused.state.connected,true);
  await browser.close();
  await ui.check();
  assert.equal(ui.view().accessIssue,'');
  await ui.shutdown();
});

const ipv4 = address=>({address, family:'IPv4', internal:false});
const local = {host:'127.0.0.1',name:'Lokal',kind:'local'};

test('Network picker offers assigned private IPv4 addresses once and defaults to loopback', async()=>{
  const {ui} = fixture(()=>({
    lo:[{...ipv4('10.0.0.2'),internal:true},ipv4('127.0.0.1')],
    enp1s0:[ipv4('192.168.10.24'),ipv4('192.168.10.25'),ipv4('203.0.113.1'),ipv4('0.0.0.0')],
    'Wi-Fi':[ipv4('10.1.0.32'),{address:'fd00::1',family:'IPv6',internal:false}],
    wg0:[ipv4('172.31.0.1'),ipv4('172.32.0.1'),ipv4('192.168.10.24')],
    docker0:[ipv4('172.17.0.1')],
    'br-abc123def456':[ipv4('172.18.0.1')],
    podman0:[ipv4('10.88.0.1')]
  }));
  assert.equal(ui.view().host,local.host);
  assert.deepEqual(ui.view().hosts,[
    local,
    {host:'192.168.10.24',name:'enp1s0',kind:'lan'},
    {host:'192.168.10.25',name:'enp1s0',kind:'lan'},
    {host:'10.1.0.32',name:'Wi-Fi',kind:'lan'},
    {host:'172.31.0.1',name:'wg0',kind:'lan'},
    {host:'172.17.0.1',name:'docker0',kind:'docker'},
    {host:'172.18.0.1',name:'br-abc123def456',kind:'docker'},
    {host:'10.88.0.1',name:'podman0',kind:'docker'}
  ]);
  await ui.command('open');
  for (const host of ['203.0.113.1','0.0.0.0','10.0.0.2','10.1.0.99','::']) {
    assert.ok((await ui.command('start',{host,port:8765})).error);
    assert.ok((await ui.command('copy',{host,port:8765})).error);
  }
  await ui.shutdown();
});

test('Refresh, copy and start use the selected LAN address without persisting network access', async()=>{
  const lan = {host:'192.168.1.23',port:8877};
  let interfaces = {};
  const {ui,events,getConfig} = fixture(()=>interfaces);
  assert.deepEqual(ui.view().hosts,[local]);
  interfaces = {wlan0:[ipv4(lan.host)]};
  const refreshed = await ui.command('networks');
  assert.equal(refreshed.state.host,local.host);
  assert.equal(refreshed.state.hosts[1].host,lan.host);
  await ui.command('open');
  await ui.command('copy',lan);
  assert.equal(events.at(-1),'http://192.168.1.23:8877/v1');
  const started = await ui.command('start',lan);
  assert.equal(started.state.running,true);
  assert.equal(started.state.host,lan.host);
  assert.equal(getConfig().host,lan.host);
  assert.equal(getConfig().port,lan.port);
  assert.deepEqual(events.at(-2),['save',{port:lan.port,modelSelection:{id:'',only:false},browserId:'auto'}]);
  interfaces = {wlan0:[ipv4('192.168.1.24')]};
  assert.ok((await ui.command('networks')).error);
  assert.ok((await ui.command('copy',lan)).error);
  assert.equal(ui.view().host,lan.host);
  const stopped = await ui.command('stop');
  assert.equal(stopped.state.host,local.host);
  assert.equal(stopped.state.hosts[1].host,'192.168.1.24');
  assert.ok((await ui.command('start',lan)).error);
  assert.equal(events.filter(e=>e==='listening').length,1);
  await ui.shutdown();
});

test('A lost network during browser startup never redirects the listener to another interface', async()=>{
  const lan = {host:'10.22.0.2',port:8765};
  let available = true;
  const {ui,browser,getConfig} = fixture(()=>{
    if (!available) throw Error('Cannot enumerate interfaces');
    return {eth0:[ipv4(lan.host)]};
  });
  await ui.command('open');
  const listModels = browser.listModels;
  browser.listModels = async()=>{ available = false; return listModels(); };
  const failed = await ui.command('start',lan);
  assert.ok(failed.error);
  assert.equal(failed.state.running,false);
  assert.deepEqual(failed.state.hosts,[local]);
  assert.equal(getConfig(),undefined);
  assert.equal((await ui.command('start',address)).state.running,true);
  await ui.shutdown();
});

test('Quit interrupts a catalog refresh queued behind a chat before waiting for the result', {timeout:3000}, async()=>{
  const {ui,browser,events} = fixture();
  await ui.command('open');
  await ui.command('start',address);
  let resolveQuery, cancelled;
  browser.listModels = signal => new Promise(resolve=>{
    signal.addEventListener('abort',()=>{ cancelled = true; });
    resolveQuery = resolve;
  });
  const close = browser.close;
  browser.close = async()=>{
    await close();
    resolveQuery([]);
  };
  const refresh = ui.command('catalog');
  await ui.shutdown();
  await refresh;
  assert.equal(cancelled,true);
  assert.deepEqual(events.slice(-2),['server closed','browser closed']);
  assert.equal(ui.view().running,false);
});

test('runtime pause is shown without discarding the catalog or stopping the listener',async()=>{
  const {ui,browser,getConfig,updates}=fixture();
  await ui.command('open');
  await ui.command('start',address);
  let held='browser_challenge', focus=false, allowed=false;
  browser.pausedCode=()=>held;
  browser.open=async({focusOnly})=>{focus=focusOnly;};
  const list=browser.listModels;
  browser.listModels=async(signal,{review})=>{
    assert.equal(review,true);
    if (!allowed) throw Object.assign(Error('Bitte prüfen.'),{code:held});
    held='';
    return list();
  };
  getConfig().onEvent({type:'error',code:held,status:409});
  const paused=updates.at(-1);
  assert.equal(paused.accessIssue,held);
  assert.equal(paused.pausedTab,true);
  assert.equal(paused.running,true);
  await ui.command('open');
  assert.equal(focus,true);
  const stillPaused=await ui.command('catalog');
  assert.ok(stillPaused.error);
  assert.equal(stillPaused.state.running,true);
  assert.equal(stillPaused.state.models.length,2);
  allowed=true;
  const ready=await ui.command('catalog');
  assert.equal(ready.state.accessIssue,'');
  assert.equal(ready.state.pausedTab,false);
  assert.equal(ready.state.running,true);
  await ui.shutdown();
});
