const { query, withTransaction } = require('../config/db');
const { withStockStatus } = require('../utils/stockStatus');
const { parsePrice, PRODUCT_PRICE_SELECT } = require('../utils/pricing');
const { canViewCosts } = require('../middleware/auth');
const { defaultBranchId, ensureProductBranchRows } = require('../utils/stockBalance');

function presentProduct(product, user) {
  const row = withStockStatus(product);
  if (canViewCosts(user)) return row;
  const copy = { ...row };
  delete copy.buying_price;
  delete copy.unit_profit;
  delete copy.total_potential_profit;
  return copy;
}

const PRODUCT_SELECT = `
  SELECT
    p.id, p.product_name, p.product_code, p.category_id, p.description,
    p.colour, p.size, p.quantity, p.minimum_stock_level, p.created_at, p.updated_at,
    ${PRODUCT_PRICE_SELECT},
    c.category_name
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
`;

async function listProducts(req, res, next) {
  try {
    const { search, category_id, status } = req.query;
    const clauses = [];
    const params = [];

    if (search && String(search).trim()) {
      clauses.push('(p.product_name ILIKE ? OR p.product_code ILIKE ?)');
      const term = `%${String(search).trim()}%`;
      params.push(term, term);
    }
    if (category_id) {
      clauses.push('p.category_id = ?');
      params.push(Number(category_id));
    }
    if (status === 'in_stock') {
      clauses.push('p.quantity > p.minimum_stock_level');
    } else if (status === 'low_stock') {
      clauses.push('p.quantity > 0 AND p.quantity <= p.minimum_stock_level');
    } else if (status === 'out_of_stock') {
      clauses.push('p.quantity <= 0');
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await query(
      `${PRODUCT_SELECT} ${where} ORDER BY p.product_name ASC`,
      params
    );
    res.json(rows.map((row) => presentProduct(row, req.user)));
  } catch (err) {
    next(err);
  }
}

async function getProduct(req, res, next) {
  try {
    const { rows } = await query(`${PRODUCT_SELECT} WHERE p.id = ?`, [req.params.id]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Product not found' });
    }
    const stock = await query(
      `SELECT b.id AS branch_id, b.shop_label, b.code, COALESCE(bs.quantity, 0)::int AS quantity
       FROM branches b
       LEFT JOIN branch_stock bs ON bs.branch_id = b.id AND bs.product_id = ?
       ORDER BY b.sort_order ASC, b.id ASC`,
      [req.params.id]
    );
    return res.json({ ...presentProduct(rows[0], req.user), branch_stock: stock.rows });
  } catch (err) {
    return next(err);
  }
}

function normalizeCode(code) {
  if (code === undefined || code === null || String(code).trim() === '') return null;
  return String(code).trim();
}

async function createProduct(req, res, next) {
  try {
    const {
      product_name,
      product_code,
      category_id,
      description,
      colour,
      size,
      quantity,
      minimum_stock_level,
      buying_price,
      selling_price,
      branch_id,
    } = req.body;

    const qty = Number(quantity);
    const minLevel =
      minimum_stock_level === undefined || minimum_stock_level === ''
        ? 0
        : Number(minimum_stock_level);
    const buyingPrice = parsePrice(buying_price, 'Buying price');
    const sellingPrice = parsePrice(selling_price, 'Selling price');

    const product = await withTransaction(async (tx) => {
      const inserted = await tx(
        `INSERT INTO products
          (product_name, product_code, category_id, description, colour, size, quantity, minimum_stock_level, buying_price, selling_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [
          product_name.trim(),
          normalizeCode(product_code),
          category_id || null,
          description || null,
          colour || null,
          size || null,
          qty,
          minLevel,
          buyingPrice,
          sellingPrice,
        ]
      );
      const newId = inserted.rows[0].id;

      const branchId = branch_id ? Number(branch_id) : await defaultBranchId(tx);
      if (branchId) {
        await ensureProductBranchRows(tx, newId, { [branchId]: qty });
      }
      if (qty > 0) {
        await tx(
          `INSERT INTO stock_movements (product_id, branch_id, movement_type, quantity, remarks, created_by)
           VALUES (?, ?, 'IN', ?, ?, ?)`,
          [newId, branchId, qty, 'Initial stock on product create', req.user?.id || null]
        );
      }

      const full = await tx(`${PRODUCT_SELECT} WHERE p.id = ?`, [newId]);
      return full.rows[0];
    });

    res.status(201).json(presentProduct(product, req.user));
  } catch (err) {
    next(err);
  }
}

async function updateProduct(req, res, next) {
  try {
    const existing = await query('SELECT id FROM products WHERE id = ?', [req.params.id]);
    if (!existing.rows.length) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const {
      product_name,
      product_code,
      category_id,
      description,
      colour,
      size,
      minimum_stock_level,
      buying_price,
      selling_price,
    } = req.body;

    const buyingPrice = parsePrice(buying_price, 'Buying price');
    const sellingPrice = parsePrice(selling_price, 'Selling price');

    await query(
      `UPDATE products SET
        product_name = ?,
        product_code = ?,
        category_id = ?,
        description = ?,
        colour = ?,
        size = ?,
        minimum_stock_level = ?,
        buying_price = ?,
        selling_price = ?
       WHERE id = ?`,
      [
        product_name.trim(),
        normalizeCode(product_code),
        category_id || null,
        description || null,
        colour || null,
        size || null,
        minimum_stock_level === undefined || minimum_stock_level === ''
          ? 0
          : Number(minimum_stock_level),
        buyingPrice,
        sellingPrice,
        req.params.id,
      ]
    );

    const { rows } = await query(`${PRODUCT_SELECT} WHERE p.id = ?`, [req.params.id]);
    return res.json(presentProduct(rows[0], req.user));
  } catch (err) {
    return next(err);
  }
}

async function deleteProduct(req, res, next) {
  try {
    const existing = await query('SELECT id FROM products WHERE id = ?', [req.params.id]);
    if (!existing.rows.length) {
      return res.status(404).json({ error: 'Product not found' });
    }
    await query('DELETE FROM products WHERE id = ?', [req.params.id]);
    return res.json({ message: 'Product deleted' });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).json({
        error: 'This product is linked to a sale and cannot be deleted.',
      });
    }
    return next(err);
  }
}

module.exports = {
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  deleteProduct,
};
