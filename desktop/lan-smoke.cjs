'use strict';

// Exercise the desktop controller and its actual HTTP listener, without a
// profile or browser. CI may select an isolated, preconfigured virtual adapter.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {once} = require('node:events');
const {finished} = require('node:stream/promises');
const http = require('node:http');
const net = require('node:net');
const {createController} = require('./src/controller.cjs');

async function freePort(host) {
  // The desktop controller requires a concrete, unprivileged port.
  const probe = net.createServer(socket=>socket.destroy());
  probe.listen({host, port:0});
  await once(probe, 'listening');
  const {port} = probe.address();
  await new Promise(resolve=>probe.close(resolve));
  return port;
}

async function get(host, port, path, key) {
  // A fresh direct socket for every check, including the ones after stop.
  const headers = key ? {Authorization:'Bearer ' + key} : {};
  const request = http.get({host, port, path, headers, agent:false, signal:AbortSignal.timeout(5000)});
  const [response] = await once(request, 'response');
  let body = '';
  for await (const chunk of response) body += chunk;
  return {status:response.statusCode, data:JSON.parse(body)};
}

// Optional second Linux network stack on the dedicated GitHub runner veth.
// The namespace, command and destination are fixed. No key in process arguments.
async function remoteModels(port, key) {
  const curl = spawn('sudo', [
    '-n', 'ip', 'netns', 'exec', 'bridge-client-ci', '/usr/bin/curl',
    '--disable', '--silent', '--noproxy', '*', '--max-time', '5',
    '--header', '@-', '--write-out', '\\n%{http_code}',
    'http://192.168.253.253:' + port + '/v1/models'
  ], {timeout:10000, stdio:['pipe', 'pipe', 'ignore']});
  let output = '';
  curl.stdout.setEncoding('utf8').on('data', chunk=>{ output += chunk; });
  const done = Promise.all([once(curl, 'close'), finished(curl.stdin)]);
  curl.stdin.end(key ? 'Authorization: Bearer ' + key + '\n' : '');
  const [[code]] = await done;
  assert.ok(code === 0, 'Namespace request failed. Check sudo, ip netns, veth routing and curl. Exit code ' + code);
  const split = output.lastIndexOf('\n');
  assert.ok(split > 0, 'Missing HTTP response from namespace client');
  return {status:Number(output.slice(split+1)), data:JSON.parse(output.slice(0, split))};
}

async function run() {
  const key = randomBytes(32).toString('hex');
  const models = [{id:'chatgpt-test', name:'Test'}];
  const browser = {
    isOpen:()=>true, isSigningIn:()=>false, listModels:async()=>models, close:async()=>{}
  };
  const settings = {key, port:8765, modelSelection:{id:'', only:false}, save(){}};
  let copied;
  const controller = createController({settings, browser, update(){}, copy:value=>{ copied = value; }});
  async function command(name, value) {
    const {state, error} = await controller.command(name, value);
    assert.ok(!error, 'Controller command failed: ' + name);
    return state;
  }
  try {
    const initial = controller.view();
    assert.ok(initial.host === '127.0.0.1' && !initial.running, 'Expected a stopped, local-only default');
    const adapter = process.env.TMP_BRIDGE_TEST_INTERFACE;
    const lan = initial.hosts.find(h=>h.kind === 'lan' && (!adapter || h.name === adapter));
    assert.ok(lan, 'No private LAN IPv4 interface. Assign an RFC1918 address to an active adapter and check TMP_BRIDGE_TEST_INTERFACE.');
    const {host} = lan;
    assert.ok(net.isIPv4(host) && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host),
      'Expected a concrete private IPv4 address');
    const port = await freePort(host);
    const state = await command('start', {host, port});
    assert.ok(state.running && state.host === host && state.port === port, 'LAN listener did not start as requested');
    await command('copy', {host, port});
    assert.ok(copied === 'http://' + host + ':' + port + '/v1', 'Unexpected client URL');

    for (const path of ['/health', '/v1/models']) {
      assert.equal((await get(host, port, path)).status, 401);
      assert.equal((await get(host, port, path, 'wrong-key')).status, 401);
    }
    assert.deepEqual(await get(host, port, '/health', key), {status:200, data:{status:'ok'}}, 'Invalid health response');
    const catalog = await get(host, port, '/v1/models', key);
    assert.equal(catalog.status, 200);
    assert.deepEqual(catalog.data.data.map(m=>m.id), models.map(m=>m.id), 'Unexpected model list');
    await assert.rejects(get('127.0.0.1', port, '/health'), {code:'ECONNREFUSED'}, 'Unexpected loopback listener');
    if (process.env.TMP_BRIDGE_TEST_NETNS) {
      assert.ok(process.env.TMP_BRIDGE_TEST_NETNS === 'bridge-client-ci' &&
        adapter === 'bridge-lan-ci' && host === '192.168.253.253', 'Expected the isolated CI veth fixture');
      assert.equal((await remoteModels(port)).status, 401, 'Namespace request without a key must be rejected');
      const remote = await remoteModels(port, key);
      assert.equal(remote.status, 200, 'Namespace request with a valid key must succeed');
      assert.deepEqual(remote.data.data.map(m=>m.id), models.map(m=>m.id), 'Unexpected model list across veth');
      console.log('Separate network namespace passed model discovery with authentication and rejection without a key.');
    }
    assert.equal((await command('stop')).running, false);
    await assert.rejects(get(host, port, '/health'), {code:'ECONNREFUSED'}, 'LAN port still listening after stop');
    console.log('LAN smoke passed: private binding, copied URL, bearer checks, health, models, loopback isolation and stop.');
  } finally {
    await controller.shutdown();
  }
}

run().catch(error=>{
  // Socket errors can include the interface address. Avoid printing network details.
  console.error(error.code === 'ERR_ASSERTION' ? error.message : 'LAN smoke failed: ' + (error.code || error.name));
  process.exitCode = 1;
});
