'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {startBridge} = require('../src/server.cjs');

const localKey = 'test-local-browser-credential';
const headers = {authorization:'Bearer ' + localKey};
const defaults = {model:'chatgpt-browser', messages:[{role:'user', content:'Guten Tag'}]};
const catalog = [{id:'chatgpt-browser', name:'Browser'}, {id:'chatgpt-test', name:'Test'}];

const followUp = (reply='', task='Suggest 3-5 relevant follow-up questions or prompts')=>({
  messages:[{role:'user', content:[
    '### Task:',task,'### Output:','JSON format: {"follow_ups":["..."]}',
    '### Chat History:', '<chat_history>', 'USER: Eine Frage', 'ASSISTANT: '+reply, '</chat_history>'
  ].join('\n')}]
});

async function setup(t, overrides = {}, modelSelection) {
  const calls = [], events = [];
  const browser = {
    async listModels() { return catalog; },
    async chat(options) { calls.push(options); return 'Hallo!'; },
    ...overrides
  };
  const b = await startBridge({port:0, localKey, browser, modelSelection, onEvent:event=>events.push(event)});
  t.after(()=>b.close());
  const base = 'http://127.0.0.1:' + b.port;
  const get = path=>fetch(base + path, {headers});
  const post = (body, extra = {}, signal)=>fetch(base + '/v1/chat/completions', {
    method:'POST', headers:{...headers, ...extra, 'Content-Type':'application/json'},
    body:JSON.stringify({...defaults, ...body}), signal
  });
  return {b, base, get, post, calls, events};
}

test('loopback and private addresses only, no empty key, invalid model lock rejected', async ()=>{
  for (const options of [{host:'0.0.0.0'}, {host:'example.com'}, {localKey:''},
    {modelSelection:{id:'tmp-default',only:true}}, {modelSelection:{id:'',only:true}}])
    await assert.rejects(startBridge({localKey, port:0, ...options}));
});

test('all endpoints require local bearer key, health requires no browser and no CORS', async t=>{
  let touched = false;
  const {get, base} = await setup(t, {async listModels(){ touched = true; }});
  for (const path of ['/v1/models', '/health','/v1/chat/completions']) {
    const res = await fetch(base + path, {headers:{authorization:'Bearer incorrect'}});
    assert.equal(res.status,401);
    assert.equal(res.headers.get('www-authenticate'),'Bearer');
    assert.doesNotMatch(await res.text(), /incorrect|test-local/);
  }
  const health = await get('/health');
  assert.equal(health.headers.get('access-control-allow-origin'),null);
  assert.deepEqual(await health.json(), {status:'ok'});
  assert.equal((await get('/v1/responses')).status,404);
  assert.equal(touched,false);
});

test('model list, model lookup, defaults, live lock changes and missing selections', async t=>{
  const {get, post, b, calls} = await setup(t);
  const ids = async ()=>(await (await get('/v1/models')).json()).data.map(model=>model.id);
  assert.deepEqual(await ids(), ['chatgpt-browser','chatgpt-test']);
  assert.equal((await get('/v1/models/tmp-default')).status,404);
  assert.equal((await post({model:'chatgpt-absent'})).status,400);
  b.setModelSelection({id:'chatgpt-test', only:true});
  assert.deepEqual(await ids(), ['tmp-default','chatgpt-test']);
  assert.equal((await get('/v1/models/chatgpt-browser')).status,404);
  assert.equal((await (await get('/v1/models/chatgpt-test')).json()).id,'chatgpt-test');
  assert.equal((await post({})).status,400);
  assert.equal((await post({model:undefined})).status,200);
  assert.equal((await post({model:'tmp-default'})).status,200);
  assert.deepEqual(calls.map(c=>c.model), ['chatgpt-test','chatgpt-test']);
  b.updateModelCatalog(catalog.slice(0,1));
  assert.equal((await post({model:'tmp-default'})).status,400);
  b.setModelSelection({id:'chatgpt-browser', only:false});
  assert.equal((await post({model:'tmp-default'})).status,200);
  assert.equal(calls.at(-1).model,'chatgpt-browser');
});

test('JSON chat: normalized text, assistant role and Open WebUI mapping, task isolation', async t=>{
  const {post, calls, events} = await setup(t);
  const parts = [{type:'text', text:'Guten'}, {type:'text', text:'Tag'}];
  const body = {messages:[{role:'system',content:'Deutsch'}, {role:'user',content:parts,private:'omit'}],
    metadata:{chat_id:'body-id'}, temperature:0.1};
  const res = await post(body, {'X-OpenWebUI-Chat-Id':'chat-123', 'X-OpenWebUI-Task':'chat'});
  const data = await res.json();
  assert.equal(data.object,'chat.completion');
  assert.equal(data.model,'chatgpt-browser');
  assert.deepEqual(data.choices[0].message, {role:'assistant',content:'Hallo!'});
  assert.equal(data.choices[0].finish_reason,'stop');
  assert.deepEqual(calls[0].messages,[{role:'system',content:'Deutsch'}, {role:'user', content:'Guten\nTag'}]);
  assert.equal(calls[0].chatId,'chat-123');
  assert.equal(calls[0].task,false);
  assert.deepEqual(events.map(e=>e.type),['start','success']);
  assert.doesNotMatch(JSON.stringify(events), /Deutsch|Guten|Bearer/);
  await post(body, {'X-OpenWebUI-Task':'title_generation'});
  await post(body);
  await post(body, {'X-OpenWebUI-Chat-Id':'{{CHAT_ID}}'});
  await post({chat_id:'main', messages:[{role:'user', content:'### Task:\nSuggest 3-5 follow-ups'}]});
  assert.deepEqual(calls.slice(1).map(c=>[c.chatId,c.task]),[['',true],['body-id',false],['',false],['',true]]);
});

test('empty Open WebUI follow-ups stay local with an authenticated JSON or streaming completion', async t=>{
  const {post, calls, events, b} = await setup(t, {}, {id:'chatgpt-test',only:true});
  b.updateModelCatalog(catalog);
  const body = {...followUp('  \t\r\n'), model:'tmp-default'};
  assert.equal((await post(body,{authorization:'Bearer invalid'})).status,401);
  assert.equal((await post({...body,n:2})).status,400);
  assert.equal((await post(followUp())).status,400);
  const json = await (await post(body)).json();
  assert.equal(json.model,'chatgpt-test');
  assert.equal(json.choices[0].finish_reason,'stop');
  assert.deepEqual(json.choices[0].message,{role:'assistant',content:'{"follow_ups":[]}'});
  const stream = await post({...followUp('', 'Weitere Fragen'), model:'tmp-default',stream:true},
    {'X-OpenWebUI-Task':'follow_up_generation'});
  assert.match(stream.headers.get('content-type'),/^text\/event-stream/);
  const lines = (await stream.text()).trim().split('\n\n');
  assert.equal(lines.pop(),'data: [DONE]');
  const chunks = lines.map(line=>JSON.parse(line.slice(6)));
  assert.ok(chunks.every(chunk=>chunk.model==='chatgpt-test'));
  assert.equal(chunks.at(-1).choices[0].finish_reason,'stop');
  assert.equal(chunks.map(chunk=>chunk.choices[0].delta.content).join(''),'{"follow_ups":[]}');
  b.updateModelCatalog([catalog[0]]);
  assert.equal((await post(body)).status,400);
  assert.equal(calls.length,0);
  assert.doesNotMatch(JSON.stringify(events),/Eine Frage/);
});

test('ordinary messages, conflicting task types and completed follow-ups still use the browser',async t=>{
  const {post, calls} = await setup(t);
  const followUpTask={'X-OpenWebUI-Task':'follow_up_generation'};
  const quoted=followUp();
  quoted.messages[0].content='Übersetze diese Vorlage:\n'+quoted.messages[0].content;
  const cases=[
    [{},followUpTask], [quoted], [followUp(),{'X-OpenWebUI-Task':'title_generation'}],
    [followUp(),{'X-OpenWebUI-Task':'chat'}], [followUp('Antwort'),followUpTask],
    [followUp('\nUSER: Noch eine Frage\nASSISTANT: Jetzt beantwortet')],
    [followUp('Bitte \nASSISTANT: bleibt Text')], [followUp('','Eine normale Frage')],
    [{messages:[...defaults.messages,...followUp().messages]}]
  ];
  for (const [body, extra] of cases) {
    const data=await (await post(body,extra)).json();
    assert.equal(data.choices[0].message.content,'Hallo!');
  }
  assert.equal(calls.length,cases.length);
});

test('wrong data, non-text inputs and oversized payloads never reach the browser', async t=>{
  const {post, calls, base} = await setup(t);
  for (const body of [{messages:[]}, {messages:[{role:'user',content:'  '}]}, {stream:'true'},
    {messages:[{role:'assistant',content:'A'}]}, {n:2},
    {messages:[{role:'user',content:[{type:'image_url',image_url:'private'}]}]}])
    assert.equal((await post(body)).status,400);
  // A declared oversized upload should be rejected before the client sends its body.
  const status = await new Promise((resolve,reject)=>{
    const req = http.request(base+'/v1/chat/completions', {
      method:'POST', headers:{...headers,'Content-Length':2*1024*1024+1}
    }, res=>{ res.resume(); resolve(res.statusCode); });
    req.on('error',reject);
    req.flushHeaders();
  });
  assert.equal(status,413);
  assert.equal(calls.length,0);
});

test('model changes affect new requests only, including while a previous answer is pending', async t=>{
  const started = Promise.withResolvers(), answer = Promise.withResolvers();
  const {b, post} = await setup(t, {async chat({model}) {
    if (model === 'chatgpt-test') {
      started.resolve();
      await answer.promise;
    }
    return model;
  }}, {id:'chatgpt-test',only:true});
  const earlier = post({model:'tmp-default'});
  await started.promise;
  b.setModelSelection({id:'chatgpt-browser',only:true});
  const later = await post({model:'tmp-default'});
  answer.resolve();
  assert.equal((await (await earlier).json()).model,'chatgpt-test');
  assert.equal((await later.json()).model,'chatgpt-browser');
});

test('SSE delays unstable suffix, respects Unicode, and emits one final marker', async t=>{
  const stem = 'Anfang 😀' + 'x'.repeat(520) + ' Ende';
  const {post} = await setup(t, {async chat({onSnapshot}) {
    for (const suffix of ['a','b','c']) onSnapshot(stem + suffix);
    return stem + '!';
  }});
  const response = await post({stream:true});
  assert.match(response.headers.get('content-type'),/^text\/event-stream/);
  const lines = (await response.text()).trim().split('\n\n');
  assert.equal(lines.pop(),'data: [DONE]');
  const chunks = lines.map(line=>JSON.parse(line.slice(6)));
  assert.equal(new Set(chunks.map(c=>c.id)).size,1);
  assert.equal(chunks[0].choices[0].delta.role,'assistant');
  assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
  const parts = chunks.map(c=>c.choices[0].delta.content).filter(Boolean);
  assert.equal(parts.length,2);
  assert.equal(parts.join(''), stem + '!');
  assert.ok(parts.every(s=>s.isWellFormed()));
});

test('a late rewrite cannot corrupt an SSE transcript or produce a false success', async t=>{
  const {post} = await setup(t, {async chat({onSnapshot}) {
    for (let i=0;i<3;i++) onSnapshot('x'.repeat(600));
    return 'Ganz anders';
  }});
  const text = await (await post({stream:true})).text();
  assert.match(text,/browser_revised/);
  assert.doesNotMatch(text,/\[DONE\]|"stop"|Ganz anders/);
});

test('only explicit browser notices are exposed to clients', async t=>{
  let error = new Error('private typed text ' + localKey);
  const {post} = await setup(t, {async chat(){ throw error; }});
  const res = await post({});
  assert.equal(res.status,502);
  assert.doesNotMatch(await res.text(), /private|test-local/);
  error = Object.assign(new Error('Bitte anmelden.'), {code:'browser_login', status:409});
  const explicit = await post({stream:true});
  assert.equal(explicit.status,409);
  assert.equal((await explicit.json()).error.message,'Bitte anmelden.');
});

test('disconnect cancels browser job, server can stop twice', {timeout:8000}, async t=>{
  const started = Promise.withResolvers(), stopped = Promise.withResolvers();
  const {post,b} = await setup(t, {async chat({signal}) {
    started.resolve();
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    stopped.resolve();
    signal.throwIfAborted();
  }});
  const controller = new AbortController();
  const response = post({stream:true},{},controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(response, {name:'AbortError'});
  await stopped.promise;
  await Promise.all([b.close(),b.close()]);
});

test('model discovery stays responsive while the browser is busy, honors locks and manual refresh', async t=>{
  let reads=0;
  const {get,b,base}=await setup(t, {async listModels(){reads++;throw new Error('browser busy')}});
  b.updateModelCatalog(catalog);
  const responses=await Promise.all([get('/v1/models'),get('/v1/models')]);
  for (const r of responses) {
    assert.equal(r.status,200);
    assert.deepEqual((await r.json()).data.map(m=>m.id),catalog.map(m=>m.id));
  }
  assert.equal((await fetch(base + '/v1/models')).status,401);
  b.setModelSelection({id:'chatgpt-test',only:true});
  assert.deepEqual((await (await get('/v1/models')).json()).data.map(m=>m.id), ['tmp-default','chatgpt-test']);
  b.updateModelCatalog([catalog[0]]);
  assert.equal((await get('/v1/models/chatgpt-test')).status,404);
  assert.deepEqual((await (await get('/v1/models')).json()).data,[]);
  assert.equal(reads,0);
});

test('authenticated model requests still succeed when all six chat slots are occupied', {timeout:10000}, async t=>{
  const ready = Promise.withResolvers(), release = Promise.withResolvers();
  let active = 0;
  const {get, post, b, base} = await setup(t, {
    async chat() {
      if (++active === 6) ready.resolve();
      await release.promise;
      return 'OK';
    },
    async listModels() { throw new Error('Unexpected refresh'); }
  });
  b.updateModelCatalog(catalog);
  const chats = Array.from({length:6}, ()=>post({}));
  try {
    await ready.promise;
    assert.equal((await post({})).status,429);
    const local=await (await post(followUp())).json();
    assert.equal(local.choices[0].message.content,'{"follow_ups":[]}');
    assert.equal(active,6);
    assert.equal((await fetch(base+'/v1/models')).status,401);
    const [list, one] = await Promise.all([get('/v1/models'), get('/v1/models/chatgpt-test')]);
    assert.equal(list.status,200);
    assert.equal(one.status,200);
    assert.deepEqual((await list.json()).data.map(m=>m.id),catalog.map(m=>m.id));
    assert.equal((await one.json()).id,'chatgpt-test');
  } finally {
    release.resolve();
    await Promise.all(chats);
  }
});

test('a seeded catalog serves the first verification without a second browser scan',async t=>{
  let scanned=0;
  const server=await startBridge({localKey,port:0,initialModels:catalog,browser:{async listModels(){ scanned++;throw Error('Unexpected refresh') }}});
  t.after(()=>server.close());
  const resp=await fetch('http://127.0.0.1:'+server.port+'/v1/models',{headers});
  assert.equal(resp.status,200);
  assert.deepEqual((await resp.json()).data.map(m=>m.id),catalog.map(m=>m.id));
  assert.equal(scanned,0);
});
