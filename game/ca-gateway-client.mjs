// cryptoAnarchy Resource Gateway — the client for an external system (copy this one file into your program; no
// dependencies, Node ≥ 16). Your system gets its OWN ed25519 key (never a person's): it signs every request under the
// domain 'cryptoanarchy-gateway/1', and the person on this device pairs that key once in their cryptoAnarchy wallet.
// After that each register / deliver request becomes a signed ledger event of that person, carrying your signature.
//
//   import { loadOrCreateSystemKey, createGatewayClient } from './ca-gateway-client.mjs';
//   const key = loadOrCreateSystemKey('/my/data/ca-gateway-key.pem');
//   const ca = createGatewayClient({ key, realm: 'mygame', name: 'My game on this PC' });
//   await ca.hello();                          // finds the node (CA_GATEWAY_URL, 127.0.0.1:7458, :7461)
//   await ca.pair();                           // { paired } or { pending, code }: the person approves it in the wallet
//   await ca.register({ ref: 'item:42', kind: 'item', def_key: 'item_sword', name: 'Sword', units: 1,
//                       anchor: { hours: 2.5, evidence: 'play log' } });   // no anchor: its gL is formed by 10 trades
//   await ca.status(['item:42']);              // registered | traded (held by someone else) | owed (hand it over) …
//   await ca.deliver(handoverId, { …what the other system needs to take it in… });
//   await ca.inbox(); await ca.received(handoverId);   // resources handed over to this person: take them in
//
// The protocol (also src/gateway-request.mjs): POST <node>/gw/api/<op> with { req }, req = { v: 1, op, system, realm,
// at, nonce, …fields, sig }, sig = ed25519(domain + '\n' + canonicalJson(req without sig)), base64.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

export const GW_DOMAIN = 'cryptoanarchy-gateway/1';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function b58encode(buf) {
  let n = BigInt('0x' + (buf.toString('hex') || '0')), out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b !== 0) break; out = '1' + out; }
  return out;
}
/** The did:key id of a key: 'z' + base58btc(0xed01 ‖ public key) — z6Mk… */
export function idOfKey(privateKeyPem) {
  const raw = crypto.createPublicKey(crypto.createPrivateKey(privateKeyPem)).export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length);
  return 'z' + b58encode(Buffer.concat([Buffer.from([0xed, 0x01]), raw]));
}
/** Sorted keys, no spaces, undefined left out (the ledger's canonical JSON). */
export function canonicalJson(x) {
  if (Array.isArray(x)) return `[${x.map(v => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(x[k])}`).join(',')}}`;
  if (typeof x === 'number' && !Number.isFinite(x)) throw new Error('non-finite number in canonical JSON');
  return JSON.stringify(x);
}
/** { id, privateKeyPem }: the system's key, made once (mode 600) and kept in `file`. */
export function loadOrCreateSystemKey(file) {
  if (fs.existsSync(file)) { const pem = fs.readFileSync(file, 'utf8'); return { id: idOfKey(pem), privateKeyPem: pem }; }
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pem, { mode: 0o600 });
  return { id: idOfKey(pem), privateKeyPem: pem };
}
/** A signed request. */
export function signRequest(key, realm, op, fields = {}) {
  const req = { ...fields, v: 1, op, system: key.id, realm, at: new Date().toISOString(), nonce: crypto.randomBytes(12).toString('hex') };
  const sig = crypto.sign(null, Buffer.from(`${GW_DOMAIN}\n${canonicalJson(req)}`), crypto.createPrivateKey(key.privateKeyPem));
  return { ...req, sig: sig.toString('base64') };
}

function call(url, method, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, timeout: timeoutMs,
      headers: { 'content-type': 'application/json', ...(data ? { 'content-length': data.length } : {}) } }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { s += c; });
      res.on('end', () => { let j; try { j = JSON.parse(s); } catch { j = { error: s.slice(0, 200) || `HTTP ${res.statusCode}` }; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

/**
 * The client. urls: where a cryptoAnarchy node's gateway may listen (the first that answers hello is kept).
 * Every method resolves to the node's answer ({ …, error? }); a node that does not answer → { error, offline: true }.
 */
export function createGatewayClient({ key, realm, name, scopes, urls = null, timeoutMs = 20000, env = process.env } = {}) {
  const list = urls || [...String(env.CA_GATEWAY_URL || '').split(',').filter(Boolean), 'http://127.0.0.1:7458', 'http://127.0.0.1:7461'];
  let base = null, node = null;
  async function hello() {
    for (const u of base ? [base, ...list.filter(x => x !== base)] : list) {
      try {
        const r = await call(`${u.replace(/\/$/, '')}/gw/api/hello?system=${encodeURIComponent(key.id)}`, 'GET', undefined, 3000);
        if (r.status === 200 && r.body?.gateway === GW_DOMAIN) { base = u.replace(/\/$/, ''); node = r.body; return { url: base, ...r.body }; }
      } catch { /* the next one */ }
    }
    base = null; node = null;
    return { error: 'no cryptoAnarchy node answers on this device (is the cryptoAnarchy app / ca serve running?)', offline: true };
  }
  async function op(o, fields = {}) {
    if (!base) { const h = await hello(); if (h.offline) return h; }
    try {
      const r = await call(`${base}/gw/api/${o}`, 'POST', { req: signRequest(key, realm, o, fields) }, timeoutMs);
      return r.body && typeof r.body === 'object' ? r.body : { error: `HTTP ${r.status}` };
    } catch (e) { base = null; return { error: `the node did not answer (${e.message})`, offline: true }; }
  }
  return {
    id: key.id, realm, hello, node: () => node, url: () => base,
    pair: () => op('pair', { name, ...(scopes ? { scopes } : {}) }),
    register: (f) => op('register', f),
    unregister: (ref) => op('unregister', { ref }),
    status: (refs) => op('status', { refs }),
    deliver: (handover, payload) => op('deliver', { handover, payload }),
    inbox: () => op('inbox'),
    received: (handover) => op('received', { handover }),
  };
}
