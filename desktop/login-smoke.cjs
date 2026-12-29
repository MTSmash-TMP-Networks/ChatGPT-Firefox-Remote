'use strict';

// Linux CI: xvfb-run -a node login-smoke.cjs. Only a disposable profile and
// a loopback fixture are used. There is no account, password or real sign-in.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {createBrowser, launch} = require('./src/browser.cjs');

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-login-smoke-'));
  const ready = Promise.withResolvers();
  let child, exited, controlled, served = false, overlap = false;
  const server = http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if (req.url === '/login' && !served) {
      // Only the first window can write the marker, even if a tab is restored.
      served = true;
      res.setHeader('Content-Type','text/html');
      res.end(`<!doctype html><title>Login fixture</title><script>
        localStorage.setItem('fixture', 'local-only');
        setTimeout(() => fetch('/ready', {method:'POST'}), 1200);
      </script>`);
    } else if (req.url === '/ready' && req.method === 'POST') {
      res.writeHead(204).end();
      ready.resolve();
    } else if (req.url === '/probe') {
      res.setHeader('Content-Type','text/html');
      res.end('<!doctype html><title>Read-only probe</title>');
    } else res.writeHead(404).end();
  });
  const timeout = AbortSignal.timeout(45000);
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening',{signal:timeout});
    const origin = 'http://127.0.0.1:' + server.address().port;
    // Keep browser background traffic off the network, without changing its flags.
    process.env.http_proxy = process.env.https_proxy = process.env.all_proxy = origin;
    process.env.no_proxy = '127.0.0.1,localhost';
    const browser = createBrowser({
      home,
      launcher: async()=>{
        overlap = true;
        throw Error('The profile is already in use');
      },
      loginSpawn(executable,args,options) {
        assert.ok(args.includes('--user-data-dir=' + path.join(home,'browser')));
        assert.deepEqual(args.filter(a=>/^https?:/.test(a)), ['https://chatgpt.com/']);
        assert.doesNotMatch(args.join(' '), /debugging|automation|--headless|--no-sandbox|--disable-web-security/i);
        child = spawn(executable,args.map(a=>a==='https://chatgpt.com/' ? origin+'/login' : a),options);
        exited = once(child,'exit',{signal:timeout});
        exited.catch(()=>{}); // login() also observes spawn errors before we can await exit.
        return child;
      }
    });
    await browser.login();
    assert.equal(browser.isSigningIn(),true);
    await assert.rejects(browser.open());
    assert.equal(overlap,false);
    await Promise.race([ready.promise, exited.then(()=>assert.fail('Login window exited before fixture was ready'))]);
    assert.equal(browser.isSigningIn(),true);
    assert.ok(child.kill('SIGTERM'));
    await exited;
    assert.equal(browser.isSigningIn(),false);

    controlled = await launch(home,true);
    const page = await controlled.newPage();
    await page.goto(origin+'/probe');
    assert.equal(await page.evaluate(()=>localStorage.getItem('fixture')), 'local-only');
    // Test only synthetic data on this loopback origin. Leave the browser's
    // storage and permission defaults untouched, including across restart.
    await page.evaluate(()=>localStorage.setItem('bridge-fixture','second-launch'));
    await controlled.close();
    controlled=await launch(home,true);
    const reopened=await controlled.newPage();
    await reopened.goto(origin+'/probe');
    assert.deepEqual(await reopened.evaluate(()=>[
      localStorage.getItem('fixture'),localStorage.getItem('bridge-fixture')
    ]),['local-only','second-launch']);
    console.log('Local storage passed: isolated profile retained both test markers across login and Bridge restart.');
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child,'exit',{signal:AbortSignal.timeout(5000)});
      child.kill('SIGKILL');
      await stopped.catch(()=>{});
    }
    await controlled?.close();
    server.close();
    server.closeAllConnections();
    await fs.rm(home,{recursive:true,force:true,maxRetries:5});
  }
}

smoke().catch(e=>{console.error(e);process.exitCode=1;});
