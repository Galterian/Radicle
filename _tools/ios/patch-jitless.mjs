#!/usr/bin/env node
// iOS runs the node --jitless (no JIT for apps): V8 has no WebAssembly. @chainsafe/libp2p-noise imports
// @chainsafe/as-chacha20poly1305 and @chainsafe/as-sha256 (AssemblyScript → WebAssembly) at load, so peer.mjs dies with
// "ReferenceError: WebAssembly is not defined" before it starts (checked 2026-12-15 with node --jitless). Patch the staged
// copy only: drop the two imports and let the as* paths use node:crypto (same chacha20-poly1305 / sha256, so the wire is
// unchanged — only the small-payload speed-up is gone). game/node_modules is never touched.
//   node _tools/ios/patch-jitless.mjs <bundle dir>        (idempotent; exits 1 when the file no longer looks as expected)
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: patch-jitless.mjs <bundle dir>'); process.exit(2); }
const file = path.join(dir, 'node_modules/@chainsafe/libp2p-noise/dist/src/crypto/index.js');
const MARK = '// chaosD6 iOS: no WebAssembly (--jitless)';
let src = fs.readFileSync(file, 'utf8');
if (src.includes(MARK)) { console.log(`[jitless] already patched: ${file}`); process.exit(0); }
const swaps = [
  ["import { newInstance, ChaCha20Poly1305 } from '@chainsafe/as-chacha20poly1305';\n", `${MARK}\n`],
  ["import { digest } from '@chainsafe/as-sha256';\n", ''],
  ['const ctx = newInstance();\nconst asImpl = new ChaCha20Poly1305(ctx);\n', ''],
];
for (const [a, b] of swaps) {
  if (!src.includes(a)) { console.error(`[jitless] ${file}: expected text not found (libp2p-noise changed?): ${a.trim()}`); process.exit(1); }
  src = src.replace(a, b);
}
const asStart = src.indexOf('export const asCrypto = {'), asEnd = src.indexOf('\n};\n', asStart);
if (asStart < 0 || asEnd < 0) { console.error(`[jitless] ${file}: asCrypto block not found`); process.exit(1); }
src = src.slice(0, asStart) + 'export const asCrypto = nodeCrypto;' + src.slice(asEnd + 3);
fs.writeFileSync(file, src);
console.log(`[jitless] patched ${path.relative(dir, file)} → node:crypto only`);
