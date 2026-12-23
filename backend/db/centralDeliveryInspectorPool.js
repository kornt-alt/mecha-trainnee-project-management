// Creates an isolated TCP-only pool for the Central Delivery Inspector.
'use strict';
const mysql = require('mysql2/promise');
const { loadInspectorConfig } = require('../config/centralDeliveryInspectorConfig');
function createInspectorPool(config = loadInspectorConfig()) {
  if (config.host !== '127.0.0.1' || Number(config.port) !== 3306 || config.database !== 'project_management_dev' || config.user !== 'mecha_delivery_inspector' || config.socketPath) throw Object.assign(new Error('TCP_CONFIGURATION_REJECTED'), { code: 'TCP_CONFIGURATION_REJECTED' });
  return mysql.createPool({ host: config.host, port: 3306, user: config.user, password: config.password, database: config.database, waitForConnections: true, connectionLimit: 1, queueLimit: 0, multipleStatements: false });
}
module.exports = { createInspectorPool };
