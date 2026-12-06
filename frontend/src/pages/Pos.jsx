import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatNaira } from '../utils/currency';

const emptySplit = () => ({ method: 'cash', amount: '', reference: '' });

export default function Pos() {
  const { user } = useAuth();
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState('');
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [cart, setCart] = useState([]);
  const [qtyDraft, setQtyDraft] = useState({});
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerId, setCustomerId] = useState(null);
  const [matches, setMatches] = useState([]);
  const [mode, setMode] = useState('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [posAmount, setPosAmount] = useState('');
  const [posRef, setPosRef] = useState('');
  const [creditPaid, setCreditPaid] = useState('0');
  const [creditMethod, setCreditMethod] = useState('cash');
  const [creditRef, setCreditRef] = useState('');
  const [splitRows, setSplitRows] = useState([emptySplit(), { method: 'transfer', amount: '', reference: '' }]);
  const [discount, setDiscount] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState(null);
  const idempotencyRef = useRef('');

  useEffect(() => {
    document.documentElement.classList.add('pos-lock');
    return () => document.documentElement.classList.remove('pos-lock');
  }, []);

  useEffect(() => {
    api.get('/branches').then((res) => {
      const rows = res.data.branches || [];
      setBranches(rows.filter((branch) => branch.is_active));
      if (rows[0]) setBranchId(String(rows[0].id));
    }).catch((err) => setError(err.message));
    api.get('/categories').then((res) => setCategories(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!branchId) return undefined;
    const handle = setTimeout(async () => {
      setLoading(true);
      try {
        const params = { branch_id: branchId };
        if (search.trim()) params.search = search.trim();
        if (categoryId) params.category_id = categoryId;
        const res = await api.get('/sales/catalog', { params });
        setProducts(res.data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(handle);
  }, [branchId, search, categoryId]);

  useEffect(() => {
    const term = customerName.trim();
    if (term.length < 2) {
      setMatches([]);
      return undefined;
    }
    const handle = setTimeout(() => {
      api.get('/customers', { params: { search: term } })
        .then((res) => setMatches(res.data))
        .catch(() => setMatches([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [customerName]);

  const subtotal = cart.reduce((sum, item) => sum + lineQty(item) * Number(item.selling_price), 0);
  const discountValue = user?.role === 'admin' ? Number(discount || 0) : 0;
  const grand = Math.max(0, Math.round((subtotal - (Number.isFinite(discountValue) ? discountValue : 0)) * 100) / 100);
  const totalQty = cart.reduce((sum, item) => sum + lineQty(item), 0);

  const change = mode === 'cash' && Number(cashReceived) > grand
    ? Math.round((Number(cashReceived) - grand) * 100) / 100
    : 0;

  function changeBranch(next) {
    if (cart.length && next !== branchId) {
      setCart([]);
      setQtyDraft({});
      setNotice('Cart cleared because the shop changed. Stock is held separately at each shop.');
    }
    setBranchId(next);
  }

  function addProduct(product) {
    setError('');
    setCompleted(null);
    if (product.branch_quantity < 1) {
      setError(`${product.product_name} is out of stock at this shop.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product_id === product.id);
      if (existing) {
        const current = lineQty(existing);
        if (current + 1 > product.branch_quantity) {
          setError(`Only ${product.branch_quantity} of ${product.product_name} are available.`);
          return prev;
        }
        setQtyDraft((draft) => {
          if (draft[product.id] === undefined) return draft;
          const next = { ...draft };
          delete next[product.id];
          return next;
        });
        return prev.map((item) => (
          item.product_id === product.id ? { ...item, quantity: current + 1, branch_quantity: product.branch_quantity } : item
        ));
      }
      return [...prev, {
        product_id: product.id,
        product_name: product.product_name,
        product_code: product.product_code,
        selling_price: product.selling_price,
        quantity: 1,
        branch_quantity: product.branch_quantity,
      }];
    });
  }

  function lineQty(item) {
    const raw = qtyDraft[item.product_id];
    if (raw === undefined || raw === '') return item.quantity;
    const quantity = Number(raw);
    if (!Number.isInteger(quantity) || quantity < 1) return item.quantity;
    return Math.min(quantity, item.branch_quantity);
  }

  function onQtyInput(productId, raw) {
    if (raw !== '' && !/^\d+$/.test(raw)) return;
    setQtyDraft((prev) => ({ ...prev, [productId]: raw }));
  }

  function commitQty(item) {
    const raw = qtyDraft[item.product_id];
    setQtyDraft((prev) => {
      if (prev[item.product_id] === undefined) return prev;
      const next = { ...prev };
      delete next[item.product_id];
      return next;
    });
    if (raw === undefined) return item.quantity;
    const quantity = Number(raw);
    if (raw === '' || !Number.isInteger(quantity) || quantity < 1) {
      setError(`Enter a whole quantity of at least 1 for ${item.product_name}.`);
      return item.quantity;
    }
    if (quantity > item.branch_quantity) {
      setError(`Only ${item.branch_quantity} of ${item.product_name} are available.`);
      setCart((prev) => prev.map((row) => (
        row.product_id === item.product_id ? { ...row, quantity: item.branch_quantity } : row
      )));
      return item.branch_quantity;
    }
    setError('');
    setCart((prev) => prev.map((row) => (
      row.product_id === item.product_id ? { ...row, quantity } : row
    )));
    return quantity;
  }

  function cartWithCommittedQty() {
    const messages = [];
    const next = cart.map((item) => {
      const raw = qtyDraft[item.product_id];
      if (raw === undefined) return item;
      const quantity = Number(raw);
      if (raw === '' || !Number.isInteger(quantity) || quantity < 1) {
        messages.push(`Enter a whole quantity of at least 1 for ${item.product_name}.`);
        return item;
      }
      if (quantity > item.branch_quantity) {
        messages.push(`Only ${item.branch_quantity} of ${item.product_name} are available.`);
        return { ...item, quantity: item.branch_quantity };
      }
      return { ...item, quantity };
    });
    return { next, messages };
  }

  function payments() {
    if (mode === 'cash') return [{ method: 'cash', tendered: cashReceived }];
    if (mode === 'transfer') return [{ method: 'transfer', amount: transferAmount || grand, reference: transferRef }];
    if (mode === 'pos') return [{ method: 'pos', amount: posAmount || grand, reference: posRef }];
    if (mode === 'credit') {
      const amount = Number(creditPaid || 0);
      if (!amount) return [];
      return [{ method: creditMethod, amount, tendered: amount, reference: creditRef }];
    }
    return splitRows
      .filter((row) => Number(row.amount) > 0)
      .map((row) => ({
        method: row.method,
        amount: Number(row.amount),
        tendered: row.method === 'cash' ? Number(row.amount) : undefined,
        reference: row.reference,
      }));
  }

  async function completeSale() {
    const committed = cartWithCommittedQty();
    if (committed.messages.length) {
      setError(committed.messages[0]);
      return;
    }
    if (!committed.next.length) {
      setError('Add at least one product.');
      return;
    }
    if (!branchId) {
      setError('Select the shop.');
      return;
    }
    if (!idempotencyRef.current) idempotencyRef.current = crypto.randomUUID();
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/sales/checkout', {
        idempotency_key: idempotencyRef.current,
        branch_id: Number(branchId),
        items: committed.next.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
        customer_id: customerId,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_address: customerAddress,
        payment_mode: mode,
        payments: payments(),
        discount: user?.role === 'admin' ? discount || 0 : 0,
      });
      idempotencyRef.current = '';
      setCompleted(res.data.sale);
      setCart([]);
      setQtyDraft({});
      setMode('cash');
      setCashReceived('');
      setTransferAmount('');
      setTransferRef('');
      setPosAmount('');
      setPosRef('');
      setCreditPaid('0');
      setCreditMethod('cash');
      setCreditRef('');
      setSplitRows([emptySplit(), { method: 'transfer', amount: '', reference: '' }]);
      setDiscount('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerAddress('');
      setCustomerId(null);
      setMatches([]);
      setNotice(res.data.already_completed
        ? 'This sale was already completed. Stock was not deducted again.'
        : `Sale ${res.data.sale.invoice_number} completed.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function newSale() {
    setCompleted(null);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setCustomerId(null);
    setMode('cash');
    setCashReceived('');
    setTransferAmount('');
    setTransferRef('');
    setPosAmount('');
    setPosRef('');
    setCreditPaid('0');
    setCreditMethod('cash');
    setCreditRef('');
    setSplitRows([emptySplit(), { method: 'transfer', amount: '', reference: '' }]);
    setDiscount('');
    setNotice('');
    setError('');
    setSaving(false);
    idempotencyRef.current = '';
  }

  return (
    <div className="pos-page">
      <div className="page-header">
        <div>
          <h1>Point of Sale</h1>
          <p>Sell spare parts from the selected Hafisco shop and print the cash/credit invoice.</p>
        </div>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      {notice && !completed ? <div className="alert alert-success">{notice}</div> : null}

      {completed ? (
        <div className="modal-backdrop sale-overlay" role="presentation">
          <div className="modal sale-done" role="dialog" aria-modal="true" aria-labelledby="sale-done-title">
            <div className="modal-header">
              <h3 id="sale-done-title">Invoice {completed.invoice_number}</h3>
            </div>
            <div className="modal-body">
              <div className="alert alert-success">{notice}</div>
              <p>
                {completed.customer_name} · {formatNaira(completed.grand_total)} · Balance {formatNaira(completed.outstanding_balance)}
              </p>
            </div>
            <div className="modal-footer">
              <Link className="btn" to={`/sales/${completed.id}/invoice`} target="_blank">Print invoice</Link>
              <Link className="btn btn-secondary" to={`/sales/${completed.id}/invoice?download=1`} target="_blank">Download PDF</Link>
              <Link className="btn btn-secondary" to={`/sales/${completed.id}`}>View transaction</Link>
              <button type="button" className="btn btn-secondary" onClick={newSale}>Start new sale</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="toolbar">
        <div className="field field-inline">
          <label htmlFor="branch">Shop</label>
          <select id="branch" value={branchId} onChange={(e) => changeBranch(e.target.value)}>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>{branch.shop_label} — {branch.address}</option>
            ))}
          </select>
        </div>
        <div className="field field-inline">
          <label htmlFor="search">Search</label>
          <input id="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code, description, colour, or size" />
        </div>
        <div className="field field-inline">
          <label htmlFor="category">Category</label>
          <select id="category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.category_name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="pos-layout">
        <section className="panel pos-catalog">
          <div className="panel-header"><h2>Products</h2></div>
          <div className="pos-scroll">
          {loading ? <p>Loading products…</p> : null}
          <div className="pos-products">
            {products.map((product) => (
              <article key={product.id} className="pos-card">
                <h3>{product.product_name}</h3>
                <div className="meta">{product.product_code || 'No code'} · {product.category_name || 'Uncategorised'}</div>
                {product.description ? <div className="desc">{product.description}</div> : null}
                <div className="price">{formatNaira(product.selling_price)}</div>
                <div className={product.branch_quantity <= 0 ? 'stock low' : 'stock'}>
                  In stock: {product.branch_quantity}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={product.branch_quantity < 1}
                  onClick={() => addProduct(product)}
                >
                  Add to cart
                </button>
              </article>
            ))}
          </div>
          {!loading && products.length === 0 ? <p className="empty">No products match this search.</p> : null}
          </div>
        </section>

        <aside className="pos-side pos-scroll">
          <div className="panel">
            <div className="panel-header">
              <h2>Cart</h2>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setCart([]); setQtyDraft({}); }} disabled={!cart.length}>
                Clear cart
              </button>
            </div>
            <div className="table-wrap">
              <table className="cart-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Qty</th>
                    <th>Price</th>
                    <th>Amount</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {cart.length === 0 ? (
                    <tr><td colSpan={5} className="empty">Cart is empty.</td></tr>
                  ) : cart.map((item) => (
                    <tr key={item.product_id}>
                      <td>
                        {item.product_name}
                        <div className="meta">{item.product_code || '—'} · stock {item.branch_quantity}</div>
                      </td>
                      <td>
                        <input
                          className="cart-qty"
                          type="text"
                          inputMode="numeric"
                          aria-label={`Quantity for ${item.product_name}`}
                          min="1"
                          max={item.branch_quantity}
                          value={qtyDraft[item.product_id] ?? item.quantity}
                          onChange={(e) => onQtyInput(item.product_id, e.target.value)}
                          onBlur={() => commitQty(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            }
                          }}
                        />
                      </td>
                      <td>{formatNaira(item.selling_price)}</td>
                      <td>{formatNaira(lineQty(item) * item.selling_price)}</td>
                      <td>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => {
                          setQtyDraft((prev) => {
                            const next = { ...prev };
                            delete next[item.product_id];
                            return next;
                          });
                          setCart((prev) => prev.filter((row) => row.product_id !== item.product_id));
                        }}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header"><h2>Customer</h2></div>
            <div className="modal-body">
              <div className="field">
                <label>Name (optional)</label>
                <input value={customerName} onChange={(e) => { setCustomerName(e.target.value); setCustomerId(null); }} placeholder="Walk-in customer if left blank" />
              </div>
              {matches.length ? (
                <div className="customer-results">
                  {matches.map((customer) => (
                    <button
                      type="button"
                      key={customer.id}
                      onClick={() => {
                        setCustomerId(customer.id);
                        setCustomerName(customer.full_name);
                        setCustomerPhone(customer.phone || '');
                        setCustomerAddress(customer.address || '');
                        setMatches([]);
                      }}
                    >
                      {customer.full_name} {customer.phone ? `· ${customer.phone}` : ''}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="field">
                <label>Phone</label>
                <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
              </div>
              <div className="field">
                <label>Address</label>
                <input value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header"><h2>Payment</h2></div>
            <div className="modal-body pay-grid">
              <div className="totals-line"><span>Products</span><span>{cart.length}</span></div>
              <div className="totals-line"><span>Quantity</span><span>{totalQty}</span></div>
              <div className="totals-line"><span>Subtotal</span><span>{formatNaira(subtotal)}</span></div>
              {user?.role === 'admin' ? (
                <div className="field">
                  <label>Discount</label>
                  <input type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} />
                </div>
              ) : null}
              <div className="totals-line grand"><span>Grand total</span><span>{formatNaira(grand)}</span></div>
              <div className="pay-methods">
                {['cash', 'transfer', 'pos', 'credit', 'split'].map((item) => (
                  <button type="button" key={item} className={`btn btn-secondary btn-sm ${mode === item ? 'active' : ''}`} onClick={() => setMode(item)}>
                    {item === 'pos' ? 'POS' : item[0].toUpperCase() + item.slice(1)}
                  </button>
                ))}
              </div>
              {mode === 'cash' ? (
                <div className="field">
                  <label>Amount received</label>
                  <input type="number" min="0" step="0.01" value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} />
                  <small>Change: {formatNaira(change)}. Balance if short: {formatNaira(Math.max(0, grand - Number(cashReceived || 0)))}</small>
                </div>
              ) : null}
              {mode === 'transfer' ? (
                <>
                  <div className="field"><label>Amount transferred</label><input type="number" min="0" step="0.01" value={transferAmount} placeholder={String(grand)} onChange={(e) => setTransferAmount(e.target.value)} /></div>
                  <div className="field"><label>Reference (optional)</label><input value={transferRef} onChange={(e) => setTransferRef(e.target.value)} /></div>
                </>
              ) : null}
              {mode === 'pos' ? (
                <>
                  <div className="field"><label>POS amount</label><input type="number" min="0" step="0.01" value={posAmount} placeholder={String(grand)} onChange={(e) => setPosAmount(e.target.value)} /></div>
                  <div className="field"><label>Reference (optional)</label><input value={posRef} onChange={(e) => setPosRef(e.target.value)} /></div>
                </>
              ) : null}
              {mode === 'credit' ? (
                <>
                  <div className="field"><label>Amount paid now</label><input type="number" min="0" step="0.01" value={creditPaid} onChange={(e) => setCreditPaid(e.target.value)} /></div>
                  <div className="field">
                    <label>Method for the amount paid</label>
                    <select value={creditMethod} onChange={(e) => setCreditMethod(e.target.value)}>
                      <option value="cash">Cash</option>
                      <option value="transfer">Transfer</option>
                      <option value="pos">POS</option>
                    </select>
                  </div>
                  <div className="field"><label>Reference (optional)</label><input value={creditRef} onChange={(e) => setCreditRef(e.target.value)} /></div>
                  <small>Outstanding: {formatNaira(Math.max(0, grand - Number(creditPaid || 0)))}</small>
                </>
              ) : null}
              {mode === 'split' ? splitRows.map((row, index) => (
                <div className="form-grid" key={index}>
                  <div className="field">
                    <label>Method</label>
                    <select value={row.method} onChange={(e) => setSplitRows((prev) => prev.map((item, i) => i === index ? { ...item, method: e.target.value } : item))}>
                      <option value="cash">Cash</option>
                      <option value="transfer">Transfer</option>
                      <option value="pos">POS</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Amount</label>
                    <input type="number" min="0" step="0.01" value={row.amount} onChange={(e) => setSplitRows((prev) => prev.map((item, i) => i === index ? { ...item, amount: e.target.value } : item))} />
                  </div>
                  <div className="field span-2">
                    <label>Reference</label>
                    <input value={row.reference} onChange={(e) => setSplitRows((prev) => prev.map((item, i) => i === index ? { ...item, reference: e.target.value } : item))} />
                  </div>
                </div>
              )) : null}
              {mode === 'split' ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplitRows((prev) => [...prev, emptySplit()])}>Add payment line</button>
              ) : null}
              <button type="button" className="btn" disabled={saving || !cart.length} onClick={completeSale}>
                Complete sale
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
