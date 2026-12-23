// Requests a sanitized identity diagnostic from the already-running API process.
'use strict';
const { requestRuntimeIdentity } = require('../services/runtimeDatabaseIdentityIpc');
requestRuntimeIdentity().then((result) => {
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.overallPass) process.exitCode = 1;
}).catch(() => {
  process.stdout.write('{"error":"IPC_UNAVAILABLE"}\n');
  process.exitCode = 1;
});
