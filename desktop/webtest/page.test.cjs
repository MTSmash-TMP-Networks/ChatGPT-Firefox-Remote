'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {option,guard,discover,chat,replyRoute,conversation} = require('../src/page.cjs');

test('Stable model IDs, localized names and non-model choices',()=>{
  const entry = {label:'Schnell\nKurze Antwort',test:'model-switcher-gpt-5.2-instant',checked:true};
  assert.deepEqual(option(entry,2),{id:'chatgpt-gpt-5-2-instant',name:'Schnell',checked:true,index:2});
  assert.equal(option({...entry,label:'Instant'}).id, option(entry).id);
  assert.equal(option({label:'Thinking\nDetail',test:''}).id,'chatgpt-thinking');
  for (const invalid of [{...entry,disabled:true},{label:'Einstellungen',test:''},
    {...entry,label:'Pro\nUpgrade'},{...entry,test:'model-switcher-browser'}]) assert.equal(option(invalid),undefined);
});

test('Abort and unexpected origins are rejected before touching the page', async()=>{
  const stub = url=>({url:()=>url,isClosed:()=>false});
  guard(stub('https://chatgpt.com/c/abc-123'));
  for (const url of ['http://chatgpt.com/', 'https://chatgpt.com.example/', 'https://chatgpt.com/auth/login',
      'https://example.com/', 'https://auth.openai.com/']) {
    await assert.rejects(discover(stub(url)),{code:'browser_page'});
    await assert.rejects(chat(stub(url),{prompt:'Hallo'}),{code:'browser_page'});
  }
  await assert.rejects(discover(stub('https://chatgpt.com/'),AbortSignal.abort()),{name:'AbortError'});
});

test('model menu recognizes Standard and versioned names and rejects navigation or locked choices',()=>{
  const id=label=>option({label})?.id;
  assert.equal(id('Standard ✓'),'chatgpt-standard');
  assert.equal(id('GPT-6.3 Astra'),'chatgpt-gpt-6-3-astra');
  assert.equal(id('GPT-6 Luna'),'chatgpt-gpt-6-luna');
  assert.equal(option({test:'model-switcher-menu-item',label:'GPT-6.2 Sol'}).id,'chatgpt-gpt-6-2-sol');
  for(const name of ['Modell auswählen','Ältere Modelle','Weitere Modelle','Older models','Einstellungen','ChatGPT','GPT-7\nUpgrade']) {
    assert.equal(id(name),undefined);
  }
});

test('selection accepts effort suffixes, never a partial or competing version',()=>{
  const {confirms}=require('../src/picker.cjs');
  assert.ok(confirms('6.2 Sol Hoch','GPT-6.2 Sol'));
  assert.ok(confirms('6.2SolHoch','GPT-6.2 Sol'));
  assert.ok(confirms('6.3 Astra · High','GPT-6.3 Astra'));
  assert.ok(confirms('6 Luna Hoch','GPT-6 Luna'));
  assert.ok(!confirms('6.10','GPT-6.1'));
  assert.ok(!confirms('GPT-6.2 Sol mini','GPT-6.2 Sol'));
  assert.ok(!confirms('6.2 Sol Hoch','Standard'));
  assert.ok(!confirms('6.2 Sol Hoch','GPT-6.3 Astra'));
});

const testTab=(url)=>({url:()=>url,isClosed:()=>false});
const tabAt=path=>testTab('https://chatgpt.com'+path);

test('a new reply can pass through provisional paths but only a canonical ID is saved',()=>{
  const read=replyRoute('/',100);
  assert.equal(read(tabAt('/?model=auto'),undefined,100),'/');
  for (const path of ['/c/','/c/local-1234567','/c/temp:session','/c/undefined','/c/pending-123456','/c/local%3Aid']) {
    assert.equal(read(tabAt(path),undefined,500),'');
    assert.equal(conversation('https://chatgpt.com'+path),'');
    assert.throws(()=>guard(tabAt(path)),{code:'browser_page'});
  }
  const route='/c/12345678-1234-1234-1234-123456789abc';
  assert.equal(read(tabAt(route+'/?model=auto#answer'),undefined,1600),route);
  assert.equal(read(tabAt(route),undefined,2000),route);
  assert.equal(conversation('https://chatgpt.com'+route+'/'),route);
  assert.throws(()=>read(tabAt('/c/other01'),undefined,3000),{code:'browser_navigation'});
  assert.throws(()=>read(tabAt('/'),undefined,3000),{code:'browser_navigation'});
});

test('the wait after Send is bounded, cancellable and never authorizes other origins or sign-in pages',()=>{
  const read=replyRoute('/',0);
  assert.throws(()=>read(tabAt('/c/'),undefined,15000),err=>
    err.status===409 && err.code==='browser_reply_route' && !/anmeld|login/i.test(err.message));
  assert.throws(()=>read(tabAt('/c/'),AbortSignal.abort(),300),{name:'AbortError'});
  assert.throws(()=>read({isClosed:()=>true},undefined,300),{code:'browser_closed'});
  for (const path of ['/auth/login','/login?redirect=new','/signup']) {
    assert.throws(()=>read(tabAt(path),undefined,300),{code:'browser_login'});
  }
  for (const url of ['https://chatgpt.com.example/c/secret123','https://auth.openai.com/',
    'https://someone@chatgpt.com/c/secret123','https://chatgpt.com:8090/c/secret123',
    'http://chatgpt.com/c/secret123','blob:https://chatgpt.com/c/secret123','about:blank']) {
    assert.throws(()=>read(testTab(url),undefined,300),err=>
      err.code==='browser_page' && !err.message.includes('secret123'));
    assert.equal(conversation(url),'');
  }
});

test('an existing chat stays pinned from the moment of submission',()=>{
  const read=replyRoute('/c/thread-a',0);
  assert.equal(read(tabAt('/c/thread-a/?view=chat'),undefined,250),'/c/thread-a');
  assert.throws(()=>read(tabAt('/c/thread-b'),undefined,250),{code:'browser_navigation'});
  assert.throws(()=>read(tabAt('/c/'),undefined,250),{code:'browser_reply_route'});
});
