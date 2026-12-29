'use strict';

const http = require('node:http');
const { isIPv4 } = require('node:net');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { once } = require('node:events');

const BASE = 'https://api.openai.com/v1';
const MAX_INPUT = 12 * 1024 * 1024;
const MAX_OUTPUT = 16 * 1024 * 1024;
const DEFAULT_MODEL = 'tmp-default';
const LIMIT_CODE = 'subscription_sharing_usage_limit_exceeded';
const PLAN_ERRORS = new Map([
  [LIMIT_CODE, [429, 'ChatGPT-Nutzungslimit erreicht. Unter https://chatgpt.com/settings/usage prüfen und den Server erst nach Freigabe neu starten.']],
  ['subscription_sharing_user_not_eligible', [403, 'Der ausgewählte Account oder Arbeitsbereich unterstützt diese ChatGPT-Nutzung nicht.']],
  ['subscription_sharing_usage_unavailable', [503, 'ChatGPT kann die Nutzung gerade nicht prüfen. Bitte später erneut versuchen.']],
  ['subscription_sharing_unsupported_capability', [400, 'Diese Funktion wird für den ChatGPT-Tarif nicht unterstützt.']],
  ['subscription_sharing_route_not_supported', [403, 'Dieser Zugriff ist für den ChatGPT-Tarif nicht freigegeben.']],
]);

class BridgeError extends Error {
  constructor(status, code, message, param = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.param = param;
  }
}

function invalid(param, message = 'Ungültiger Anfrageparameter.') {
  throw new BridgeError(400, 'invalid_request', message, param);
}

function broken() {
  return new BridgeError(502, 'invalid_upstream_response', 'Die Antwort von OpenAI war unvollständig oder ungültig.');
}

// Never pass through provider error messages. They can contain fragments of a key or prompt.
function providerError(status, data = {}) {
  const err = data?.error ?? data;
  const code = typeof err?.code === 'string' && /^[a-z][a-z0-9_]{0,95}$/.test(err.code)
    ? err.code : 'upstream_error';
  const param = typeof err?.param === 'string' && /^[a-zA-Z0-9_.[\]]{1,100}$/.test(err.param)
    ? err.param : null;
  const planError = PLAN_ERRORS.get(code);
  const httpStatus = status || planError?.[0] || 502;
  const message = planError?.[1] ?? ({
    400: 'OpenAI hat die Anfrage abgelehnt. Bitte Modell und Parameter prüfen.',
    401: 'OpenAI hat die Anmeldung abgelehnt. Bitte Zugang in der App prüfen.',
    403: 'OpenAI verweigert den Zugriff. Bitte Konto und Berechtigungen prüfen.',
    404: 'Modell oder Ressource ist nicht verfügbar.',
    429: 'OpenAI-Nutzungslimit erreicht. Bitte Kontingent prüfen.',
    503: 'OpenAI ist vorübergehend nicht verfügbar.',
  })[httpStatus] ?? 'Die Anfrage an OpenAI ist fehlgeschlagen.';
  return new BridgeError(httpStatus, code, message, param);
}

function safeError(error, signal) {
  if (signal.aborted) {
    return signal.reason?.name === 'TimeoutError'
      ? new BridgeError(504, 'timeout', 'Zeitlimit für die Anfrage überschritten.')
      : new BridgeError(499, 'cancelled', 'Anfrage abgebrochen.');
  }
  return error instanceof BridgeError ? error :
    new BridgeError(502, 'connection_error', 'Verbindung zu OpenAI fehlgeschlagen.');
}

async function readJson(body, input = false) {
  const chunks = [];
  let length = 0;
  // Do not destroy the client's socket before we have returned the error response.
  const source = input ? body.iterator({ destroyOnReturn: false }) : body;
  for await (const chunk of source) {
    length += chunk.length;
    if (length > (input ? MAX_INPUT : MAX_OUTPUT)) {
      if (input) throw new BridgeError(413, 'request_too_large', 'Anfragen dürfen höchstens 12 MiB groß sein.');
      throw broken();
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    if (input) invalid(null, 'Ungültiges JSON.');
    throw broken();
  }
}

async function request({ getToken, fetchImpl = fetch }, signal, payload, res) {
  let token;
  try { token = await getToken(); } catch { /* Do not expose authentication internals. */ }
  if (!token || typeof token !== 'string') {
    throw new BridgeError(401, 'login_required', 'Bitte den Zugang in der App prüfen und gegebenenfalls neu anmelden.');
  }
  signal.throwIfAborted();
  const response = await fetchImpl(BASE + payload.path, {
    signal, redirect: 'error',
    method: payload.body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(payload.body && { 'Content-Type': 'application/json' }),
      Accept: payload.body?.stream ? 'text/event-stream' : 'application/json',
    },
    body: payload.body && JSON.stringify(payload.body),
  });
  const requestId = response.headers.get('x-request-id');
  if (res && requestId && /^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) res.setHeader('x-request-id', requestId);
  if (!response.ok) {
    const data = await readJson(response.body).catch(() => null);
    throw providerError(response.status, data);
  }
  if (!response.body) throw broken();
  return response.body;
}

function checkMode(mode) {
  if (mode !== 'chatgpt' && mode !== 'api') throw new Error('Ungültiger Zugangsmodus.');
}

async function listModels(options, parentSignal, res) {
  checkMode(options.mode);
  const timeout = AbortSignal.timeout(30_000);
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout;
  try {
    const data = await readJson(await request(options, signal, { path: '/models' }, res));
    const plan = options.mode === 'chatgpt';
    const rows = plan ? data?.models : data?.data;
    if (!Array.isArray(rows)) throw broken();
    const models = [];
    for (const row of rows) {
      if (plan && row?.visibility !== 'list') continue;
      const id = plan ? row?.slug : row?.id;
      if (!validModelId(id)) continue;
      models.push({ id, name: typeof row.display_name === 'string' ? row.display_name : id });
    }
    return models;
  } catch (error) {
    throw safeError(error, signal);
  }
}

function convertMessage(message) {
  if (!['user', 'assistant', 'developer', 'system'].includes(message?.role) ||
      message.tool_calls?.length || message.function_call) {
    invalid('messages', 'Werkzeugaufrufe und diese Nachrichtenrolle werden im ChatGPT-Modus nicht unterstützt.');
  }
  const role = message.role === 'system' ? 'developer' : message.role;
  if (typeof message.content === 'string') return { role, content: message.content };
  if (!Array.isArray(message.content) || !message.content.length) invalid('messages.content');
  const content = message.content.map(part => {
    if (part?.type === 'text' && typeof part.text === 'string') return { type: 'input_text', text: part.text };
    if (role === 'user' && part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
      return { type: 'input_image', image_url: part.image_url.url, detail: part.image_url.detail ?? 'auto' };
    }
    invalid('messages.content', 'Unterstützt werden Text und Bilder in Benutzernachrichten.');
  });
  return { role, content };
}

// Use an allowlist for plan requests. In particular no server-side history, metadata,
// user IDs, unsupported sampling controls or hidden system prompts from other sessions.
function planRequest(body) {
  if (body.tools?.length || body.functions?.length || body.function_call ||
      (body.tool_choice && body.tool_choice !== 'none')) {
    invalid('tools', 'Bitte in Open WebUI die nativen Werkzeugaufrufe für dieses Modell deaktivieren.');
  }
  if (body.n != null && body.n !== 1) invalid('n');
  const result = { model: body.model, input: body.messages.map(convertMessage), stream: true, store: false };
  if (body.reasoning_effort) result.reasoning = { effort: body.reasoning_effort };
  const format = body.response_format;
  if (format && format.type !== 'text') {
    if (format.type === 'json_object') result.text = { format: { type: 'json_object' } };
    else if (format.type === 'json_schema' && format.json_schema) {
      result.text = { format: { ...format.json_schema, type: 'json_schema' } };
    } else invalid('response_format');
  }
  return result;
}

// Decode incrementally: network chunks need not align with lines, events or UTF-8 characters.
async function* events(body) {
  const decoder = new TextDecoder();
  let pending = '', data = '';
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (let line of lines) {
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.startsWith('data:')) {
        data += line.slice(5).trimStart() + '\n';
        if (data.length > MAX_OUTPUT) throw broken();
      } else if (!line && data) {
        if (data.trim() === '[DONE]') { yield '[DONE]'; return; }
        let item;
        try { item = JSON.parse(data); } catch { throw broken(); }
        data = '';
        if (!item || typeof item !== 'object') throw broken();
        yield item;
      }
    }
    if (pending.length > MAX_OUTPUT) throw broken();
  }
  throw broken(); // Missing a terminal marker, even if some text was received.
}

function openStream(res) {
  if (!res.headersSent) res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'X-Accel-Buffering': 'no',
  });
}

async function emit(res, data, signal) {
  signal.throwIfAborted();
  openStream(res);
  if (!res.write('data: ' + JSON.stringify(data) + '\n\n')) {
    await once(res, 'drain', { signal });
  }
}

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function convertUsage(usage) {
  if (!usage) return undefined;
  return { prompt_tokens: usage.input_tokens, completion_tokens: usage.output_tokens, total_tokens: usage.total_tokens };
}

async function planResponse(upstream, res, body, signal) {
  const meta = { id: 'chatcmpl-' + randomUUID(), model: body.model, created: Math.floor(Date.now() / 1000) };
  const chunk = { ...meta, object: 'chat.completion.chunk' };
  const send = (delta, finish_reason = null) =>
    emit(res, { ...chunk, choices: [{ index: 0, delta, finish_reason }] }, signal);
  let length = 0;
  const parts = [];
  async function add(text) {
    if (typeof text !== 'string') throw broken();
    if (!text.length) return;
    if (body.stream && !length) await send({ role: 'assistant', content: '' });
    length += text.length;
    if (length > MAX_OUTPUT) throw broken();
    if (body.stream) await send({ content: text });
    else parts.push(text);
  }
  for await (const event of events(upstream)) {
    if (event === '[DONE]') throw broken();
    if (event.type === 'error' || event.type === 'response.failed') {
      throw providerError(null, event.response ?? event);
    }
    if (event.type === 'response.incomplete') {
      throw new BridgeError(502, 'response_incomplete', 'OpenAI hat die Antwort nicht fertiggestellt.');
    }
    if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
      await add(event.delta);
    }
    if (event.type !== 'response.completed') continue;
    if (event.response?.status && event.response.status !== 'completed') throw broken();
    if (!length) {
      for (const item of event.response?.output ?? []) {
        if (item.type !== 'message') continue;
        for (const part of item.content ?? []) {
          if (part.type === 'output_text') await add(part.text);
          if (part.type === 'refusal') await add(part.refusal);
        }
      }
    }
    if (!length) throw broken();
    const usage = convertUsage(event.response?.usage);
    if (body.stream) {
      await send({}, 'stop');
      if (body.stream_options?.include_usage && usage) await emit(res, { ...chunk, choices: [], usage }, signal);
      res.end('data: [DONE]\n\n');
    } else {
      const message = { role: 'assistant', content: parts.join('') };
      json(res, { ...meta, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: 'stop' }], usage });
    }
    return;
  }
  throw broken();
}

async function apiResponse(upstream, res, body, signal) {
  if (!body.stream) {
    const result = await readJson(upstream);
    if (result?.error) throw providerError(null, result);
    if (!Array.isArray(result?.choices)) throw broken();
    json(res, result);
    return;
  }
  let hasChunk = false;
  for await (const event of events(upstream)) {
    if (event === '[DONE]' && hasChunk) { res.end('data: [DONE]\n\n'); return; }
    if (event.error) throw providerError(null, event);
    if (!Array.isArray(event.choices)) throw broken();
    await emit(res, event, signal);
    hasChunk = true;
  }
  throw broken();
}

function allowedHost(host) {
  return host === '127.0.0.1' || (isIPv4(host) && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host));
}

function validModelId(id) {
  return typeof id === 'string' && /^[!-~]{1,256}$/.test(id) && id !== DEFAULT_MODEL;
}

function selection(value) {
  if (value == null) return { id: '', only: false };
  const { id = '', only = false } = value;
  if (typeof value !== 'object' || Array.isArray(value) || typeof only !== 'boolean' ||
      ((id !== '' || only) && !validModelId(id))) {
    invalid('model', 'Bitte ein gültiges Standardmodell auswählen.');
  }
  return { id, only };
}

function resolveModel(requested, selected) {
  const model = requested == null || requested === DEFAULT_MODEL ? selected.id : requested;
  if (!validModelId(model)) invalid('model', 'Bitte eine Modell-ID angeben oder ein Standardmodell wählen.');
  if (selected.only && model !== selected.id) {
    invalid('model', 'Nur das ausgewählte Modell ist freigegeben. Verwende tmp-default oder die freigegebene Modell-ID.');
  }
  if (selected.unavailable && model === selected.id) {
    invalid('model', 'Das ausgewählte Modell ist nicht mehr verfügbar. Bitte die Modellliste aktualisieren.');
  }
  return model;
}

async function startBridge(options) {
  const { host = '127.0.0.1', port = 8765, localKey, mode, onEvent } = options;
  checkMode(mode);
  if (!allowedHost(host) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Ungültige lokale Adresse.');
  if (typeof localKey !== 'string' || !/^[!-~]+$/.test(localKey)) throw new Error('Ungültiger lokaler API-Schlüssel.');
  const expected = Buffer.from(localKey);
  const stopping = new AbortController();
  let current = selection(options.modelSelection);
  let active = 0, paused = false;
  const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    // Keep requests already in progress on their original model, even during upload.
    const selected = current;
    const cancel = new AbortController();
    const signal = AbortSignal.any([cancel.signal, stopping.signal, AbortSignal.timeout(300_000)]);
    res.on('close', () => cancel.abort());
    res.on('error', () => cancel.abort());
    req.on('error', () => cancel.abort());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let chat = false, counted = false, model, heartbeat;
    function notify(type, status, code) {
      try { onEvent?.({ type, model, status, code }); } catch { /* Observer errors must not affect API requests. */ }
    }
    try {
      const provided = Buffer.from(/^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        throw new BridgeError(401, 'invalid_api_key', 'Lokaler API-Schlüssel fehlt oder ist falsch.');
      }
      const path = req.url.split('?')[0].replace(/\/$/, '');
      if (req.method === 'GET' && path === '/health') return json(res, { status: 'ok' });
      chat = req.method === 'POST' && path === '/v1/chat/completions';
      if (chat) notify('start');
      if (active >= 6) throw new BridgeError(429, 'server_busy', 'Zu viele gleichzeitige Anfragen.');
      active++;
      counted = true;
      if (req.method === 'GET' && (path === '/v1/models' || /^\/v1\/models\/[^/]+$/.test(path))) {
        const catalog = await listModels(options, signal, res);
        const models = selected.only ? catalog.filter(m => m.id === selected.id) : catalog;
        const data = models.map(({ id, name }) => ({ id, name, object: 'model', created: 0, owned_by: 'openai' }));
        if (selected.id) {
          const target = models.find(m => m.id === selected.id);
          // A slow catalog request must never undo a newer selection.
          if (current === selected) current = { ...selected, unavailable: !target };
          if (target) data.unshift({ id: DEFAULT_MODEL, name: 'Standard · ' + target.name,
            object: 'model', created: 0, owned_by: 'tmp-api-bridge' });
        }
        if (path === '/v1/models') return json(res, { object: 'list', data });
        let id;
        try { id = decodeURIComponent(path.slice('/v1/models/'.length)); } catch { invalid('model'); }
        const item = data.find(m => m.id === id);
        if (!item) throw new BridgeError(404, 'model_not_found', 'Modell nicht gefunden.');
        return json(res, item);
      }
      if (!chat) throw new BridgeError(404, 'not_found', 'Unbekannter API-Endpunkt.');
      if (paused) throw providerError(429, { code: LIMIT_CODE });
      if (Number(req.headers['content-length']) > MAX_INPUT) {
        throw new BridgeError(413, 'request_too_large', 'Anfragen dürfen höchstens 12 MiB groß sein.');
      }
      const body = await readJson(req, true);
      if (!body || typeof body !== 'object' || Array.isArray(body)) invalid(null);
      model = resolveModel(body.model, selected);
      body.model = model;
      if (body.stream != null && typeof body.stream !== 'boolean') invalid('stream');
      if (!Array.isArray(body.messages) || !body.messages.length) invalid('messages');
      const plan = mode === 'chatgpt';
      const payload = plan ? { path: '/responses', body: planRequest(body) } : { path: '/chat/completions', body };
      const upstream = await request(options, signal, payload, res);
      if (body.stream) heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) {
          openStream(res);
          res.write(': keep-alive\n\n');
        }
      }, 12_000);
      await (plan ? planResponse : apiResponse)(upstream, res, body, signal);
      notify('success', 200);
    } catch (error) {
      const e = safeError(error, signal);
      if (mode === 'chatgpt' && e.code === LIMIT_CODE) paused = true;
      if (chat) notify('error', e.status, e.code);
      if (res.destroyed || res.writableEnded) return;
      const type = e.status === 401 ? 'authentication_error' : e.status === 429 ? 'rate_limit_error' :
        e.status >= 500 ? 'server_error' : 'invalid_request_error';
      const result = { error: { message: e.message, code: e.code, param: e.param, type } };
      if (res.headersSent) res.end('data: ' + JSON.stringify(result) + '\n\n');
      else {
        if (!req.complete) res.setHeader('Connection', 'close');
        json(res, result, e.status);
      }
    } finally {
      clearInterval(heartbeat);
      if (counted) active--;
    }
  });
  server.maxConnections = 32;
  server.setTimeout(310_000);
  server.listen({ host, port, exclusive: true });
  await once(server, 'listening');
  let closing;
  return {
    port: server.address().port,
    updateModelCatalog(models) {
      if (current.id) current = {...current, unavailable: !models.some(m=>m.id === current.id)};
    },
    setModelSelection(value) {
      current = selection(value);
    },
    close() {
      return closing ??= new Promise(resolve => {
        stopping.abort();
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}

module.exports = { startBridge, listModels, validModelId };
