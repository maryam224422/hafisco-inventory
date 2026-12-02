import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatNaira } from '../utils/currency';
import { paymentBadge, paymentLabel } from '../utils/sales';

export default function SaleDetail() {
  const { id } = useParams();
  const { canViewCosts } = useAuth();
  const [sale, setSale] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [method, setMethod] = useState('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState('0');
  const [refundMethod, setRefundMethod] = useState('cash');
  const [returnQty, setReturnQty] = useState({});
  const [restock, setRestock] = useState({});
  const [reverseReason, setReverseReason] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    const res = await api.get(`/sales/${id}`);
    setSale(res.data);
    const qty = {};
    const stock = {};
    res.data.items.forEach((item) => {
      qty[item.id] = 0;
      stock[item.id] = true;
    });
    setReturnQty(qty);
    setRestock(stock);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [id]);

  async function pay(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`/sales/${id}/payments`, {
        method,
        amount: method === 'cash' ? undefined : amount,
        tendered: method === 'cash' ? amount : undefined,
        reference,
      });
      setSale(res.data);
      setAmount('');
      setReference('');
      setNotice('Payment recorded. Earlier payments were kept.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function submitReturn(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const items = sale.items
        .filter((item) => Number(returnQty[item.id]) > 0)
        .map((item) => ({
          sale_item_id: item.id,
          quantity: Number(returnQty[item.id]),
          restock: restock[item.id] !== false,
        }));
      const res = await api.post(`/sales/${id}/returns`, {
        reason,
        refund_amount: refund,
        refund_method: refundMethod,
        items,
      });
      setSale(res.data);
      setNotice('Return recorded. The original invoice was not deleted.');
      setReason('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function reverse(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`/sales/${id}/reverse`, { reason: reverseReason });
      setSale(res.data);
      setNotice('Sale reversed and remaining stock restored.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!sale && !error) return <p>Loading transaction…</p>;
  if (!sale) return <div className="alert alert-error">{error}</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Invoice {sale.invoice_number}</h1>
          <p>{new Date(sale.sale_date).toLocaleString()} · {sale.cashier_name}</p>
        </div>
        <div className="header-actions">
          <Link className="btn" to={`/sales/${sale.id}/invoice`} target="_blank">Print invoice</Link>
          <Link className="btn btn-secondary" to={`/sales/${sale.id}/invoice?download=1`} target="_blank">Download PDF</Link>
          <Link className="btn btn-secondary" to={`/sales/${sale.id}/receipt`} target="_blank">Payment receipt</Link>
        </div>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      {notice ? <div className="alert alert-success">{notice}</div> : null}

      <div className="detail-grid" style={{ marginBottom: '1rem' }}>
        <div className="detail-item"><div className="k">Customer</div><div className="v">{sale.customer_name}</div></div>
        <div className="detail-item"><div className="k">Phone</div><div className="v">{sale.customer_phone || '—'}</div></div>
        <div className="detail-item"><div className="k">Address</div><div className="v">{sale.customer_address || '—'}</div></div>
        <div className="detail-item"><div className="k">Status</div><div className="v"><span className={`badge ${paymentBadge(sale.payment_status, sale.record_status)}`}>{paymentLabel(sale.payment_status, sale.record_status)}</span></div></div>
        <div className="detail-item"><div className="k">Grand total</div><div className="v">{formatNaira(sale.grand_total)}</div></div>
        <div className="detail-item"><div className="k">Paid</div><div className="v">{formatNaira(sale.net_paid)}</div></div>
        <div className="detail-item"><div className="k">Outstanding</div><div className="v">{formatNaira(sale.outstanding_balance)}</div></div>
        {canViewCosts ? <div className="detail-item"><div className="k">Gross profit</div><div className="v">{formatNaira(sale.gross_profit)}</div></div> : null}
      </div>

      <div className="panel" style={{ marginBottom: '1rem' }}>
        <div className="panel-header"><h2>Products sold</h2></div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Qty</th>
                <th>Unit price</th>
                <th>Amount</th>
                {canViewCosts ? <th>Profit</th> : null}
                <th>Returned</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.product_name_snapshot}<div className="meta">{item.product_code_snapshot || ''}</div></td>
                  <td>{item.quantity}</td>
                  <td>{formatNaira(item.selling_price_snapshot)}</td>
                  <td>{formatNaira(item.line_amount)}</td>
                  {canViewCosts ? <td>{formatNaira(item.profit)}</td> : null}
                  <td>{item.returned_quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: '1rem' }}>
        <div className="panel-header"><h2>Payments</h2></div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Method</th><th>Amount</th><th>Change</th><th>Reference</th><th>Received by</th><th /></tr>
            </thead>
            <tbody>
              {sale.payments.length === 0 ? <tr><td colSpan={7} className="empty">No payment has been received.</td></tr> : sale.payments.map((payment) => (
                <tr key={payment.id}>
                  <td>{new Date(payment.payment_date).toLocaleString()}</td>
                  <td>{payment.payment_method}</td>
                  <td>{formatNaira(payment.amount)}</td>
                  <td>{formatNaira(payment.change_amount)}</td>
                  <td>{payment.payment_reference || '—'}</td>
                  <td>{payment.received_by_name || '—'}</td>
                  <td><Link className="btn btn-secondary btn-sm" to={`/sales/${sale.id}/receipt?payment=${payment.id}`} target="_blank">Receipt</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {sale.record_status === 'active' && Number(sale.outstanding_balance) > 0 ? (
          <form className="modal-body" onSubmit={pay}>
            <h3>Record another payment</h3>
            <div className="form-grid">
              <div className="field">
                <label>Method</label>
                <select value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="cash">Cash</option>
                  <option value="transfer">Transfer</option>
                  <option value="pos">POS</option>
                </select>
              </div>
              <div className="field">
                <label>{method === 'cash' ? 'Amount received' : 'Amount'}</label>
                <input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
              </div>
              <div className="field span-2">
                <label>Reference</label>
                <input value={reference} onChange={(e) => setReference(e.target.value)} />
              </div>
            </div>
            <button className="btn" type="submit" disabled={saving}>Save payment</button>
          </form>
        ) : null}
      </div>

      {sale.returns?.length ? (
        <div className="panel" style={{ marginBottom: '1rem' }}>
          <div className="panel-header"><h2>Returns</h2></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Return</th><th>Date</th><th>Reason</th><th>Goods value</th><th>Refund</th><th>By</th></tr></thead>
              <tbody>
                {sale.returns.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.return_number}</td>
                    <td>{new Date(entry.created_at).toLocaleString()}</td>
                    <td>{entry.reason}</td>
                    <td>{formatNaira(entry.goods_value)}</td>
                    <td>{formatNaira(entry.refund_amount)} {entry.refund_method || ''}</td>
                    <td>{entry.processed_by_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {canViewCosts && sale.record_status === 'active' ? (
        <div className="panel" style={{ marginBottom: '1rem' }}>
          <div className="panel-header"><h2>Return goods</h2></div>
          <form className="modal-body" onSubmit={submitReturn}>
            {sale.items.filter((item) => item.returnable_quantity > 0).map((item) => (
              <div className="form-grid" key={item.id}>
                <div className="field">
                  <label>{item.product_name_snapshot} (up to {item.returnable_quantity})</label>
                  <input type="number" min="0" max={item.returnable_quantity} value={returnQty[item.id] || 0} onChange={(e) => setReturnQty((prev) => ({ ...prev, [item.id]: e.target.value }))} />
                </div>
                <div className="field">
                  <label>Put back in stock</label>
                  <select value={restock[item.id] === false ? 'no' : 'yes'} onChange={(e) => setRestock((prev) => ({ ...prev, [item.id]: e.target.value === 'yes' }))}>
                    <option value="yes">Yes, goods can be sold again</option>
                    <option value="no">No, goods are not resaleable</option>
                  </select>
                </div>
              </div>
            ))}
            <div className="field"><label>Reason</label><textarea value={reason} onChange={(e) => setReason(e.target.value)} required /></div>
            <div className="form-grid">
              <div className="field"><label>Refund amount</label><input type="number" min="0" step="0.01" value={refund} onChange={(e) => setRefund(e.target.value)} /></div>
              <div className="field">
                <label>Refund method</label>
                <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}>
                  <option value="cash">Cash</option>
                  <option value="transfer">Transfer</option>
                  <option value="pos">POS</option>
                </select>
              </div>
            </div>
            <button className="btn" type="submit" disabled={saving}>Approve return</button>
          </form>
        </div>
      ) : null}

      {canViewCosts && sale.record_status === 'active' ? (
        <div className="panel">
          <div className="panel-header"><h2>Reverse sale</h2></div>
          <form className="modal-body" onSubmit={reverse}>
            <p>Reversing restores the goods that are still with the customer and keeps this invoice in the audit trail.</p>
            <div className="field"><label>Reason</label><textarea value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} required /></div>
            <button className="btn btn-danger" type="submit" disabled={saving}>Reverse sale</button>
          </form>
        </div>
      ) : null}

      {sale.record_status === 'reversed' ? (
        <div className="alert alert-error">Reversed{sale.reversal_reason ? `: ${sale.reversal_reason}` : ''}. Stock movements from the reversal are kept.</div>
      ) : null}
    </div>
  );
}
