const { query } = require('../config/db');
const { withStockStatus } = require('../utils/stockStatus');
const { STOCK_VALUATION_SQL, asMoney, PRODUCT_PRICE_SELECT } = require('../utils/pricing');
const { canViewCosts } = require('../middleware/auth');

async function getDashboard(req, res, next) {
  try {
    const totalsResult = await query(`
      SELECT
        COUNT(*)::int AS total_products,
        COALESCE(SUM(quantity), 0)::int AS total_stock_qty,
        COALESCE(SUM(CASE WHEN quantity > 0 AND quantity <= minimum_stock_level THEN 1 ELSE 0 END), 0)::int AS low_stock_count,
        COALESCE(SUM(CASE WHEN quantity <= 0 THEN 1 ELSE 0 END), 0)::int AS out_of_stock_count
      FROM products
    `);
    const totals = totalsResult.rows[0];
    const valuationResult = await query(STOCK_VALUATION_SQL);
    const valuation = valuationResult.rows[0] || {};

    const recentResult = await query(`
      SELECT
        p.id, p.product_name, p.product_code, p.quantity, p.minimum_stock_level,
        p.colour, p.size, p.created_at, c.category_name,
        ${PRODUCT_PRICE_SELECT}
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.created_at DESC
      LIMIT 5
    `);

    const payload = {
      total_products: Number(totals.total_products) || 0,
      total_stock_qty: Number(totals.total_stock_qty) || 0,
      low_stock_count: Number(totals.low_stock_count) || 0,
      out_of_stock_count: Number(totals.out_of_stock_count) || 0,
      can_view_costs: canViewCosts(req.user),
      recently_added: recentResult.rows.map((row) => {
        const item = withStockStatus(row);
        if (canViewCosts(req.user)) return item;
        const copy = { ...item };
        delete copy.buying_price;
        delete copy.unit_profit;
        delete copy.total_potential_profit;
        return copy;
      }),
    };
    if (canViewCosts(req.user)) {
      payload.total_buying_value = asMoney(valuation.total_buying_value);
      payload.total_selling_value = asMoney(valuation.total_selling_value);
      payload.total_potential_profit = asMoney(valuation.total_potential_profit);
    }
    res.json(payload);
  } catch (err) {
    next(err);
  }
}

module.exports = { getDashboard };
