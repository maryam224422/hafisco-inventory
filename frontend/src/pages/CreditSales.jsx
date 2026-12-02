import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { formatNaira } from '../utils/currency';
import { paymentBadge, paymentLabel } from '../utils/sales';

export default function CreditSales() {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const params = {};
      if (search.trim()) params.search = search.trim();
      const res = await api.get('/sales/credit', { params });
      setRows(res.data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const total = rows.reduce((sum, row) => sum + Number(row.outstanding_balance), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Credit sales</h1>
          <p>Customers with a balance still owed. Recording a payment keeps the earlier receipts.</p>
        </div>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      <div className="summary-grid">
        <div className="summary-card">
          <div className="label">Open credit invoices</div>
          <div className="value">{rows.length}</div>
        </div>
        <div className="summary-card">
          <div className="label">Outstanding</div>
          <div className="value value-money">{formatNaira(total)}</div>
        </div>
      </div>
      <div className="toolbar">
        <div className="field field-inline">
          <label>Customer or invoice</label>
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="field"><label>&nbsp;</label><button type="button" className="btn btn-secondary" onClick={load}>Search</button></div>
      </div>
      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Invoice</th>
                <th>Date</th>
                <th>Invoice amount</th>
                <th>Paid</th>
                <th>Outstanding</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? <tr><td colSpan={9} className="empty">No outstanding credit.</td></tr> : rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.customer_name}</td>
                  <td>{row.customer_phone || '—'}</td>
                  <td>{row.invoice_number}</td>
                  <td>{new Date(row.sale_date).toLocaleDateString()}</td>
                  <td>{formatNaira(row.grand_total)}</td>
                  <td>{formatNaira(row.net_paid)}</td>
                  <td>{formatNaira(row.outstanding_balance)}</td>
                  <td><span className={`badge ${paymentBadge(row.payment_status, row.record_status)}`}>{paymentLabel(row.payment_status, row.record_status)}</span></td>
                  <td><Link className="btn btn-sm" to={`/sales/${row.id}`}>Record payment</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
