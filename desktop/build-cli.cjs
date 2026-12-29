'use strict';

// node build-cli.cjs          current platform, including a launcher smoke test
// node build-cli.cjs --all    also cross-package the other supported targets
// All runtime tarballs are pinned. Run npm ci --ignore-scripts first.
const fs = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { version } = require('./package.json');

const nodeVersion = '24.24.0';
const targets = {
  'linux-x64': ['node-linux-x64', 'xYN4A7XAcYxmqIBttSk7fqc+bJzsZoID7vOkRt0Q15P21Sjc9NdoOQWk94YYs8LQNaCUhN7P0Kz0quC7Q6+/TA=='],
  'linux-arm64': ['node-linux-arm64', 'pxQg6NSyNSbDkc/kp1M+AiVWL5piml+GwA7qVlho/cwdJ/7EHbxWGlyM4rnaDtsSN6opRIRQb3mt0tzoslDotQ=='],
  'darwin-x64': ['node-darwin-x64', '11V3EhiGgaRnbDTYexypg1AsFdXWrU+dzH5P+/vAuuJ2gEHGV8BCdiMpp7yFIvhZNsoIa4hG3qeidNkbheT2rQ=='],
  'darwin-arm64': ['node-bin-darwin-arm64', 'K2qDM8Gh8QKeRPyQ+Vm6LVXUcRQMahAuilrwoIos2/FOJGhvOCjpKTE844ccDZIJRHeoJ33bfWfwq/me3DN48g=='],
  'win32-x64': ['node-win-x64', '3ZX45wc1m2tT3N/wBIqR2WlsmrdjJXJmjx99iR8PeYEdf0ZnYdSGPXITCanxm9fWG9fGSvi7YePeBhoiM4lqvw==']
};
const host = process.platform + '-' + process.arch;
const windows = process.platform === 'win32';
const work = join(__dirname, 'cli-out');
const cache = join(work, 'cache');
const release = join(__dirname, 'release');
fs.mkdirSync(cache, { recursive: true });
fs.mkdirSync(release, { recursive: true });

function runtime(target) {
  const [name, digest] = targets[target];
  const archive = join(cache, name + '-' + nodeVersion + '.tgz');
  if (!fs.existsSync(archive)) {
    const args = ['pack', name + '@' + nodeVersion, '--ignore-scripts', '--silent'];
    if (windows) execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], { cwd: cache });
    else execFileSync('npm', args, { cwd: cache });
  }
  if (createHash('sha512').update(fs.readFileSync(archive)).digest('base64') !== digest) {
    throw new Error('Node.js integrity check failed for ' + archive);
  }
  return archive;
}

function pack(target) {
  const win = target.startsWith('win32-');
  const name = 'TMP-API-Bridge-CLI-' + version + '-' + target;
  const temp = fs.mkdtempSync(join(work, 'stage-'));
  const root = join(temp, name);
  try {
    console.log('Packaging ' + name);
    const files = win ? ['package/bin/node.exe'] : ['package/bin/node', 'package/LICENSE'];
    execFileSync('tar', ['-xzf', runtime(target), ...files], { cwd: temp });
    // The Windows npm archive contains only node.exe. Include the full license
    // and third-party notices shipped for this identical Node version.
    if (win) execFileSync('tar', ['-xzf', runtime('linux-x64'), 'package/LICENSE'], { cwd: temp });
    fs.renameSync(join(temp, 'package'), root);
    fs.renameSync(join(root, 'LICENSE'), join(root, 'NODE-LICENSE.txt'));
    fs.mkdirSync(join(root, 'src'));
    for (const file of ['CLI.md', 'src/cli.cjs', 'src/browser.cjs', 'src/server.cjs', 'src/networks.cjs', 'src/profile.cjs', 'src/page.cjs', 'src/picker.cjs']) {
      fs.copyFileSync(join(__dirname, file), join(root, file));
    }
    fs.cpSync(join(__dirname,'node_modules','playwright-core'),join(root,'node_modules','playwright-core'),{recursive:true});
    const launcher = win ? 'tmp-api-bridge.cmd' : 'tmp-api-bridge';
    if (win) {
      fs.writeFileSync(join(root, launcher), '@echo off\r\n"%~dp0bin\\node.exe" "%~dp0src\\cli.cjs" %*\r\n');
    } else {
      fs.chmodSync(join(root, 'bin', 'node'), 0o755);
      fs.writeFileSync(join(root, launcher), '#!/bin/sh\nset -eu\nroot=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$root/bin/node" "$root/src/cli.cjs" "$@"\n', { mode: 0o755 });
    }
    if (target === host) {
      const opts = { cwd: root, encoding: 'utf8', timeout: 15000 };
      const output = win ? execFileSync('cmd.exe', ['/d', '/c', launcher, '--help'], opts)
        : execFileSync(join(root, launcher), ['--help'], opts);
      if (!output.includes('TMP API Bridge') || !output.includes('serve')) throw new Error('CLI smoke test failed');
      const networks = win ? execFileSync('cmd.exe', ['/d', '/c', launcher, 'networks'], opts)
        : execFileSync(join(root, launcher), ['networks'], opts);
      if (!networks.startsWith('127.0.0.1\t')) throw new Error('CLI networks smoke test failed');
      console.log('Packaged --help OK');
    }
    const archive = name + (win ? '.zip' : '.tar.gz');
    if (!win) execFileSync('tar', ['-czf', archive, name], { cwd: temp });
    else if (windows) execFileSync('tar.exe', ['-a', '-cf', archive, name], { cwd: temp });
    else execFileSync('zip', ['-q', '-r', archive, name], { cwd: temp });
    fs.renameSync(join(temp, archive), join(release, archive));
    console.log(archive);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const selected = process.argv[2] ?? host;
if (selected === '--all') Object.keys(targets).forEach(pack);
else if (Object.hasOwn(targets, selected)) pack(selected);
else throw new Error('Unknown CLI target: ' + selected);
