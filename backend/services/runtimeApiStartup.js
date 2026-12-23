// Gates API listening on successful verification of its runtime database identity.
'use strict';

async function startApiAfterIdentity({ verifyIdentity, listen, closePool, log = () => {} }) {
  try {
    await verifyIdentity();
  } catch {
    log('DB_IDENTITY_CHECK_FAILED');
    try { await closePool?.(); } catch { /* cleanup errors must not expose driver details */ }
    return null;
  }
  return listen();
}

module.exports = { startApiAfterIdentity };
