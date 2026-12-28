'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { config } = require('../config');

const SCHEMA_PATH = path.resolve(__dirname, '..', '..', 'schema.sql');
let poolInstance = null;

function sanitizeConnectionString(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('sslmode');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function buildPoolConfig() {
  const base = {
    max: 3, // Stay well within Altare PostgreSQL 17 25-connection shared pool
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: config.db.sslEnabled ? { rejectUnauthorized: false } : false,
  };

  if (config.db.host && config.db.database && config.db.user) {
    return {
      ...base,
      host: config.db.host,
      port: config.db.port,
      database: config.db.database,
      user: config.db.user,
      password: config.db.password,
    };
  }

  if (config.db.connectionString) {
    return {
      ...base,
      connectionString: sanitizeConnectionString(config.db.connectionString),
    };
  }

  return {
    ...base,
    host: config.db.host,
    port: config.db.port,
    database: config.db.database,
    user: config.db.user,
    password: config.db.password,
  };
}

function getPool() {
  if (!poolInstance) {
    poolInstance = new Pool(buildPoolConfig());
    poolInstance.on('error', (error) => {
      console.error('[db] Unexpected idle client error:', error.message);
    });
  }
  return poolInstance;
}

async function query(text, params = []) {
  return getPool().query(text, params);
}

async function ensureSchema() {
  const ddl = fs.readFileSync(SCHEMA_PATH, 'utf8');
  await query(ddl);
}

async function checkHealth() {
  const res = await query('SELECT 1 AS ok');
  return res.rows[0]?.ok === 1;
}

async function closePool() {
  if (!poolInstance) return;
  const activePool = poolInstance;
  poolInstance = null;
  await activePool.end();
}

module.exports = {
  buildPoolConfig,
  getPool,
  query,
  ensureSchema,
  checkHealth,
  closePool,
};
