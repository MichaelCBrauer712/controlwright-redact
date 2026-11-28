// Preload for the offline test: any attempt to open a network connection or look up a name is written to the file named by
// CW_NET_LOG and refused. Local unix sockets are allowed because the TypeScript loader talks to itself over one.
const net = require('node:net');
const fs = require('node:fs');
const log = (m) => {
  try {
    fs.appendFileSync(process.env.CW_NET_LOG, m + '\n');
  } catch {}
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0];
  if ((o && typeof o === 'object' && o.path) || typeof o === 'string') return connect.apply(this, a);
  log('connect ' + JSON.stringify(o));
  throw new Error('network blocked by test');
};
const dns = require('node:dns');
for (const k of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
  dns[k] = (...a) => {
    log('dns ' + a[0]);
    throw new Error('dns blocked by test');
  };
}
if (globalThis.fetch) {
  globalThis.fetch = async (u) => {
    log('fetch ' + u);
    throw new Error('fetch blocked by test');
  };
}
