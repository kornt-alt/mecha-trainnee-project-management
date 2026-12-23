// Wraps every runtime pool checkout with same-connection account and database validation.
'use strict';

function createIdentityCheckedPool(driverPool, config, validateIdentity) {
  const validatedConnections = new WeakSet();

  async function checkedConnection() {
    const connection = await driverPool.getConnection();
    try {
      if (!validatedConnections.has(connection)) {
        await validateIdentity(connection, config);
        validatedConnections.add(connection);
      }
      return connection;
    } catch (error) {
      connection.release();
      throw error;
    }
  }

  async function query(sql, params = []) {
    const connection = await checkedConnection();
    try { return await connection.query(sql, params); }
    finally { connection.release(); }
  }

  async function execute(sql, params = []) {
    const connection = await checkedConnection();
    try { return await connection.execute(sql, params); }
    finally { connection.release(); }
  }

  async function verifyIdentity() {
    const connection = await checkedConnection();
    connection.release();
  }

  return {
    getConnection: checkedConnection,
    query,
    execute,
    verifyIdentity,
    end: () => driverPool.end(),
  };
}

module.exports = { createIdentityCheckedPool };
