import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { formatNaira } from '../utils/currency';
import { downloadReportPdf } from '../utils/downloadPdf';
import { paymentLabel } from '../utils/sales';

function Chart({ title, rows }) {
  const max = Math.max(...rows.map((row) => Number(row.total) || 0), 1);
  return (
    <div className="panel">
      <div className="panel-header"><h2>{title}</h2></div>
      <div className="modal-body chart-list">
        {rows.length === 0 ? <p className="empty">No sales yet.</p> : rows.map((row) => (
          <div className="chart-row" key={row.label}>
            <span>{row.label}</span>
            <div className="chart-bar"><span style={{ width: `${(Number(row.total) / max) * 100}%` }} /></div>
            <strong>{formatNaira(row.total)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SalesReports() {
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState([]);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  async function download(format) {
    const res = await api.get('/sales/reports', {
      params: { format, preset, from, to, branch_id: branchId || undefined },
      responseType: 'blob',
    });
    const url = URL.createObjectURL(res.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = format === 'xls' ? 'hafisco-sales.xls' : 'hafisco-sales.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function load(nextPreset = preset) {
    try {
      const params = { preset: nextPreset };
      if (branchId) params.branch_id = branchId;
      if (nextPreset === 'custom') {
        params.from = from;
        params.to = to;
      }
      const res = await api.get('/sales/reports', { params });
      setReport(res.data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    api.get('/branches').then((res) => setBranches(res.data.branches || [])).catch(() => {});
    load('month');
  }, []);

  const cards = report?.cards;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Sales reports</h1>
          <p>Figures come from recorded invoices. Outstanding credit is the balance still owed today.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={() => download('xls')}>Excel</button>
          <button type="button" className="btn btn-secondary" onClick={() => download('csv')}>CSV</button>
          <button type="button" className="btn btn-secondary" onClick={() => report && downloadReportPdf(report)} disabled={!report}>PDF</button>
        </div>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      {cards ? (
        <div className="summary-grid">
          <div className="summary-card"><div className="label">Sales today</div><div className="value value-money">{formatNaira(cards.today)}</div></div>
          <div className="summary-card"><div className="label">Sales this week</div><div className="value value-money">{formatNaira(cards.week)}</div></div>
          <div className="summary-card"><div className="label">Sales this month</div><div className="value value-money">{formatNaira(cards.month)}</div></div>
          <div className="summary-card"><div className="label">Transactions in filter</div><div className="value">{cards.transactions}</div></div>
          <div className="summary-card"><div className="label">Products sold</div><div className="value">{cards.products_sold}</div></div>
          <div className="summary-card"><div className="label">Amount received</div><div className="value value-money">{formatNaira(cards.amount_received)}</div></div>
          <div className="summary-card"><div className="label">Outstanding credit</div><div className="value value-money">{formatNaira(cards.outstanding_credit)}</div></div>
          <div className="summary-card"><div className="label">Cost of goods</div><div className="value value-money">{formatNaira(cards.cogs)}</div></div>
          <div className="summary-card"><div className="label">Gross profit</div><div className="value value-money">{formatNaira(cards.gross_profit)}</div></div>
        </div>
      ) : null}

      <div className="toolbar">
        {['today', 'yesterday', 'week', 'month', 'custom', 'all'].map((item) => (
          <button key={item} type="button" className={`tab ${preset === item ? 'active' : ''}`} onClick={() => { setPreset(item); load(item); }}>
            {item === 'all' ? 'All' : item[0].toUpperCase() + item.slice(1)}
          </button>
        ))}
        {preset === 'custom' ? (
          <>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        ) : null}
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">All shops</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.shop_label}</option>)}
        </select>
        <button type="button" className="btn btn-secondary" onClick={() => load(preset)}>Apply</button>
      </div>

      {report ? (
        <div className="detail-grid" style={{ marginBottom: '1rem' }}>
          <Chart title="Daily sales" rows={report.daily} />
          <Chart title="Weekly sales" rows={report.weekly} />
          <Chart title="Monthly sales" rows={report.monthly} />
        </div>
      ) : null}

      <div className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Products</th>
                <th>Qty</th>
                <th>Revenue</th>
                <th>Cost</th>
                <th>Profit</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {!report || report.rows.length === 0 ? <tr><td colSpan={9} className="empty">No sales in this period.</td></tr> : report.rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.sold_at}</td>
                  <td><Link to={`/sales/${row.id}`}>{row.invoice_number}</Link></td>
                  <td>{row.customer_name}</td>
                  <td>{row.products}</td>
                  <td>{row.quantity}</td>
                  <td>{formatNaira(row.revenue)}</td>
                  <td>{formatNaira(row.cogs)}</td>
                  <td>{formatNaira(row.gross_profit)}</td>
                  <td>{paymentLabel(row.payment_status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
