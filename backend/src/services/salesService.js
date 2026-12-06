const { query, withTransaction } = require('../config/db');
const { parsePrice } = require('../utils/pricing');
const { nairaToWords } = require('../utils/moneyWords');
const { canViewCosts } = require('../middleware/auth');
const { recalcProductQuantity } = require('../utils/stockBalance');
const {
  toKobo,
  fromKobo,
  normalizeCheckoutPayments,
  lineMoney,
  grossProfitKobo,
  valueReturn,
  recomputeBalance,
} = require('../utils/saleMath');

function fail(status, message, extra) {
  const err = new Error(message);
  err.status = status;
  if (extra) err.payload = extra;
  throw err;
}

function roundMoney(value) {
  return fromKobo(toKobo(value));
}

async function refreshSaleBalance(db, saleId) {
  const sale = await db('SELECT grand_total FROM sales WHERE id = ?', [saleId]);
  const paid = await db(
    'SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE sale_id = ?',
    [saleId]
  );
  const returned = await db(
    `SELECT COALESCE(SUM(goods_value), 0) AS goods,
            COALESCE(SUM(refund_amount), 0) AS refunded
     FROM sales_returns WHERE sale_id = ?`,
    [saleId]
  );
  const next = recomputeBalance({
    grandTotal: sale.rows[0].grand_total,
    amountPaid: paid.rows[0].paid,
    goodsReturned: returned.rows[0].goods,
    refunded: returned.rows[0].refunded,
  });
  await db(
    `UPDATE sales
     SET amount_paid = ?, outstanding_balance = ?, payment_status = ?
     WHERE id = ?`,
    [roundMoney(paid.rows[0].paid), next.outstanding, next.status, saleId]
  );
  return next;
}

function redactSale(sale, user) {
  if (!sale || canViewCosts(user)) return sale;
  const copy = { ...sale, gross_profit: undefined, can_view_costs: false };
  copy.items = (sale.items || []).map((item) => {
    const next = { ...item };
    delete next.buying_price_snapshot;
    delete next.profit;
    return next;
  });
  copy.returns = (sale.returns || []).map((entry) => {
    const next = { ...entry };
    delete next.profit_reversed;
    next.items = (entry.items || []).map((item) => {
      const line = { ...item };
      delete line.buying_price_snapshot;
      delete line.profit_reversed;
      return line;
    });
    return next;
  });
  return copy;
}

async function loadSale(db, id, user) {
  const sales = await db(
    `SELECT s.*, u.full_name AS cashier_name, u.username AS cashier_username,
            rb.full_name AS reversed_by_name
     FROM sales s
     JOIN users u ON u.id = s.created_by
     LEFT JOIN users rb ON rb.id = s.reversed_by
     WHERE s.id = ?`,
    [id]
  );
  if (!sales.rows.length) return null;
  const sale = sales.rows[0];

  const items = await db(
    `SELECT si.*,
            COALESCE(ret.returned_qty, 0)::int AS returned_quantity
     FROM sale_items si
     LEFT JOIN (
       SELECT sale_item_id, SUM(quantity) AS returned_qty
       FROM sales_return_items
       GROUP BY sale_item_id
     ) ret ON ret.sale_item_id = si.id
     WHERE si.sale_id = ?
     ORDER BY si.id`,
    [id]
  );
  const payments = await db(
    `SELECT p.*, u.full_name AS received_by_name
     FROM payments p
     LEFT JOIN users u ON u.id = p.received_by
     WHERE p.sale_id = ?
     ORDER BY p.payment_date ASC, p.id ASC`,
    [id]
  );
  const returns = await db(
    `SELECT r.*, u.full_name AS processed_by_name
     FROM sales_returns r
     JOIN users u ON u.id = r.processed_by
     WHERE r.sale_id = ?
     ORDER BY r.id ASC`,
    [id]
  );
  const returnItems = returns.rows.length
    ? await db(
        `SELECT * FROM sales_return_items
         WHERE return_id IN (${returns.rows.map(() => '?').join(', ')})
         ORDER BY id`,
        returns.rows.map((row) => row.id)
      )
    : { rows: [] };
  const audit = await db(
    `SELECT a.*, u.full_name AS created_by_name
     FROM sale_audit a
     LEFT JOIN users u ON u.id = a.created_by
     WHERE a.sale_id = ?
     ORDER BY a.id ASC`,
    [id]
  );

  const itemsByReturn = new Map();
  for (const row of returnItems.rows) {
    if (!itemsByReturn.has(row.return_id)) itemsByReturn.set(row.return_id, []);
    itemsByReturn.get(row.return_id).push(row);
  }

  const refunded = returns.rows.reduce((sum, row) => sum + Number(row.refund_amount || 0), 0);
  const words = nairaToWords(sale.grand_total);
  const totals = {
    cash: 0,
    transfer: 0,
    pos: 0,
    change: 0,
  };
  for (const payment of payments.rows) {
    totals[payment.payment_method] += Number(payment.amount);
    totals.change += Number(payment.change_amount || 0);
  }

  const payload = {
    ...sale,
    subtotal: roundMoney(sale.subtotal),
    discount: roundMoney(sale.discount),
    grand_total: roundMoney(sale.grand_total),
    amount_paid: roundMoney(sale.amount_paid),
    outstanding_balance: roundMoney(sale.outstanding_balance),
    gross_profit: roundMoney(sale.gross_profit),
    refunded: roundMoney(refunded),
    net_paid: roundMoney(Number(sale.amount_paid) - refunded),
    amount_in_words: words.sentence,
    amount_words: words,
    payment_totals: {
      cash: roundMoney(totals.cash),
      transfer: roundMoney(totals.transfer),
      pos: roundMoney(totals.pos),
      change: roundMoney(totals.change),
    },
    items: items.rows.map((item) => ({
      ...item,
      quantity: Number(item.quantity),
      returned_quantity: Number(item.returned_quantity),
      returnable_quantity: Number(item.quantity) - Number(item.returned_quantity),
      buying_price_snapshot: roundMoney(item.buying_price_snapshot),
      selling_price_snapshot: roundMoney(item.selling_price_snapshot),
      line_amount: roundMoney(item.line_amount),
      profit: roundMoney(item.profit),
    })),
    payments: payments.rows.map((payment) => ({
      ...payment,
      amount: roundMoney(payment.amount),
      tendered: payment.tendered == null ? null : roundMoney(payment.tendered),
      change_amount: roundMoney(payment.change_amount),
    })),
    returns: returns.rows.map((entry) => ({
      ...entry,
      goods_value: roundMoney(entry.goods_value),
      profit_reversed: roundMoney(entry.profit_reversed),
      refund_amount: roundMoney(entry.refund_amount),
      items: (itemsByReturn.get(entry.id) || []).map((item) => ({
        ...item,
        quantity: Number(item.quantity),
        selling_price_snapshot: roundMoney(item.selling_price_snapshot),
        buying_price_snapshot: roundMoney(item.buying_price_snapshot),
        line_amount: roundMoney(item.line_amount),
        profit_reversed: roundMoney(item.profit_reversed),
      })),
    })),
    audit: audit.rows,
    can_view_costs: canViewCosts(user),
  };
  return redactSale(payload, user);
}

async function findExistingSale(idempotencyKey, user) {
  const existing = await query('SELECT id FROM sales WHERE idempotency_key = ?', [idempotencyKey]);
  if (!existing.rows.length) return null;
  const sale = await loadSale(query, existing.rows[0].id, user);
  return { sale, already_completed: true };
}

function normalizePhone(phone) {
  if (phone === undefined || phone === null) return null;
  const text = String(phone).trim();
  return text || null;
}

async function resolveCustomer(tx, body) {
  const name = String(body.customer_name || '').trim();
  const phone = normalizePhone(body.customer_phone);
  const address = String(body.customer_address || '').trim() || null;
  let customerId = body.customer_id ? Number(body.customer_id) : null;

  if (customerId) {
    const found = await tx(
      'SELECT id, full_name, phone, address FROM customers WHERE id = ?',
      [customerId]
    );
    if (!found.rows.length) fail(400, 'Customer not found');
    const customer = found.rows[0];
    const nextName = name || customer.full_name;
    const nextPhone = phone || customer.phone;
    const nextAddress = address || customer.address;
    await tx(
      `UPDATE customers
       SET full_name = ?, phone = ?, address = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextName, nextPhone, nextAddress, customerId]
    );
    return { customerId, name: nextName, phone: nextPhone, address: nextAddress };
  }

  if (!name && !phone) {
    return { customerId: null, name: 'Walk-in Customer', phone: null, address: null };
  }

  if (phone) {
    const digits = phone.replace(/\D/g, '');
    const existing = await tx(
      `SELECT id, full_name, phone, address
       FROM customers
       WHERE phone = ?
          OR regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') = ?
       ORDER BY id
       LIMIT 1`,
      [phone, digits]
    );
    if (existing.rows.length) {
      const customer = existing.rows[0];
      const nextName = name || customer.full_name;
      const nextAddress = address || customer.address;
      await tx(
        `UPDATE customers
         SET full_name = ?, address = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [nextName, nextAddress, customer.id]
      );
      return {
        customerId: customer.id,
        name: nextName,
        phone: customer.phone,
        address: nextAddress,
      };
    }
  }

  const inserted = await tx(
    'INSERT INTO customers (full_name, phone, address) VALUES (?, ?, ?) RETURNING id',
    [name || 'Customer', phone, address]
  );
  return {
    customerId: inserted.rows[0].id,
    name: name || 'Customer',
    phone,
    address,
  };
}

async function checkout(user, body) {
  const idempotencyKey = String(body.idempotency_key || '').trim();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(idempotencyKey)) {
    fail(400, 'Checkout could not be verified. Start the sale again.');
  }

  const duplicate = await findExistingSale(idempotencyKey, user);
  if (duplicate) return duplicate;

  const branchId = Number(body.branch_id);
  if (!Number.isInteger(branchId) || branchId < 1) fail(400, 'Select the shop for this sale');

  const merged = new Map();
  const sourceItems = Array.isArray(body.items) ? body.items : [];
  if (!sourceItems.length) fail(400, 'Add at least one product before completing the sale');
  for (const item of sourceItems) {
    const productId = Number(item.product_id);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(productId) || productId < 1) fail(400, 'One of the products is invalid');
    if (!Number.isInteger(quantity) || quantity < 1) {
      fail(400, 'Quantity must be a whole number greater than zero');
    }
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }
  if (merged.size > 200) fail(400, 'A single invoice cannot contain more than 200 products');

  let discount = 0;
  if (body.discount !== undefined && body.discount !== null && body.discount !== '') {
    discount = parsePrice(body.discount, 'Discount');
  }
  if (discount > 0 && user.role !== 'admin') {
    fail(403, 'Only an admin can apply a discount');
  }

  let result;
  try {
    result = await withTransaction(async (tx) => {
      const again = await tx('SELECT id FROM sales WHERE idempotency_key = ?', [idempotencyKey]);
      if (again.rows.length) return { existingId: again.rows[0].id };

      const branchRes = await tx(
        'SELECT id, code, shop_label, address FROM branches WHERE id = ? AND is_active = TRUE',
        [branchId]
      );
      if (!branchRes.rows.length) fail(400, 'Select an active shop');
      const branch = branchRes.rows[0];

      const ids = [...merged.keys()].sort((a, b) => a - b);
      const marks = ids.map(() => '?').join(', ');
      const products = await tx(
        `SELECT id, product_name, product_code, buying_price, selling_price
         FROM products
         WHERE id IN (${marks})
         ORDER BY id
         FOR UPDATE`,
        ids
      );
      if (products.rows.length !== ids.length) fail(400, 'One of the products is no longer available');
      const byId = new Map(products.rows.map((row) => [Number(row.id), row]));

      for (const productId of ids) {
        await tx(
          `INSERT INTO branch_stock (product_id, branch_id, quantity)
           VALUES (?, ?, 0)
           ON CONFLICT (product_id, branch_id) DO NOTHING`,
          [productId, branchId]
        );
      }
      const stockRows = await tx(
        `SELECT product_id, quantity
         FROM branch_stock
         WHERE branch_id = ? AND product_id IN (${marks})
         ORDER BY product_id
         FOR UPDATE`,
        [branchId, ...ids]
      );
      const stockById = new Map(stockRows.rows.map((row) => [Number(row.product_id), Number(row.quantity)]));

      const lines = [];
      let subtotalKobo = 0;
      let profitKobo = 0;
      for (const productId of ids) {
        const product = byId.get(productId);
        const quantity = merged.get(productId);
        const available = stockById.get(productId) || 0;
        if (quantity > available) {
          fail(400, `Insufficient stock for ${product.product_name}. Available: ${available}.`, {
            product_id: productId,
            available,
            requested: quantity,
          });
        }
        const money = lineMoney(product.selling_price, product.buying_price, quantity);
        subtotalKobo += money.lineKobo;
        profitKobo += money.profitKobo;
        lines.push({
          productId,
          name: product.product_name,
          code: product.product_code,
          quantity,
          ...money,
        });
      }

      const discountKobo = toKobo(discount);
      if (discountKobo > subtotalKobo) fail(400, 'Discount cannot be higher than the subtotal');
      const grandKobo = subtotalKobo - discountKobo;
      const settlement = normalizeCheckoutPayments({
        mode: body.payment_mode,
        payments: body.payments,
        grandTotal: fromKobo(grandKobo),
      });

      const customer = await resolveCustomer(tx, body);
      const company = await tx('SELECT * FROM company_settings WHERE id = 1');
      const allBranches = await tx(
        `SELECT code, shop_label, shop_name, address, phone
         FROM branches
         ORDER BY sort_order ASC, id ASC`
      );
      const settings = company.rows[0] || {};
      const headerSnapshot = {
        company_name: settings.company_name || 'HAFISCO CROSSLINK',
        tagline: settings.tagline || 'PHONE SPARE PARTS',
        phone_primary: settings.phone_primary || '08065012829, 08122705404',
        phone_secondary: settings.phone_secondary || '',
        selected_code: branch.code,
        branches: allBranches.rows,
      };

      const counter = await tx(
        'UPDATE invoice_counters SET last_number = last_number + 1 WHERE id = 1 RETURNING last_number'
      );
      const invoiceNumber = String(counter.rows[0].last_number).padStart(4, '0');
      const grossProfit = fromKobo(grossProfitKobo(profitKobo, discountKobo));

      const inserted = await tx(
        `INSERT INTO sales (
           invoice_number, idempotency_key, branch_id, customer_id,
           customer_name, customer_phone, customer_address, subtotal, discount, grand_total,
           amount_paid, outstanding_balance, gross_profit, payment_status, payment_mode,
           header_snapshot, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [
          invoiceNumber,
          idempotencyKey,
          branchId,
          customer.customerId,
          customer.name,
          customer.phone,
          customer.address,
          fromKobo(subtotalKobo),
          fromKobo(discountKobo),
          fromKobo(grandKobo),
          settlement.amountPaid,
          settlement.outstanding,
          grossProfit,
          settlement.status,
          settlement.mode,
          JSON.stringify(headerSnapshot),
          user.id,
        ]
      );
      const saleId = inserted.rows[0].id;

      for (const line of lines) {
        await tx(
          `INSERT INTO sale_items (
             sale_id, product_id, product_name_snapshot, product_code_snapshot, quantity,
             buying_price_snapshot, selling_price_snapshot, line_amount, profit
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            saleId,
            line.productId,
            line.name,
            line.code,
            line.quantity,
            line.buyingPrice,
            line.sellingPrice,
            line.lineAmount,
            line.profit,
          ]
        );
        const updated = await tx(
          `UPDATE branch_stock
           SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP
           WHERE product_id = ? AND branch_id = ? AND quantity >= ?`,
          [line.quantity, line.productId, branchId, line.quantity]
        );
        if (updated.rowCount !== 1) {
          fail(400, `Insufficient stock for ${line.name}`);
        }
        await recalcProductQuantity(tx, line.productId);
        await tx(
          `INSERT INTO stock_movements
             (product_id, branch_id, movement_type, quantity, remarks, reference_number, sale_id, created_by)
           VALUES (?, ?, 'OUT', ?, ?, ?, ?, ?)`,
          [
            line.productId,
            branchId,
            line.quantity,
            `Sale invoice ${invoiceNumber}`,
            invoiceNumber,
            saleId,
            user.id,
          ]
        );
      }

      for (const payment of settlement.rows) {
        await tx(
          `INSERT INTO payments
             (sale_id, payment_method, amount, tendered, change_amount, payment_reference, received_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            saleId,
            payment.method,
            payment.amount,
            payment.tendered,
            payment.change,
            payment.reference,
            user.id,
          ]
        );
      }

      await tx(
        `INSERT INTO sale_audit (sale_id, action, details, created_by)
         VALUES (?, 'created', ?, ?)`,
        [saleId, JSON.stringify({ invoice_number: invoiceNumber, total: fromKobo(grandKobo) }), user.id]
      );

      return { saleId };
    });
  } catch (err) {
    if (err.code === '23505') {
      const raced = await findExistingSale(idempotencyKey, user);
      if (raced) return raced;
    }
    throw err;
  }

  if (result.existingId) {
    const sale = await loadSale(query, result.existingId, user);
    return { sale, already_completed: true };
  }
  const sale = await loadSale(query, result.saleId, user);
  return { sale, already_completed: false };
}

async function listSales(user, filters) {
  const clauses = [];
  const params = [];
  if (filters.search) {
    clauses.push('(s.invoice_number ILIKE ? OR s.customer_name ILIKE ? OR s.customer_phone ILIKE ?)');
    const term = `%${filters.search}%`;
    params.push(term, term, term);
  }
  if (filters.branchId) {
    clauses.push('s.branch_id = ?');
    params.push(filters.branchId);
  }
  if (filters.paymentStatus) {
    clauses.push('s.payment_status = ?');
    params.push(filters.paymentStatus);
  }
  if (filters.recordStatus) {
    clauses.push('s.record_status = ?');
    params.push(filters.recordStatus);
  }
  if (filters.outstandingOnly) {
    clauses.push("s.record_status = 'active' AND s.outstanding_balance > 0");
  }
  if (filters.paymentMethod === 'credit') {
    clauses.push("s.payment_status IN ('partial', 'unpaid')");
  } else if (filters.paymentMethod) {
    clauses.push(`EXISTS (
      SELECT 1 FROM payments p
      WHERE p.sale_id = s.id AND p.payment_method = ?
    )`);
    params.push(filters.paymentMethod);
  }
  if (filters.from) {
    clauses.push("(s.sale_date AT TIME ZONE 'Africa/Lagos')::date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push("(s.sale_date AT TIME ZONE 'Africa/Lagos')::date <= ?");
    params.push(filters.to);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Number(filters.limit) || 200, 500);
  params.push(limit);

  const { rows } = await query(
    `SELECT
       s.id, s.invoice_number, s.sale_date, s.customer_name, s.customer_phone,
       s.grand_total, s.amount_paid, s.outstanding_balance, s.payment_status,
       s.payment_mode, s.record_status, s.branch_id, b.shop_label,
       u.full_name AS cashier_name,
       (SELECT COUNT(*)::int FROM sale_items si WHERE si.sale_id = s.id) AS item_count,
       (SELECT COALESCE(SUM(si.quantity), 0)::int FROM sale_items si WHERE si.sale_id = s.id) AS total_quantity,
       COALESCE((
         SELECT SUM(r.refund_amount) FROM sales_returns r WHERE r.sale_id = s.id
       ), 0)::float8 AS refunded
     FROM sales s
     JOIN branches b ON b.id = s.branch_id
     JOIN users u ON u.id = s.created_by
     ${where}
     ORDER BY s.sale_date DESC, s.id DESC
     LIMIT ?`,
    params
  );
  return rows.map((row) => ({
    ...row,
    grand_total: roundMoney(row.grand_total),
    amount_paid: roundMoney(row.amount_paid),
    outstanding_balance: roundMoney(row.outstanding_balance),
    refunded: roundMoney(row.refunded),
    net_paid: roundMoney(Number(row.amount_paid) - Number(row.refunded)),
    item_count: Number(row.item_count),
    total_quantity: Number(row.total_quantity),
  }));
}

async function recordPayment(user, saleId, body) {
  const method = String(body.method || body.payment_method || '').toLowerCase();
  if (!['cash', 'transfer', 'pos'].includes(method)) {
    fail(400, 'Select cash, transfer, or POS for this payment');
  }
  const reference = body.reference ? String(body.reference).trim().slice(0, 120) : null;

  const sale = await withTransaction(async (tx) => {
    const locked = await tx(
      'SELECT id, record_status, outstanding_balance FROM sales WHERE id = ? FOR UPDATE',
      [saleId]
    );
    if (!locked.rows.length) fail(404, 'Sale not found');
    if (locked.rows[0].record_status === 'reversed') {
      fail(400, 'This sale has been reversed and cannot take a payment');
    }
    const outstanding = toKobo(locked.rows[0].outstanding_balance);
    if (outstanding <= 0) fail(400, 'This invoice has no outstanding balance');

    let applied;
    let tendered;
    let change = 0;
    if (method === 'cash') {
      tendered = toKobo(parsePrice(body.tendered ?? body.amount, 'Amount received'));
      if (tendered <= 0) fail(400, 'Enter the amount received');
      applied = Math.min(tendered, outstanding);
      change = tendered - applied;
    } else {
      applied = toKobo(parsePrice(body.amount, 'Payment amount'));
      if (applied <= 0) fail(400, 'Enter a payment amount greater than zero');
      if (applied > outstanding) fail(400, 'Payment cannot be higher than the outstanding balance');
      tendered = applied;
    }

    await tx(
      `INSERT INTO payments
         (sale_id, payment_method, amount, tendered, change_amount, payment_reference, received_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        saleId,
        method,
        fromKobo(applied),
        fromKobo(tendered),
        fromKobo(change),
        reference || null,
        user.id,
        'Additional payment',
      ]
    );
    await refreshSaleBalance(tx, saleId);
    await tx(
      `INSERT INTO sale_audit (sale_id, action, reason, details, created_by)
       VALUES (?, 'payment', ?, ?, ?)`,
      [
        saleId,
        reference,
        JSON.stringify({ method, amount: fromKobo(applied), change: fromKobo(change) }),
        user.id,
      ]
    );
    return true;
  });
  if (!sale) fail(404, 'Sale not found');
  return loadSale(query, saleId, user);
}

async function createReturn(user, saleId, body) {
  if (!canViewCosts(user)) fail(403, 'Only a manager or admin can process a return');
  const reason = String(body.reason || '').trim();
  if (!reason) fail(400, 'Enter a reason for the return');
  if (reason.length > 1000) fail(400, 'Return reason is too long');
  const requested = Array.isArray(body.items) ? body.items : [];
  if (!requested.length) fail(400, 'Select at least one product to return');

  await withTransaction(async (tx) => {
    const locked = await tx('SELECT * FROM sales WHERE id = ? FOR UPDATE', [saleId]);
    if (!locked.rows.length) fail(404, 'Sale not found');
    const sale = locked.rows[0];
    if (sale.record_status === 'reversed') fail(400, 'A reversed sale cannot be returned');

    const itemRows = await tx('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', [saleId]);
    const returned = await tx(
      `SELECT ri.sale_item_id, COALESCE(SUM(ri.quantity), 0)::int AS qty
       FROM sales_return_items ri
       JOIN sales_returns r ON r.id = ri.return_id
       WHERE r.sale_id = ?
       GROUP BY ri.sale_item_id`,
      [saleId]
    );
    const already = new Map(returned.rows.map((row) => [Number(row.sale_item_id), Number(row.qty)]));
    const byItem = new Map(itemRows.rows.map((row) => [Number(row.id), row]));

    const chosen = [];
    for (const entry of requested) {
      const saleItemId = Number(entry.sale_item_id);
      const quantity = Number(entry.quantity);
      const item = byItem.get(saleItemId);
      if (!item) fail(400, 'One of the returned products is not on this invoice');
      if (!Number.isInteger(quantity) || quantity < 1) fail(400, 'Return quantity must be a whole number greater than zero');
      const remaining = Number(item.quantity) - (already.get(saleItemId) || 0);
      if (quantity > remaining) {
        fail(400, `Only ${remaining} of ${item.product_name_snapshot} can still be returned`);
      }
      chosen.push({
        saleItemId,
        productId: Number(item.product_id),
        name: item.product_name_snapshot,
        quantity,
        sellingPrice: item.selling_price_snapshot,
        buyingPrice: item.buying_price_snapshot,
        restock: entry.restock !== false && entry.restock !== 'false',
      });
    }

    const valued = valueReturn(chosen, sale.subtotal, sale.discount);
    const refund = body.refund_amount === undefined || body.refund_amount === null || body.refund_amount === ''
      ? 0
      : parsePrice(body.refund_amount, 'Refund amount');
    const paid = await tx('SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE sale_id = ?', [saleId]);
    const priorRefund = await tx(
      'SELECT COALESCE(SUM(refund_amount), 0) AS refunded FROM sales_returns WHERE sale_id = ?',
      [saleId]
    );
    const netCollected = toKobo(paid.rows[0].paid) - toKobo(priorRefund.rows[0].refunded);
    if (toKobo(refund) > netCollected) fail(400, 'Refund cannot exceed the amount already received');
    if (toKobo(refund) > toKobo(valued.goodsValue)) {
      fail(400, 'Refund cannot exceed the value of the returned goods');
    }
    let refundMethod = null;
    if (toKobo(refund) > 0) {
      refundMethod = String(body.refund_method || '').toLowerCase();
      if (!['cash', 'transfer', 'pos'].includes(refundMethod)) {
        fail(400, 'Select how the refund was paid');
      }
    }

    const count = await tx('SELECT COUNT(*)::int AS n FROM sales_returns WHERE sale_id = ?', [saleId]);
    const returnNumber = `R-${sale.invoice_number}-${Number(count.rows[0].n) + 1}`;
    const inserted = await tx(
      `INSERT INTO sales_returns (
         sale_id, return_number, reason, goods_value, profit_reversed, refund_amount, refund_method, processed_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
      [
        saleId,
        returnNumber,
        reason,
        valued.goodsValue,
        valued.profitReversed,
        refund,
        refundMethod,
        user.id,
      ]
    );
    const returnId = inserted.rows[0].id;

    for (const line of valued.lines) {
      await tx(
        `INSERT INTO sales_return_items (
           return_id, sale_item_id, product_id, quantity, restock,
           selling_price_snapshot, buying_price_snapshot, line_amount, profit_reversed
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          returnId,
          line.saleItemId,
          line.productId,
          line.quantity,
          line.restock,
          roundMoney(line.sellingPrice),
          roundMoney(line.buyingPrice),
          line.lineAmount,
          line.profitReversed,
        ]
      );
      if (line.restock) {
        await tx(
          `INSERT INTO branch_stock (product_id, branch_id, quantity)
           VALUES (?, ?, 0)
           ON CONFLICT (product_id, branch_id) DO NOTHING`,
          [line.productId, sale.branch_id]
        );
        await tx(
          `UPDATE branch_stock
           SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP
           WHERE product_id = ? AND branch_id = ?`,
          [line.quantity, line.productId, sale.branch_id]
        );
        await recalcProductQuantity(tx, line.productId);
        await tx(
          `INSERT INTO stock_movements
             (product_id, branch_id, movement_type, quantity, remarks, reference_number, sale_id, created_by)
           VALUES (?, ?, 'IN', ?, ?, ?, ?, ?)`,
          [
            line.productId,
            sale.branch_id,
            line.quantity,
            `Return ${returnNumber} for invoice ${sale.invoice_number}`,
            returnNumber,
            saleId,
            user.id,
          ]
        );
      }
    }

    await refreshSaleBalance(tx, saleId);
    await tx(
      `INSERT INTO sale_audit (sale_id, action, reason, details, created_by)
       VALUES (?, 'return', ?, ?, ?)`,
      [
        saleId,
        reason,
        JSON.stringify({
          return_number: returnNumber,
          goods_value: valued.goodsValue,
          refund,
        }),
        user.id,
      ]
    );
  });

  return loadSale(query, saleId, user);
}

async function reverseSale(user, saleId, body) {
  if (!canViewCosts(user)) fail(403, 'Only a manager or admin can reverse a sale');
  const reason = String(body.reason || '').trim();
  if (!reason) fail(400, 'Enter a reason for the reversal');

  await withTransaction(async (tx) => {
    const locked = await tx('SELECT * FROM sales WHERE id = ? FOR UPDATE', [saleId]);
    if (!locked.rows.length) fail(404, 'Sale not found');
    const sale = locked.rows[0];
    if (sale.record_status === 'reversed') fail(400, 'This sale has already been reversed');

    const items = await tx('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY product_id', [saleId]);
    const returned = await tx(
      `SELECT ri.product_id, COALESCE(SUM(ri.quantity), 0)::int AS qty
       FROM sales_return_items ri
       JOIN sales_returns r ON r.id = ri.return_id
       WHERE r.sale_id = ?
       GROUP BY ri.product_id`,
      [saleId]
    );
    const returnedByProduct = new Map(returned.rows.map((row) => [Number(row.product_id), Number(row.qty)]));

    for (const item of items.rows) {
      const restore = Number(item.quantity) - (returnedByProduct.get(Number(item.product_id)) || 0);
      if (restore <= 0) continue;
      await tx(
        `INSERT INTO branch_stock (product_id, branch_id, quantity)
         VALUES (?, ?, 0)
         ON CONFLICT (product_id, branch_id) DO NOTHING`,
        [item.product_id, sale.branch_id]
      );
      await tx(
        `UPDATE branch_stock
         SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP
         WHERE product_id = ? AND branch_id = ?`,
        [restore, item.product_id, sale.branch_id]
      );
      await recalcProductQuantity(tx, item.product_id);
      await tx(
        `INSERT INTO stock_movements
           (product_id, branch_id, movement_type, quantity, remarks, reference_number, sale_id, created_by)
         VALUES (?, ?, 'IN', ?, ?, ?, ?, ?)`,
        [
          item.product_id,
          sale.branch_id,
          restore,
          `Reversal of invoice ${sale.invoice_number}`,
          sale.invoice_number,
          saleId,
          user.id,
        ]
      );
    }

    await tx(
      `UPDATE sales
       SET record_status = 'reversed', reversed_at = CURRENT_TIMESTAMP, reversed_by = ?, reversal_reason = ?
       WHERE id = ?`,
      [user.id, reason, saleId]
    );
    await tx(
      `INSERT INTO sale_audit (sale_id, action, reason, created_by)
       VALUES (?, 'reversed', ?, ?)`,
      [saleId, reason, user.id]
    );
  });

  return loadSale(query, saleId, user);
}

async function catalog(filters) {
  const branchId = Number(filters.branchId);
  if (!Number.isInteger(branchId) || branchId < 1) fail(400, 'Select a shop');
  const branch = await query('SELECT id FROM branches WHERE id = ? AND is_active = TRUE', [branchId]);
  if (!branch.rows.length) fail(400, 'Select an active shop');

  const clauses = [];
  const params = [branchId];
  const rawSearch = String(filters.search || '').trim();
  let orderBy = 'p.product_name ASC, COALESCE(p.description, \'\') ASC';
  if (rawSearch) {
    params.push(`%${rawSearch}%`, `${rawSearch}%`);
    clauses.push(`(
      p.product_name ILIKE q.term
      OR COALESCE(p.product_code, '') ILIKE q.term
      OR COALESCE(p.description, '') ILIKE q.term
      OR COALESCE(p.colour, '') ILIKE q.term
      OR COALESCE(p.size, '') ILIKE q.term
      OR COALESCE(c.category_name, '') ILIKE q.term
    )`);
    orderBy = `
      CASE
        WHEN p.product_name ILIKE q.prefix THEN 0
        WHEN p.product_name ILIKE q.term THEN 1
        WHEN COALESCE(p.description, '') ILIKE q.prefix THEN 2
        WHEN COALESCE(p.description, '') ILIKE q.term THEN 3
        WHEN COALESCE(p.product_code, '') ILIKE q.prefix THEN 4
        WHEN COALESCE(p.product_code, '') ILIKE q.term THEN 5
        ELSE 6
      END,
      COALESCE(p.description, '') ASC,
      p.product_name ASC`;
  }
  if (filters.categoryId) {
    clauses.push('p.category_id = ?');
    params.push(Number(filters.categoryId));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const searchJoin = rawSearch
    ? 'CROSS JOIN (SELECT ?::text AS term, ?::text AS prefix) q'
    : '';
  const { rows } = await query(
    `SELECT
       p.id, p.product_name, p.product_code, p.description, p.colour, p.size, p.category_id,
       ROUND(p.selling_price, 2)::float8 AS selling_price,
       c.category_name,
       COALESCE(bs.quantity, 0)::int AS branch_quantity
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = ?
     ${searchJoin}
     ${where}
     ORDER BY ${orderBy}`,
    params
  );
  return rows;
}

function lagosDate(offsetDays = 0) {
  const now = new Date();
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  lagos.setUTCDate(lagos.getUTCDate() + offsetDays);
  return lagos.toISOString().slice(0, 10);
}

function startOfWeek(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - diff);
  return date.toISOString().slice(0, 10);
}

async function salesReport(filters) {
  const clauses = ["s.record_status = 'active'"];
  const params = [];
  if (filters.branchId) {
    clauses.push('s.branch_id = ?');
    params.push(filters.branchId);
  }
  if (filters.from) {
    clauses.push("(s.sale_date AT TIME ZONE 'Africa/Lagos')::date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push("(s.sale_date AT TIME ZONE 'Africa/Lagos')::date <= ?");
    params.push(filters.to);
  }
  const where = clauses.join(' AND ');

  const totals = await query(
    `SELECT
       COUNT(*)::int AS transactions,
       COALESCE(SUM(grand_total), 0)::float8 AS gross_revenue,
       COALESCE(SUM(gross_profit), 0)::float8 AS gross_profit,
       COALESCE(SUM(amount_paid), 0)::float8 AS amount_paid
     FROM sales s
     WHERE ${where}`,
    params
  );
  const returned = await query(
    `SELECT
       COALESCE(SUM(sr.goods_value), 0)::float8 AS goods_value,
       COALESCE(SUM(sr.profit_reversed), 0)::float8 AS profit_reversed,
       COALESCE(SUM(sr.refund_amount), 0)::float8 AS refunded
     FROM sales_returns sr
     JOIN sales s ON s.id = sr.sale_id
     WHERE ${where}`,
    params
  );
  const sold = await query(
    `SELECT
       COALESCE(SUM(si.quantity), 0)::int AS quantity,
       COALESCE(SUM(si.buying_price_snapshot * si.quantity), 0)::float8 AS cogs
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     WHERE ${where}`,
    params
  );
  const restocked = await query(
    `SELECT
       COALESCE(SUM(ri.quantity), 0)::int AS quantity,
       COALESCE(SUM(CASE WHEN ri.restock THEN ri.buying_price_snapshot * ri.quantity ELSE 0 END), 0)::float8 AS cogs
     FROM sales_return_items ri
     JOIN sales_returns sr ON sr.id = ri.return_id
     JOIN sales s ON s.id = sr.sale_id
     WHERE ${where}`,
    params
  );

  const outstandingClauses = ["record_status = 'active'", 'outstanding_balance > 0'];
  const outstandingParams = [];
  if (filters.branchId) {
    outstandingClauses.push('branch_id = ?');
    outstandingParams.push(filters.branchId);
  }
  const outstanding = await query(
    `SELECT COALESCE(SUM(outstanding_balance), 0)::float8 AS balance
     FROM sales WHERE ${outstandingClauses.join(' AND ')}`,
    outstandingParams
  );

  async function rangeTotal(from, to) {
    const rangeParams = [...(filters.branchId ? [filters.branchId] : []), from, to];
    const branchSql = filters.branchId ? 'AND s.branch_id = ?' : '';
    const result = await query(
      `SELECT
         COALESCE(SUM(s.grand_total), 0)::float8
           - COALESCE(SUM(rv.goods), 0)::float8 AS net
       FROM sales s
       LEFT JOIN (
         SELECT sale_id, SUM(goods_value) AS goods FROM sales_returns GROUP BY sale_id
       ) rv ON rv.sale_id = s.id
       WHERE s.record_status = 'active'
         ${branchSql}
         AND (s.sale_date AT TIME ZONE 'Africa/Lagos')::date >= ?
         AND (s.sale_date AT TIME ZONE 'Africa/Lagos')::date <= ?`,
      rangeParams
    );
    return roundMoney(result.rows[0].net);
  }

  const today = lagosDate(0);
  const yesterday = lagosDate(-1);
  const weekStart = startOfWeek(today);
  const monthStart = `${today.slice(0, 8)}01`;

  const fixed = {
    today: await rangeTotal(today, today),
    yesterday: await rangeTotal(yesterday, yesterday),
    week: await rangeTotal(weekStart, today),
    month: await rangeTotal(monthStart, today),
  };

  const chartParams = [];
  let branchSql = '';
  if (filters.branchId) {
    branchSql = 'AND s.branch_id = ?';
    chartParams.push(filters.branchId);
  }
  const daily = await query(
    `SELECT
       to_char((s.sale_date AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS label,
       (COALESCE(SUM(s.grand_total), 0) - COALESCE(SUM(rv.goods), 0))::float8 AS total
     FROM sales s
     LEFT JOIN (
       SELECT sale_id, SUM(goods_value) AS goods FROM sales_returns GROUP BY sale_id
     ) rv ON rv.sale_id = s.id
     WHERE s.record_status = 'active'
       ${branchSql}
       AND (s.sale_date AT TIME ZONE 'Africa/Lagos')::date >= (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lagos')::date - 13
     GROUP BY 1
     ORDER BY 1`,
    chartParams
  );
  const weekly = await query(
    `SELECT
       to_char(date_trunc('week', s.sale_date AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM-DD') AS label,
       (COALESCE(SUM(s.grand_total), 0) - COALESCE(SUM(rv.goods), 0))::float8 AS total
     FROM sales s
     LEFT JOIN (
       SELECT sale_id, SUM(goods_value) AS goods FROM sales_returns GROUP BY sale_id
     ) rv ON rv.sale_id = s.id
     WHERE s.record_status = 'active'
       ${branchSql}
       AND s.sale_date >= CURRENT_TIMESTAMP - INTERVAL '12 weeks'
     GROUP BY 1
     ORDER BY 1`,
    chartParams
  );
  const monthly = await query(
    `SELECT
       to_char(date_trunc('month', s.sale_date AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM') AS label,
       (COALESCE(SUM(s.grand_total), 0) - COALESCE(SUM(rv.goods), 0))::float8 AS total
     FROM sales s
     LEFT JOIN (
       SELECT sale_id, SUM(goods_value) AS goods FROM sales_returns GROUP BY sale_id
     ) rv ON rv.sale_id = s.id
     WHERE s.record_status = 'active'
       ${branchSql}
       AND s.sale_date >= CURRENT_TIMESTAMP - INTERVAL '12 months'
     GROUP BY 1
     ORDER BY 1`,
    chartParams
  );

  const rows = await query(
    `SELECT
       s.id,
       to_char(s.sale_date AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD HH24:MI') AS sold_at,
       s.invoice_number,
       s.customer_name,
       s.payment_status,
       s.grand_total::float8 AS grand_total,
       s.gross_profit::float8 AS gross_profit,
       s.outstanding_balance::float8 AS outstanding_balance,
       string_agg(si.product_name_snapshot || ' x' || si.quantity, ', ' ORDER BY si.id) AS products,
       COALESCE(SUM(si.quantity), 0)::int AS quantity,
       COALESCE(SUM(si.buying_price_snapshot * si.quantity), 0)::float8 AS cogs,
       COALESCE(rv.goods, 0)::float8 AS returned_value,
       COALESCE(rv.profit_reversed, 0)::float8 AS profit_reversed,
       COALESCE(rv.cogs, 0)::float8 AS returned_cogs,
       COALESCE(rv.returned_qty, 0)::int AS returned_qty
     FROM sales s
     JOIN sale_items si ON si.sale_id = s.id
     LEFT JOIN (
       SELECT
         sr.sale_id,
         SUM(sr.goods_value) AS goods,
         SUM(sr.profit_reversed) AS profit_reversed,
         SUM(ri.cogs) AS cogs,
         SUM(ri.qty) AS returned_qty
       FROM sales_returns sr
       LEFT JOIN (
         SELECT return_id,
                SUM(quantity) AS qty,
                SUM(CASE WHEN restock THEN buying_price_snapshot * quantity ELSE 0 END) AS cogs
         FROM sales_return_items
         GROUP BY return_id
       ) ri ON ri.return_id = sr.id
       GROUP BY sr.sale_id
     ) rv ON rv.sale_id = s.id
     WHERE ${where}
     GROUP BY s.id, rv.goods, rv.profit_reversed, rv.cogs, rv.returned_qty
     ORDER BY s.sale_date DESC, s.id DESC`,
    params
  );

  const summary = totals.rows[0];
  const ret = returned.rows[0];
  const soldRow = sold.rows[0];
  const restockRow = restocked.rows[0];
  const detail = rows.rows.map((row) => ({
    id: row.id,
    sold_at: row.sold_at,
    invoice_number: row.invoice_number,
    customer_name: row.customer_name,
    products: row.products,
    quantity: Number(row.quantity) - Number(row.returned_qty || 0),
    quantity_sold: Number(row.quantity),
    revenue: roundMoney(Number(row.grand_total) - Number(row.returned_value)),
    cogs: roundMoney(Number(row.cogs) - Number(row.returned_cogs)),
    gross_profit: roundMoney(Number(row.gross_profit) - Number(row.profit_reversed)),
    payment_status: row.payment_status,
    outstanding_balance: roundMoney(row.outstanding_balance),
  }));

  return {
    cards: {
      today: fixed.today,
      yesterday: fixed.yesterday,
      week: fixed.week,
      month: fixed.month,
      transactions: Number(summary.transactions) || 0,
      products_sold: Number(soldRow.quantity) - Number(restockRow.quantity),
      amount_received: roundMoney(Number(summary.amount_paid) - Number(ret.refunded)),
      outstanding_credit: roundMoney(outstanding.rows[0].balance),
      cogs: roundMoney(Number(soldRow.cogs) - Number(restockRow.cogs)),
      gross_profit: roundMoney(Number(summary.gross_profit) - Number(ret.profit_reversed)),
      net_revenue: roundMoney(Number(summary.gross_revenue) - Number(ret.goods_value)),
    },
    daily: daily.rows.map((row) => ({ label: row.label, total: roundMoney(row.total) })),
    weekly: weekly.rows.map((row) => ({ label: row.label, total: roundMoney(row.total) })),
    monthly: monthly.rows.map((row) => ({ label: row.label, total: roundMoney(row.total) })),
    rows: detail,
  };
}

module.exports = {
  checkout,
  listSales,
  loadSale,
  recordPayment,
  createReturn,
  reverseSale,
  catalog,
  salesReport,
};
