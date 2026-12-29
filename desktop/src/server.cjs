'use strict';

const http = require('node:http');
const {allowedHost, LOOPBACK} = require('./networks.cjs');
const {randomUUID, timingSafeEqual} = require('node:crypto');
const {once} = require('node:events');

const MAX_INPUT = 2 * 1024 * 1024;
const MAX_OUTPUT = 8 * 1024 * 1024;
const ALIAS = 'tmp-default';

class BridgeError extends Error {
  constructor(status, code, message, param = null) {
    super(message);
    Object.assign(this, {status, code, param});
  }
}

function invalid(param, message = 'Ungültiger Anfrageparameter.') {
  throw new BridgeError(400, 'invalid_request', message, param);
}

// Playwright exceptions can contain selectors, typed prompts or local paths.
// Only intentionally public errors from the browser adapter may pass through.
function safeError(error, signal) {
  if (signal.aborted) {
    return signal.reason?.name === 'TimeoutError'
      ? new BridgeError(504, 'timeout', 'Zeitlimit für die Anfrage überschritten.')
      : new BridgeError(499, 'cancelled', 'Anfrage abgebrochen.');
  }
  if (error instanceof BridgeError) return error;
  if (/^browser_[a-z0-9_]{1,80}$/.test(error?.code) && Number.isInteger(error.status) &&
      error.status >= 400 && error.status <= 599 && typeof error.message === 'string') {
    return new BridgeError(error.status, error.code, error.message);
  }
  return new BridgeError(502, 'browser_error', 'Browser nicht erreichbar. Bitte ChatGPT und die Anmeldung prüfen.');
}

function validModelId(id) {
  return typeof id === 'string' && /^[!-~]{1,256}$/.test(id) && id !== ALIAS;
}

function selection(value) {
  if (value == null) return {id:'', only:false};
  const {id = '', only = false} = value;
  if (typeof value !== 'object' || Array.isArray(value) || typeof only !== 'boolean' ||
      ((id !== '' || only) && !validModelId(id))) {
    invalid('model', 'Bitte ein gültiges Standardmodell auswählen.');
  }
  return {id, only};
}

function resolveModel(requested, selected) {
  const model = requested == null || requested === ALIAS ? selected.id : requested;
  if (!validModelId(model)) invalid('model', 'Bitte eine Modell-ID angeben oder ein Standardmodell wählen.');
  if (selected.only && model !== selected.id) {
    invalid('model', 'Nur das gewählte Modell ist freigegeben. Verwende tmp-default oder die freigegebene Modell-ID.');
  }
  if (selected.catalog && !selected.catalog.has(model)) {
    invalid('model', 'Dieses Modell ist im Browser nicht verfügbar. Bitte die Modellliste aktualisieren.');
  }
  return model;
}

async function bodyOf(req) {
  const chunks = [];
  let size = 0;
  const tooLarge = () => new BridgeError(413, 'request_too_large', 'Anfragen dürfen höchstens 2 MiB groß sein.');
  if (Number(req.headers['content-length']) > MAX_INPUT) throw tooLarge();
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((size += chunk.length) > MAX_INPUT) throw tooLarge();
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { invalid(null, 'Ungültiges JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid(null);
  if (body.stream != null && typeof body.stream !== 'boolean') invalid('stream');
  if (body.n != null && body.n !== 1) invalid('n');
  if (!Array.isArray(body.messages) || !body.messages.length) invalid('messages');
  return body;
}

function normalizeMessages(raw) {
  const messages = raw.map(item => {
    if (!['user','system','developer','assistant'].includes(item?.role) ||
        item.tool_calls?.length || item.function_call) invalid('messages', 'Diese Nachrichtenrolle wird im Browser nicht unterstützt.');
    let content = item.content;
    if (Array.isArray(content)) content = content.map(part => {
      if (part?.type !== 'text' || typeof part.text !== 'string')
        invalid('messages.content', 'Die Browser-Bridge unterstützt nur Text.');
      return part.text;
    }).join('\n');
    if (typeof content !== 'string') invalid('messages.content');
    return {role:item.role, content};
  });
  const last = messages.at(-1);
  if (last.role !== 'user' || !last.content.trim()) invalid('messages', 'Eine abschließende Nutzernachricht fehlt.');
  return messages;
}

function routing(headers, body, messages) {
  // Ignore unresolved Open WebUI placeholders. Never guess a user's thread
  // from prompt text, as two different people can start with the same prompt.
  const source = headers['x-openwebui-chat-id'] ?? body.chat_id ?? body.metadata?.chat_id;
  const chatId = typeof source === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/.test(source) ? source : '';
  const label = (headers['x-openwebui-task'] ?? '').trim().toLowerCase();
  const task = !['','chat','chat_completion','none','null','false','{{task}}'].includes(label) ||
    /^\s*###\s*Task:\s*(?:Generate a concise|Generate [0-9]+[-–][0-9]+|Suggest [0-9]+[-–][0-9]+|Generate a title|Generate tags)/i.test(messages.at(-1).content);
  return {chatId:task ? '' : chatId, task};
}

// Open WebUI can ask for follow-ups even when it received no assistant text.
// In that case leave the original browser tab in place for inspection. Never
// infer this from an earlier empty turn, a task header alone or a quoted task.
function emptyFollowUp(headers, messages) {
  const label = (headers['x-openwebui-task'] ?? '').trim().toLowerCase();
  const explicit = label === 'follow_up_generation';
  if (!explicit && !['','none','null','false','{{task}}'].includes(label)) return false;
  if (messages.slice(0,-1).some(m=>m.role==='user' || m.role==='assistant')) return false;
  const text = messages.at(-1).content.trim();
  const start = text.indexOf('<chat_history>');
  if (start < 0 || !text.endsWith('</chat_history>')) return false;
  const instructions = text.slice(0,start);
  if (!explicit && !/^###\s*Task:\s*Suggest \d+[-–]\d+ (?:relevant )?follow[- ]up (?:questions|prompts)\b/i.test(instructions)) return false;
  if (!/"follow_ups"\s*:/.test(instructions)) return false;
  const history = text.slice(start + '<chat_history>'.length, -'</chat_history>'.length).trim();
  return !/<\/?chat_history>/.test(history) && /^USER:/m.test(history) &&
    history.slice(history.lastIndexOf('\n')+1).trim() === 'ASSISTANT:';
}

function json(res, value, status = 200) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

function openStream(res) {
  if (!res.headersSent) res.writeHead(200, {
    'Content-Type':'text/event-stream; charset=utf-8',
    'X-Accel-Buffering':'no'
  });
}

// Rendered Markdown can change while the browser is still composing.
// Send only text shared by three successive readings, holding back the
// last 512 code units. A late revision of sent text cannot be retracted.
function streamWriter(res, meta, signal) {
  const snapshots = [];
  let sent = '', started = false;
  function chunk(delta, finish_reason = null) {
    signal.throwIfAborted();
    openStream(res);
    const data = {...meta, object:'chat.completion.chunk', choices:[{index:0, delta, finish_reason}]};
    res.write('data: ' + JSON.stringify(data) + '\n\n');
  }
  function append(text) {
    if (!started) chunk({role:'assistant', content:''});
    started = true;
    if (text.length > sent.length) chunk({content:text.slice(sent.length)});
    sent = text;
  }
  return {
    onSnapshot(text) {
      if (signal.aborted || res.destroyed || res.writableEnded || res.writableNeedDrain ||
          typeof text !== 'string' || text.length > MAX_OUTPUT) return;
      snapshots.push(text);
      if (snapshots.length < 3) return;
      const first = snapshots.shift();
      if (![first, ...snapshots].every(part=>part.startsWith(sent))) return;
      const end = Math.min(first.length, snapshots[0].length, text.length) - 512;
      let i = sent.length;
      while (i < end && first[i] === text[i] && snapshots[0][i] === text[i]) i++;
      if (i > sent.length && /[\uD800-\uDBFF]/.test(text[i - 1])) i--;
      if (i > sent.length) append(text.slice(0, i));
    },
    async finish(text) {
      if (!text.startsWith(sent)) throw new BridgeError(502, 'browser_revised',
        'ChatGPT hat einen bereits übertragenen Teil geändert. Bitte die endgültige Antwort im Browser prüfen.');
      if (res.writableNeedDrain) await once(res, 'drain', {signal});
      append(text);
      if (res.writableNeedDrain) await once(res, 'drain', {signal});
      chunk({}, 'stop');
      res.end('data: [DONE]\n\n');
    }
  };
}

async function startBridge({host = LOOPBACK, port = 8765, localKey, browser, modelSelection, initialModels, onEvent}) {
  if (!allowedHost(host) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Ungültige lokale Adresse.');
  if (typeof localKey !== 'string' || !/^[!-~]{1,512}$/.test(localKey)) throw new Error('Ungültiger lokaler API-Schlüssel.');
  const expected = Buffer.from(localKey);
  const stopping = new AbortController();
  let current = selection(modelSelection);
  let active = 0;
  function modelCatalog(models) {
    const catalog = new Map();
    for (const {id, name} of models) {
      if (validModelId(id)) catalog.set(id, {id, name});
    }
    return catalog;
  }
  function updateModelCatalog(models) {
    current = {...current, catalog:modelCatalog(models)};
  }
  if (initialModels) updateModelCatalog(initialModels);
  const server = http.createServer({requestTimeout:30_000, headersTimeout:10_000}, async (req, res) => {
    const selected = current; // Freeze selection for the entire request, including the upload.
    const cancel = new AbortController();
    const signal = AbortSignal.any([cancel.signal, stopping.signal, AbortSignal.timeout(600_000)]);
    res.on('close', ()=>cancel.abort());
    res.on('error', ()=>cancel.abort());
    req.on('error', ()=>cancel.abort());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let chat = false, counted = false, model, heartbeat;
    function notify(type, status, code) {
      try { onEvent?.({type, model, status, code}); } catch { /* Observers do not affect API requests. */ }
    }
    function reserveBrowser() {
      if (active >= 6) throw new BridgeError(429, 'server_busy', 'Zu viele gleichzeitige Anfragen.');
      active++;
      counted = true;
    }
    try {
      const provided = Buffer.from(/^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        throw new BridgeError(401, 'invalid_api_key', 'Lokaler API-Schlüssel fehlt oder ist falsch.');
      }
      const path = req.url.split('?')[0].replace(/\/$/, '');
      if (req.method === 'GET' && path === '/health') return json(res, {status:'ok'});
      chat = req.method === 'POST' && path === '/v1/chat/completions';
      if (chat) notify('start');
      const lookup = req.method === 'GET' && (path === '/v1/models' || /^\/v1\/models\/[^/]+$/.test(path));
      if (!chat && !lookup) throw new BridgeError(404, 'not_found', 'Unbekannter API-Endpunkt.');
      if (lookup) {
        if (!selected.catalog) reserveBrowser();
        // Desktop and CLI provide a catalog before listening. A refresh swaps
        // the complete catalog atomically, retaining the current model lock.
        const catalog = selected.catalog ?? modelCatalog(await browser.listModels(signal));
        if (!selected.catalog && current === selected) current = {...current, catalog};
        const models = [...catalog.values()].filter(m=>!selected.only || m.id === selected.id);
        const data = models.map(({id, name})=>({id, name, object:'model', created:0, owned_by:'chatgpt-browser'}));
        const target = models.find(m=>m.id === selected.id);
        if (target) data.unshift({id:ALIAS, name:'Standard · ' + target.name,
          object:'model', created:0, owned_by:'tmp-api-bridge'});
        if (path === '/v1/models') return json(res, {object:'list', data});
        let id;
        try { id = decodeURIComponent(path.slice('/v1/models/'.length)); } catch { invalid('model'); }
        const item = data.find(m=>m.id === id);
        if (!item) throw new BridgeError(404, 'model_not_found', 'Modell nicht gefunden.');
        return json(res, item);
      }
      const body = await bodyOf(req);
      model = resolveModel(body.model, selected);
      const messages = normalizeMessages(body.messages);
      const local = emptyFollowUp(req.headers, messages);
      if (!local) reserveBrowser();
      const meta = {id:'chatcmpl-' + randomUUID(), model, created:Math.floor(Date.now()/1000)};
      const stream = body.stream && streamWriter(res, meta, signal);
      if (stream) heartbeat = setInterval(()=>{
        if (!signal.aborted && !res.destroyed && !res.writableEnded && !res.writableNeedDrain) {
          openStream(res);
          res.write(': keep-alive\n\n');
        }
      }, 8000);
      signal.throwIfAborted();
      const text = local ? '{"follow_ups":[]}' : await browser.chat({model, messages, ...routing(req.headers, body, messages),
        signal, onSnapshot:stream ? stream.onSnapshot : ()=>{}});
      signal.throwIfAborted();
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_OUTPUT)
        throw new BridgeError(502, 'browser_incomplete', 'Keine vollständige Antwort im Browser erkannt.');
      if (stream) await stream.finish(text);
      else {
        const message = {role:'assistant', content:text};
        json(res, {...meta, object:'chat.completion', choices:[{index:0, message, finish_reason:'stop'}]});
      }
      notify('success', 200);
    } catch (error) {
      const e = safeError(error, signal);
      if (chat) notify('error', e.status, e.code);
      if (res.destroyed || res.writableEnded) return;
      const type = e.status === 401 ? 'authentication_error' : e.status === 429 ? 'rate_limit_error' :
        e.status >= 500 ? 'server_error' : 'invalid_request_error';
      const result = {error:{message:e.message, code:e.code, param:e.param, type}};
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
  server.setTimeout(610_000);
  server.listen({host, port, exclusive:true});
  await once(server, 'listening');
  let closing;
  return {
    port:server.address().port,
    updateModelCatalog,
    setModelSelection(value) {
      current = {...selection(value), catalog:current.catalog};
    },
    close() {
      return closing ??= new Promise(resolve=>{
        stopping.abort();
        server.close(resolve);
        server.closeAllConnections();
      });
    }
  };
}

module.exports = {startBridge, validModelId};
