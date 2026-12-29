'use strict';

// Sign in with ChatGPT for local open-source clients.
// https://developers.openai.com/siwc/token-sharing-open-source/sign-in
const crypto = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const DYNAMIC = 'dynamic_agent_client';
const PLAN = 'chatgpt.tokens.use.direct';
const REQUESTED = 'openid profile email offline_access resource.invoke ' + PLAN;
const CALLBACK = '/auth/callback';

class AuthError extends Error {
  constructor(message, code = 'auth_error') {
    super(message);
    this.code = code;
  }
}

const random = () => crypto.randomBytes(32).toString('base64url');
const text = s => typeof s === 'string' && s.trim().length > 0;
const same = (a, b) => text(a) && Buffer.byteLength(a) === Buffer.byteLength(b)
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const issued = id => text(id) && id !== DYNAMIC && /^[\x21-\x7e]{1,512}$/.test(id);

function safeError(err, signal) {
  if (signal?.aborted) return new AuthError('Anmeldung abgebrochen.', 'cancelled');
  // Never send browser URLs, token responses or details of parser/network errors to IPC.
  return err instanceof AuthError ? err :
    new AuthError('Anmeldung bei OpenAI fehlgeschlagen. Prüfe Verbindung und Systemzeit.');
}

function authorizationUrl({ clientId, hostId, account, redirectUri, state, nonce, verifier }) {
  const params = new URLSearchParams({
    client_id: clientId, ext_agent_host_id: hostId, response_type: 'code',
    redirect_uri: redirectUri, scope: REQUESTED, resource: RESOURCE, state, nonce,
    code_challenge_method: 'S256',
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url')
  });
  if (clientId === DYNAMIC) params.set('agent_name_hint', 'TMP API Bridge');
  if (account?.idToken) params.set('id_token_hint', account.idToken);
  if (account?.planDisabled) params.set('prompt', 'consent');
  return ISSUER + '/api/accounts/authorize?' + params;
}

// Accept one matching transaction. Stray requests and browser prefetches cannot
// complete the transaction or stop the local listener.
async function authorize({ hostId, account, openExternal, signal, callbackPort }, clientId) {
  const state = random(), nonce = random(), verifier = random();
  const server = http.createServer({ headersTimeout: 5000, requestTimeout: 10000 });
  server.maxConnections = 12;
  const deadline = AbortSignal.timeout(300000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    stop.throwIfAborted();
    server.listen(callbackPort, '127.0.0.1');
    await once(server, 'listening', { signal: stop });
    const host = '127.0.0.1:' + server.address().port;
    const redirectUri = 'http://' + host + CALLBACK;
    const url = authorizationUrl({ clientId, hostId, account, redirectUri, state, nonce, verifier });
    const result = once(server, 'callback', { signal: stop });
    let accepted = false;
    server.on('request', (req, res) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      res.setHeader('Connection', 'close');
      if (accepted || req.method !== 'GET' || req.headers.host !== host ||
          !req.url.startsWith(CALLBACK + '?')) {
        return res.writeHead(404).end();
      }
      const params = new URLSearchParams(req.url.slice(CALLBACK.length + 1));
      if (params.getAll('state').length !== 1 || !same(params.get('state'), state)) {
        return res.writeHead(400).end('Ungültiger Anmeldeversuch.');
      }
      accepted = true;
      res.end('Antwort empfangen. Das Ergebnis siehst du in TMP API Bridge.',
        () => server.emit('callback', params));
    });
    Promise.resolve().then(() => openExternal(url)).catch(() => {
      if (!accepted && server.listening && !stop.aborted) {
        server.emit('callback', null);
      }
    });
    const [params] = await result;
    if (!params) throw new AuthError('Der Standardbrowser konnte nicht geöffnet werden.');
    if (params.has('error')) {
      throw new AuthError(params.get('error') === 'access_denied'
        ? 'Die Anmeldung oder Freigabe wurde abgelehnt.'
        : 'OpenAI konnte die Anmeldung nicht abschließen.');
    }
    const returned = params.get('client_id') ?? clientId;
    if (!issued(returned) || (clientId !== DYNAMIC && returned !== clientId) ||
        params.getAll('client_id').length > 1 || params.getAll('code').length !== 1 ||
        !text(params.get('code')) || (params.has('iss') && params.get('iss') !== ISSUER)) {
      throw new AuthError('Die Antwort passt zu keiner gültigen ChatGPT-Registrierung.');
    }
    return { clientId: returned, code: params.get('code'), nonce, verifier, redirectUri };
  } catch (err) {
    if (err.code === 'EADDRINUSE') throw new AuthError('Der lokale Anmeldeport ist bereits belegt.');
    if (deadline.aborted) throw new AuthError('Zeit für die Anmeldung abgelaufen. Bitte erneut anmelden.');
    throw err;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function request(fetchImpl, url, body, signal, ms = 15000) {
  const timeout = AbortSignal.timeout(ms);
  return fetchImpl(url, {
    method: body ? 'POST' : 'GET', redirect: 'error',
    body: body && new URLSearchParams(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
}

async function json(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > 1024 * 1024) throw new AuthError('OpenAI-Antwort zu groß.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function verifyIdentity(token, attempt, fetchImpl, signal) {
  const invalid = new AuthError('ChatGPT-Identität konnte nicht bestätigt werden. Prüfe die Systemzeit.');
  if (!text(token) || token.length > 65536) throw invalid;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(p => !/^[\w-]+$/.test(p))) throw invalid;
  const [header, payload, signature] = parts;
  const decode = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
  const { alg, kid, crit } = decode(header);
  if (alg !== 'RS256' || !text(kid) || crit !== undefined) throw invalid;
  // Never use a key or URL supplied in the JWT header.
  const response = await request(fetchImpl, ISSUER + '/.well-known/jwks.json', null, signal);
  if (response.status !== 200) throw new AuthError('OpenAI-Signaturschlüssel sind nicht erreichbar.');
  const keys = (await json(response)).keys.filter(k => k.kid === kid);
  const key = keys[0];
  if (keys.length !== 1 || key.kty !== 'RSA' ||
      (key.alg !== undefined && key.alg !== alg) ||
      (key.use !== undefined && key.use !== 'sig') ||
      (key.key_ops !== undefined && !key.key_ops.includes('verify'))) throw invalid;
  const publicKey = crypto.createPublicKey({ format: 'jwk', key });
  if (publicKey.asymmetricKeyDetails.modulusLength < 2048 ||
      !crypto.verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey,
        Buffer.from(signature, 'base64url'))) throw invalid;
  const claims = decode(payload);
  const { iss, aud, azp, iat, exp, nbf, sub, nonce } = claims;
  const now = Date.now() / 1000;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (iss !== ISSUER || !audiences.includes(attempt.clientId) ||
      ((audiences.length > 1 || azp !== undefined) && azp !== attempt.clientId) ||
      !Number.isFinite(iat) || iat > now + 5 || !Number.isFinite(exp) || exp <= now ||
      (nbf !== undefined && (!Number.isFinite(nbf) || nbf > now + 5)) ||
      !text(sub) || !same(nonce, attempt.nonce)) throw invalid;
  return { clientId: attempt.clientId, subject: sub, email: text(claims.email) ? claims.email : '' };
}

const expired = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
  'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

async function exchange(fetchImpl, form, signal) {
  const response = await request(fetchImpl, ISSUER + '/api/accounts/oauth/token',
    { ...form, resource: RESOURCE }, signal);
  const data = await json(response);
  if (response.status === 200) return data;
  const code = typeof data.error === 'string' ? data.error : data.error?.code;
  if (response.status < 500 && expired.has(code)) {
    if (form.grant_type === 'authorization_code' && code === 'invalid_grant') {
      throw new AuthError('Anmeldecode ist abgelaufen. Bitte erneut anmelden.', 'expired_code');
    }
    throw new AuthError('ChatGPT-Sitzung abgelaufen. Bitte erneut anmelden.', 'reauth_required');
  }
  if (code === 'invalid_client') throw new AuthError('OpenAI erkennt die App-Registrierung nicht.');
  throw new AuthError('OpenAI konnte die Sitzung nicht bestätigen. Bitte später erneut versuchen.');
}

function session(data, registration, previous) {
  const { clientId, subject, email } = registration;
  const scopes = data.scope === undefined && previous ? previous.scopes :
    (text(data.scope) ? data.scope.trim().split(/\s+/) : []);
  if (!scopes.includes(PLAN) || !scopes.includes('resource.invoke')) {
    const error = new AuthError('ChatGPT-Tarif nicht freigegeben. Erneut anmelden und die Nutzung erlauben oder einen API-Schlüssel wählen.', 'plan_disabled');
    error.registration = { clientId, subject, email, planDisabled: true };
    throw error;
  }
  if (data.token_type?.toLowerCase() !== 'bearer' ||
      !text(data.access_token) || !text(data.refresh_token) ||
      !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) {
    throw new AuthError('OpenAI hat keine vollständige erneuerbare Sitzung geliefert.');
  }
  // Retain the identity and ID-token hint validated at sign-in. Refresh never
  // changes the account and must not accept an unchecked replacement identity.
  return { clientId, subject, email, idToken: previous?.idToken ?? data.id_token,
    accessToken: data.access_token, refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000, scopes };
}

async function login({ hostId, account, openExternal, signal, callbackPort = 0, fetchImpl = fetch }) {
  try {
    if (!Number.isInteger(callbackPort) || callbackPort < 0 || callbackPort > 65535) {
      throw new AuthError('Ungültiger lokaler Anmeldeport.');
    }
    if (!text(hostId) || (account && (!issued(account.clientId) || !text(account.subject)))) {
      throw new AuthError('Ungültige lokale Kontodaten.');
    }
    let clientId = account?.clientId ?? DYNAMIC;
    for (let tries = 0; ; tries++) {
      const attempt = await authorize({ hostId, account, openExternal, signal, callbackPort }, clientId);
      clientId = attempt.clientId;
      let data;
      try {
        data = await exchange(fetchImpl, {
          grant_type: 'authorization_code', client_id: clientId, code: attempt.code,
          code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri
        }, signal);
      } catch (err) {
        // Never replay an authorization code. Reuse the issued client ID once.
        if (tries === 0 && err.code === 'expired_code') continue;
        throw err;
      }
      const registration = await verifyIdentity(data.id_token, attempt, fetchImpl, signal);
      signal?.throwIfAborted();
      if (account && registration.subject !== account.subject) {
        throw new AuthError('Das angemeldete ChatGPT-Konto stimmt nicht mit dem ausgewählten Konto überein.');
      }
      return session(data, registration);
    }
  } catch (err) {
    throw safeError(err, signal);
  }
}

// The caller serializes refresh per registration and saves the result atomically.
async function refresh(account, fetchImpl = fetch) {
  try {
    if (!issued(account?.clientId) || !text(account.subject) || !text(account.refreshToken)) {
      throw new AuthError('Bitte erneut mit ChatGPT anmelden.', 'reauth_required');
    }
    const data = await exchange(fetchImpl, {
      grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.refreshToken
    });
    return session(data, account, account);
  } catch (err) {
    throw safeError(err);
  }
}

async function revoke(account, fetchImpl = fetch) {
  if (!issued(account?.clientId) || !text(account.refreshToken)) return false;
  for (let i = 0; i < 2; i++) {
    if (i) await delay(350);
    try {
      const discovery = await request(fetchImpl, ISSUER + '/.well-known/openid-configuration', null, null, 5000);
      if (discovery.status >= 500) continue;
      if (discovery.status !== 200) return false;
      const metadata = await json(discovery);
      const endpoint = new URL(metadata.revocation_endpoint);
      if (metadata.issuer !== ISSUER || endpoint.origin !== ISSUER || endpoint.username || endpoint.password) return false;
      const response = await request(fetchImpl, endpoint.href, {
        token: account.refreshToken, token_type_hint: 'refresh_token', client_id: account.clientId
      }, null, 5000);
      if (response.status < 500) return response.status === 200;
    } catch { /* Retry once. Never expose a raw transport error. */ }
  }
  return false;
}

module.exports = { AuthError, login, refresh, revoke };
