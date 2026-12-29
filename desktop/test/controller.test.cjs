'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {openVault} = require('../src/vault.cjs');
const {createController} = require('../src/controller.cjs');

const config = {host:'127.0.0.1',port:8765};
const sample = {clientId:'example-client',subject:'subject',email:'mail@example.org',accessToken:'secret-access',
  refreshToken:'secret-refresh',idToken:'secret-identity',expiresAt:0};

async function directory(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'bridge-controller-'));
  t.after(()=>fs.rm(temp,{force:true,recursive:true,maxRetries:3}));
  return temp;
}

test('no plaintext storage when Linux fallback basic_text is enabled',async t=>{
  const dir = await directory(t);
  const storage = {isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=>'basic_text'};
  const vault = await openVault(dir,storage,'linux');
  vault.data.accounts.push(sample);
  await vault.save();
  assert.equal(vault.persistent,false);
  assert.deepEqual(await fs.readdir(dir),['installation']);
  const reopened = await openVault(dir,storage,'linux');
  assert.equal(reopened.hostId,vault.hostId);
  assert.deepEqual(reopened.data.accounts,[]);
});

test('secure storage round trip, no destructive recovery on keyring failure',async t=>{
  const dir = await directory(t);
  const mock = {
    isAsyncEncryptionAvailable:async()=>true, getSelectedStorageBackend:()=>'gnome_libsecret',
    encryptStringAsync:async s=>Buffer.from(s).reverse(),
    decryptStringAsync:async b=>({result:b.reverse().toString()})
  };
  const vault = await openVault(dir,mock);
  vault.data.accounts.push(sample);
  await vault.save();
  const file = path.join(dir,'profiles.vault');
  const bytes = await fs.readFile(file);
  assert.equal(bytes.includes('secret-access'),false);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777,0o600);
  assert.deepEqual((await openVault(dir,mock)).data,vault.data);
  await assert.rejects(openVault(dir,{...mock,decryptStringAsync:async()=>{throw Error();}}));
  assert.deepEqual(await fs.readFile(file),bytes);
});

test('desktop profiles isolate provider keys, serialize refresh and lock changes during use',async t=>{
  const vault = await openVault(await directory(t),null);
  const changes = [];
  let copied, options, count=0, closed=false;
  const ctrl = createController({
    vault, copy:s=>{copied=s;},update:s=>changes.push(s),
    oauth:{
      login:async()=>sample,
      refresh:async a=>{count++;return {...a,accessToken:'new-secret',expiresAt:Date.now()+3600000};},
      revoke:async()=>false
    },
    api:{
      listModels:async ({getToken})=>{
        assert.deepEqual(await Promise.all([getToken(),getToken()]),['new-secret','new-secret']);
        return [{id:'model',name:'Model'}];
      },
      startBridge:async o=>{options=o;return {close:async()=>{closed=true;}};}
    }
  });
  const cmd=ctrl.command;
  assert.ok((await cmd('start',config)).error);
  assert.ok((await cmd('login')).welcome);
  assert.ok((await cmd('start',{...config,host:'0.0.0.0'})).error);
  await cmd('copy','key');
  const local=copied;
  assert.match(local,/^tmp-/);
  assert.equal((await cmd('start',config)).state.running,true);
  assert.equal(count,1);
  assert.equal(options.localKey,local);
  options.onEvent({type:'start'});
  options.onEvent({type:'error',code:'subscription_sharing_usage_limit_exceeded'});
  assert.equal(ctrl.view().stats.limit,true);
  for (const action of ['rotate','mode','logout','login']) assert.ok((await cmd(action,'api')).error);
  await cmd('stop');
  assert.equal(closed,true);
  await cmd('mode','api');
  assert.equal(ctrl.view().connected,false);
  await cmd('apiKey','sk-other-secret-0123456');
  await cmd('copy','key');
  assert.notEqual(copied,local);
  await cmd('mode','chatgpt');
  await cmd('copy','key');
  assert.equal(copied,local);
  assert.match((await cmd('logout')).error,/Widerruf/);
  assert.equal(ctrl.view().connected,false);
  assert.equal(vault.data.accounts[0].refreshToken,undefined);
  assert.equal(vault.data.accounts[0].clientId,sample.clientId);
  assert.equal((await cmd('login')).welcome,false);
  assert.doesNotMatch(JSON.stringify(changes),/secret|example-client|subject/);
  assert.ok(!JSON.stringify(changes).includes(local));
});

test('desktop selection persists per account across login and refresh, validates before start and updates live', async t=>{
  const vault = await openVault(await directory(t),null);
  const a = {...sample, expiresAt:Date.now()+3600000};
  let catalog = ['first','second'], started=0, selected, online;
  const ctrl = createController({vault, update(){},oauth:{
    login: async()=>({...a}),
    refresh: async()=>({...a, accessToken:'renewed'})
  },api:{
    async listModels({getToken}) {
      await getToken();
      return catalog.map(id=>({id,name:id}));
    },
    async startBridge(opts) {
      started++; selected = opts.modelSelection;
      return {close:async()=>{}, setModelSelection:next=>{ selected=next; },
        updateModelCatalog:rows=>{ online=rows.map(m=>m.id); }};
    }
  }});
  const cmd=ctrl.command;
  await cmd('login');
  await cmd('catalog');
  for (const bad of [{id:'tmp-default',only:false},{id:'',only:true},{id:'absent',only:false},null])
    assert.ok((await cmd('model',bad)).error);
  const first = {id:'first',only:true}, second = {id:'second',only:false};
  assert.deepEqual((await cmd('model',first)).state.modelSelection,first);
  await cmd('account',-1);
  assert.equal(ctrl.view().modelSelection.id,'');
  await cmd('account',0);
  vault.data.accounts[0].expiresAt=0;
  await cmd('catalog');
  assert.equal(vault.data.accounts[0].accessToken,'renewed');
  assert.deepEqual(ctrl.view().modelSelection,first);
  catalog=['second'];
  assert.match((await cmd('start',config)).error,/gespeicherte Modell/);
  assert.equal(started,0);
  await cmd('model',second);
  catalog=['first','second'];
  assert.equal((await cmd('start',config)).state.running,true);
  assert.deepEqual(selected,second);
  assert.equal((await cmd('model',first)).error,undefined);
  assert.equal(started,1);
  assert.deepEqual(selected,first);
  catalog=['second'];
  assert.ok((await cmd('catalog')).error);
  assert.deepEqual(online,['second']);
  await cmd('model',{id:'',only:false});
  assert.equal(selected.id,'');
  await cmd('stop');
});

test('desktop does not apply or expose a model change when encrypted storage fails', async t=>{
  const vault = await openVault(await directory(t),null);
  const ctrl = createController({vault,update(){},api:{listModels:async()=>[{id:'one',name:'One'}]}});
  await ctrl.command('mode','api');
  await ctrl.command('apiKey','sk-offline-test-fixture');
  await ctrl.command('catalog');
  vault.save = async()=>{ throw Error('not for display'); };
  const result = await ctrl.command('model',{id:'one',only:true});
  assert.match(result.error,/Speichern/);
  assert.equal(result.state.modelSelection.id,'');
  assert.equal(vault.data.selection.only,false);
});
