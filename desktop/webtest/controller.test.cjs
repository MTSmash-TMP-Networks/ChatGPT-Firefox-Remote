'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createController} = require('../src/controller.cjs');

const address = {host:'127.0.0.1', port:8766};
const choice = {id:'chatgpt-test', only:true};

function fixture() {
  const events = [];
  const updates = [];
  let open = false, signingIn = false, config;
  const settings = {
    key:'fixture-local-key-00001', port:8765, modelSelection:{id:'',only:false},
    save(data){ events.push(['save',data]); },
    rotate(){ return 'fixture-local-key-00002'; }
  };
  const browser = {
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
  const ui = createController({settings,browser,api,update:state=>updates.push(state),copy:text=>events.push(text)});
  return {settings,browser,events,updates,ui,getConfig:()=>config};
}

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
  assert.deepEqual(getConfig().modelSelection,choice);
  assert.ok((await ui.command('rotate')).error);
  const next = {id:'chatgpt-browser',only:false};
  await ui.command('model',next);
  assert.deepEqual(events.slice(-2),[['save',{port:address.port,modelSelection:next}],['live',next]]);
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
