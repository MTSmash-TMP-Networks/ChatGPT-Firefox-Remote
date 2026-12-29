'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { options, tokenSource } = require('../src/cli.cjs');

const cli = path.resolve(__dirname, '../src/cli.cjs');
const apiKey = 'sk-secret-fake-api-key-only-for-local-tests';
const localKey = 'fake-local-key-only-for-headless-test';

function environment(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-api-bridge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const env = { ...process.env, TMP_BRIDGE_HOME: dir };
  delete env.TMP_BRIDGE_KEY;
  delete env.OPENAI_API_KEY;
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  return env;
}

function call(env, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  return result;
}

async function start(t, env, args) {
  const child = spawn(process.execPath, [cli, 'serve', '--port', '0', ...args], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const done = once(child, 'close');
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await done;
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const match = line.match(/http:\/\/127\.0\.0\.1:(\d+)\/v1$/);
      if (!match) continue;
      return {
        url: 'http://127.0.0.1:' + match[1],
        async stop(signal = 'SIGTERM') {
          child.kill(signal);
          const [code] = await done;
          if (process.platform !== 'win32' && signal !== 'SIGKILL') assert.equal(code, 0);
          return output;
        },
      };
    }
    assert.fail('CLI did not start: ' + output);
  } finally { clearTimeout(timer); }
}

test('CLI validates commands and reserves API billing for explicit --mode api', () => {
  assert.deepEqual(options(['serve']), { command: 'serve', host: '127.0.0.1', port: 8765, mode: 'chatgpt' });
  assert.equal(options(['login', '--callback-port', '1455']).port, 1455);
  assert.equal(options(['serve', '--host', '172.17.0.1']).host, '172.17.0.1');
  for (const host of ['localhost', '0.0.0.0', '8.8.8.8', '172.32.0.1', '::', '192.168.3.900']) {
    assert.throws(() => options(['serve', '--host', host]));
  }
  for (const arg of [['serve', '--port', '-1'], ['login', '--callback-port', '65536'],
    ['serve', '--mode', 'auto'], ['key', '--port', '99'], ['unknown']]) assert.throws(() => options(arg));
});

test('Stable private local key, no silent fallback, no redirected interactive login', t => {
  const env = environment(t);
  const local = call(env, 'key').stdout.trim();
  assert.match(local, /^tmp-[\w-]{43}$/);
  assert.equal(call(env, 'key').stdout.trim(), local);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(env.TMP_BRIDGE_HOME, 'local.key')).mode & 0o777, 0o600);
  }
  assert.equal(call(env, 'serve', '--mode', 'api').status, 1);
  env.OPENAI_API_KEY = apiKey;
  assert.match(call(env, 'serve').stderr, /login/);
  const login = call(env, 'login');
  assert.equal(login.status, 1);
  assert.match(login.stderr, /interaktives Terminal/);
  assert.doesNotMatch(login.stderr, /authorize|state=|nonce=/);
  for (const key of ['', 'weak', apiKey, 'x'.repeat(32) + '\n']) {
    const rejected = call({ ...env, TMP_BRIDGE_KEY: key }, 'key');
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, '');
    assert.ok(!rejected.stderr.includes(apiKey));
  }
});

test('Headless API service, authenticated health and clean shutdown without exposing secrets', { timeout: 40000 }, async t => {
  const env = { ...environment(t), OPENAI_API_KEY: apiKey, TMP_BRIDGE_KEY: localKey };
  const server = await start(t, env, ['--mode', 'api']);
  const check = key => fetch(server.url + '/health', { headers: { Authorization: 'Bearer ' + key } });
  assert.equal((await check(apiKey)).status, 401);
  assert.deepEqual(await (await check(localKey)).json(), { status: 'ok' });
  const output = await server.stop();
  assert.ok(!output.includes(localKey) && !output.includes(apiKey));
  assert.deepEqual(fs.readdirSync(env.TMP_BRIDGE_HOME), []);
  await assert.rejects(fetch(server.url + '/health'));
});

test('Profile lock survives concurrent CLI invocations and releases even on a hard stop', { timeout: 65000 }, async t => {
  const env = environment(t);
  const file = path.join(env.TMP_BRIDGE_HOME, 'session.json');
  fs.writeFileSync(file, JSON.stringify({ account: { refreshToken: 'not-real' } }), { mode: 0o600 });
  const first = await start(t, env, []);
  assert.match(call(env, 'serve', '--port', '0').stderr, /gesperrt/);
  assert.match(call(env, 'key').stdout, /^tmp-/);
  assert.ok(!(await first.stop('SIGKILL')).includes('not-real'));
  const second = await start(t, env, []);
  await second.stop('SIGINT');
});

test('Concurrent ChatGPT calls share refresh and persist exactly once before use', async () => {
  const profile = { account: { refreshToken: 'r1', expiresAt: 0 } };
  let refreshes = 0, writes = 0;
  const source = tokenSource(profile, account => { writes++; profile.account = account; }, async () => {
    refreshes++;
    return { accessToken: 'a2', refreshToken: 'r2', expiresAt: Date.now() + 3600000 };
  });
  const tokens = await Promise.all([source.getToken(), source.getToken(), source.getToken()]);
  await source.drain();
  assert.deepEqual(tokens, ['a2', 'a2', 'a2']);
  assert.equal(profile.account.refreshToken, 'r2');
  assert.equal(await source.getToken(), 'a2');
  assert.equal(writes, 1);
  assert.equal(refreshes, 1);
});
