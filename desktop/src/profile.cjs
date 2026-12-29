'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes,randomUUID} = require('node:crypto');

function privateFile(file, dir = false) {
  const stat = fs.lstatSync(file);
  if (!(dir ? stat.isDirectory() : stat.isFile()) ||
      (process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
    throw Error('Unsicheres Profil. Privaten Ordner verwenden (Unix 0700, Dateien 0600).');
  }
}
function read(file) {
  try {
    privateFile(file);
    return fs.readFileSync(file, 'utf8');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function write(file, value, create = false) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, value, {mode:0o600, flag:'wx', flush:true});
  try {
    if (create) fs.linkSync(tmp,file);
    else fs.renameSync(tmp,file);
  } catch (e) { if (!create || e.code !== 'EEXIST') throw e; }
  finally { fs.rmSync(tmp,{force:true}); }
}
const newKey = ()=>'tmp-'+randomBytes(32).toString('base64url');

const browserIds=Object.freeze(['auto','firefox','chromium','chrome']);
function profile(dir = process.env.TMP_BRIDGE_HOME || path.join(os.homedir(),'.tmp-chatgpt-browser')) {
  const home = path.resolve(dir);
  fs.mkdirSync(home,{recursive:true,mode:0o700});
  privateFile(home,true);
  const local = path.join(home,'local.key'), prefs = path.join(home,'settings.json');
  if (read(local) === undefined) write(local,newKey(),true);
  const key = read(local);
  if (!/^tmp-[a-zA-Z0-9_-]{43}$/.test(key)) throw Error('Ungültiger lokaler Schlüssel.');
  const {port=8765,modelSelection={id:'',only:false},browserId='auto'} = JSON.parse(read(prefs) || '{}');
  if (!browserIds.includes(browserId) || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof modelSelection?.id !== 'string' || typeof modelSelection?.only !== 'boolean') throw Error('Ungültige Einstellungen.');
  return {
    home,key,port,modelSelection,browserId,
    save({port,modelSelection,browserId=this.browserId}) {
      if (!browserIds.includes(browserId)) throw Error('Ungültiger Browser.');
      write(prefs,JSON.stringify({port,modelSelection,browserId}));
      this.browserId=browserId;
    },
    rotate() {
      const next = newKey();
      write(local,next);
      return next;
    }
  };
}

module.exports = {profile,read,write,browserIds};
