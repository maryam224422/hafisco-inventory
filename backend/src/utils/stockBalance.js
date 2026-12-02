async function defaultBranchId(db) {
  const { rows } = await db(
    `SELECT id FROM branches WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC LIMIT 1`
  );
  return rows[0] ? Number(rows[0].id) : null;
}

async function ensureProductBranchRows(db, productId, quantityByBranch = {}) {
  const { rows } = await db('SELECT id FROM branches ORDER BY sort_order ASC, id ASC');
  for (const branch of rows) {
    const qty = Number(quantityByBranch[branch.id] || 0);
    await db(
      `INSERT INTO branch_stock (product_id, branch_id, quantity)
       VALUES (?, ?, ?)
       ON CONFLICT (product_id, branch_id) DO NOTHING`,
      [productId, branch.id, qty]
    );
  }
}

async function recalcProductQuantity(db, productId) {
  await db(
    `UPDATE products
     SET quantity = (
       SELECT COALESCE(SUM(quantity), 0)::int FROM branch_stock WHERE product_id = ?
     )
     WHERE id = ?`,
    [productId, productId]
  );
}

module.exports = { defaultBranchId, ensureProductBranchRows, recalcProductQuantity };
