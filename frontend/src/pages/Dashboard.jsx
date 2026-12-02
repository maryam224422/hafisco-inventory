import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../auth/AuthContext';
import StatusBadge from '../components/StatusBadge';
import { formatNaira, profitClass } from '../utils/currency';

export default function Dashboard() {
  const { canViewCosts } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async (initial) => {
      if (initial) setLoading(true);
      try {
        const res = await api.get('/dashboard');
        if (!cancelled) {
          setData(res.data);
          setError('');
        }
      } catch (err) {
        if (!cancelled && initial) setError(err.message);
      } finally {
        if (!cancelled && initial) setLoading(false);
      }
    };

    load(true);
    const onFocus = () => load(false);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (loading) return <p>Loading dashboard…</p>;
  if (error) return <div className="alert alert-error">{error}</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p>Stock overview and current inventory valuation.</p>
        </div>
        <div className="header-actions">
          <Link className="btn" to="/pos">
            Open POS
          </Link>
          {canViewCosts ? (
            <Link className="btn btn-secondary" to="/products?new=1">
              Add Product
            </Link>
          ) : null}
          <Link className="btn btn-secondary" to="/stock">
            Stock In / Out
          </Link>
        </div>
      </div>

      <div className="summary-grid">
        <div className="summary-card">
          <div className="label">Total products</div>
          <div className="value">{data.total_products}</div>
        </div>
        <div className="summary-card">
          <div className="label">Total stock qty</div>
          <div className="value">{data.total_stock_qty}</div>
        </div>
        <div className="summary-card">
          <div className="label">Low stock</div>
          <div className="value">{data.low_stock_count}</div>
        </div>
        <div className="summary-card">
          <div className="label">Out of stock</div>
          <div className="value">{data.out_of_stock_count}</div>
        </div>
      </div>

      {data.can_view_costs ? (
      <section className="summary-section" aria-label="Financial summary">
        <h2>Financial summary</h2>
        <div className="summary-grid summary-grid-3">
          <div className="summary-card tone-buy">
            <div className="label">Total buying value</div>
            <div className="value value-money">{formatNaira(data.total_buying_value)}</div>
            <div className="hint">Buying price × available stock</div>
          </div>
          <div className="summary-card tone-sell">
            <div className="label">Total selling value</div>
            <div className="value value-money">{formatNaira(data.total_selling_value)}</div>
            <div className="hint">Selling price × available stock</div>
          </div>
          <div
            className={`summary-card ${
              Number(data.total_potential_profit) < 0 ? 'tone-loss' : 'tone-profit'
            }`}
          >
            <div className="label">Total potential profit</div>
            <div className={`value value-money ${profitClass(data.total_potential_profit)}`}>
              {formatNaira(data.total_potential_profit)}
            </div>
            <div className="hint">Selling value − buying value</div>
          </div>
        </div>
        <p className="summary-note">
          These figures value stock currently on hand. Potential profit is not realized profit from
          completed sales. Stock out reduces the valuation to the remaining quantity.
        </p>
      </section>
      ) : null}

      <div className="panel">
        <div className="panel-header">
          <h2>Recently added products</h2>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Qty</th>
                <th>Status</th>
                <th>Added</th>
              </tr>
            </thead>
            <tbody>
              {data.recently_added.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty">
                    No products yet.
                  </td>
                </tr>
              ) : (
                data.recently_added.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link to={`/products/${p.id}`}>{p.product_name}</Link>
                    </td>
                    <td>{p.category_name || '—'}</td>
                    <td>{p.quantity}</td>
                    <td>
                      <StatusBadge status={p.stock_status} />
                    </td>
                    <td>{new Date(p.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
