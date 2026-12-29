'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {options}=require('../src/cli.cjs');
const {profile}=require('../src/profile.cjs');

const ids=['auto','firefox','chromium','chrome'];

test('browser IDs are accepted only on commands that open a browser',()=>{
  for (const command of ['login','models','serve']) {
    assert.equal(options([command]).browserId,undefined);
    for (const id of ids) {
      assert.equal(options([command,'--browser',id]).browserId,id);
      assert.equal(options([command,'--browser='+id]).browserId,id);
    }
    for (const arg of ['','edge','/usr/bin/firefox','../../foo','CHROME','__proto__']) {
      assert.throws(()=>options([command,'--browser',arg]));
    }
    assert.throws(()=>options([command,'--browser','chrome','--browser','firefox']));
    assert.throws(()=>options([command,'--browser']));
  }
  assert.equal(options(['browsers']).command,'browsers');
  for (const command of ['key','networks','browsers']) {
    assert.throws(()=>options([command,'--browser','firefox']));
  }
  const opts=options(['serve','--browser=firefox','--port','8768','--model','chatgpt-browser','--headless']);
  assert.equal(opts.browserId,'firefox');
  assert.equal(opts.port,8768);
  assert.equal(opts.headless,true);
  assert.equal(opts.modelSelection.id,'chatgpt-browser');
  assert.throws(()=>options(['login','--browser','firefox','--headless']));
});

// Stub executables record only the command line in an isolated profile.
// Never launch an installed browser or connect to a real account.
function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bridge cli '));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const env={...process.env,TMP_BRIDGE_HOME:home};
  for (const id of ids) {
    const file=path.join(home,'stub '+id);
    fs.writeFileSync(file,'#!/bin/sh\nprintf "%s\\n" "$0" "$@" > "$TMP_BRIDGE_HOME/args"\n',{mode:0o700});
    env['TMP_BRIDGE_'+(id==='auto'?'BROWSER':id.toUpperCase())]=file;
  }
  const settings=profile(home);
  settings.save({port:8768,modelSelection:{id:'',only:false},browserId:'firefox'});
  const run=(...args)=>execFileSync(process.execPath,[path.resolve(__dirname,'../src/cli.cjs'),...args],
    {env,encoding:'utf8',timeout:15000});
  return {home,run,env,settings};
}

test('browsers reports availability and the saved ID without starting any process or disclosing the key',
  {skip:process.platform==='win32'},t=>{
    const {home,run,env,settings}=fixture(t);
    env.TMP_BRIDGE_CHROME=path.join(home,'not installed');
    const output=run('browsers');
    const lines=output.trim().split('\n').map(line=>line.split('\t'));
    assert.deepEqual(lines.map(parts=>parts[0]).sort(),[...ids].sort());
    assert.deepEqual(lines.filter(parts=>parts[3]==='Vorgabe').map(parts=>parts[0]),['firefox']);
    assert.equal(lines.find(parts=>parts[0]==='chrome')[2],'nicht gefunden');
    assert.equal(lines.find(parts=>parts[0]==='firefox')[2],'verfügbar');
    assert.equal(fs.existsSync(path.join(home,'args')),false);
    assert.ok(!output.includes(settings.key) && !output.includes(home));
  });

test('CLI login follows desktop selection and isolates one-shot overrides without changing saved preferences',
  {skip:process.platform==='win32'},t=>{
    const {home,run,settings}=fixture(t);
    for (const id of ['firefox','chromium','chrome','auto']) {
      const result=id==='firefox' ? run('login') : run('login','--browser',id);
      const [exe,...args]=fs.readFileSync(path.join(home,'args'),'utf8').trimEnd().split('\n');
      assert.equal(exe,path.join(home,'stub '+id));
      const dir=id==='auto'?path.join(home,'browser'):path.join(home,'profiles',id);
      assert.ok(args.some(a=>a===dir || a==='--user-data-dir='+dir || a==='--profile='+dir));
      assert.ok(args.includes('https://chatgpt.com/'));
      assert.doesNotMatch(args.join(' '),/--headless|remote-debugging|--no-sandbox/);
      assert.ok(result.includes('serve --browser '+id));
      assert.ok(!result.includes(settings.key));
      assert.equal(profile(home).browserId,'firefox');
      assert.equal(profile(home).port,8768);
    }
  });
