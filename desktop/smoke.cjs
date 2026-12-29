'use strict';

const {spawnSync} = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const name = 'TMP-API-Bridge';
const root = process.argv.includes('--installed-deb') ? '/opt/tmp-api-bridge' : path.join(__dirname,'out',name+'-'+process.platform+'-'+process.arch);
const exe = process.platform === 'win32' ? name+'.exe' :
  process.platform === 'darwin' ? path.join(name+'.app','Contents','MacOS',name) : name;
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'bridge-test-'));
try {
  const started = spawnSync(path.join(root,exe),['--user-data-dir='+profile,'--bridge-smoke-test'],{
    stdio:'inherit',timeout:45000
  });
  if (started.error) throw started.error;
  if (started.status !== 0) throw new Error('Desktop smoke test failed: ' + (started.signal || started.status));
  console.log('Packaged app tested browser selection, missing browsers, sign-in and server locks, confirmed switch, model selection, LAN URL and simulated server lifecycle.');
} finally {
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:4});
}
