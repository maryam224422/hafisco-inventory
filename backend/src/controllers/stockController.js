const { query, withTransaction } = require('../config/db');
const { withStockStatus } = require('../utils/stockStatus');
const { defaultBranchId, ensureProductBranchRows, recalcProductQuantity } = require('../utils/stockBalance');

async function listMovements(req, res, next) {
  try {
    const { product_id, movement_type, limit } = req.query;
    const clauses = [];
    const params = [];

    if (product_id) {
      clauses.push('sm.product_id = ?');
      params.push(Number(product_id));
    }
    if (movement_type) {
      clauses.push('sm.movement_type = ?');
      params.push(String(movement_type).toUpperCase());
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rowLimit = Math.min(Number(limit) || 200, 1000);
    params.push(rowLimit);

    const { rows } = await query(
      `SELECT
         sm.id, sm.product_id, sm.movement_type, sm.quantity, sm.colour, sm.remarks, sm.created_at,
         sm.branch_id, sm.reference_number, sm.sale_id,
         b.shop_label,
         p.product_name, p.product_code
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       LEFT JOIN branches b ON b.id = sm.branch_id
       ${where}
       ORDER BY sm.created_at DESC, sm.id DESC
       LIMIT ?`,
      params
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

async function createMovement(req, res, next) {
  try {
    const { product_id, movement_type, quantity, remarks, colour } = req.body;
    const type = String(movement_type).toUpperCase();
    const qty = Number(quantity);
    const movementColour = String(colour || '').trim();
    const requestedBranch = req.body.branch_id ? Number(req.body.branch_id) : null;

    const movement = await withTransaction(async (tx) => {
      const products = await tx(
        'SELECT id, quantity FROM products WHERE id = ? FOR UPDATE',
        [product_id]
      );
      if (!products.rows.length) {
        const err = new Error('Product not found');
        err.status = 404;
        throw err;
      }

      const branchId = requestedBranch || (await defaultBranchId(tx));
      if (!branchId) {
        const err = new Error('No shop is available for this stock movement');
        err.status = 400;
        throw err;
      }
      const branch = await tx('SELECT id, shop_label, is_active FROM branches WHERE id = ?', [branchId]);
      if (!branch.rows.length || !branch.rows[0].is_active) {
        const err = new Error('Select an active shop');
        err.status = 400;
        throw err;
      }

      await ensureProductBranchRows(tx, product_id);
      const stock = await tx(
        'SELECT quantity FROM branch_stock WHERE product_id = ? AND branch_id = ? FOR UPDATE',
        [product_id, branchId]
      );
      const current = Number(stock.rows[0]?.quantity || 0);
      let nextQty = current;

      if (type === 'IN') {
        nextQty = current + qty;
      } else if (type === 'OUT') {
        if (qty > current) {
          const err = new Error(
            `Insufficient stock at ${branch.rows[0].shop_label}. Available: ${current}.`
          );
          err.status = 400;
          err.payload = { current_quantity: current, requested: qty };
          throw err;
        }
        nextQty = current - qty;
      } else if (type === 'ADJUSTMENT') {
        nextQty = qty;
      } else {
        const err = new Error('Invalid movement type');
        err.status = 400;
        throw err;
      }

      let movementQty = qty;
      let movementRemarks = remarks || null;

      if (type === 'ADJUSTMENT') {
        const delta = Math.abs(nextQty - current);
        movementQty = delta > 0 ? delta : 1;
        movementRemarks = [movementRemarks, `Adjusted ${branch.rows[0].shop_label} from ${current} to ${nextQty}`]
          .filter(Boolean)
          .join(' — ');
      }

      await tx(
        `UPDATE branch_stock
         SET quantity = ?, updated_at = CURRENT_TIMESTAMP
         WHERE product_id = ? AND branch_id = ?`,
        [nextQty, product_id, branchId]
      );
      await recalcProductQuantity(tx, product_id);

      const inserted = await tx(
        `INSERT INTO stock_movements
           (product_id, branch_id, movement_type, quantity, colour, remarks, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [product_id, branchId, type, movementQty, movementColour, movementRemarks, req.user?.id || null]
      );

      const full = await tx(
        `SELECT
           sm.id, sm.product_id, sm.movement_type, sm.quantity, sm.colour, sm.remarks, sm.created_at,
           sm.branch_id, b.shop_label,
           p.product_name, p.product_code, p.quantity AS product_quantity, p.minimum_stock_level
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         LEFT JOIN branches b ON b.id = sm.branch_id
         WHERE sm.id = ?`,
        [inserted.rows[0].id]
      );
      return full.rows[0];
    });

    return res.status(201).json({
      ...movement,
      product: withStockStatus({
        id: movement.product_id,
        product_name: movement.product_name,
        product_code: movement.product_code,
        quantity: movement.product_quantity,
        minimum_stock_level: movement.minimum_stock_level,
      }),
    });
  } catch (err) {
    if (err.status === 400 && err.payload) {
      return res.status(400).json({ error: err.message, ...err.payload });
    }
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

module.exports = { listMovements, createMovement };
