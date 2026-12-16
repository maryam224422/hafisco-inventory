const MAX_PRICE = 999999999999.99;
const SMALL = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const SCALES = [
  { value: 1_000_000_000_000, name: 'Trillion' },
  { value: 1_000_000_000, name: 'Billion' },
  { value: 1_000_000, name: 'Million' },
  { value: 1_000, name: 'Thousand' },
];

export function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function toKobo(value) {
  return Math.round(roundMoney(value) * 100);
}

export function fromKobo(kobo) {
  return Math.round(kobo) / 100;
}

function numberToPriceString(value) {
  if (!Number.isFinite(value)) return String(value);
  return value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

export function parsePrice(value, label) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    fail(400, `${label} is required`);
  }
  const raw = typeof value === 'number' ? numberToPriceString(value) : String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) fail(400, `${label} must be a non-negative number`);
  const [whole, frac = ''] = raw.split('.');
  const padded = `${frac}000`;
  let cents = Number(whole) * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) cents += 1;
  if (!Number.isSafeInteger(cents) || cents < 0 || cents / 100 > MAX_PRICE) {
    fail(400, `${label} is too large`);
  }
  return cents / 100;
}

export function getStockStatus(quantity, minimumStockLevel) {
  const qty = Number(quantity) || 0;
  const min = Number(minimumStockLevel) || 0;
  if (qty <= 0) return 'Out of Stock';
  if (qty <= min) return 'Low Stock';
  return 'In Stock';
}

export function withStockStatus(product) {
  if (!product) return product;
  return { ...product, stock_status: getStockStatus(product.quantity, product.minimum_stock_level) };
}

function chunkToWords(n) {
  if (n === 0) return '';
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (hundreds) parts.push(`${SMALL[hundreds]} Hundred`);
  if (rest) {
    let restWords;
    if (rest < 20) restWords = SMALL[rest];
    else {
      const ten = Math.floor(rest / 10);
      const one = rest % 10;
      restWords = one ? `${TENS[ten]}-${SMALL[one]}` : TENS[ten];
    }
    parts.push(hundreds ? `and ${restWords}` : restWords);
  }
  return parts.join(' ');
}

function integerToWords(value) {
  const n = Math.trunc(Math.abs(Number(value)));
  if (n === 0) return 'Zero';
  let remaining = n;
  const groups = [];
  for (const scale of SCALES) {
    const count = Math.floor(remaining / scale.value);
    if (count) {
      groups.push(`${chunkToWords(count)} ${scale.name}`);
      remaining %= scale.value;
    }
  }
  if (remaining) groups.push(chunkToWords(remaining));
  if (groups.length === 1) return groups[0];
  const last = groups[groups.length - 1];
  const head = groups.slice(0, -1).join(', ');
  if (remaining > 0 && remaining < 100) return `${head} and ${last}`;
  return `${head}, ${last}`;
}

export function nairaToWords(amount) {
  const koboTotal = Math.round(Number(amount) * 100);
  const naira = Math.trunc(koboTotal / 100);
  const kobo = koboTotal % 100;
  const nairaWords = integerToWords(naira);
  const koboWords = kobo === 0 ? 'Only' : integerToWords(kobo);
  let sentence;
  if (naira === 0 && kobo === 0) sentence = 'Zero Naira Only.';
  else if (naira === 0) sentence = `${koboWords} Kobo Only.`;
  else if (kobo === 0) sentence = `${nairaWords} Naira Only.`;
  else sentence = `${nairaWords} Naira and ${koboWords} Kobo.`;
  return { naira, kobo, nairaWords, koboWords, sentence };
}

function optionalText(value, max, label) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) fail(400, `${label} must be at most ${max} characters`);
  return text;
}

function money(value, label) {
  return Math.round(parsePrice(value, label) * 100);
}

const TENDER = ['cash', 'transfer', 'pos'];

function asLine(raw, index) {
  if (!raw || typeof raw !== 'object') fail(400, `Payment ${index + 1} is invalid`);
  const method = String(raw.method || raw.payment_method || '').toLowerCase();
  if (!TENDER.includes(method)) fail(400, 'Payment method must be cash, transfer, or POS');
  return { method, raw, index };
}

function finish(mode, grandKobo, rows) {
  const amountPaidKobo = rows.reduce((sum, row) => sum + row.amountKobo, 0);
  if (amountPaidKobo < 0) fail(400, 'Payment amount cannot be negative');
  if (amountPaidKobo > grandKobo) fail(400, 'Payment cannot be higher than the invoice total');
  const outstanding = grandKobo - amountPaidKobo;
  let status = 'partial';
  if (outstanding <= 0) status = 'paid';
  else if (amountPaidKobo <= 0) status = 'unpaid';
  return {
    mode,
    rows: rows.map((row) => ({
      method: row.method,
      amount: fromKobo(row.amountKobo),
      tendered: fromKobo(row.tenderedKobo),
      change: fromKobo(row.changeKobo),
      reference: row.reference,
    })),
    amountPaid: fromKobo(amountPaidKobo),
    outstanding: fromKobo(Math.max(outstanding, 0)),
    status,
  };
}

export function normalizeCheckoutPayments({ mode, payments, grandTotal }) {
  const paymentMode = String(mode || '').toLowerCase();
  if (!['cash', 'transfer', 'pos', 'credit', 'split'].includes(paymentMode)) {
    fail(400, 'Select a payment method');
  }
  const grandKobo = toKobo(grandTotal);
  const lines = Array.isArray(payments) ? payments : [];

  if (paymentMode === 'cash') {
    if (lines.length !== 1) fail(400, 'Enter the cash amount received');
    const line = asLine(lines[0], 0);
    if (line.method !== 'cash') fail(400, 'Cash sales must be recorded as cash');
    const tendered = money(line.raw.tendered ?? line.raw.amount, 'Amount received');
    if (tendered <= 0) fail(400, 'Enter the amount received');
    const applied = Math.min(tendered, grandKobo);
    return finish(paymentMode, grandKobo, [{
      method: 'cash', amountKobo: applied, tenderedKobo: tendered, changeKobo: tendered - applied,
      reference: optionalText(line.raw.reference, 120, 'Reference'),
    }]);
  }

  if (paymentMode === 'transfer' || paymentMode === 'pos') {
    if (lines.length !== 1) fail(400, `Enter the ${paymentMode === 'pos' ? 'POS' : 'transfer'} amount`);
    const line = asLine(lines[0], 0);
    if (line.method !== paymentMode) {
      fail(400, paymentMode === 'pos' ? 'Choose POS for this payment' : 'Choose bank transfer for this payment');
    }
    const amount = money(line.raw.amount, paymentMode === 'pos' ? 'POS amount' : 'Transfer amount');
    if (amount <= 0) fail(400, paymentMode === 'pos' ? 'Enter the amount paid by POS' : 'Enter the amount transferred');
    if (amount > grandKobo) fail(400, 'Payment cannot be higher than the invoice total');
    return finish(paymentMode, grandKobo, [{
      method: paymentMode, amountKobo: amount, tenderedKobo: amount, changeKobo: 0,
      reference: optionalText(line.raw.reference, 120, 'Reference'),
    }]);
  }

  if (paymentMode === 'credit') {
    if (lines.length > 1) fail(400, 'Record the initial payment as one amount, or use split payment');
    const rawAmount = lines[0]?.amount;
    if (!lines.length || rawAmount === undefined || rawAmount === null || rawAmount === '' || Number(rawAmount) === 0) {
      return finish(paymentMode, grandKobo, []);
    }
    const line = asLine({ ...lines[0], method: lines[0].method || lines[0].payment_method || 'cash' }, 0);
    const amount = money(line.raw.amount, 'Amount paid');
    if (amount > grandKobo) fail(400, 'Amount paid cannot be higher than the invoice total');
    let tendered = amount;
    let change = 0;
    if (line.method === 'cash' && line.raw.tendered !== undefined && line.raw.tendered !== null && line.raw.tendered !== '') {
      tendered = money(line.raw.tendered, 'Amount received');
      if (tendered < amount) fail(400, 'Amount received cannot be less than the amount applied');
      change = tendered - amount;
    }
    return finish(paymentMode, grandKobo, [{
      method: line.method, amountKobo: amount, tenderedKobo: tendered, changeKobo: change,
      reference: optionalText(line.raw.reference, 120, 'Reference'),
    }]);
  }

  if (lines.length < 2) fail(400, 'Split payment needs at least two payment lines');
  const rows = lines.map((raw, index) => {
    const line = asLine(raw, index);
    const amount = money(line.raw.amount, `Payment ${index + 1} amount`);
    if (amount <= 0) fail(400, 'Split payment amounts must be greater than zero');
    let tendered = amount;
    let change = 0;
    if (line.method === 'cash' && line.raw.tendered !== undefined && line.raw.tendered !== null && line.raw.tendered !== '') {
      tendered = money(line.raw.tendered, 'Amount received');
      if (tendered < amount) fail(400, 'Amount received cannot be less than the cash amount applied');
      change = tendered - amount;
    }
    return {
      method: line.method, amountKobo: amount, tenderedKobo: tendered, changeKobo: change,
      reference: optionalText(line.raw.reference, 120, 'Reference'),
    };
  });
  const applied = rows.reduce((sum, row) => sum + row.amountKobo, 0);
  if (applied > grandKobo) fail(400, 'Split payments cannot exceed the invoice total');
  return finish(paymentMode, grandKobo, rows);
}

export function lineMoney(sellingPrice, buyingPrice, quantity) {
  const sell = toKobo(sellingPrice);
  const buy = toKobo(buyingPrice);
  const qty = Number(quantity);
  return {
    lineAmount: fromKobo(sell * qty),
    profit: fromKobo((sell - buy) * qty),
    sellingPrice: fromKobo(sell),
    buyingPrice: fromKobo(buy),
    lineKobo: sell * qty,
    profitKobo: (sell - buy) * qty,
  };
}

export function valueReturn(lines, subtotal, discount) {
  const subtotalKobo = toKobo(subtotal);
  const discountKobo = toKobo(discount);
  const grossKobo = lines.reduce((sum, line) => sum + toKobo(line.sellingPrice) * line.quantity, 0);
  if (subtotalKobo <= 0) fail(400, 'This invoice has no value to return');
  if (grossKobo <= 0) fail(400, 'Select a quantity to return');
  if (grossKobo > subtotalKobo) fail(400, 'Return quantity exceeds what was sold');
  let shareKobo = Math.round((discountKobo * grossKobo) / subtotalKobo);
  if (shareKobo > grossKobo) shareKobo = grossKobo;
  const goodsKobo = grossKobo - shareKobo;
  let profitKobo = 0;
  const detailed = lines.map((line, index) => {
    const sell = toKobo(line.sellingPrice);
    const buy = toKobo(line.buyingPrice);
    const lineKobo = sell * line.quantity;
    const isLast = index === lines.length - 1;
    const allocated = isLast
      ? shareKobo - lines.slice(0, -1).reduce((sum, prev) => {
        const prevLine = toKobo(prev.sellingPrice) * prev.quantity;
        return sum + Math.floor((shareKobo * prevLine) / grossKobo);
      }, 0)
      : Math.floor((shareKobo * lineKobo) / grossKobo);
    const restock = line.restock !== false;
    const lineProfit = restock ? (sell - buy) * line.quantity - allocated : lineKobo - allocated;
    profitKobo += lineProfit;
    return {
      ...line,
      restock,
      lineAmount: fromKobo(lineKobo),
      profitReversed: fromKobo(lineProfit),
    };
  });
  return { lines: detailed, goodsValue: fromKobo(goodsKobo), profitReversed: fromKobo(profitKobo) };
}

export function recomputeBalance({ grandTotal, amountPaid, goodsReturned, refunded }) {
  const netDue = toKobo(grandTotal) - toKobo(goodsReturned);
  const netPaid = toKobo(amountPaid) - toKobo(refunded);
  let outstanding = netDue - netPaid;
  if (outstanding < 0) outstanding = 0;
  let status = 'unpaid';
  if (netPaid >= netDue && netDue >= 0) status = 'paid';
  else if (netPaid > 0) status = 'partial';
  return { outstanding: fromKobo(outstanding), status };
}

export function lagosDay(value, offsetDays = 0) {
  const date = value ? new Date(value) : new Date();
  const shifted = new Date(date.getTime() + 60 * 60 * 1000);
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays);
  return shifted.toISOString().slice(0, 10);
}

export function lagosStamp(value) {
  const date = new Date(new Date(value).getTime() + 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())}`;
}

export function startOfWeek(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - diff);
  return date.toISOString().slice(0, 10);
}

export function clean(obj) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}
