// 2026-12-15: Node trusts only its bundled CA list (+ NODE_EXTRA_CA_CERTS), not the OS store. Behind TLS inspection
// (Zscaler on the dev machine) every wss:// relay then fails with "unable to get local issuer certificate" — the OCI fast
// lane, the battle relay and the public relays — whenever node starts outside a login shell that exports
// NODE_EXTRA_CA_CERTS (wsl -- bash script.sh, the Windows MSI). Adds the OS's trusted roots to the default list; nothing
// is loosened (verification stays on). Import first, before any TLS connection. No-op where the API is missing (the
// phone's nodejs-mobile, Node < 22.19). SYSTEM_CA=0: off.
import tls from 'node:tls';

if (process.env.SYSTEM_CA !== '0' && typeof tls.setDefaultCACertificates === 'function' && typeof tls.getCACertificates === 'function') {
  try {
    const def = tls.getCACertificates('default');
    const have = new Set(def);
    const add = tls.getCACertificates('system').filter(c => !have.has(c));
    if (add.length) tls.setDefaultCACertificates([...def, ...add]);
  } catch (e) { console.warn(`[system-ca] OS trust store not added: ${e.message}`); }
}
