const { query, withTransaction } = require('../config/db');
const { ensureProductBranchRows, recalcProductQuantity } = require('../utils/stockBalance');

async function listBranches(req, res, next) {
  try {
    const { rows } = await query(
      `SELECT id, code, shop_label, shop_name, address, phone, is_active, sort_order
       FROM branches
       ORDER BY sort_order ASC, id ASC`
    );
    const company = await query('SELECT * FROM company_settings WHERE id = 1');
    res.json({ branches: rows, company: company.rows[0] || null });
  } catch (err) {
    next(err);
  }
}

async function createBranch(req, res, next) {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const shopLabel = String(req.body.shop_label || '').trim();
    const shopName = String(req.body.shop_name || '').trim();
    const address = String(req.body.address || '').trim();
    const phone = String(req.body.phone || '').trim() || null;
    if (!code || !shopLabel || !shopName || !address) {
      return res.status(400).json({ error: 'Shop code, name, label, and address are required' });
    }
    const inserted = await withTransaction(async (tx) => {
      const row = await tx(
        `INSERT INTO branches (code, shop_label, shop_name, address, phone, sort_order)
         VALUES (?, ?, ?, ?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM branches), 1))
         RETURNING id`,
        [code, shopLabel, shopName, address, phone]
      );
      const products = await tx('SELECT id FROM products');
      for (const product of products.rows) {
        await ensureProductBranchRows(tx, product.id, { [row.rows[0].id]: 0 });
      }
      return row.rows[0].id;
    });
    const { rows } = await query('SELECT * FROM branches WHERE id = ?', [inserted]);
    return res.status(201).json(rows[0]);
  } catch (err) {
    return next(err);
  }
}

async function updateBranch(req, res, next) {
  try {
    const existing = await query('SELECT id FROM branches WHERE id = ?', [req.params.id]);
    if (!existing.rows.length) return res.status(404).json({ error: 'Shop not found' });
    const shopLabel = String(req.body.shop_label || '').trim();
    const shopName = String(req.body.shop_name || '').trim();
    const address = String(req.body.address || '').trim();
    const phone = String(req.body.phone || '').trim() || null;
    const isActive = req.body.is_active !== false && req.body.is_active !== 'false';
    if (!shopLabel || !shopName || !address) {
      return res.status(400).json({ error: 'Shop label, name, and address are required' });
    }
    if (!isActive) {
      const active = await query(
        'SELECT COUNT(*)::int AS n FROM branches WHERE is_active = TRUE AND id <> ?',
        [req.params.id]
      );
      if (Number(active.rows[0].n) < 1) {
        return res.status(400).json({ error: 'At least one shop must stay active' });
      }
    }
    await query(
      `UPDATE branches
       SET shop_label = ?, shop_name = ?, address = ?, phone = ?, is_active = ?
       WHERE id = ?`,
      [shopLabel, shopName, address, phone, isActive, req.params.id]
    );
    const { rows } = await query('SELECT * FROM branches WHERE id = ?', [req.params.id]);
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
}

async function updateCompany(req, res, next) {
  try {
    const companyName = String(req.body.company_name || '').trim();
    const tagline = String(req.body.tagline || '').trim();
    const phonePrimary = String(req.body.phone_primary || '').trim();
    const phoneSecondary = String(req.body.phone_secondary || '').trim();
    if (!companyName || !tagline || !phonePrimary) {
      return res.status(400).json({ error: 'Company name, tagline, and primary phones are required' });
    }
    await query(
      `UPDATE company_settings
       SET company_name = ?, tagline = ?, phone_primary = ?, phone_secondary = ?
       WHERE id = 1`,
      [companyName, tagline, phonePrimary, phoneSecondary]
    );
    const { rows } = await query('SELECT * FROM company_settings WHERE id = 1');
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
}

async function transferStock(req, res, next) {
  try {
    const productId = Number(req.body.product_id);
    const fromId = Number(req.body.from_branch_id);
    const toId = Number(req.body.to_branch_id);
    const quantity = Number(req.body.quantity);
    if (!Number.isInteger(productId) || !Number.isInteger(fromId) || !Number.isInteger(toId)) {
      return res.status(400).json({ error: 'Choose a product and both shops' });
    }
    if (fromId === toId) return res.status(400).json({ error: 'Choose two different shops' });
    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'Transfer quantity must be a whole number greater than zero' });
    }

    await withTransaction(async (tx) => {
      const product = await tx('SELECT id, product_name FROM products WHERE id = ? FOR UPDATE', [productId]);
      if (!product.rows.length) {
        const err = new Error('Product not found');
        err.status = 404;
        throw err;
      }
      const branches = await tx(
        'SELECT id, shop_label, is_active FROM branches WHERE id IN (?, ?) ORDER BY id',
        [fromId, toId]
      );
      if (branches.rows.length !== 2 || branches.rows.some((row) => !row.is_active)) {
        const err = new Error('Both shops must be active');
        err.status = 400;
        throw err;
      }
      await tx(
        `INSERT INTO branch_stock (product_id, branch_id, quantity) VALUES (?, ?, 0)
         ON CONFLICT (product_id, branch_id) DO NOTHING`,
        [productId, fromId]
      );
      await tx(
        `INSERT INTO branch_stock (product_id, branch_id, quantity) VALUES (?, ?, 0)
         ON CONFLICT (product_id, branch_id) DO NOTHING`,
        [productId, toId]
      );
      const locked = await tx(
        `SELECT branch_id, quantity FROM branch_stock
         WHERE product_id = ? AND branch_id IN (?, ?)
         ORDER BY branch_id
         FOR UPDATE`,
        [productId, fromId, toId]
      );
      const fromRow = locked.rows.find((row) => Number(row.branch_id) === fromId);
      if (!fromRow || Number(fromRow.quantity) < quantity) {
        const err = new Error('The source shop does not have enough stock');
        err.status = 400;
        throw err;
      }
      const fromLabel = branches.rows.find((row) => Number(row.id) === fromId).shop_label;
      const toLabel = branches.rows.find((row) => Number(row.id) === toId).shop_label;
      await tx(
        'UPDATE branch_stock SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND branch_id = ?',
        [quantity, productId, fromId]
      );
      await tx(
        'UPDATE branch_stock SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ? AND branch_id = ?',
        [quantity, productId, toId]
      );
      await recalcProductQuantity(tx, productId);
      const note = `Transfer ${fromLabel} to ${toLabel}`;
      await tx(
        `INSERT INTO stock_movements (product_id, branch_id, movement_type, quantity, remarks, created_by)
         VALUES (?, ?, 'OUT', ?, ?, ?)`,
        [productId, fromId, quantity, note, req.user.id]
      );
      await tx(
        `INSERT INTO stock_movements (product_id, branch_id, movement_type, quantity, remarks, created_by)
         VALUES (?, ?, 'IN', ?, ?, ?)`,
        [productId, toId, quantity, note, req.user.id]
      );
    });

    return res.json({ message: 'Stock transferred' });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
}

module.exports = {
  listBranches,
  createBranch,
  updateBranch,
  updateCompany,
  transferStock,
};
