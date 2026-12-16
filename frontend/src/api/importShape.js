import { clean } from './money.js';

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function buildImport(bundle) {
  const categories = (bundle.categories || []).map((row) => clean({
    id: num(row.id),
    category_name: row.category_name,
    description: row.description || null,
    created_at: row.created_at || new Date().toISOString(),
  }));

  const products = [];
  const branchStock = [];
  for (const row of bundle.product_details || bundle.products || []) {
    products.push(clean({
      id: num(row.id),
      product_name: row.product_name,
      product_code: row.product_code || null,
      category_id: row.category_id == null ? null : num(row.category_id),
      description: row.description || null,
      colour: row.colour || null,
      size: row.size || null,
      quantity: num(row.quantity),
      minimum_stock_level: num(row.minimum_stock_level),
      buying_price: num(row.buying_price),
      selling_price: num(row.selling_price),
      created_at: row.created_at || new Date().toISOString(),
      updated_at: row.updated_at || row.created_at || new Date().toISOString(),
    }));
    for (const stock of row.branch_stock || []) {
      branchStock.push(clean({
        product_id: num(row.id),
        branch_id: num(stock.branch_id),
        quantity: num(stock.quantity),
        updated_at: row.updated_at || new Date().toISOString(),
      }));
    }
  }

  const branches = ((bundle.branches && bundle.branches.branches) || []).map((row) => clean({
    id: num(row.id),
    code: row.code,
    shop_label: row.shop_label,
    shop_name: row.shop_name,
    address: row.address,
    phone: row.phone || null,
    is_active: row.is_active !== false,
    sort_order: num(row.sort_order),
    created_at: row.created_at || new Date().toISOString(),
  }));

  const company = bundle.branches?.company
    ? clean({
      id: 1,
      company_name: bundle.branches.company.company_name,
      tagline: bundle.branches.company.tagline,
      phone_primary: bundle.branches.company.phone_primary,
      phone_secondary: bundle.branches.company.phone_secondary || '',
    })
    : null;

  const customers = (bundle.customers || []).map((row) => clean({
    id: num(row.id),
    full_name: row.full_name,
    phone: row.phone || null,
    address: row.address || null,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || new Date().toISOString(),
  }));

  const movements = (bundle.movements || []).map((row) => clean({
    id: num(row.id),
    product_id: num(row.product_id),
    branch_id: row.branch_id == null ? null : num(row.branch_id),
    movement_type: row.movement_type,
    quantity: num(row.quantity),
    colour: row.colour || null,
    remarks: row.remarks || null,
    reference_number: row.reference_number || null,
    sale_id: row.sale_id == null ? null : num(row.sale_id),
    created_by: row.created_by == null ? null : num(row.created_by),
    created_at: row.created_at || new Date().toISOString(),
  }));

  const sales = (bundle.sales || []).map((row) => clean({
    id: num(row.id),
    invoice_number: row.invoice_number,
    idempotency_key: row.idempotency_key,
    branch_id: num(row.branch_id),
    customer_id: row.customer_id == null ? null : num(row.customer_id),
    customer_name: row.customer_name || 'Walk-in Customer',
    customer_phone: row.customer_phone || null,
    customer_address: row.customer_address || null,
    sale_date: row.sale_date,
    created_at: row.created_at || row.sale_date,
    subtotal: num(row.subtotal),
    discount: num(row.discount),
    grand_total: num(row.grand_total),
    amount_paid: num(row.amount_paid),
    outstanding_balance: num(row.outstanding_balance),
    gross_profit: num(row.gross_profit),
    payment_status: row.payment_status,
    payment_mode: row.payment_mode,
    record_status: row.record_status || 'active',
    header_snapshot: row.header_snapshot || {},
    created_by: num(row.created_by),
    cashier_name: row.cashier_name || null,
    cashier_username: row.cashier_username || null,
    reversed_at: row.reversed_at || null,
    reversed_by: row.reversed_by == null ? null : num(row.reversed_by),
    reversed_by_name: row.reversed_by_name || null,
    reversal_reason: row.reversal_reason || null,
    items: (row.items || []).map((item) => clean({
      id: num(item.id),
      sale_id: num(item.sale_id || row.id),
      product_id: num(item.product_id),
      product_name_snapshot: item.product_name_snapshot,
      product_code_snapshot: item.product_code_snapshot || null,
      quantity: num(item.quantity),
      buying_price_snapshot: num(item.buying_price_snapshot),
      selling_price_snapshot: num(item.selling_price_snapshot),
      line_amount: num(item.line_amount),
      profit: num(item.profit),
    })),
    payments: (row.payments || []).map((payment) => clean({
      id: num(payment.id),
      sale_id: num(payment.sale_id || row.id),
      payment_method: payment.payment_method,
      amount: num(payment.amount),
      tendered: payment.tendered == null ? null : num(payment.tendered),
      change_amount: num(payment.change_amount),
      payment_reference: payment.payment_reference || null,
      payment_date: payment.payment_date || row.sale_date,
      received_by: payment.received_by == null ? null : num(payment.received_by),
      received_by_name: payment.received_by_name || null,
      notes: payment.notes || null,
    })),
    returns: row.returns || [],
    audit: row.audit || [],
  }));

  const maxId = (rows) => rows.reduce((max, row) => Math.max(max, num(row.id)), 0);
  const invoiceNumbers = sales.map((sale) => Number(String(sale.invoice_number).replace(/\D/g, '')) || 0);
  return {
    categories,
    products,
    branchStock,
    branches,
    company,
    customers,
    movements,
    sales,
    counters: {
      category: maxId(categories),
      product: maxId(products),
      movement: maxId(movements),
      customer: maxId(customers),
      sale: maxId(sales),
      saleItem: sales.reduce((max, sale) => Math.max(max, maxId(sale.items)), 0),
      payment: sales.reduce((max, sale) => Math.max(max, maxId(sale.payments)), 0),
      audit: sales.reduce((max, sale) => Math.max(max, maxId(sale.audit)), 0),
      branch: maxId(branches),
      returnId: 0,
    },
    invoiceCounter: { id: 1, lastNumber: Math.max(185, ...invoiceNumbers) },
  };
}
