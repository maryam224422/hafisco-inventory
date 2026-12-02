import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { formatNaira } from '../utils/currency';
import { paymentBadge, paymentLabel } from '../utils/sales';

export default function SalesHistory() {
  const [rows, setRows] = useState([]);
  const [branches, setBranches] = useState([]);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [branchId, setBranchId] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (search.trim()) params.search = search.trim();
      if (from) params.from = from;
      if (to) params.to = to;
      if (method) params.payment_method = method;
      if (status) params.payment_status = status;
      if (branchId) params.branch_id = branchId;
      const res = await api.get('/sales', { params });
      setRows(res.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    api.get('/branches').then((res) => setBranches(res.data.branches || [])).catch(() => {});
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Sales history</h1>
          <p>Completed invoices stay as they were recorded. Reprinting does not change stock.</p>
        </div>
        <Link className="btn" to="/pos">New sale</Link>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      <div className="toolbar">
        <div className="field field-inline"><label>Invoice or customer</label><input value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="field"><label>From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label>To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field">
          <label>Method</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">All</option>
            <option value="cash">Cash</option>
            <option value="transfer">Transfer</option>
            <option value="pos">POS</option>
            <option value="credit">Credit</option>
          </select>
        </div>
        <div className="field">
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="paid">Paid</option>
            <option value="partial">Partially paid</option>
            <option value="unpaid">Unpaid/Credit</option>
          </select>
        </div>
        <div className="field">
          <label>Shop</label>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">All shops</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.shop_label}</option>)}
          </select>
        </div>
        <div className="field"><label>&nbsp;</label><button type="button" className="btn btn-secondary" onClick={load}>Apply</button></div>
      </div>
      <div className="panel">
        <div className="table-wrap">
          {loading ? <p className="empty">Loading…</p> : (
            <table>
              <thead>
                <tr>
                  <th>Invoice No.</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Items</th>
                  <th>Total</th>
                  <th>Paid</th>
                  <th>Balance</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr><td colSpan={9} className="empty">No sales found.</td></tr>
                ) : rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.invoice_number}</td>
                    <td>{new Date(row.sale_date).toLocaleString()}</td>
                    <td>{row.customer_name}<div className="meta">{row.shop_label}</div></td>
                    <td>{row.item_count} / {row.total_quantity}</td>
                    <td>{formatNaira(row.grand_total)}</td>
                    <td>{formatNaira(row.net_paid)}</td>
                    <td>{formatNaira(row.outstanding_balance)}</td>
                    <td><span className={`badge ${paymentBadge(row.payment_status, row.record_status)}`}>{paymentLabel(row.payment_status, row.record_status)}</span></td>
                    <td className="row-actions">
                      <Link className="btn btn-secondary btn-sm" to={`/sales/${row.id}`}>View</Link>
                      <Link className="btn btn-secondary btn-sm" to={`/sales/${row.id}/invoice`} target="_blank">Print</Link>
                      <Link className="btn btn-secondary btn-sm" to={`/sales/${row.id}/invoice?download=1`} target="_blank">PDF</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
