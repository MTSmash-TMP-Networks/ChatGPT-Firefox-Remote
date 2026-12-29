'use strict';

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('./package.json');
const {packager} = require('@electron/packager');
const name = 'TMP-API-Bridge';
const platform = process.platform;
const arch = process.arch;

async function build() {
  process.chdir(__dirname);
  const out = path.resolve('out');
  const stage = path.join(out, 'source');
  fs.rmSync(stage,{recursive:true,force:true});
  fs.mkdirSync(path.join(stage,'src'),{recursive:true});
  fs.copyFileSync('package.json',path.join(stage,'package.json'));
  for (const file of ['browser.cjs','page.cjs','picker.cjs','server.cjs','networks.cjs','profile.cjs','controller.cjs','main.cjs','preload.cjs','index.html','ui.js','style.css'])
    fs.copyFileSync(path.join('src',file),path.join(stage,'src',file));
  fs.cpSync(path.join('node_modules','playwright-core'),path.join(stage,'node_modules','playwright-core'),{recursive:true});
  const [folder] = await packager({
    name, dir:stage, out, platform, arch, electronVersion:pkg.devDependencies.electron,
    appBundleId:'de.tmp-networks.api-bridge', overwrite:true, prune:false, asar:true,
    download:{checksums:require('electron/checksums.json')}
  });
  const stem = path.resolve('release',name + '-Desktop-' + pkg.version + '-' + platform + '-' + arch);
  fs.mkdirSync('release',{recursive:true});
  const run = (bin,args)=>execFileSync(bin,args,{stdio:'inherit'});
  if (platform === 'darwin') {
    const bundle = path.join(folder,name+'.app');
    run('codesign',['--force','--deep','--sign','-',bundle]);
    run('codesign',['--verify','--deep','--strict',bundle]);
    run('ditto',['-c','-k','--sequesterRsrc','--keepParent',bundle,stem+'.zip']);
    const disk = fs.mkdtempSync(path.join(out,'disk-'));
    try {
      run('ditto',[bundle,path.join(disk,name+'.app')]);
      fs.symlinkSync('/Applications',path.join(disk,'Applications'));
      run('hdiutil',['create','-ov','-format','UDZO','-volname','TMP API Bridge','-srcfolder',disk,stem+'.dmg']);
      run('hdiutil',['verify',stem+'.dmg']);
    } finally { fs.rmSync(disk,{recursive:true,force:true}); }
  } else if (platform === 'win32') {
    // bsdtar on Windows chooses ZIP from the extension with -a.
    run('tar.exe',['-a','-cf',stem+'.zip','-C',out,path.basename(folder)]);
  } else run('tar',['-czf',stem+'.tar.gz','-C',out,path.basename(folder)]);
}

build().catch(e=>{ console.error(e); process.exitCode = 1; });
