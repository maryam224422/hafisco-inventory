const { parsePrice } = require('./pricing');

const PAYMENT_MODES = ['cash', 'transfer', 'pos', 'credit', 'split'];
const TENDER_METHODS = ['cash', 'transfer', 'pos'];

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  throw err;
}

function toKobo(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromKobo(kobo) {
  return Math.round(kobo) / 100;
}

function money(value, label) {
  return toKobo(parsePrice(value, label));
}

function optionalText(value, max, label) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) fail(`${label} must be at most ${max} characters`);
  return text;
}

function statusFromKobo(grandKobo, paidKobo) {
  const outstanding = grandKobo - paidKobo;
  if (outstanding <= 0) return { outstandingKobo: 0, status: 'paid' };
  if (paidKobo <= 0) return { outstandingKobo: outstanding, status: 'unpaid' };
  return { outstandingKobo: outstanding, status: 'partial' };
}

function asLine(raw, index) {
  if (!raw || typeof raw !== 'object') fail(`Payment ${index + 1} is invalid`);
  const method = String(raw.method || raw.payment_method || '').toLowerCase();
  if (!TENDER_METHODS.includes(method)) {
    fail('Payment method must be cash, transfer, or POS');
  }
  return { method, raw, index };
}

/**
 * Turn a checkout payment into rows that sum to the invoice.
 * Amounts are the portion applied to the invoice. Cash change is stored separately.
 */
function normalizeCheckoutPayments({ mode, payments, grandTotal }) {
  const paymentMode = String(mode || '').toLowerCase();
  if (!PAYMENT_MODES.includes(paymentMode)) fail('Select a payment method');

  const grandKobo = toKobo(grandTotal);
  if (grandKobo < 0) fail('Invoice total cannot be negative');
  const lines = Array.isArray(payments) ? payments : [];

  if (paymentMode === 'cash') {
    if (lines.length !== 1) fail('Enter the cash amount received');
    const line = asLine(lines[0], 0);
    if (line.method !== 'cash') fail('Cash sales must be recorded as cash');
    const tendered = money(line.raw.tendered ?? line.raw.amount, 'Amount received');
    if (tendered <= 0) fail('Enter the amount received');
    const applied = Math.min(tendered, grandKobo);
    return finish(paymentMode, grandKobo, [
      {
        method: 'cash',
        amountKobo: applied,
        tenderedKobo: tendered,
        changeKobo: tendered - applied,
        reference: optionalText(line.raw.reference, 120, 'Reference'),
      },
    ]);
  }

  if (paymentMode === 'transfer' || paymentMode === 'pos') {
    if (lines.length !== 1) fail(`Enter the ${paymentMode === 'pos' ? 'POS' : 'transfer'} amount`);
    const line = asLine(lines[0], 0);
    if (line.method !== paymentMode) {
      fail(paymentMode === 'pos' ? 'Choose POS for this payment' : 'Choose bank transfer for this payment');
    }
    const amount = money(line.raw.amount, paymentMode === 'pos' ? 'POS amount' : 'Transfer amount');
    if (amount <= 0) {
      fail(paymentMode === 'pos' ? 'Enter the amount paid by POS' : 'Enter the amount transferred');
    }
    if (amount > grandKobo) fail('Payment cannot be higher than the invoice total');
    return finish(paymentMode, grandKobo, [
      {
        method: paymentMode,
        amountKobo: amount,
        tenderedKobo: amount,
        changeKobo: 0,
        reference: optionalText(line.raw.reference, 120, 'Reference'),
      },
    ]);
  }

  if (paymentMode === 'credit') {
    if (lines.length > 1) fail('Record the initial payment as one amount, or use split payment');
    const rawAmount = lines[0]?.amount;
    if (
      !lines.length
      || rawAmount === undefined
      || rawAmount === null
      || rawAmount === ''
      || Number(rawAmount) === 0
    ) {
      return finish(paymentMode, grandKobo, []);
    }
    const line = asLine({ ...lines[0], method: lines[0].method || lines[0].payment_method || 'cash' }, 0);
    const amount = money(line.raw.amount, 'Amount paid');
    if (amount < 0) fail('Payment amount cannot be negative');
    if (amount === 0) return finish(paymentMode, grandKobo, []);
    if (amount > grandKobo) fail('Amount paid cannot be higher than the invoice total');
    let tendered = amount;
    let change = 0;
    if (line.method === 'cash' && line.raw.tendered !== undefined && line.raw.tendered !== null && line.raw.tendered !== '') {
      tendered = money(line.raw.tendered, 'Amount received');
      if (tendered < amount) fail('Amount received cannot be less than the amount applied');
      change = tendered - amount;
    }
    return finish(paymentMode, grandKobo, [
      {
        method: line.method,
        amountKobo: amount,
        tenderedKobo: tendered,
        changeKobo: change,
        reference: optionalText(line.raw.reference, 120, 'Reference'),
      },
    ]);
  }

  if (lines.length < 2) fail('Split payment needs at least two payment lines');
  const rows = lines.map((raw, index) => {
    const line = asLine(raw, index);
    const amount = money(line.raw.amount, `Payment ${index + 1} amount`);
    if (amount <= 0) fail('Split payment amounts must be greater than zero');
    let tendered = amount;
    let change = 0;
    if (line.method === 'cash' && line.raw.tendered !== undefined && line.raw.tendered !== null && line.raw.tendered !== '') {
      tendered = money(line.raw.tendered, 'Amount received');
      if (tendered < amount) fail('Amount received cannot be less than the cash amount applied');
      change = tendered - amount;
    }
    return {
      method: line.method,
      amountKobo: amount,
      tenderedKobo: tendered,
      changeKobo: change,
      reference: optionalText(line.raw.reference, 120, 'Reference'),
    };
  });
  const applied = rows.reduce((sum, row) => sum + row.amountKobo, 0);
  if (applied > grandKobo) fail('Split payments cannot exceed the invoice total');
  return finish(paymentMode, grandKobo, rows);
}

function finish(mode, grandKobo, rows) {
  const amountPaidKobo = rows.reduce((sum, row) => sum + row.amountKobo, 0);
  if (amountPaidKobo < 0) fail('Payment amount cannot be negative');
  if (amountPaidKobo > grandKobo) fail('Payment cannot be higher than the invoice total');
  const { outstandingKobo, status } = statusFromKobo(grandKobo, amountPaidKobo);
  if (status === 'paid' && outstandingKobo !== 0) fail('A fully paid sale cannot have a balance');
  if (status === 'unpaid' && amountPaidKobo !== 0) fail('An unpaid sale cannot include a payment');
  return {
    mode,
    rows: rows.map((row) => ({
      ...row,
      amount: fromKobo(row.amountKobo),
      tendered: fromKobo(row.tenderedKobo),
      change: fromKobo(row.changeKobo),
    })),
    amountPaid: fromKobo(amountPaidKobo),
    outstanding: fromKobo(outstandingKobo),
    status,
    change: fromKobo(rows.reduce((sum, row) => sum + row.changeKobo, 0)),
  };
}

function lineMoney(sellingPrice, buyingPrice, quantity) {
  const sell = toKobo(sellingPrice);
  const buy = toKobo(buyingPrice);
  const qty = Number(quantity);
  const lineKobo = sell * qty;
  const profitKobo = (sell - buy) * qty;
  return {
    sell,
    buy,
    lineKobo,
    profitKobo,
    lineAmount: fromKobo(lineKobo),
    profit: fromKobo(profitKobo),
    sellingPrice: fromKobo(sell),
    buyingPrice: fromKobo(buy),
  };
}

function grossProfitKobo(lineProfitKobo, discountKobo) {
  return lineProfitKobo - discountKobo;
}

/**
 * Value of a return after the sale's discount, and the profit to reverse.
 * Damaged goods (restock false) keep their cost, so profit falls by the selling value.
 */
function valueReturn(lines, subtotal, discount) {
  const subtotalKobo = toKobo(subtotal);
  const discountKobo = toKobo(discount);
  const grossKobo = lines.reduce((sum, line) => sum + toKobo(line.sellingPrice) * line.quantity, 0);
  if (subtotalKobo <= 0) fail('This invoice has no value to return');
  if (grossKobo <= 0) fail('Select a quantity to return');
  if (grossKobo > subtotalKobo) fail('Return quantity exceeds what was sold');

  let shareKobo = Math.round((discountKobo * grossKobo) / subtotalKobo);
  if (shareKobo > grossKobo) shareKobo = grossKobo;
  const goodsKobo = grossKobo - shareKobo;

  let profitKobo = 0;
  let cogsKobo = 0;
  const detailed = lines.map((line, index) => {
    const sell = toKobo(line.sellingPrice);
    const buy = toKobo(line.buyingPrice);
    const lineKobo = sell * line.quantity;
    const isLast = index === lines.length - 1;
    const allocated = isLast
      ? shareKobo - lines.slice(0, -1).reduce((sum, prev, prevIndex) => {
          const prevLine = toKobo(prev.sellingPrice) * prev.quantity;
          return sum + Math.floor((shareKobo * prevLine) / grossKobo);
        }, 0)
      : Math.floor((shareKobo * lineKobo) / grossKobo);
    const restock = line.restock !== false;
    const lineProfit = restock ? (sell - buy) * line.quantity - allocated : lineKobo - allocated;
    const lineCogs = restock ? buy * line.quantity : 0;
    profitKobo += lineProfit;
    cogsKobo += lineCogs;
    return {
      ...line,
      restock,
      lineAmount: fromKobo(lineKobo),
      profitReversed: fromKobo(lineProfit),
      allocatedDiscount: fromKobo(allocated),
    };
  });

  return {
    lines: detailed,
    goodsValue: fromKobo(goodsKobo),
    profitReversed: fromKobo(profitKobo),
    cogsReversed: fromKobo(cogsKobo),
  };
}

function recomputeBalance({ grandTotal, amountPaid, goodsReturned, refunded }) {
  const netDue = toKobo(grandTotal) - toKobo(goodsReturned);
  const netPaid = toKobo(amountPaid) - toKobo(refunded);
  let outstanding = netDue - netPaid;
  if (outstanding < 0) outstanding = 0;
  let status = 'unpaid';
  if (netPaid >= netDue) status = 'paid';
  else if (netPaid > 0) status = 'partial';
  return {
    outstanding: fromKobo(outstanding),
    status,
    netDue: fromKobo(Math.max(netDue, 0)),
    netPaid: fromKobo(netPaid),
  };
}

module.exports = {
  PAYMENT_MODES,
  toKobo,
  fromKobo,
  normalizeCheckoutPayments,
  lineMoney,
  grossProfitKobo,
  valueReturn,
  recomputeBalance,
  statusFromKobo,
};
