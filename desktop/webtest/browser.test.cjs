'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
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
