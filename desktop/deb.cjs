'use strict';

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {version} = require('./package.json');

const arch = {x64:'amd64', arm64:'arm64'}[process.arch];
if (process.platform !== 'linux' || !arch) throw Error('Run the Debian builder on x64 or arm64 Linux');
const source = path.join(__dirname,'out','TMP-API-Bridge-linux-' + process.arch);
const target = path.join(__dirname,'release','TMP-API-Bridge-Debian-' + version + '-' + arch + '.deb');
const staging = fs.mkdtempSync(path.join(__dirname,'out','deb-'));
try {
  fs.chmodSync(staging,0o755);
  const app = path.join(staging,'opt','tmp-api-bridge');
  const menu = path.join(staging,'usr','share','applications');
  fs.mkdirSync(path.join(staging,'DEBIAN'));
  fs.mkdirSync(menu,{recursive:true});
  fs.cpSync(source,app,{recursive:true});
  // Electron's bundled sandbox helper is installed in a root-owned, non-writable
  // directory. Do not change permissions of files in the portable distribution.
  fs.chmodSync(app,0o755);
  fs.chmodSync(path.join(app,'chrome-sandbox'),0o4755);
  fs.writeFileSync(path.join(staging,'DEBIAN','control'),[
    'Package: tmp-api-bridge',
    'Version: ' + version,
    'Architecture: ' + arch,
    'Maintainer: TMP API Bridge <76729306+MTSmash-TMP-Networks@users.noreply.github.com>',
    'Section: net',
    'Priority: optional',
    'Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libgbm1, libasound2 | libasound2t64, libx11-6, libxkbcommon0',
    'Description: Local API server for ChatGPT and OpenAI clients',
    ''
  ].join('\n'));
  fs.writeFileSync(path.join(menu,'tmp-api-bridge.desktop'),[
    '[Desktop Entry]','Name=TMP API Bridge','Type=Application','Terminal=false',
    'Exec=/opt/tmp-api-bridge/TMP-API-Bridge','Icon=network-server','Categories=Network;Development;',''
  ].join('\n'));
  execFileSync('dpkg-deb',['--root-owner-group','-Zxz','-z1','--build',staging,target],{stdio:'inherit'});
} finally { fs.rmSync(staging,{recursive:true,force:true}); }
