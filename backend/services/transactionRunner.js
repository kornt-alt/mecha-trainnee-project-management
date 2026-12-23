// Runs a transaction on a supplied, already-validated connection provider.
'use strict';

function createTransactionRunner(getConnection) {
  return async function withTx(fn, observer) {
    const observe = (stage) => {
      try { observer?.(stage); } catch { /* diagnostics must not affect transactions */ }
    };
    const connection = await getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      observe('transaction_started');
      const result = await fn(connection);
      await connection.commit();
      observe('transaction_committed');
      return result;
    } catch (error) {
      if (transactionStarted) {
        try { await connection.rollback(); } catch { /* preserve the original transaction error */ }
        observe('transaction_rolled_back');
      }
      throw error;
    } finally {
      connection.release();
    }
  };
}

module.exports = { createTransactionRunner };
