const assert = require('assert');
const { nairaToWords } = require('./moneyWords');
const {
  normalizeCheckoutPayments,
  lineMoney,
  grossProfitKobo,
  valueReturn,
  recomputeBalance,
  fromKobo,
} = require('./saleMath');

function eq(actual, expected, label) {
  assert.strictEqual(actual, expected, `${label}: expected ${expected} but got ${actual}`);
}

eq(
  nairaToWords(563400).sentence,
  'Five Hundred and Sixty-Three Thousand, Four Hundred Naira Only.',
  '563400'
);
eq(nairaToWords(0).sentence, 'Zero Naira Only.', 'zero');
eq(nairaToWords(1).sentence, 'One Naira Only.', 'one');
eq(nairaToWords(21).sentence, 'Twenty-One Naira Only.', '21');
eq(nairaToWords(100).sentence, 'One Hundred Naira Only.', '100');
eq(nairaToWords(101).sentence, 'One Hundred and One Naira Only.', '101');
eq(nairaToWords(1100).sentence, 'One Thousand, One Hundred Naira Only.', '1100');
eq(nairaToWords(1010).sentence, 'One Thousand and Ten Naira Only.', '1010');
eq(nairaToWords(1000000).sentence, 'One Million Naira Only.', 'million');
eq(
  nairaToWords(563400.45).sentence,
  'Five Hundred and Sixty-Three Thousand, Four Hundred Naira and Forty-Five Kobo.',
  'kobo'
);
eq(nairaToWords(0.5).sentence, 'Fifty Kobo Only.', 'kobo only');
eq(nairaToWords(10.05).koboWords, 'Five', 'five kobo');

const priced = lineMoney(50000, 40000, 3);
eq(priced.lineAmount, 150000, 'line amount');
eq(priced.profit, 30000, 'line profit');
eq(fromKobo(grossProfitKobo(priced.profitKobo, 500000)), 25000, 'profit after 5000 discount');

const cash = normalizeCheckoutPayments({
  mode: 'cash',
  grandTotal: 150000,
  payments: [{ method: 'cash', tendered: 200000 }],
});
eq(cash.status, 'paid', 'cash status');
eq(cash.amountPaid, 150000, 'cash applied');
eq(cash.outstanding, 0, 'cash balance');
eq(cash.change, 50000, 'cash change');

const partialCash = normalizeCheckoutPayments({
  mode: 'cash',
  grandTotal: 100000,
  payments: [{ method: 'cash', tendered: 40000 }],
});
eq(partialCash.status, 'partial', 'partial cash status');
eq(partialCash.outstanding, 60000, 'partial cash balance');
eq(partialCash.change, 0, 'partial cash change');

const transfer = normalizeCheckoutPayments({
  mode: 'transfer',
  grandTotal: 28000,
  payments: [{ method: 'transfer', amount: 28000, reference: 'TRF-1' }],
});
eq(transfer.status, 'paid', 'transfer status');
eq(transfer.rows[0].reference, 'TRF-1', 'transfer ref');

const pos = normalizeCheckoutPayments({
  mode: 'pos',
  grandTotal: 7500,
  payments: [{ method: 'pos', amount: 7500, reference: 'POS-9' }],
});
eq(pos.status, 'paid', 'pos status');

const credit = normalizeCheckoutPayments({
  mode: 'credit',
  grandTotal: 100000,
  payments: [{ method: 'cash', amount: 40000, tendered: 40000 }],
});
eq(credit.status, 'partial', 'credit status');
eq(credit.outstanding, 60000, 'credit balance');

const unpaid = normalizeCheckoutPayments({
  mode: 'credit',
  grandTotal: 100000,
  payments: [],
});
eq(unpaid.status, 'unpaid', 'unpaid status');
eq(unpaid.amountPaid, 0, 'unpaid paid');

const split = normalizeCheckoutPayments({
  mode: 'split',
  grandTotal: 100000,
  payments: [
    { method: 'cash', amount: 30000, tendered: 30000 },
    { method: 'transfer', amount: 70000, reference: 'SPLIT-1' },
  ],
});
eq(split.status, 'paid', 'split status');
eq(split.rows.length, 2, 'split rows');

assert.throws(
  () => normalizeCheckoutPayments({
    mode: 'transfer',
    grandTotal: 1000,
    payments: [{ method: 'transfer', amount: 1500 }],
  }),
  /higher than the invoice total/,
  'overpay'
);
assert.throws(
  () => normalizeCheckoutPayments({
    mode: 'cash',
    grandTotal: 1000,
    payments: [{ method: 'cash', tendered: -5 }],
  }),
  /non-negative/,
  'negative cash'
);
assert.throws(
  () => normalizeCheckoutPayments({
    mode: 'split',
    grandTotal: 1000,
    payments: [{ method: 'cash', amount: 1000 }],
  }),
  /at least two/,
  'split needs two'
);

const returned = valueReturn(
  [{ sellingPrice: 50000, buyingPrice: 30000, quantity: 1, restock: true }],
  150000,
  0
);
eq(returned.goodsValue, 50000, 'return value');
eq(returned.profitReversed, 20000, 'return profit');

const balance = recomputeBalance({
  grandTotal: 100000,
  amountPaid: 40000,
  goodsReturned: 0,
  refunded: 0,
});
eq(balance.outstanding, 60000, 'recompute balance');
const afterPay = recomputeBalance({
  grandTotal: 100000,
  amountPaid: 60000,
  goodsReturned: 0,
  refunded: 0,
});
eq(afterPay.outstanding, 40000, 'after extra 20000');
eq(afterPay.status, 'partial', 'still partial');

console.log('money and sale math tests passed');
