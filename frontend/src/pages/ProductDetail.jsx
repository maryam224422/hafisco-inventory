import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../auth/AuthContext';
import StatusBadge from '../components/StatusBadge';
import { formatNaira, profitClass } from '../utils/currency';

export default function ProductDetail() {
  const { canViewCosts } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [movements, setMovements] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [pRes, mRes] = await Promise.all([
          api.get(`/products/${id}`),
          api.get('/stock/movements', { params: { product_id: id, limit: 50 } }),
        ]);
        if (!cancelled) {
          setProduct(pRes.data);
          setMovements(mRes.data);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) return <p>Loading…</p>;
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!product) return null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{product.product_name}</h1>
          <p>Product detail, pricing, and recent stock movement.</p>
        </div>
        <div className="header-actions">
          <Link className="btn btn-secondary" to="/products">
            Back
          </Link>
          {canViewCosts ? (
            <button
              type="button"
              className="btn"
              onClick={() => navigate(`/stock?product=${product.id}`)}
            >
              Stock In / Out
            </button>
          ) : null}
        </div>
      </div>

      <div className="detail-grid" style={{ marginBottom: '1.25rem' }}>
        <div className="detail-item">
          <div className="k">SKU</div>
          <div className="v">{product.product_code || '—'}</div>
        </div>
        <div className="detail-item">
          <div className="k">Category</div>
          <div className="v">{product.category_name || '—'}</div>
        </div>
        <div className="detail-item">
          <div className="k">Quantity</div>
          <div className="v">{product.quantity}</div>
        </div>
        <div className="detail-item">
          <div className="k">Status</div>
          <div className="v">
            <StatusBadge status={product.stock_status} />
          </div>
        </div>
        <div className="detail-item">
          <div className="k">Colour</div>
          <div className="v">{product.colour || '—'}</div>
        </div>
        <div className="detail-item">
          <div className="k">Size</div>
          <div className="v">{product.size || '—'}</div>
        </div>
        <div className="detail-item">
          <div className="k">Minimum stock</div>
          <div className="v">{product.minimum_stock_level}</div>
        </div>
        <div className="detail-item">
          <div className="k">Updated</div>
          <div className="v">{new Date(product.updated_at).toLocaleString()}</div>
        </div>
        <div className="detail-item" style={{ gridColumn: '1 / -1' }}>
          <div className="k">Description</div>
          <div className="v">{product.description || '—'}</div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: '1.25rem' }}>
        <div className="panel-header">
          <h2>{canViewCosts ? 'Pricing and potential profit' : 'Selling price'}</h2>
        </div>
        <div className="detail-grid" style={{ padding: '1rem' }}>
          {canViewCosts ? (
            <div className="detail-item">
              <div className="k">Buying price</div>
              <div className="v">{formatNaira(product.buying_price)}</div>
            </div>
          ) : null}
          <div className="detail-item">
            <div className="k">Selling price</div>
            <div className="v">{formatNaira(product.selling_price)}</div>
          </div>
          {canViewCosts ? (
            <>
              <div className="detail-item">
                <div className="k">Profit per unit</div>
                <div className={`v ${profitClass(product.unit_profit)}`}>
                  {formatNaira(product.unit_profit)}
                </div>
              </div>
              <div className="detail-item">
                <div className="k">Total potential profit</div>
                <div className={`v ${profitClass(product.total_potential_profit)}`}>
                  {formatNaira(product.total_potential_profit)}
                </div>
              </div>
            </>
          ) : null}
        </div>
        {canViewCosts ? (
          <p className="summary-note" style={{ padding: '0 1rem 1rem' }}>
            Potential profit is selling price minus buying price, multiplied by the {product.quantity} units
            currently in stock. It is not realized profit from completed sales.
          </p>
        ) : null}
      </div>

      {product.branch_stock?.length ? (
        <div className="panel" style={{ marginBottom: '1.25rem' }}>
          <div className="panel-header"><h2>Stock by shop</h2></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Shop</th><th>Quantity</th></tr></thead>
              <tbody>
                {product.branch_stock.map((row) => (
                  <tr key={row.branch_id}>
                    <td>{row.shop_label}</td>
                    <td>{row.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="panel">
        <div className="panel-header">
          <h2>Movement history</h2>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Qty</th>
                <th>Colour</th>
                <th>Remarks</th>
                <th>Date / time</th>
              </tr>
            </thead>
            <tbody>
              {movements.length === 0 ? (
                <tr>
                    <td colSpan={5} className="empty">
                    No movements yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <span className="badge badge-neutral">{m.movement_type}</span>
                    </td>
                    <td>{m.quantity}</td>
                    <td>{m.colour || '—'}</td>
                    <td>{m.remarks || '—'}</td>
                    <td>{new Date(m.created_at).toLocaleString()}</td>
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
