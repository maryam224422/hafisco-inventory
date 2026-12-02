const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');
const { hashPassword } = require('./password');

const DEFAULT_USERS = [
  { username: 'admin', full_name: 'Hafisco Admin', role: 'admin', password: 'admin123' },
  { username: 'manager', full_name: 'Hafisco Manager', role: 'manager', password: 'manager123' },
  { username: 'cashier', full_name: 'Hafisco Cashier', role: 'cashier', password: 'cashier123' },
];

function resolveSqlPaths() {
  const localSql = path.join(__dirname, '../../sql');
  const repoSql = path.join(__dirname, '../../../database');
  const schemaPath = fs.existsSync(path.join(localSql, 'schema.sql'))
    ? path.join(localSql, 'schema.sql')
    : path.join(repoSql, 'schema.sql');
  const seedPath = fs.existsSync(path.join(localSql, 'seed.sql'))
    ? path.join(localSql, 'seed.sql')
    : path.join(repoSql, 'seed.sql');
  const salesPath = fs.existsSync(path.join(localSql, 'sales_module.sql'))
    ? path.join(localSql, 'sales_module.sql')
    : path.join(repoSql, 'sales_module.sql');
  return { schemaPath, seedPath, salesPath };
}

async function ensureDefaultUsers(client) {
  let created = 0;
  for (const user of DEFAULT_USERS) {
    const existing = await client.query('SELECT id FROM users WHERE username = $1', [user.username]);
    if (existing.rows.length) continue;
    await client.query(
      `INSERT INTO users (full_name, username, password_hash, role)
       VALUES ($1, $2, $3, $4)`,
      [user.full_name, user.username, hashPassword(user.password), user.role]
    );
    created += 1;
  }
  return created;
}

async function initDatabase() {
  const { schemaPath, seedPath, salesPath } = resolveSqlPaths();
  const client = await pool.connect();
  try {
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await client.query(schemaSql);
    if (fs.existsSync(salesPath)) {
      await client.query(fs.readFileSync(salesPath, 'utf8'));
    }

    const { rows } = await client.query('SELECT COUNT(*)::int AS n FROM categories');
    let seeded = false;
    if (rows[0].n === 0) {
      const seedSql = fs.readFileSync(seedPath, 'utf8');
      await client.query(seedSql);
      seeded = true;
      if (fs.existsSync(salesPath)) {
        await client.query(fs.readFileSync(salesPath, 'utf8'));
      }
    }

    const usersCreated = await ensureDefaultUsers(client);

    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM categories) AS categories,
        (SELECT COUNT(*)::int FROM products) AS products,
        (SELECT COUNT(*)::int FROM stock_movements) AS movements,
        (SELECT COUNT(*)::int FROM branches) AS branches,
        (SELECT COUNT(*)::int FROM users) AS users
    `);

    return {
      schemaApplied: true,
      seeded,
      usersCreated,
      ...counts.rows[0],
    };
  } finally {
    client.release();
  }
}

module.exports = { initDatabase };
