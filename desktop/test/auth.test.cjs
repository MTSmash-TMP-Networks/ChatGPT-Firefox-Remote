'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { login, refresh, revoke, AuthError } = require('../src/auth.cjs');

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const hostId = 'urn:uuid:' + crypto.randomUUID();
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'RS256', use: 'sig' };
const registered = { clientId: 'oaiapp_mock', subject: 'abc', email: 'user@example.org' };
const session = { ...registered, idToken: 'validated-hint', accessToken: 'access-old',
  refreshToken: 'refresh-old', expiresAt: 0, scopes: scope.split(' ') };
const grant = { access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
  token_type: 'Bearer', scope };

function signed(nonce, claims, header) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const input = part({ alg: 'RS256', kid: 'one', ...header }) + '.' + part({
    nonce, iss: issuer, aud: registered.clientId, sub: registered.subject, email: registered.email,
    exp: now + 60, iat: now, ...claims
  });
  return input + '.' + crypto.sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
}

// A real loopback socket with an in-memory issuer. Tests never visit OpenAI.
function fixture(options = {}) {
  const pages = [], posts = [], callbacks = [], requests = [];
  const ctrl = new AbortController();
  const settings = { hostId, signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(6000)]),
    account: options.account, callbackPort: options.callbackPort,
    async openExternal(url) {
      const page = new URL(url);
      pages.push(page);
      const params = page.searchParams;
      const redirect = params.get('redirect_uri');
      const callback = new URLSearchParams({ state: params.get('state'), code: 'code-' + pages.length });
      if (!options.account) callback.set('client_id', registered.clientId);
      if (options.strays) {
        const bad = await fetch(redirect + '?state=wrong&code=fake');
        callbacks.push(bad.status);
        const duplicate = await fetch(redirect + '?' + callback + '&state=second');
        callbacks.push(duplicate.status);
      }
      for (const [k,v] of Object.entries(options.callback ?? {})) {
        if (v === null) callback.delete(k);
        else callback.set(k, v);
      }
      if (options.cancel) return ctrl.abort();
      await fetch(redirect + '?' + callback);
    },
    async fetchImpl(url, init) {
      requests.push({ url, init });
      if (url === issuer + '/.well-known/jwks.json') return Response.json({ keys: options.keys ?? [jwk] });
      if (url !== issuer + '/api/accounts/oauth/token') throw new Error('Unexpected request');
      posts.push(init.body);
      if (options.expireOnce && posts.length === 1) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      const token = signed(pages.at(-1).searchParams.get('nonce'), options.claims, options.header);
      return Response.json({ ...grant, id_token: token, ...options.data });
    }
  };
  return { pages, posts, callbacks, requests, run: () => login(settings) };
}

test('first login uses fresh PKCE and issued client ID, ignores invalid callbacks, closes loopback', async () => {
  const f = fixture({ strays: true });
  const result = await f.run();
  const [page] = f.pages, q = page.searchParams, [form] = f.posts;
  assert.equal(page.origin + page.pathname, issuer + '/api/accounts/authorize');
  assert.equal(q.get('client_id'), 'dynamic_agent_client');
  assert.equal(q.get('agent_name_hint'), 'TMP API Bridge');
  assert.equal(q.get('ext_agent_host_id'), hostId);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('scope'), scope);
  assert.equal(q.get('resource'), resource);
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('code_challenge'), crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url'));
  assert.ok(q.get('nonce').length >= 40 && q.get('state').length >= 40);
  assert.notEqual(q.get('nonce'), q.get('state'));
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('client_id'), registered.clientId);
  assert.equal(form.get('resource'), resource);
  assert.equal(form.get('redirect_uri'), q.get('redirect_uri'));
  assert.match(q.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.deepEqual(f.callbacks, [400, 400]);
  assert.equal(form.get('code'), 'code-1');
  assert.equal(f.posts.length, 1);
  assert.ok(f.requests.every(r => r.init.redirect === 'error'));
  assert.equal(result.subject, registered.subject);
  assert.equal(result.email, registered.email);
  assert.equal(result.clientId, registered.clientId);
  assert.equal(result.refreshToken, grant.refresh_token);
  assert.equal(result.accessToken, grant.access_token);
  assert.ok(result.expiresAt > Date.now() + 3500000);
  assert.deepEqual(result.scopes, session.scopes);
  await assert.rejects(fetch(q.get('redirect_uri')));
});

test('SSH callback uses an explicitly supplied port, errors before login if occupied', async () => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const callbackPort = listener.address().port;
  const occupied = fixture({ callbackPort });
  try {
    await assert.rejects(occupied.run(), /bereits belegt/);
    assert.equal(occupied.pages.length, 0);
  } finally {
    listener.close();
    await once(listener, 'close');
  }
  const f = fixture({ callbackPort });
  await f.run();
  assert.equal(f.pages[0].searchParams.get('redirect_uri'), 'http://127.0.0.1:' + callbackPort + '/auth/callback');
  await assert.rejects(fixture({ callbackPort: -2 }).run(), AuthError);
});

test('returning user reuses registration and ID hint only', async () => {
  const f = fixture({ account: session });
  await f.run();
  const q = f.pages[0].searchParams;
  assert.equal(q.get('client_id'), registered.clientId);
  assert.equal(q.get('id_token_hint'), session.idToken);
  assert.equal(q.has('agent_name_hint'), false);
  assert.equal(q.has('prompt'), false);
  assert.ok(!q.toString().includes(session.refreshToken) && !q.toString().includes(session.accessToken));
  await assert.rejects(fixture({ account: session, claims: { sub: 'other' } }).run(), /ausgewählten Konto/);
});

test('reject denied, incomplete, mismatched and cancelled authorizations before exchange', async () => {
  for (const options of [{ callback: { error: 'access_denied' } }, { callback: { client_id: null } },
    { account: session, callback: { client_id: 'changed' } }, { callback: { code: null } },
    { callback: { client_id: 'dynamic_agent_client' } }, { cancel: true }]) {
    const f = fixture(options);
    await assert.rejects(f.run(), AuthError);
    assert.equal(f.requests.length, 0);
  }
  await assert.rejects(login({ hostId, openExternal(url) { throw new Error('secret ' + url); } }),
    err => err instanceof AuthError && !err.message.includes('secret') && !err.message.includes('https:'));
});

test('expired code restarts once with issued client, fresh state and a new code', async () => {
  const f = fixture({ expireOnce: true });
  await f.run();
  assert.equal(f.pages.length, 2);
  assert.equal(f.pages[1].searchParams.get('client_id'), registered.clientId);
  for (const param of ['state','nonce','code_challenge']) {
    assert.notEqual(f.pages[0].searchParams.get(param), f.pages[1].searchParams.get(param));
  }
  assert.equal(f.posts[1].get('code'), 'code-2');
});

test('reject invalid signatures, ambiguous keys, incorrect claims and wrong algorithms', async () => {
  for (const claims of [{ iss: 'https://example.org' }, { aud: 'other' }, { exp: 1 }, { sub: ' ' },
    { nonce: 'wrong' }, { iat: 4e9 }, { azp: 'other' }, { nbf: 4e9 }]) {
    await assert.rejects(fixture({ claims }).run(), AuthError);
  }
  for (const options of [{ keys: [jwk, jwk] }, { header: { alg: 'none' } },
    { header: { kid: 'other' } }, { data: { id_token: 'bad' } },
    { keys: [{ ...jwk, use: 'enc' }] }, { keys: [{ ...jwk, e: 'Aw' }] }]) {
    await assert.rejects(fixture(options).run(), AuthError);
  }
});

test('identity alone never grants inference and can be reauthorized explicitly', async () => {
  const f = fixture({ data: { scope: 'openid email' } });
  const disabled = { ...registered, planDisabled: true };
  await assert.rejects(f.run(), err => {
    assert.equal(err.code, 'plan_disabled');
    assert.deepEqual(err.registration, disabled);
    return true;
  });
  const retry = fixture({ account: disabled });
  await retry.run();
  assert.equal(retry.pages[0].searchParams.get('prompt'), 'consent');
});

test('refresh rotates tokens, keeps verified identity, never sends scope or client secret', async () => {
  let request;
  const updated = await refresh(session, async (url, init) => {
    request = { url, form: Object.fromEntries(init.body) };
    return Response.json({ ...grant, scope: undefined, id_token: 'unchecked' });
  });
  assert.equal(request.url, issuer + '/api/accounts/oauth/token');
  assert.deepEqual(request.form, { grant_type: 'refresh_token', client_id: session.clientId,
    refresh_token: session.refreshToken, resource });
  assert.equal(updated.idToken, session.idToken);
  assert.equal(updated.refreshToken, grant.refresh_token);
  assert.equal(updated.accessToken, grant.access_token);
  assert.deepEqual(updated.scopes, session.scopes);
  assert.equal(session.refreshToken, 'refresh-old');
});

test('refresh errors distinguish final revocation, transport failure and missing plan grant', async () => {
  await assert.rejects(refresh(session, async () =>
    Response.json({ error: { code: 'refresh_token_reused' } }, { status: 400 })), { code: 'reauth_required' });
  await assert.rejects(refresh(session, async () => { throw new Error('SECRET'); }),
    err => err.code === 'auth_error' && !err.message.includes('SECRET'));
  await assert.rejects(refresh(session, async () => Response.json({ ...grant, scope: 'openid' })),
    { code: 'plan_disabled' });
});

test('revocation limits discovery to trusted issuer and retries transient failures', async () => {
  const endpoint = issuer + '/revocation';
  let attempts = 0, request;
  const ok = await revoke(session, async (url, init) => {
    if (url === issuer + '/.well-known/openid-configuration') {
      return Response.json({ issuer, revocation_endpoint: endpoint });
    }
    request = { url, form: Object.fromEntries(init.body) };
    return new Response(null, { status: ++attempts === 1 ? 503 : 200 });
  });
  assert.equal(ok, true);
  assert.equal(attempts, 2);
  assert.equal(request.url, endpoint);
  assert.deepEqual(request.form, { token: session.refreshToken, token_type_hint: 'refresh_token', client_id: session.clientId });
  let calls = 0;
  assert.equal(await revoke(session, async () => {
    calls++;
    return Response.json({ issuer, revocation_endpoint: 'https://example.org/revoke' });
  }), false);
  assert.equal(calls, 1);
});
