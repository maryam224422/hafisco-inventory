const naira = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatNaira(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return naira.format(n);
}

export function profitClass(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 'profit-zero';
  return n > 0 ? 'profit-pos' : 'profit-neg';
}

/** Draft preview while typing. Saved figures come from the API. */
export function previewProfit(buyingPrice, sellingPrice, quantity) {
  if (buyingPrice === '' || sellingPrice === '' || quantity === '' || quantity === null || quantity === undefined) {
    return null;
  }
  const buying = Number(buyingPrice);
  const selling = Number(sellingPrice);
  const qty = Number(quantity);
  if (![buying, selling, qty].every(Number.isFinite)) return null;
  if (buying < 0 || selling < 0 || qty < 0) return null;
  const unit = Math.round((selling - buying) * 100) / 100;
  const total = Math.round(unit * qty * 100) / 100;
  return { unit, total };
}
