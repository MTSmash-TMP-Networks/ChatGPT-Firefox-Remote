'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {option,guard,discover,chat} = require('../src/page.cjs');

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
