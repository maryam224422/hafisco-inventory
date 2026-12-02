const { query } = require('../config/db');

async function searchCustomers(req, res, next) {
  try {
    const search = String(req.query.search || '').trim();
    if (!search) return res.json([]);
    const term = `%${search}%`;
    const { rows } = await query(
      `SELECT id, full_name, phone, address
       FROM customers
       WHERE full_name ILIKE ? OR COALESCE(phone, '') ILIKE ? OR COALESCE(address, '') ILIKE ?
       ORDER BY full_name ASC
       LIMIT 20`,
      [term, term, term]
    );
    return res.json(rows);
  } catch (err) {
    return next(err);
  }
}

module.exports = { searchCustomers };
