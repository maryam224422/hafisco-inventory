const { Pool } = require('pg');
require('dotenv').config();

function shouldUseSsl(connectionString) {
  if (!connectionString) return process.env.DB_SSL === 'true';
  // Render Postgres rejects unencrypted sessions, including when DB_SSL was set false.
  if (/render\.com|sslmode=require/i.test(connectionString)) return true;
  if (process.env.DB_SSL === 'true') return true;
  if (process.env.DB_SSL === 'false') return false;
  return false;
}

function stripSslMode(connectionString) {
  return connectionString
    .replace(/([?&])sslmode=[^&]*&?/gi, '$1')
    .replace(/[?&]$/, '');
}

function buildPoolConfig() {
  if (process.env.DATABASE_URL) {
    const useSsl = shouldUseSsl(process.env.DATABASE_URL);
    return {
      connectionString: useSsl ? stripSslMode(process.env.DATABASE_URL) : process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      connectionTimeoutMillis: 10000,
    };
  }

  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    max: 10,
    connectionTimeoutMillis: 10000,
  };
}

const pool = new Pool(buildPoolConfig());

/** Convert MySQL-style `?` placeholders to PostgreSQL `$1, $2, ...` */
function toPgParams(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function query(sql, params = []) {
  return pool.query(toPgParams(sql), params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  const txQuery = (sql, params = []) => client.query(toPgParams(sql), params);
  try {
    await client.query('BEGIN');
    const result = await fn(txQuery);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction };
