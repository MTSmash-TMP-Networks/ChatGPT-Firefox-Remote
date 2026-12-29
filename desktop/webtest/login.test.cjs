'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {EventEmitter} = require('node:events');
const {execFileSync} = require('node:child_process');
const {createBrowser} = require('../src/browser.cjs');

function setup(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge profile '));
  const previous=process.env.TMP_BRIDGE_BROWSER;
  process.env.TMP_BRIDGE_BROWSER=process.execPath;
  t.after(()=>{
    if (previous===undefined) delete process.env.TMP_BRIDGE_BROWSER;
    else process.env.TMP_BRIDGE_BROWSER=previous;
    fs.rmSync(home,{force:true,recursive:true,maxRetries:3});
  });
  return home;
}

test('manual browser uses a separate directory, no automation flags and no implicit restart',async t=>{
  const home=setup(t);
  const child=new EventEmitter();
  child.pid=process.pid;
  let call, launches=0;
  const session=new EventEmitter();
  session.pages=()=>[{url:()=>'about:blank',isClosed:()=>false,bringToFront:async()=>{},goto:async()=>{}}];
  session.close=async()=>session.emit('close');
  const args={home,loginSpawn:(exe,args,opts)=>{
    call={exe,args,opts};
    queueMicrotask(()=>child.emit('spawn'));
    return child;
  },launcher:async dir=>{assert.equal(dir,home); launches++; return session;}};
  const b=createBrowser(args), second=createBrowser(args);
  const {closed}=await b.login();
  assert.equal(call.exe,process.execPath);
  assert.deepEqual(call.opts,{stdio:'ignore',shell:false});
  assert.equal(call.args.at(-1),'https://chatgpt.com/');
  assert.ok(call.args.includes('--user-data-dir='+path.join(home,'browser')));
  assert.doesNotMatch(call.args.join(' '),/automation|debugging|headless|no-sandbox|disable-web-security/);
  assert.equal(b.isSigningIn(),true);
  assert.equal(b.isOpen(),false);
  for (const attempt of [b.open,b.login,second.login,second.open]) {
    await assert.rejects(attempt(),{code:'browser_profile_busy'});
  }
  await b.close(); // closing the controller must leave the user window alone
  assert.equal(b.isSigningIn(),true);
  child.emit('exit',0);
  assert.equal(await closed,0);
  assert.equal(b.isSigningIn(),false);
  assert.equal(launches,0);
  await second.open();
  assert.equal(launches,1);
  await assert.rejects(b.login(),{code:'browser_profile_busy'});
  await assert.rejects(second.login(),{code:'browser_profile_busy'});
  await second.close();
  assert.equal(fs.existsSync(path.join(home,'browser.lock')),false);
});

test('missing browser, spawn and launch failures leave no active lock or sensitive output',async t=>{
  const home=setup(t);
  const child=new EventEmitter();
  const b=createBrowser({home,loginSpawn:()=>{
    queueMicrotask(()=>child.emit('error',new Error('private data')));
    return child;
  },launcher:async()=>{throw Error('private data');}});
  await assert.rejects(b.login(),e=>e.code==='browser_login_start' && !e.message.includes('private data'));
  assert.equal(b.isSigningIn(),false);
  await assert.rejects(b.open(),e=>e.code==='browser_open' && !e.message.includes('private data'));
  process.env.TMP_BRIDGE_BROWSER=path.join(home,'nonexistent');
  await assert.rejects(b.login(),{code:'browser_missing'});
  assert.equal(fs.existsSync(path.join(home,'browser.lock')),false);
});

test('CLI login starts only the normal browser and waits for it instead of reading credentials',
  {skip:process.platform==='win32'},t=>{
    const home=setup(t);
    const stub=path.join(home,'fixture browser');
    fs.writeFileSync(stub,'#!/bin/sh\nprintf "%s\\n" "$@" > "$TMP_BRIDGE_HOME/args"\n',{mode:0o700});
    const result=execFileSync(process.execPath,[path.resolve(__dirname,'../src/cli.cjs'),'login'],{
      env:{...process.env,TMP_BRIDGE_HOME:home,TMP_BRIDGE_BROWSER:stub},encoding:'utf8',timeout:12000});
    const args=fs.readFileSync(path.join(home,'args'),'utf8');
    assert.match(result,/Weiter mit Google/);
    assert.match(result,/Fenster geschlossen/);
    assert.doesNotMatch(result,/tmp-[a-zA-Z0-9_-]{43}/);
    assert.doesNotMatch(args,/debugging|automation|headless/);
    assert.equal(args.trim().split('\n').at(-1),'https://chatgpt.com/');
    assert.equal(fs.existsSync(path.join(home,'browser.lock')),false);
  });
