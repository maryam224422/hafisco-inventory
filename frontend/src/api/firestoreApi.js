import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  clean,
  fail,
  fromKobo,
  getStockStatus,
  lagosDay,
  lagosStamp,
  lineMoney,
  nairaToWords,
  normalizeCheckoutPayments,
  parsePrice,
  recomputeBalance,
  roundMoney,
  startOfWeek,
  toKobo,
  valueReturn,
  withStockStatus,
} from './money';
import { canViewCosts, session } from './session';

function col(name) {
  return collection(db, name);
}

function ref(name, id) {
  return doc(db, name, String(id));
}

async function all(name) {
  const snap = await getDocs(col(name));
  return snap.docs.map((item) => item.data());
}

async function one(name, id) {
  const snap = await getDoc(ref(name, id));
  return snap.exists() ? snap.data() : null;
}

function user() {
  const current = session();
  if (!current) fail(401, 'Unauthorized');
  return current;
}

function editor() {
  const current = user();
  if (!canViewCosts(current)) fail(403, 'Only a manager or admin can do that');
  return current;
}

function admin() {
  const current = user();
  if (current.role !== 'admin') fail(403, 'Only an admin can do that');
  return current;
}

function now() {
  return new Date().toISOString();
}

function stockKey(productId, branchId) {
  return `${productId}_${branchId}`;
}

function presentProduct(product, categories, current = session()) {
  const category = categories.find((row) => Number(row.id) === Number(product.category_id));
  const buying = roundMoney(product.buying_price);
  const selling = roundMoney(product.selling_price);
  const unit = roundMoney(selling - buying);
  const row = withStockStatus({
    ...product,
    category_name: category?.category_name || null,
    buying_price: buying,
    selling_price: selling,
    unit_profit: unit,
    total_potential_profit: roundMoney(unit * Number(product.quantity || 0)),
  });
  if (canViewCosts(current)) return row;
  const copy = { ...row };
  delete copy.buying_price;
  delete copy.unit_profit;
  delete copy.total_potential_profit;
  return copy;
}

function presentSale(sale, current = session()) {
  const returns = sale.returns || [];
  const refunded = roundMoney(returns.reduce((sum, row) => sum + Number(row.refund_amount || 0), 0));
  const words = nairaToWords(sale.grand_total);
  const totals = { cash: 0, transfer: 0, pos: 0, change: 0 };
  for (const payment of sale.payments || []) {
    totals[payment.payment_method] = roundMoney((totals[payment.payment_method] || 0) + Number(payment.amount));
    totals.change = roundMoney(totals.change + Number(payment.change_amount || 0));
  }
  const returnedByItem = new Map();
  for (const entry of returns) {
    for (const item of entry.items || []) {
      returnedByItem.set(Number(item.sale_item_id), (returnedByItem.get(Number(item.sale_item_id)) || 0) + Number(item.quantity));
    }
  }
  const payload = {
    ...sale,
    subtotal: roundMoney(sale.subtotal),
    discount: roundMoney(sale.discount),
    grand_total: roundMoney(sale.grand_total),
    amount_paid: roundMoney(sale.amount_paid),
    outstanding_balance: roundMoney(sale.outstanding_balance),
    gross_profit: roundMoney(sale.gross_profit),
    refunded,
    net_paid: roundMoney(Number(sale.amount_paid) - refunded),
    amount_in_words: words.sentence,
    amount_words: words,
    payment_totals: totals,
    can_view_costs: canViewCosts(current),
    items: (sale.items || []).map((item) => {
      const returned = returnedByItem.get(Number(item.id)) || 0;
      return {
        ...item,
        quantity: Number(item.quantity),
        returned_quantity: returned,
        returnable_quantity: Number(item.quantity) - returned,
        buying_price_snapshot: roundMoney(item.buying_price_snapshot),
        selling_price_snapshot: roundMoney(item.selling_price_snapshot),
        line_amount: roundMoney(item.line_amount),
        profit: roundMoney(item.profit),
      };
    }),
  };
  if (canViewCosts(current)) return payload;
  const copy = { ...payload, gross_profit: undefined, can_view_costs: false };
  copy.items = payload.items.map((item) => {
    const next = { ...item };
    delete next.buying_price_snapshot;
    delete next.profit;
    return next;
  });
  copy.returns = returns.map((entry) => {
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

async function categories() {
  user();
  const [cats, products] = await Promise.all([all('categories'), all('products')]);
  return cats
    .map((row) => ({
      ...row,
      product_count: products.filter((product) => Number(product.category_id) === Number(row.id)).length,
    }))
    .sort((a, b) => String(a.category_name).localeCompare(String(b.category_name)));
}

async function saveCategory(body, id) {
  editor();
  const name = String(body.category_name || '').trim();
  if (!name) fail(400, 'Category name is required');
  const existing = await all('categories');
  if (existing.some((row) => row.category_name.toLowerCase() === name.toLowerCase() && Number(row.id) !== Number(id))) {
    fail(400, 'A category with that name already exists');
  }
  if (id) {
    const current = await one('categories', id);
    if (!current) fail(404, 'Category not found');
    const next = { ...current, category_name: name, description: body.description || null };
    await setDoc(ref('categories', id), next);
    return { ...next, product_count: 0 };
  }
  const created = await runTransaction(db, async (tx) => {
    const counters = await tx.get(ref('settings', 'counters'));
    const nextId = Number(counters.data()?.category || 0) + 1;
    tx.set(ref('settings', 'counters'), { category: nextId }, { merge: true });
    const row = { id: nextId, category_name: name, description: body.description || null, created_at: now() };
    tx.set(ref('categories', nextId), row);
    return row;
  });
  return { ...created, product_count: 0 };
}

async function removeCategory(id) {
  editor();
  const current = await one('categories', id);
  if (!current) fail(404, 'Category not found');
  const products = await all('products');
  await Promise.all(products
    .filter((product) => Number(product.category_id) === Number(id))
    .map((product) => setDoc(ref('products', product.id), { ...product, category_id: null, updated_at: now() })));
  await deleteDoc(ref('categories', id));
  return { message: 'Category deleted' };
}

async function products(params = {}) {
  const current = user();
  const [rows, cats] = await Promise.all([all('products'), all('categories')]);
  const search = String(params.search || '').trim().toLowerCase();
  return rows
    .filter((row) => {
      if (search) {
        const hay = `${row.product_name || ''} ${row.product_code || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      if (params.category_id && Number(row.category_id) !== Number(params.category_id)) return false;
      const qty = Number(row.quantity) || 0;
      const min = Number(row.minimum_stock_level) || 0;
      if (params.status === 'in_stock' && !(qty > min)) return false;
      if (params.status === 'low_stock' && !(qty > 0 && qty <= min)) return false;
      if (params.status === 'out_of_stock' && !(qty <= 0)) return false;
      return true;
    })
    .sort((a, b) => String(a.product_name).localeCompare(String(b.product_name)))
    .map((row) => presentProduct(row, cats, current));
}

async function productDetail(id) {
  const current = user();
  const [product, cats, branches, stock] = await Promise.all([
    one('products', id),
    all('categories'),
    all('branches'),
    all('branchStock'),
  ]);
  if (!product) fail(404, 'Product not found');
  const branchStock = branches
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((branch) => {
      const row = stock.find((item) => Number(item.product_id) === Number(id) && Number(item.branch_id) === Number(branch.id));
      return { branch_id: branch.id, shop_label: branch.shop_label, code: branch.code, quantity: Number(row?.quantity || 0) };
    });
  return { ...presentProduct(product, cats, current), branch_stock: branchStock };
}

async function activeBranches() {
  return (await all('branches')).filter((row) => row.is_active !== false).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

async function createProduct(body) {
  const current = editor();
  const name = String(body.product_name || '').trim();
  if (!name) fail(400, 'Product name is required');
  const code = String(body.product_code || '').trim() || null;
  const qty = Number(body.quantity);
  if (!Number.isInteger(qty) || qty < 0) fail(400, 'Quantity must be a whole number');
  const minLevel = body.minimum_stock_level === undefined || body.minimum_stock_level === '' ? 0 : Number(body.minimum_stock_level);
  const buying = parsePrice(body.buying_price, 'Buying price');
  const selling = parsePrice(body.selling_price, 'Selling price');
  const branches = await activeBranches();
  const branchId = body.branch_id ? Number(body.branch_id) : branches[0]?.id;
  if (code) {
    const rows = await all('products');
    if (rows.some((row) => row.product_code && row.product_code.toLowerCase() === code.toLowerCase())) {
      fail(400, 'That product code is already used');
    }
  }
  const id = await runTransaction(db, async (tx) => {
    const counters = (await tx.get(ref('settings', 'counters'))).data() || {};
    const productId = Number(counters.product || 0) + 1;
    const movementId = Number(counters.movement || 0) + (qty > 0 ? 1 : 0);
    const row = clean({
      id: productId,
      product_name: name,
      product_code: code,
      category_id: body.category_id ? Number(body.category_id) : null,
      description: body.description || null,
      colour: body.colour || null,
      size: body.size || null,
      quantity: qty,
      minimum_stock_level: minLevel,
      buying_price: buying,
      selling_price: selling,
      created_at: now(),
      updated_at: now(),
    });
    tx.set(ref('settings', 'counters'), { product: productId, movement: movementId }, { merge: true });
    tx.set(ref('products', productId), row);
    for (const branch of branches) {
      tx.set(ref('branchStock', stockKey(productId, branch.id)), {
        product_id: productId,
        branch_id: branch.id,
        quantity: Number(branch.id) === Number(branchId) ? qty : 0,
        updated_at: now(),
      });
    }
    if (qty > 0 && branchId) {
      tx.set(ref('stockMovements', movementId), clean({
        id: movementId,
        product_id: productId,
        branch_id: branchId,
        movement_type: 'IN',
        quantity: qty,
        colour: null,
        remarks: 'Initial stock on product create',
        reference_number: null,
        sale_id: null,
        created_by: current.id,
        created_at: now(),
      }));
    }
    return productId;
  });
  return productDetail(id);
}

async function updateProduct(id, body) {
  editor();
  const current = await one('products', id);
  if (!current) fail(404, 'Product not found');
  const name = String(body.product_name || '').trim();
  if (!name) fail(400, 'Product name is required');
  const code = String(body.product_code || '').trim() || null;
  if (code) {
    const rows = await all('products');
    if (rows.some((row) => row.product_code && row.product_code.toLowerCase() === code.toLowerCase() && Number(row.id) !== Number(id))) {
      fail(400, 'That product code is already used');
    }
  }
  const next = {
    ...current,
    product_name: name,
    product_code: code,
    category_id: body.category_id ? Number(body.category_id) : null,
    description: body.description || null,
    colour: body.colour || null,
    size: body.size || null,
    minimum_stock_level: body.minimum_stock_level === undefined || body.minimum_stock_level === '' ? 0 : Number(body.minimum_stock_level),
    buying_price: parsePrice(body.buying_price, 'Buying price'),
    selling_price: parsePrice(body.selling_price, 'Selling price'),
    updated_at: now(),
  };
  await setDoc(ref('products', id), next);
  return productDetail(id);
}

async function removeProduct(id) {
  editor();
  const current = await one('products', id);
  if (!current) fail(404, 'Product not found');
  const sales = await all('sales');
  if (sales.some((sale) => (sale.items || []).some((item) => Number(item.product_id) === Number(id)))) {
    fail(400, 'This product is linked to a sale and cannot be deleted.');
  }
  const [stock, movements] = await Promise.all([all('branchStock'), all('stockMovements')]);
  await Promise.all([
    ...stock.filter((row) => Number(row.product_id) === Number(id)).map((row) => deleteDoc(ref('branchStock', stockKey(row.product_id, row.branch_id)))),
    ...movements.filter((row) => Number(row.product_id) === Number(id)).map((row) => deleteDoc(ref('stockMovements', row.id))),
    deleteDoc(ref('products', id)),
  ]);
  return { message: 'Product deleted' };
}

async function movementRows(params = {}) {
  user();
  const [movements, products, branches] = await Promise.all([all('stockMovements'), all('products'), all('branches')]);
  const limit = Math.min(Number(params.limit) || 200, 1000);
  return movements
    .filter((row) => {
      if (params.product_id && Number(row.product_id) !== Number(params.product_id)) return false;
      if (params.movement_type && row.movement_type !== String(params.movement_type).toUpperCase()) return false;
      return true;
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)
    .slice(0, limit)
    .map((row) => {
      const product = products.find((item) => Number(item.id) === Number(row.product_id));
      const branch = branches.find((item) => Number(item.id) === Number(row.branch_id));
      return {
        ...row,
        shop_label: branch?.shop_label || null,
        product_name: product?.product_name || null,
        product_code: product?.product_code || null,
      };
    });
}

async function createMovement(body) {
  const current = editor();
  const type = String(body.movement_type || '').toUpperCase();
  const qty = Number(body.quantity);
  const productId = Number(body.product_id);
  if (!Number.isInteger(productId)) fail(400, 'Product not found');
  if (!Number.isInteger(qty) || qty < 1) fail(400, 'Quantity must be a whole number greater than zero');
  const branches = await all('branches');
  const requested = body.branch_id ? Number(body.branch_id) : branches.filter((row) => row.is_active !== false).sort((a, b) => a.sort_order - b.sort_order)[0]?.id;
  const branch = branches.find((row) => Number(row.id) === Number(requested));
  if (!branch || branch.is_active === false) fail(400, 'Select an active shop');

  const allStock = await all('branchStock');
  const others = allStock
    .filter((row) => Number(row.product_id) === productId && Number(row.branch_id) !== Number(branch.id))
    .reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const movement = await runTransaction(db, async (tx) => {
    const productSnap = await tx.get(ref('products', productId));
    if (!productSnap.exists()) fail(404, 'Product not found');
    const stockRef = ref('branchStock', stockKey(productId, branch.id));
    const stockSnap = await tx.get(stockRef);
    const countersSnap = await tx.get(ref('settings', 'counters'));
    const currentQty = Number(stockSnap.data()?.quantity || 0);
    let nextQty = currentQty;
    if (type === 'IN') nextQty = currentQty + qty;
    else if (type === 'OUT') {
      if (qty > currentQty) fail(400, `Insufficient stock at ${branch.shop_label}. Available: ${currentQty}.`);
      nextQty = currentQty - qty;
    } else if (type === 'ADJUSTMENT') nextQty = qty;
    else fail(400, 'Invalid movement type');
    const movementId = Number(countersSnap.data()?.movement || 0) + 1;
    let movementQty = qty;
    let remarks = body.remarks || null;
    if (type === 'ADJUSTMENT') {
      const delta = Math.abs(nextQty - currentQty);
      movementQty = delta > 0 ? delta : 1;
      remarks = [remarks, `Adjusted ${branch.shop_label} from ${currentQty} to ${nextQty}`].filter(Boolean).join(' — ');
    }
    const row = clean({
      id: movementId,
      product_id: productId,
      branch_id: branch.id,
      movement_type: type,
      quantity: movementQty,
      colour: String(body.colour || '').trim() || null,
      remarks,
      reference_number: null,
      sale_id: null,
      created_by: current.id,
      created_at: now(),
    });
    tx.set(ref('settings', 'counters'), { movement: movementId }, { merge: true });
    tx.set(stockRef, { product_id: productId, branch_id: branch.id, quantity: nextQty, updated_at: now() });
    tx.set(ref('products', productId), { ...productSnap.data(), quantity: others + nextQty, updated_at: now() });
    tx.set(ref('stockMovements', movementId), row);
    return { ...row, product_name: productSnap.data().product_name, product_code: productSnap.data().product_code, shop_label: branch.shop_label, product_quantity: others + nextQty, minimum_stock_level: productSnap.data().minimum_stock_level };
  });
  return {
    ...movement,
    product: withStockStatus({
      id: productId,
      product_name: movement.product_name,
      product_code: movement.product_code,
      quantity: movement.product_quantity,
      minimum_stock_level: movement.minimum_stock_level,
    }),
  };
}

function reportCsv(rows, columns) {
  const escape = (value) => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.map((col) => col.label).join(','), ...rows.map((row) => columns.map((col) => escape(row[col.key])).join(','))].join('\n');
}

async function productReport(kind, format, current) {
  const rows = await products();
  const filtered = rows.filter((row) => {
    const qty = Number(row.quantity) || 0;
    const min = Number(row.minimum_stock_level) || 0;
    if (kind === 'low') return qty > 0 && qty <= min;
    if (kind === 'out') return qty <= 0;
    return true;
  });
  if (format !== 'csv') return filtered;
  const price = canViewCosts(current)
    ? [
      { label: 'Buying Price', key: 'buying_price' },
      { label: 'Selling Price', key: 'selling_price' },
      { label: 'Profit Per Unit', key: 'unit_profit' },
      { label: 'Total Potential Profit', key: 'total_potential_profit' },
    ]
    : [{ label: 'Selling Price', key: 'selling_price' }];
  return reportCsv(filtered, [
    { label: 'ID', key: 'id' },
    { label: 'Product Name', key: 'product_name' },
    { label: 'SKU', key: 'product_code' },
    { label: 'Category', key: 'category_name' },
    { label: 'Colour', key: 'colour' },
    { label: 'Size', key: 'size' },
    { label: 'Quantity', key: 'quantity' },
    { label: 'Min Stock', key: 'minimum_stock_level' },
    { label: 'Status', key: 'stock_status' },
    ...price,
  ]);
}

async function dashboard() {
  const current = user();
  const rows = await all('products');
  const cats = await all('categories');
  const recent = rows
    .slice()
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 5)
    .map((row) => presentProduct(row, cats, current));
  const payload = {
    total_products: rows.length,
    total_stock_qty: rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0),
    low_stock_count: rows.filter((row) => Number(row.quantity) > 0 && Number(row.quantity) <= Number(row.minimum_stock_level)).length,
    out_of_stock_count: rows.filter((row) => Number(row.quantity) <= 0).length,
    can_view_costs: canViewCosts(current),
    recently_added: recent,
  };
  if (canViewCosts(current)) {
    let buying = 0;
    let selling = 0;
    for (const row of rows) {
      if (Number(row.quantity) > 0) {
        buying += roundMoney(Number(row.buying_price) * Number(row.quantity));
        selling += roundMoney(Number(row.selling_price) * Number(row.quantity));
      }
    }
    payload.total_buying_value = roundMoney(buying);
    payload.total_selling_value = roundMoney(selling);
    payload.total_potential_profit = roundMoney(selling - buying);
  }
  return payload;
}

async function branchesPayload() {
  user();
  const [branches, company] = await Promise.all([
    all('branches'),
    one('settings', 'company'),
  ]);
  return {
    branches: branches.sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    company: company || null,
  };
}

async function saveCompany(body) {
  admin();
  const companyName = String(body.company_name || '').trim();
  const tagline = String(body.tagline || '').trim();
  const phonePrimary = String(body.phone_primary || '').trim();
  const phoneSecondary = String(body.phone_secondary || '').trim();
  if (!companyName || !tagline || !phonePrimary) fail(400, 'Company name, tagline, and primary phones are required');
  const row = { id: 1, company_name: companyName, tagline, phone_primary: phonePrimary, phone_secondary: phoneSecondary };
  await setDoc(ref('settings', 'company'), row);
  return row;
}

async function saveBranch(body, id) {
  admin();
  const shopLabel = String(body.shop_label || '').trim();
  const shopName = String(body.shop_name || '').trim();
  const address = String(body.address || '').trim();
  const phone = String(body.phone || '').trim() || null;
  if (!shopLabel || !shopName || !address) fail(400, 'Shop label, name, and address are required');
  if (id) {
    const current = await one('branches', id);
    if (!current) fail(404, 'Shop not found');
    const isActive = body.is_active !== false && body.is_active !== 'false';
    if (!isActive) {
      const branches = await all('branches');
      const active = branches.filter((row) => row.is_active !== false && Number(row.id) !== Number(id));
      if (!active.length) fail(400, 'At least one shop must stay active');
    }
    const next = { ...current, shop_label: shopLabel, shop_name: shopName, address, phone, is_active: isActive };
    await setDoc(ref('branches', id), next);
    return next;
  }
  const code = String(body.code || '').trim().toUpperCase();
  if (!code) fail(400, 'Shop code, name, label, and address are required');
  const branches = await all('branches');
  if (branches.some((row) => row.code === code)) fail(400, 'That shop code is already used');
  const products = await all('products');
  const branchId = Math.max(0, ...branches.map((row) => Number(row.id))) + 1;
  const sort = Math.max(0, ...branches.map((row) => Number(row.sort_order))) + 1;
  const row = { id: branchId, code, shop_label: shopLabel, shop_name: shopName, address, phone, is_active: true, sort_order: sort, created_at: now() };
  await setDoc(ref('branches', branchId), row);
  await setDoc(ref('settings', 'counters'), { branch: branchId }, { merge: true });
  await Promise.all(products.map((product) => setDoc(ref('branchStock', stockKey(product.id, branchId)), {
    product_id: product.id, branch_id: branchId, quantity: 0, updated_at: now(),
  })));
  return row;
}

async function transfer(body) {
  const current = editor();
  const productId = Number(body.product_id);
  const fromId = Number(body.from_branch_id);
  const toId = Number(body.to_branch_id);
  const quantity = Number(body.quantity);
  if (!Number.isInteger(productId) || !Number.isInteger(fromId) || !Number.isInteger(toId)) fail(400, 'Choose a product and both shops');
  if (fromId === toId) fail(400, 'Choose two different shops');
  if (!Number.isInteger(quantity) || quantity < 1) fail(400, 'Transfer quantity must be a whole number greater than zero');
  await runTransaction(db, async (tx) => {
    const productSnap = await tx.get(ref('products', productId));
    const fromBranch = await tx.get(ref('branches', fromId));
    const toBranch = await tx.get(ref('branches', toId));
    const fromStock = await tx.get(ref('branchStock', stockKey(productId, fromId)));
    const toStock = await tx.get(ref('branchStock', stockKey(productId, toId)));
    const counters = await tx.get(ref('settings', 'counters'));
    if (!productSnap.exists()) fail(404, 'Product not found');
    if (!fromBranch.exists() || !toBranch.exists() || fromBranch.data().is_active === false || toBranch.data().is_active === false) {
      fail(400, 'Both shops must be active');
    }
    const available = Number(fromStock.data()?.quantity || 0);
    if (available < quantity) fail(400, 'The source shop does not have enough stock');
    const movementId = Number(counters.data()?.movement || 0) + 1;
    const note = `Transfer ${fromBranch.data().shop_label} to ${toBranch.data().shop_label}`;
    const stamp = now();
    tx.set(ref('branchStock', stockKey(productId, fromId)), { product_id: productId, branch_id: fromId, quantity: available - quantity, updated_at: stamp });
    tx.set(ref('branchStock', stockKey(productId, toId)), { product_id: productId, branch_id: toId, quantity: Number(toStock.data()?.quantity || 0) + quantity, updated_at: stamp });
    tx.set(ref('settings', 'counters'), { movement: movementId + 1 }, { merge: true });
    tx.set(ref('stockMovements', movementId), clean({
      id: movementId, product_id: productId, branch_id: fromId, movement_type: 'OUT', quantity, colour: null, remarks: note, reference_number: null, sale_id: null, created_by: current.id, created_at: stamp,
    }));
    tx.set(ref('stockMovements', movementId + 1), clean({
      id: movementId + 1, product_id: productId, branch_id: toId, movement_type: 'IN', quantity, colour: null, remarks: note, reference_number: null, sale_id: null, created_by: current.id, created_at: stamp,
    }));
  });
  return { message: 'Stock transferred' };
}

function includes(value, term) {
  return String(value || '').toLowerCase().includes(term);
}

async function catalog(params) {
  user();
  const branchId = Number(params.branch_id);
  if (!Number.isInteger(branchId) || branchId < 1) fail(400, 'Select a shop');
  const branch = await one('branches', branchId);
  if (!branch || branch.is_active === false) fail(400, 'Select an active shop');
  const [products, cats, stock] = await Promise.all([all('products'), all('categories'), all('branchStock')]);
  const search = String(params.search || '').trim().toLowerCase();
  const prefix = search;
  const rows = products
    .filter((product) => {
      if (params.category_id && Number(product.category_id) !== Number(params.category_id)) return false;
      if (!search) return true;
      const category = cats.find((row) => Number(row.id) === Number(product.category_id));
      return [product.product_name, product.product_code, product.description, product.colour, product.size, category?.category_name]
        .some((value) => includes(value, search));
    })
    .map((product) => {
      const category = cats.find((row) => Number(row.id) === Number(product.category_id));
      const shop = stock.find((row) => Number(row.product_id) === Number(product.id) && Number(row.branch_id) === branchId);
      const name = String(product.product_name || '').toLowerCase();
      const description = String(product.description || '').toLowerCase();
      const code = String(product.product_code || '').toLowerCase();
      let rank = 6;
      if (prefix && name.startsWith(prefix)) rank = 0;
      else if (name.includes(search)) rank = 1;
      else if (description.startsWith(prefix)) rank = 2;
      else if (description.includes(search)) rank = 3;
      else if (code.startsWith(prefix)) rank = 4;
      else if (code.includes(search)) rank = 5;
      return {
        rank,
        id: product.id,
        product_name: product.product_name,
        product_code: product.product_code,
        description: product.description,
        colour: product.colour,
        size: product.size,
        category_id: product.category_id,
        selling_price: roundMoney(product.selling_price),
        category_name: category?.category_name || null,
        branch_quantity: Number(shop?.quantity || 0),
      };
    })
    .sort((a, b) => a.rank - b.rank || String(a.description || '').localeCompare(String(b.description || '')) || String(a.product_name).localeCompare(String(b.product_name)));
  return rows.map(({ rank: _rank, ...row }) => row);
}

async function searchCustomers(params) {
  user();
  const search = String(params.search || '').trim().toLowerCase();
  if (!search) return [];
  const rows = await all('customers');
  return rows
    .filter((row) => includes(row.full_name, search) || includes(row.phone, search) || includes(row.address, search))
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
    .slice(0, 20)
    .map((row) => ({ id: row.id, full_name: row.full_name, phone: row.phone, address: row.address }));
}

function saleInRange(sale, from, to) {
  const day = lagosDay(sale.sale_date);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

async function listSales(params, { outstandingOnly = false } = {}) {
  const current = user();
  const [sales, branches] = await Promise.all([all('sales'), all('branches')]);
  const limit = Math.min(Number(params.limit) || 200, 500);
  return sales
    .filter((sale) => {
      if (params.branch_id && Number(sale.branch_id) !== Number(params.branch_id)) return false;
      if (params.payment_status && sale.payment_status !== params.payment_status) return false;
      if (params.record_status && sale.record_status !== params.record_status) return false;
      if (outstandingOnly && !(sale.record_status === 'active' && Number(sale.outstanding_balance) > 0)) return false;
      if (!saleInRange(sale, params.from, params.to)) return false;
      if (params.search) {
        const term = String(params.search).toLowerCase();
        if (![sale.invoice_number, sale.customer_name, sale.customer_phone].some((value) => includes(value, term))) return false;
      }
      return true;
    })
    .sort((a, b) => String(b.sale_date).localeCompare(String(a.sale_date)) || b.id - a.id)
    .slice(0, limit)
    .map((sale) => {
      const branch = branches.find((row) => Number(row.id) === Number(sale.branch_id));
      const refunded = roundMoney((sale.returns || []).reduce((sum, row) => sum + Number(row.refund_amount || 0), 0));
      return {
        id: sale.id,
        invoice_number: sale.invoice_number,
        sale_date: sale.sale_date,
        customer_name: sale.customer_name,
        customer_phone: sale.customer_phone,
        grand_total: roundMoney(sale.grand_total),
        amount_paid: roundMoney(sale.amount_paid),
        outstanding_balance: roundMoney(sale.outstanding_balance),
        payment_status: sale.payment_status,
        payment_mode: sale.payment_mode,
        record_status: sale.record_status,
        branch_id: sale.branch_id,
        shop_label: branch?.shop_label || null,
        cashier_name: sale.cashier_name,
        item_count: (sale.items || []).length,
        total_quantity: (sale.items || []).reduce((sum, item) => sum + Number(item.quantity), 0),
        refunded,
        net_paid: roundMoney(Number(sale.amount_paid) - refunded),
        can_view_costs: canViewCosts(current),
      };
    });
}

async function loadSale(id) {
  const current = user();
  const sale = await one('sales', id);
  if (!sale) fail(404, 'Sale not found');
  return presentSale(sale, current);
}

function balanceOf(sale) {
  const goods = (sale.returns || []).reduce((sum, row) => sum + Number(row.goods_value || 0), 0);
  const refunded = (sale.returns || []).reduce((sum, row) => sum + Number(row.refund_amount || 0), 0);
  return recomputeBalance({
    grandTotal: sale.grand_total,
    amountPaid: sale.amount_paid,
    goodsReturned: goods,
    refunded,
  });
}

async function checkout(body) {
  const current = user();
  const idempotencyKey = String(body.idempotency_key || '').trim();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(idempotencyKey)) fail(400, 'Checkout could not be verified. Start the sale again.');
  const existingSales = await all('sales');
  const duplicate = existingSales.find((sale) => sale.idempotency_key === idempotencyKey);
  if (duplicate) return { sale: presentSale(duplicate, current), already_completed: true };

  const branchId = Number(body.branch_id);
  if (!Number.isInteger(branchId) || branchId < 1) fail(400, 'Select the shop for this sale');
  const merged = new Map();
  for (const item of body.items || []) {
    const productId = Number(item.product_id);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(productId) || productId < 1) fail(400, 'One of the products is invalid');
    if (!Number.isInteger(quantity) || quantity < 1) fail(400, 'Quantity must be a whole number greater than zero');
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }
  if (!merged.size) fail(400, 'Add at least one product before completing the sale');
  if (merged.size > 200) fail(400, 'A single invoice cannot contain more than 200 products');
  let discount = 0;
  if (body.discount !== undefined && body.discount !== null && body.discount !== '') discount = parsePrice(body.discount, 'Discount');
  if (discount > 0 && current.role !== 'admin') fail(403, 'Only an admin can apply a discount');

  const saleId = await runTransaction(db, async (tx) => {
    const again = existingSales.find((sale) => sale.idempotency_key === idempotencyKey);
    if (again) return again.id;
    const branchSnap = await tx.get(ref('branches', branchId));
    if (!branchSnap.exists() || branchSnap.data().is_active === false) fail(400, 'Select an active shop');
    const branch = branchSnap.data();
    const ids = [...merged.keys()].sort((a, b) => a - b);
    const productSnaps = [];
    for (const productId of ids) productSnaps.push(await tx.get(ref('products', productId)));
    if (productSnaps.some((snap) => !snap.exists())) fail(400, 'One of the products is no longer available');
    const stockSnaps = [];
    for (const productId of ids) stockSnaps.push(await tx.get(ref('branchStock', stockKey(productId, branchId))));
    const countersSnap = await tx.get(ref('settings', 'counters'));
    const invoiceSnap = await tx.get(ref('settings', 'invoiceCounter'));
    const companySnap = await tx.get(ref('settings', 'company'));
    const branchDocs = await tx.get(query(col('branches')));
    const customerDocs = await tx.get(query(col('customers')));

    const lines = [];
    let subtotalKobo = 0;
    let profitKobo = 0;
    ids.forEach((productId, index) => {
      const product = productSnaps[index].data();
      const quantity = merged.get(productId);
      const available = Number(stockSnaps[index].data()?.quantity || 0);
      if (quantity > available) fail(400, `Insufficient stock for ${product.product_name}. Available: ${available}.`);
      const money = lineMoney(product.selling_price, product.buying_price, quantity);
      subtotalKobo += money.lineKobo;
      profitKobo += money.profitKobo;
      lines.push({ productId, product, quantity, available, money });
    });
    const discountKobo = toKobo(discount);
    if (discountKobo > subtotalKobo) fail(400, 'Discount cannot be higher than the subtotal');
    const grand = fromKobo(subtotalKobo - discountKobo);
    const settlement = normalizeCheckoutPayments({ mode: body.payment_mode, payments: body.payments, grandTotal: grand });

    const counters = { ...(countersSnap.data() || {}) };
    const take = (key) => {
      counters[key] = Number(counters[key] || 0) + 1;
      return counters[key];
    };
    const customers = customerDocs.docs.map((item) => item.data());
    let customerId = body.customer_id ? Number(body.customer_id) : null;
    let name = String(body.customer_name || '').trim();
    let phone = String(body.customer_phone || '').trim() || null;
    let address = String(body.customer_address || '').trim() || null;
    if (customerId) {
      const found = customers.find((row) => Number(row.id) === customerId);
      if (!found) fail(400, 'Customer not found');
      name = name || found.full_name;
      phone = phone || found.phone;
      address = address || found.address;
      tx.set(ref('customers', customerId), { ...found, full_name: name, phone, address, updated_at: now() });
    } else if (!name && !phone) {
      name = 'Walk-in Customer';
    } else {
      const digits = String(phone || '').replace(/\D/g, '');
      const found = phone
        ? customers.find((row) => row.phone === phone || String(row.phone || '').replace(/\D/g, '') === digits)
        : null;
      if (found) {
        customerId = found.id;
        name = name || found.full_name;
        address = address || found.address;
        phone = found.phone;
        tx.set(ref('customers', customerId), { ...found, full_name: name, address, updated_at: now() });
      } else {
        customerId = take('customer');
        name = name || 'Customer';
        tx.set(ref('customers', customerId), { id: customerId, full_name: name, phone, address, created_at: now(), updated_at: now() });
      }
    }

    const company = companySnap.exists() ? companySnap.data() : {};
    const allBranches = branchDocs.docs.map((item) => item.data()).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    const header = {
      company_name: company.company_name || 'HAFISCO CROSSLINK',
      tagline: company.tagline || 'PHONE SPARE PARTS',
      phone_primary: company.phone_primary || '',
      phone_secondary: company.phone_secondary || '',
      selected_code: branch.code,
      branches: allBranches.map((row) => ({ code: row.code, shop_label: row.shop_label, shop_name: row.shop_name, address: row.address, phone: row.phone })),
    };
    const lastNumber = Number(invoiceSnap.data()?.lastNumber || 185) + 1;
    const invoiceNumber = String(lastNumber).padStart(4, '0');
    const id = take('sale');
    const stamp = now();
    const items = lines.map((line) => ({
      id: take('saleItem'),
      sale_id: id,
      product_id: line.productId,
      product_name_snapshot: line.product.product_name,
      product_code_snapshot: line.product.product_code || null,
      quantity: line.quantity,
      buying_price_snapshot: line.money.buyingPrice,
      selling_price_snapshot: line.money.sellingPrice,
      line_amount: line.money.lineAmount,
      profit: line.money.profit,
    }));
    const payments = settlement.rows.map((payment) => ({
      id: take('payment'),
      sale_id: id,
      payment_method: payment.method,
      amount: payment.amount,
      tendered: payment.tendered,
      change_amount: payment.change,
      payment_reference: payment.reference,
      payment_date: stamp,
      received_by: current.id,
      received_by_name: current.full_name,
      notes: null,
    }));
    const sale = clean({
      id,
      invoice_number: invoiceNumber,
      idempotency_key: idempotencyKey,
      branch_id: branchId,
      customer_id: customerId,
      customer_name: name,
      customer_phone: phone,
      customer_address: address,
      sale_date: stamp,
      created_at: stamp,
      subtotal: fromKobo(subtotalKobo),
      discount: fromKobo(discountKobo),
      grand_total: grand,
      amount_paid: settlement.amountPaid,
      outstanding_balance: settlement.outstanding,
      gross_profit: fromKobo(profitKobo - discountKobo),
      payment_status: settlement.status,
      payment_mode: settlement.mode,
      record_status: 'active',
      header_snapshot: header,
      created_by: current.id,
      cashier_name: current.full_name,
      cashier_username: current.username,
      reversed_at: null,
      reversed_by: null,
      reversed_by_name: null,
      reversal_reason: null,
      items,
      payments,
      returns: [],
      audit: [{
        id: take('audit'),
        sale_id: id,
        action: 'created',
        reason: null,
        details: { invoice_number: invoiceNumber, total: grand },
        created_by: current.id,
        created_by_name: current.full_name,
        created_at: stamp,
      }],
    });
    tx.set(ref('settings', 'counters'), counters, { merge: true });
    tx.set(ref('settings', 'invoiceCounter'), { id: 1, lastNumber });
    tx.set(ref('sales', id), sale);
    lines.forEach((line, index) => {
      const left = line.available - line.quantity;
      tx.set(ref('branchStock', stockKey(line.productId, branchId)), {
        product_id: line.productId, branch_id: branchId, quantity: left, updated_at: stamp,
      });
      tx.set(ref('products', line.productId), { ...productSnaps[index].data(), quantity: Number(productSnaps[index].data().quantity) - line.quantity, updated_at: stamp });
      const movementId = take('movement');
      tx.set(ref('stockMovements', movementId), clean({
        id: movementId,
        product_id: line.productId,
        branch_id: branchId,
        movement_type: 'OUT',
        quantity: line.quantity,
        colour: null,
        remarks: `Sale invoice ${invoiceNumber}`,
        reference_number: invoiceNumber,
        sale_id: id,
        created_by: current.id,
        created_at: stamp,
      }));
    });
    tx.set(ref('settings', 'counters'), counters, { merge: true });
    return id;
  });
  const sale = await one('sales', saleId);
  return { sale: presentSale(sale, current), already_completed: false };
}

async function addPayment(id, body) {
  const current = user();
  const method = String(body.method || body.payment_method || '').toLowerCase();
  if (!['cash', 'transfer', 'pos'].includes(method)) fail(400, 'Select cash, transfer, or POS for this payment');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref('sales', id));
    if (!snap.exists()) fail(404, 'Sale not found');
    const sale = snap.data();
    if (sale.record_status === 'reversed') fail(400, 'This sale has been reversed and cannot take a payment');
    const outstanding = toKobo(sale.outstanding_balance);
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
    const countersSnap = await tx.get(ref('settings', 'counters'));
    const counters = { ...(countersSnap.data() || {}) };
    const paymentId = Number(counters.payment || 0) + 1;
    const auditId = Number(counters.audit || 0) + 1;
    counters.payment = paymentId;
    counters.audit = auditId;
    const payments = [...(sale.payments || []), {
      id: paymentId,
      sale_id: Number(id),
      payment_method: method,
      amount: fromKobo(applied),
      tendered: fromKobo(tendered),
      change_amount: fromKobo(change),
      payment_reference: body.reference ? String(body.reference).trim().slice(0, 120) : null,
      payment_date: now(),
      received_by: current.id,
      received_by_name: current.full_name,
      notes: 'Additional payment',
    }];
    const amountPaid = roundMoney(payments.reduce((sum, row) => sum + Number(row.amount), 0));
    const next = { ...sale, payments, amount_paid: amountPaid, ...balanceOf({ ...sale, amount_paid: amountPaid }) };
    next.outstanding_balance = next.outstanding;
    next.payment_status = next.status;
    delete next.outstanding;
    delete next.status;
    next.audit = [...(sale.audit || []), {
      id: auditId, sale_id: Number(id), action: 'payment', reason: body.reference || null,
      details: { method, amount: fromKobo(applied), change: fromKobo(change) },
      created_by: current.id, created_by_name: current.full_name, created_at: now(),
    }];
    tx.set(ref('settings', 'counters'), counters, { merge: true });
    tx.set(ref('sales', id), next);
  });
  return loadSale(id);
}

async function addReturn(id, body) {
  const current = editor();
  const reason = String(body.reason || '').trim();
  if (!reason) fail(400, 'Enter a reason for the return');
  const requested = Array.isArray(body.items) ? body.items : [];
  if (!requested.length) fail(400, 'Select at least one product to return');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref('sales', id));
    if (!snap.exists()) fail(404, 'Sale not found');
    const sale = snap.data();
    if (sale.record_status === 'reversed') fail(400, 'A reversed sale cannot be returned');
    const returned = new Map();
    for (const entry of sale.returns || []) {
      for (const item of entry.items || []) {
        returned.set(Number(item.sale_item_id), (returned.get(Number(item.sale_item_id)) || 0) + Number(item.quantity));
      }
    }
    const chosen = [];
    for (const entry of requested) {
      const item = (sale.items || []).find((row) => Number(row.id) === Number(entry.sale_item_id));
      if (!item) fail(400, 'One of the returned products is not on this invoice');
      const quantity = Number(entry.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) fail(400, 'Return quantity must be a whole number greater than zero');
      const remaining = Number(item.quantity) - (returned.get(Number(item.id)) || 0);
      if (quantity > remaining) fail(400, `Only ${remaining} of ${item.product_name_snapshot} can still be returned`);
      chosen.push({
        saleItemId: item.id,
        productId: item.product_id,
        quantity,
        sellingPrice: item.selling_price_snapshot,
        buyingPrice: item.buying_price_snapshot,
        restock: entry.restock !== false && entry.restock !== 'false',
      });
    }
    const valued = valueReturn(chosen, sale.subtotal, sale.discount);
    const refund = body.refund_amount === undefined || body.refund_amount === null || body.refund_amount === '' ? 0 : parsePrice(body.refund_amount, 'Refund amount');
    const priorRefund = (sale.returns || []).reduce((sum, row) => sum + Number(row.refund_amount || 0), 0);
    const netCollected = toKobo(sale.amount_paid) - toKobo(priorRefund);
    if (toKobo(refund) > netCollected) fail(400, 'Refund cannot exceed the amount already received');
    if (toKobo(refund) > toKobo(valued.goodsValue)) fail(400, 'Refund cannot exceed the value of the returned goods');
    let refundMethod = null;
    if (toKobo(refund) > 0) {
      refundMethod = String(body.refund_method || '').toLowerCase();
      if (!['cash', 'transfer', 'pos'].includes(refundMethod)) fail(400, 'Select how the refund was paid');
    }
    const countersSnap = await tx.get(ref('settings', 'counters'));
    const counters = { ...(countersSnap.data() || {}) };
    const take = (key) => {
      counters[key] = Number(counters[key] || 0) + 1;
      return counters[key];
    };
    const returnId = take('returnId');
    const returnNumber = `R-${sale.invoice_number}-${(sale.returns || []).length + 1}`;
    const stamp = now();
    const entryItems = [];
    const restockReads = [];
    for (const line of valued.lines) {
      const item = {
        id: take('returnItem'),
        sale_item_id: line.saleItemId,
        product_id: line.productId,
        quantity: line.quantity,
        restock: line.restock,
        selling_price_snapshot: roundMoney(line.sellingPrice),
        buying_price_snapshot: roundMoney(line.buyingPrice),
        line_amount: line.lineAmount,
        profit_reversed: line.profitReversed,
      };
      entryItems.push(item);
      if (line.restock) {
        restockReads.push({
          item,
          stock: await tx.get(ref('branchStock', stockKey(line.productId, sale.branch_id))),
          product: await tx.get(ref('products', line.productId)),
        });
      }
    }
    const entry = {
      id: returnId,
      return_number: returnNumber,
      reason,
      goods_value: valued.goodsValue,
      profit_reversed: valued.profitReversed,
      refund_amount: refund,
      refund_method: refundMethod,
      processed_by: current.id,
      processed_by_name: current.full_name,
      created_at: stamp,
      items: entryItems,
    };
    for (const line of restockReads) {
      const quantity = Number(line.stock.data()?.quantity || 0) + line.item.quantity;
      tx.set(ref('branchStock', stockKey(line.item.product_id, sale.branch_id)), {
        product_id: line.item.product_id, branch_id: sale.branch_id, quantity, updated_at: stamp,
      });
      if (line.product.exists()) {
        tx.set(ref('products', line.item.product_id), { ...line.product.data(), quantity: Number(line.product.data().quantity) + line.item.quantity, updated_at: stamp });
      }
      const movementId = take('movement');
      tx.set(ref('stockMovements', movementId), clean({
        id: movementId, product_id: line.item.product_id, branch_id: sale.branch_id, movement_type: 'IN', quantity: line.item.quantity,
        colour: null, remarks: `Return ${returnNumber} for invoice ${sale.invoice_number}`, reference_number: returnNumber, sale_id: Number(id), created_by: current.id, created_at: stamp,
      }));
    }
    const nextSale = { ...sale, returns: [...(sale.returns || []), entry] };
    const balanced = balanceOf(nextSale);
    nextSale.outstanding_balance = balanced.outstanding;
    nextSale.payment_status = balanced.status;
    nextSale.audit = [...(sale.audit || []), {
      id: take('audit'), sale_id: Number(id), action: 'return', reason, details: { return_number: returnNumber, goods_value: valued.goodsValue, refund },
      created_by: current.id, created_by_name: current.full_name, created_at: stamp,
    }];
    tx.set(ref('settings', 'counters'), counters, { merge: true });
    tx.set(ref('sales', id), nextSale);
  });
  return loadSale(id);
}

async function reverse(id, body) {
  const current = editor();
  const reason = String(body.reason || '').trim();
  if (!reason) fail(400, 'Enter a reason for the reversal');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref('sales', id));
    if (!snap.exists()) fail(404, 'Sale not found');
    const sale = snap.data();
    if (sale.record_status === 'reversed') fail(400, 'This sale has already been reversed');
    const returned = new Map();
    for (const entry of sale.returns || []) {
      for (const item of entry.items || []) {
        returned.set(Number(item.product_id), (returned.get(Number(item.product_id)) || 0) + Number(item.quantity));
      }
    }
    const countersSnap = await tx.get(ref('settings', 'counters'));
    const counters = { ...(countersSnap.data() || {}) };
    const stamp = now();
    const restores = [];
    for (const item of sale.items || []) {
      const restoreQty = Number(item.quantity) - (returned.get(Number(item.product_id)) || 0);
      if (restoreQty <= 0) continue;
      restores.push({
        item,
        restoreQty,
        stock: await tx.get(ref('branchStock', stockKey(item.product_id, sale.branch_id))),
        product: await tx.get(ref('products', item.product_id)),
      });
    }
    for (const row of restores) {
      tx.set(ref('branchStock', stockKey(row.item.product_id, sale.branch_id)), {
        product_id: row.item.product_id, branch_id: sale.branch_id, quantity: Number(row.stock.data()?.quantity || 0) + row.restoreQty, updated_at: stamp,
      });
      if (row.product.exists()) {
        tx.set(ref('products', row.item.product_id), { ...row.product.data(), quantity: Number(row.product.data().quantity) + row.restoreQty, updated_at: stamp });
      }
      counters.movement = Number(counters.movement || 0) + 1;
      tx.set(ref('stockMovements', counters.movement), clean({
        id: counters.movement, product_id: row.item.product_id, branch_id: sale.branch_id, movement_type: 'IN', quantity: row.restoreQty,
        colour: null, remarks: `Reversal of invoice ${sale.invoice_number}`, reference_number: sale.invoice_number, sale_id: Number(id), created_by: current.id, created_at: stamp,
      }));
    }
    counters.audit = Number(counters.audit || 0) + 1;
    tx.set(ref('settings', 'counters'), counters, { merge: true });
    tx.set(ref('sales', id), {
      ...sale,
      record_status: 'reversed',
      reversed_at: stamp,
      reversed_by: current.id,
      reversed_by_name: current.full_name,
      reversal_reason: reason,
      audit: [...(sale.audit || []), {
        id: counters.audit, sale_id: Number(id), action: 'reversed', reason, details: null,
        created_by: current.id, created_by_name: current.full_name, created_at: stamp,
      }],
    });
  });
  return loadSale(id);
}

function reportRange(params) {
  const preset = String(params.preset || 'month');
  const today = lagosDay();
  let from = '';
  let to = today;
  if (preset === 'today') from = today;
  else if (preset === 'yesterday') {
    from = lagosDay(undefined, -1);
    to = from;
  } else if (preset === 'week') from = startOfWeek(today);
  else if (preset === 'month') from = `${today.slice(0, 8)}01`;
  else if (preset === 'custom') {
    from = params.from || '';
    to = params.to || '';
  } else if (preset === 'all') {
    from = '';
    to = '';
  }
  return { branchId: params.branch_id ? Number(params.branch_id) : null, from, to };
}

async function salesReport(params) {
  editor();
  const range = reportRange(params);
  const sales = (await all('sales')).filter((sale) => sale.record_status === 'active' && (!range.branchId || Number(sale.branch_id) === range.branchId));
  const ranged = sales.filter((sale) => saleInRange(sale, range.from, range.to));
  const net = (sale) => Number(sale.grand_total) - (sale.returns || []).reduce((sum, row) => sum + Number(row.goods_value || 0), 0);
  function rangeTotal(from, to) {
    return roundMoney(sales.filter((sale) => saleInRange(sale, from, to)).reduce((sum, sale) => sum + net(sale), 0));
  }
  const today = lagosDay();
  const rows = ranged.map((sale) => {
    const returnedQty = (sale.returns || []).reduce((sum, entry) => sum + (entry.items || []).reduce((inner, item) => inner + (item.restock === false ? 0 : Number(item.quantity)), 0), 0);
    const returnedValue = (sale.returns || []).reduce((sum, entry) => sum + Number(entry.goods_value || 0), 0);
    const profitReversed = (sale.returns || []).reduce((sum, entry) => sum + Number(entry.profit_reversed || 0), 0);
    const soldQty = (sale.items || []).reduce((sum, item) => sum + Number(item.quantity), 0);
    const cogs = (sale.items || []).reduce((sum, item) => sum + Number(item.buying_price_snapshot) * Number(item.quantity), 0);
    const returnedCogs = (sale.returns || []).reduce((sum, entry) => sum + (entry.items || []).reduce((inner, item) => inner + (item.restock === false ? 0 : Number(item.buying_price_snapshot) * Number(item.quantity)), 0), 0);
    return {
      id: sale.id,
      sold_at: lagosStamp(sale.sale_date),
      invoice_number: sale.invoice_number,
      customer_name: sale.customer_name,
      products: (sale.items || []).map((item) => `${item.product_name_snapshot} x${item.quantity}`).join(', '),
      quantity: soldQty - returnedQty,
      revenue: roundMoney(Number(sale.grand_total) - returnedValue),
      cogs: roundMoney(cogs - returnedCogs),
      gross_profit: roundMoney(Number(sale.gross_profit) - profitReversed),
      payment_status: sale.payment_status,
      outstanding_balance: roundMoney(sale.outstanding_balance),
      sale,
    };
  }).sort((a, b) => String(b.sale.sale_date).localeCompare(String(a.sale.sale_date)));

  const goods = ranged.reduce((sum, sale) => sum + (sale.returns || []).reduce((inner, row) => inner + Number(row.goods_value || 0), 0), 0);
  const refunded = ranged.reduce((sum, sale) => sum + (sale.returns || []).reduce((inner, row) => inner + Number(row.refund_amount || 0), 0), 0);
  const profitReversed = ranged.reduce((sum, sale) => sum + (sale.returns || []).reduce((inner, row) => inner + Number(row.profit_reversed || 0), 0), 0);
  const grouped = (keyer) => {
    const map = new Map();
    for (const sale of sales.filter((row) => saleInRange(row, lagosDay(undefined, keyer === 'daily' ? -13 : -400), today))) {
      const key = keyer === 'monthly' ? lagosDay(sale.sale_date).slice(0, 7) : keyer === 'weekly' ? startOfWeek(lagosDay(sale.sale_date)) : lagosDay(sale.sale_date);
      if (keyer === 'daily' && key < lagosDay(undefined, -13)) continue;
      map.set(key, (map.get(key) || 0) + net(sale));
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, total]) => ({ label, total: roundMoney(total) }));
  };
  const detail = rows.map(({ sale: _sale, ...row }) => row);
  const report = {
    cards: {
      today: rangeTotal(today, today),
      yesterday: rangeTotal(lagosDay(undefined, -1), lagosDay(undefined, -1)),
      week: rangeTotal(startOfWeek(today), today),
      month: rangeTotal(`${today.slice(0, 8)}01`, today),
      transactions: ranged.length,
      products_sold: detail.reduce((sum, row) => sum + row.quantity, 0),
      amount_received: roundMoney(ranged.reduce((sum, sale) => sum + Number(sale.amount_paid), 0) - refunded),
      outstanding_credit: roundMoney(sales.filter((sale) => Number(sale.outstanding_balance) > 0).reduce((sum, sale) => sum + Number(sale.outstanding_balance), 0)),
      cogs: roundMoney(detail.reduce((sum, row) => sum + row.cogs, 0)),
      gross_profit: roundMoney(ranged.reduce((sum, sale) => sum + Number(sale.gross_profit), 0) - profitReversed),
      net_revenue: roundMoney(ranged.reduce((sum, sale) => sum + Number(sale.grand_total), 0) - goods),
    },
    daily: grouped('daily'),
    weekly: grouped('weekly'),
    monthly: grouped('monthly'),
    rows: detail,
  };
  if (params.format === 'csv' || params.format === 'xls') {
    const lines = [
      'Date,Invoice,Customer,Products,Quantity,Sales Revenue,Cost of Goods,Gross Profit,Payment Status,Outstanding',
      ...detail.map((row) => [row.sold_at, row.invoice_number, row.customer_name, row.products, row.quantity, row.revenue, row.cogs, row.gross_profit, row.payment_status, row.outstanding_balance]
        .map((value) => {
          const text = String(value ?? '');
          return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        }).join(',')),
    ];
    return lines.join('\n');
  }
  return report;
}

export async function handleRequest(method, path, body, params = {}) {
  const [pathname] = path.split('?');
  const parts = pathname.split('/').filter(Boolean);

  if (method === 'GET' && pathname === '/dashboard') return dashboard();
  if (method === 'GET' && pathname === '/categories') return categories();
  if (method === 'POST' && pathname === '/categories') return saveCategory(body);
  if (parts[0] === 'categories' && parts[1]) {
    if (method === 'PUT') return saveCategory(body, parts[1]);
    if (method === 'DELETE') return removeCategory(parts[1]);
  }
  if (method === 'GET' && pathname === '/products') return products(params);
  if (method === 'POST' && pathname === '/products') return createProduct(body);
  if (parts[0] === 'products' && parts[1]) {
    if (method === 'GET') return productDetail(parts[1]);
    if (method === 'PUT') return updateProduct(parts[1], body);
    if (method === 'DELETE') return removeProduct(parts[1]);
  }
  if (pathname === '/stock/movements') {
    if (method === 'GET') return movementRows(params);
    if (method === 'POST') return createMovement(body);
  }
  if (method === 'GET' && pathname === '/reports/products') return productReport('all', params.format, user());
  if (method === 'GET' && pathname === '/reports/low-stock') return productReport('low', params.format, user());
  if (method === 'GET' && pathname === '/reports/out-of-stock') return productReport('out', params.format, user());
  if (method === 'GET' && pathname === '/reports/movements') {
    const rows = await movementRows({ limit: 1000 });
    if (params.format === 'csv') {
      return reportCsv(rows, [
        { label: 'ID', key: 'id' }, { label: 'Product', key: 'product_name' }, { label: 'SKU', key: 'product_code' },
        { label: 'Type', key: 'movement_type' }, { label: 'Quantity', key: 'quantity' }, { label: 'Colour', key: 'colour' },
        { label: 'Remarks', key: 'remarks' }, { label: 'DateTime', key: 'created_at' },
      ]);
    }
    return rows;
  }
  if (method === 'GET' && pathname === '/branches') return branchesPayload();
  if (method === 'PUT' && pathname === '/branches/company') return saveCompany(body);
  if (method === 'POST' && pathname === '/branches/transfer') return transfer(body);
  if (method === 'POST' && pathname === '/branches') return saveBranch(body);
  if (method === 'PUT' && parts[0] === 'branches' && parts[1]) return saveBranch(body, parts[1]);
  if (method === 'GET' && pathname === '/customers') return searchCustomers(params);
  if (method === 'GET' && pathname === '/sales/catalog') return catalog(params);
  if (method === 'GET' && pathname === '/sales/credit') return listSales(params, { outstandingOnly: true });
  if (method === 'GET' && pathname === '/sales/reports') return salesReport(params);
  if (method === 'POST' && pathname === '/sales/checkout') return checkout(body);
  if (method === 'GET' && pathname === '/sales') return listSales(params);
  if (parts[0] === 'sales' && parts[1] && method === 'GET') return loadSale(parts[1]);
  if (parts[0] === 'sales' && parts[2] === 'payments' && method === 'POST') return addPayment(parts[1], body);
  if (parts[0] === 'sales' && parts[2] === 'returns' && method === 'POST') return addReturn(parts[1], body);
  if (parts[0] === 'sales' && parts[2] === 'reverse' && method === 'POST') return reverse(parts[1], body);
  fail(404, 'Not found');
}

export { getStockStatus };
