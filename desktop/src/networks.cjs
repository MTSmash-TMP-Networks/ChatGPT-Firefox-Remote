'use strict';

const os = require('node:os');
const {isIPv4} = require('node:net');
const LOOPBACK = '127.0.0.1';

function addresses(networkInterfaces = os.networkInterfaces) {
  const list = [{host:LOOPBACK, name:'Lokal', kind:'local'}];
  const seen = new Set([LOOPBACK]);
  let interfaces;
  try { interfaces = networkInterfaces(); }
  catch { return list; } // Restricted sessions may still allow loopback.
  for (const [name, entries] of Object.entries(interfaces)) {
    const kind = /^(docker\d+|br-[a-f0-9]{12}|podman\d+)$/i.test(name) ? 'docker' : 'lan';
    for (const {address, family, internal} of entries) {
      if (internal || (family !== 'IPv4' && family !== 4) ||
          seen.has(address) || !allowedHost(address)) continue;
      seen.add(address);
      list.push({host:address, name, kind});
    }
  }
  return list;
}

function allowedHost(host) {
  return host === LOOPBACK || (isIPv4(host) && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host));
}

module.exports = {addresses, allowedHost, LOOPBACK};
