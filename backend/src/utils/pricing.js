const MAX_PRICE = 999999999999.99;

function numberToPriceString(value) {
  if (!Number.isFinite(value)) return String(value);
  return value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

function priceError(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/**
 * Parse a buying or selling price into a non-negative amount with 2 decimal places.
 * Accepts JSON numbers and numeric strings. Rejects blanks, negatives, and non-numeric values.
 */
function parsePrice(value, label) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    throw priceError(`${label} is required`);
  }

  const raw = typeof value === 'number' ? numberToPriceString(value) : String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw priceError(`${label} must be a non-negative number`);
  }

  const [whole, frac = ''] = raw.split('.');
  const padded = `${frac}000`;
  let cents = Number(whole) * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) cents += 1;

  if (!Number.isSafeInteger(cents) || cents < 0 || cents / 100 > MAX_PRICE) {
    throw priceError(`${label} is too large`);
  }

  return cents / 100;
}

/** Per-product prices and potential profit. Alias `p` must be the products table. */
const PRODUCT_PRICE_SELECT = `
  ROUND(COALESCE(p.buying_price, 0), 2)::float8 AS buying_price,
  ROUND(COALESCE(p.selling_price, 0), 2)::float8 AS selling_price,
  ROUND(COALESCE(p.selling_price, 0) - COALESCE(p.buying_price, 0), 2)::float8 AS unit_profit,
  ROUND(
    ROUND(COALESCE(p.selling_price, 0) - COALESCE(p.buying_price, 0), 2) * COALESCE(p.quantity, 0),
    2
  )::float8 AS total_potential_profit
`;

/**
 * Stock valuation for products currently in stock (quantity > 0).
 * Potential profit is selling value minus buying value, not realized sales profit.
 */
const STOCK_VALUATION_SQL = `
  WITH valued AS (
    SELECT
      CASE WHEN COALESCE(quantity, 0) > 0
        THEN ROUND(COALESCE(buying_price, 0) * quantity, 2)
        ELSE 0
      END AS buying_value,
      CASE WHEN COALESCE(quantity, 0) > 0
        THEN ROUND(COALESCE(selling_price, 0) * quantity, 2)
        ELSE 0
      END AS selling_value
    FROM products
  )
  SELECT
    ROUND(COALESCE(SUM(buying_value), 0), 2)::float8 AS total_buying_value,
    ROUND(COALESCE(SUM(selling_value), 0), 2)::float8 AS total_selling_value,
    ROUND(
      COALESCE(SUM(selling_value), 0) - COALESCE(SUM(buying_value), 0),
      2
    )::float8 AS total_potential_profit
  FROM valued
`;

function asMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

module.exports = {
  parsePrice,
  PRODUCT_PRICE_SELECT,
  STOCK_VALUATION_SQL,
  asMoney,
};
