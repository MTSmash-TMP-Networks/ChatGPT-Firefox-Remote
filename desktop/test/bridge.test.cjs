'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startBridge, listModels } = require('../src/bridge.cjs');

const credentials = { mode: 'chatgpt', getToken: async () => 'secret-upstream-key', localKey: 'secret-local-key' };
const base = 'https://api.openai.com/v1';
const prompt = { model: 'test-model', messages: [{ role: 'user', content: 'Hallo' }] };
const catalog = { models: [
  { visibility: 'list', slug: 'test-model', display_name: 'Test' },
  { visibility: 'hide', slug: 'hidden' },
  { visibility: 'list', slug: 'second' },
] };
const usage = { input_tokens: 3, output_tokens: 4, total_tokens: 7 };
const completed = { type: 'response.completed', response: { status: 'completed', usage } };
const delta = text => ({ type: 'response.output_text.delta', delta: text });
const frame = value => 'data: ' + JSON.stringify(value) + '\n\n';
const stream = (...items) => new Response(items.map(frame).join(''));
const headers = { Authorization: 'Bearer ' + credentials.localKey };

async function setup(t, fetchImpl, overrides = {}) {
  const calls = [], events = [];
  const server = await startBridge({
    ...credentials, ...overrides, port: 0, onEvent: e => events.push(e),
    fetchImpl: (url, opts) => { calls.push([url, opts]); return fetchImpl(url, opts); },
  });
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.port;
  const get = (path, h = headers) => fetch(url + path, { headers: h });
  const post = (body = prompt, h = headers) => fetch(url + '/v1/chat/completions', {
    method: 'POST', headers: { ...h, 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { calls, events, get, post, server };
}

test('loopback/private addresses only, no empty key, no implicit provider', async () => {
  for (const bad of [{ host: '0.0.0.0' }, { host: '::' }, { host: '8.8.8.8' }, { localKey: '' }, { mode: 'other' }]) {
    await assert.rejects(startBridge({ ...credentials, port: 0, ...bad }));
  }
});

test('server requires local Bearer key and does not issue arbitrary upstream requests', async t => {
  const { get, post, calls, events, server } = await setup(t, () => { throw new Error('unexpected'); });
  assert.equal((await get('/health')).status, 200);
  assert.equal((await get('/v1/models', {})).status, 401);
  assert.equal((await post(prompt, { Authorization: 'Bearer ' + await credentials.getToken() })).status, 401);
  assert.equal((await post(prompt, { Authorization: 'Bearer secret-local-kex' })).status, 401);
  assert.equal((await get('/v1/anything')).status, 404);
  assert.equal(events.length, 0);
  assert.equal(calls.length, 0);
  await assert.rejects(startBridge({ ...credentials, port: server.port }), { code: 'EADDRINUSE' });
  await Promise.all([server.close(), server.close()]);
});

test('oversized requests are rejected before reading the body or contacting OpenAI', { timeout: 5000 }, async t => {
  const { server, calls } = await setup(t, () => stream(completed));
  const status = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.port, path: '/v1/chat/completions', method: 'POST',
      headers: { ...headers, 'Content-Length': 12 * 1024 * 1024 + 1 },
    }, res => { resolve(res.statusCode); res.resume(); req.end(); });
    req.on('error', reject);
    req.flushHeaders();
  });
  assert.equal(status, 413);
  assert.equal(calls.length, 0);
});

test('model discovery preserves plan visibility, order and account-specific names', async t => {
  const { get, calls } = await setup(t, () => Response.json(catalog));
  const result = await (await get('/v1/models/?refresh=1')).json();
  assert.equal(result.object, 'list');
  assert.deepEqual(result.data.map(({ id, name }) => [id, name]), [['test-model', 'Test'], ['second', 'second']]);
  assert.equal((await (await get('/v1/models/second')).json()).id, 'second');
  assert.equal((await get('/v1/models/hidden')).status, 404);
  assert.equal(calls[0][0], base + '/models');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer secret-upstream-key');
  assert.equal(calls[0][1].redirect, 'error');
  const models = await listModels({ ...credentials, mode: 'api', fetchImpl: () => Response.json({ data: [{ id: 'api-model' }] }) });
  assert.deepEqual(models, [{ id: 'api-model', name: 'api-model' }]);
});

test('plan request is stateless and translates conversation history with images and structured output', async t => {
  const { post, calls, events } = await setup(t, () => stream(delta('Wie '), delta('geht’s?'), completed));
  const messages = [
    { role: 'system', content: 'Be nice' },
    ...prompt.messages,
    { role: 'assistant', content: 'Hallo' },
    { role: 'user', content: [{ type: 'text', text: 'Bild' }, { type: 'image_url', image_url: { url: 'https://example.org/a.png' } }] },
  ];
  const res = await post({ ...prompt, messages, temperature: 1, max_tokens: 3, user: 'someone', metadata: { chat: 's1' },
    previous_response_id: 's2', store: true, stream: false, response_format: { type: 'json_object' } });
  assert.equal(res.status, 200);
  const output = await res.json();
  assert.equal(output.object, 'chat.completion');
  assert.equal(output.choices[0].message.content, 'Wie geht’s?');
  assert.deepEqual(output.usage, { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 });
  assert.equal(calls[0][0], base + '/responses');
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    model: 'test-model', store: false, stream: true, text: { format: { type: 'json_object' } },
    input: [
      { role: 'developer', content: 'Be nice' }, messages[1], messages[2],
      { role: 'user', content: [{ type: 'input_text', text: 'Bild' }, { type: 'input_image', image_url: 'https://example.org/a.png', detail: 'auto' }] },
    ],
  });
  assert.deepEqual(events.map(e => e.type), ['start', 'success']);
  assert.doesNotMatch(JSON.stringify(events), /Hallo|secret/);
});

test('incremental SSE handles CRLF and split UTF-8 bytes, optional usage and one terminal marker', async t => {
  const source = Buffer.from((': comment\n\nevent: response.output_text.delta\n' +
    frame(delta('Grüße 🔊')) + frame(completed)).replaceAll('\n', '\r\n'));
  const { post } = await setup(t, () => new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < source.length; i++) controller.enqueue(source.subarray(i, i + 1));
      controller.close();
    },
  })));
  const res = await post({ ...prompt, stream: true, stream_options: { include_usage: true } });
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const lines = (await res.text()).trim().split('\n\n');
  assert.equal(lines.pop(), 'data: [DONE]');
  const chunks = lines.map(line => JSON.parse(line.slice(6)));
  assert.equal(chunks[0].choices[0].delta.role, 'assistant');
  assert.equal(chunks[1].choices[0].delta.content, 'Grüße 🔊');
  assert.equal(chunks[2].choices[0].finish_reason, 'stop');
  assert.equal(chunks[3].usage.total_tokens, 7);
  assert.equal(new Set(chunks.map(c => c.id)).size, 1);
});

test('terminal output without delta is returned, even for refusals', async t => {
  const output = [{ type: 'message', content: [{ type: 'refusal', refusal: 'Nein' }] }];
  const { post } = await setup(t, () => stream({ type: 'response.completed', response: { output } }));
  assert.equal((await (await post()).json()).choices[0].message.content, 'Nein');
});

test('bad input, tools or unsupported content cannot reach the plan endpoint', async t => {
  const { post, calls } = await setup(t, () => stream(completed));
  for (const body of ['{', {}, { ...prompt, tools: [{ type: 'function' }] }, { ...prompt, stream: 'false' },
    { ...prompt, messages: [{ role: 'tool', content: 'X' }] },
    { ...prompt, messages: [{ role: 'user', content: [{ type: 'audio' }] }] }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('no completion on interrupted, malformed, incomplete, or failed responses', async t => {
  const replies = [
    stream(delta('partial')), new Response('data: {bad}\n\n'), stream({ type: 'response.incomplete' }),
    stream({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_unavailable' } } }),
    new Response(frame(delta('partial')) + 'data: [DONE]\n\n'),
  ];
  const { post, events } = await setup(t, () => replies.shift());
  for (const status of [502, 502, 502, 503]) assert.equal((await post()).status, status);
  const text = await (await post({ ...prompt, stream: true })).text();
  assert.match(text, /invalid_upstream_response/);
  assert.doesNotMatch(text, /\[DONE\]|"stop"/);
  assert.equal(events.some(e => e.type === 'success'), false);
});

test('late usage-limit error halts requests without billing fallback or leaking errors', async t => {
  const code = 'subscription_sharing_usage_limit_exceeded';
  const { post, calls, events } = await setup(t, () => stream(delta('hi'), {
    type: 'response.failed', response: { error: { code, message: 'secret-upstream-key' } },
  }));
  const text = await (await post({ ...prompt, stream: true })).text();
  assert.match(text, /subscription_sharing_usage_limit_exceeded/);
  assert.doesNotMatch(text, /secret|\[DONE\]|"stop"/);
  assert.equal((await post()).status, 429);
  assert.equal(calls.length, 1);
  assert.equal(events[1].code, code);
});

test('preserves provider HTTP status, safe code and request ID, redacts credentials and exceptions', async t => {
  const { post } = await setup(t, () => Response.json({ error: {
    code: 'invalid_api_key', message: 'secret-upstream-key',
  } }, { status: 401, headers: { 'x-request-id': 'req_1234', 'Set-Cookie': 'secret' } }));
  const res = await post();
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('x-request-id'), 'req_1234');
  assert.equal(res.headers.get('set-cookie'), null);
  const output = await res.json();
  assert.equal(output.error.code, 'invalid_api_key');
  assert.doesNotMatch(JSON.stringify(output), /secret/);
  await assert.rejects(listModels({ ...credentials, getToken() { throw new Error('secret'); } }), { code: 'login_required' });
  await assert.rejects(listModels({ ...credentials, fetchImpl() { throw new Error('secret'); } }), { code: 'connection_error' });
});

test('API-key mode directly forwards Chat Completions including tools and streaming chunks', async t => {
  const packet = { id: 'chatcmpl-test', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'ok' } }] };
  const full = { object: 'chat.completion', choices: [{ message: { content: 'ok' } }] };
  const { post, calls } = await setup(t, (_, opts) => JSON.parse(opts.body).stream ?
    new Response(frame(packet) + 'data: [DONE]\n\n') : Response.json(full), { mode: 'api' });
  const input = { ...prompt, temperature: 0.3, tools: [{ type: 'function' }] };
  assert.deepEqual(await (await post(input)).json(), full);
  assert.deepEqual(JSON.parse(calls[0][1].body), input);
  assert.equal(calls[0][0], base + '/chat/completions');
  assert.equal(await (await post({ ...prompt, stream: true })).text(), frame(packet) + 'data: [DONE]\n\n');
});

test('stream is live and cancelling a client cancels its upstream request', { timeout: 5000 }, async t => {
  let signal;
  const { post } = await setup(t, (_, opts) => {
    signal = opts.signal;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(frame(delta('live'))));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    }));
  });
  const response = await post({ ...prompt, stream: true });
  const cancelled = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  await response.body.cancel();
  await cancelled;
});

test('default alias resolves missing, null and explicit aliases while preserving per-chat model choice', async t => {
  const initial = { id: 'second', only: false };
  const { get, post, server, calls } = await setup(t, url => url.endsWith('/models')
    ? Response.json(catalog) : stream(delta('Hallo!'), completed), { modelSelection: initial });
  initial.id = 'test-model'; // The caller cannot accidentally mutate an active selection.
  const list = await (await get('/v1/models')).json();
  assert.deepEqual(list.data.map(m => m.id), ['tmp-default', 'test-model', 'second']);
  assert.match(list.data[0].name, /second/);
  assert.deepEqual(await (await get('/v1/models/tmp-default')).json(), list.data[0]);
  for (const model of [undefined, null, 'tmp-default', 'test-model', 'second']) {
    const response = await (await post({ ...prompt, model })).json();
    const expected = model === 'test-model' ? model : 'second';
    assert.equal(response.model, expected);
    assert.equal(JSON.parse(calls.at(-1)[1].body).model, expected);
  }
  server.setModelSelection({ id: 'test-model', only: true });
  const result = await (await post({ ...prompt, model: 'tmp-default', stream: true })).text();
  assert.match(result, /"model":"test-model"/);
  assert.doesNotMatch(result, /tmp-default/);
  assert.equal(JSON.parse(calls.at(-1)[1].body).model, 'test-model');
  server.setModelSelection({ id: '', only: false });
  assert.equal((await get('/v1/models/tmp-default')).status, 404);
  assert.equal((await post({ messages: prompt.messages })).status, 400);
  assert.equal((await post({ ...prompt, model: 'tmp-default' })).status, 400);
  assert.equal((await post({ ...prompt, model: 'second' })).status, 200);
});

test('restricted API model filters both catalog routes and enforces selection on JSON and SSE', async t => {
  const { get, post, server, calls } = await setup(t, (url, opts) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'first' }, { id: 'second' }] });
    const body = JSON.parse(opts.body);
    const packet = { model: body.model, choices: [{ index: 0, delta: { content: 'ok' } }] };
    return body.stream ? new Response(frame(packet) + 'data: [DONE]\n\n') :
      Response.json({ model: body.model, choices: [{ message: { content: 'ok' } }] });
  }, { mode: 'api', modelSelection: { id: 'second', only: true } });
  assert.deepEqual((await (await get('/v1/models')).json()).data.map(m => m.id), ['tmp-default', 'second']);
  assert.equal((await get('/v1/models/first')).status, 404);
  assert.equal((await get('/v1/models/second')).status, 200);
  assert.equal((await get('/v1/models/tmp-default')).status, 200);
  for (const value of [{ id: 'tmp-default' }, { only: true }, { id: 'bad id' }, { id: 'first', only: 'no' }]) {
    assert.throws(() => server.setModelSelection(value));
  }
  const before = calls.length;
  for (const model of ['first', '', 3, ['second']]) {
    const denied = await post({ ...prompt, model, stream: true });
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).error.param, 'model');
  }
  assert.equal(calls.length, before);
  const json = await (await post({ messages: prompt.messages })).json();
  assert.equal(json.model, 'second');
  assert.equal(JSON.parse(calls.at(-1)[1].body).model, 'second');
  server.setModelSelection({ id: 'first', only: true });
  const text = await (await post({ ...prompt, model: 'tmp-default', stream: true })).text();
  assert.match(text, /"model":"first"/);
  assert.equal(JSON.parse(calls.at(-1)[1].body).model, 'first');
});

test('removed or hidden defaults never produce phantom aliases or route to a fallback model', async t => {
  let available = false;
  const { get, post, server, calls } = await setup(t, url => url.endsWith('/models')
    ? Response.json(available ? catalog : { models: [catalog.models[0]] })
    : stream(delta('OK'), completed), { modelSelection: { id: 'second' } });
  const ids = async () => (await (await get('/v1/models')).json()).data.map(m => m.id);
  assert.deepEqual(await ids(), ['test-model']);
  assert.equal((await get('/v1/models/tmp-default')).status, 404);
  assert.equal((await post({ ...prompt, model: 'tmp-default' })).status, 400);
  assert.equal((await post({ ...prompt, model: 'second' })).status, 400);
  assert.ok(calls.every(([url]) => url.endsWith('/models')));
  assert.equal((await post(prompt)).status, 200);
  server.setModelSelection({ id: 'second', only: true });
  assert.deepEqual(await ids(), []);
  assert.equal((await post({ messages: prompt.messages })).status, 400);
  available = true;
  assert.deepEqual(await ids(), ['tmp-default', 'second']);
  assert.equal((await post({ messages: prompt.messages })).status, 200);
});

test('switches during upload apply only to the next chat request', { timeout: 10000 }, async t => {
  const { server, post, calls } = await setup(t, () => stream(delta('OK'), completed),
    { modelSelection: { id: 'first' } });
  // Wait for the server to accept the headers before sending the rest of the body.
  const result = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.port, path: '/v1/chat/completions', method: 'POST',
      headers: { ...headers, Expect: '100-continue' },
    }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.once('continue', () => {
      server.setModelSelection({ id: 'second', only: true });
      req.end(JSON.stringify({ messages: prompt.messages }));
    });
    req.flushHeaders();
  });
  assert.equal(result, 200);
  assert.equal(JSON.parse(calls.at(-1)[1].body).model, 'first');
  assert.equal((await post({ messages: prompt.messages })).status, 200);
  assert.equal(JSON.parse(calls.at(-1)[1].body).model, 'second');
});
