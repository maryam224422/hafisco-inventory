import { useEffect, useState } from 'react';
import api from '../api/client';

const emptyBranch = { shop_label: '', shop_name: '', address: '', phone: '', code: '' };

export default function Branches() {
  const [data, setData] = useState({ branches: [], company: null });
  const [company, setCompany] = useState(null);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(emptyBranch);
  const [products, setProducts] = useState([]);
  const [transfer, setTransfer] = useState({ product_id: '', from_branch_id: '', to_branch_id: '', quantity: 1 });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    const res = await api.get('/branches');
    setData(res.data);
    setCompany(res.data.company);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
    api.get('/products').then((res) => setProducts(res.data)).catch(() => {});
  }, []);

  async function saveCompany(e) {
    e.preventDefault();
    setError('');
    try {
      await api.put('/branches/company', company);
      setNotice('Company details saved. New invoices use them. Older invoices keep the details from the day of the sale.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveBranch(e) {
    e.preventDefault();
    setError('');
    try {
      await api.put(`/branches/${editing.id}`, editing);
      setEditing(null);
      setNotice('Shop updated.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function addBranch(e) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/branches', creating);
      setCreating(emptyBranch);
      setNotice('Shop added. Its stock starts at zero.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function moveStock(e) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/branches/transfer', {
        product_id: Number(transfer.product_id),
        from_branch_id: Number(transfer.from_branch_id),
        to_branch_id: Number(transfer.to_branch_id),
        quantity: Number(transfer.quantity),
      });
      setNotice('Stock moved. The total quantity is unchanged.');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Shops</h1>
          <p>Existing stock was placed in Shop 1, because the inventory previously stored one quantity per product. Move stock to Shop 2 and Shop 3 before selling from those shops.</p>
        </div>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      {notice ? <div className="alert alert-success">{notice}</div> : null}

      <div className="panel" style={{ marginBottom: '1rem' }}>
        <div className="panel-header"><h2>Shops on the invoice</h2></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Shop</th><th>Address</th><th>Phone</th><th>Active</th><th /></tr></thead>
            <tbody>
              {data.branches.map((branch) => (
                <tr key={branch.id}>
                  <td>{branch.shop_label}<div className="meta">{branch.code}</div></td>
                  <td>{branch.address}</td>
                  <td>{branch.phone || '—'}</td>
                  <td>{branch.is_active ? 'Yes' : 'No'}</td>
                  <td><button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ ...branch })}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing ? (
        <form className="panel modal-body" style={{ marginBottom: '1rem' }} onSubmit={saveBranch}>
          <h2>Edit {editing.shop_label}</h2>
          <div className="form-grid">
            <div className="field"><label>Label</label><input value={editing.shop_label} onChange={(e) => setEditing({ ...editing, shop_label: e.target.value })} required /></div>
            <div className="field"><label>Name</label><input value={editing.shop_name} onChange={(e) => setEditing({ ...editing, shop_name: e.target.value })} required /></div>
            <div className="field span-2"><label>Address</label><input value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} required /></div>
            <div className="field"><label>Phone</label><input value={editing.phone || ''} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} /></div>
            <div className="field">
              <label>Active</label>
              <select value={editing.is_active ? 'yes' : 'no'} onChange={(e) => setEditing({ ...editing, is_active: e.target.value === 'yes' })}>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </div>
          </div>
          <button className="btn" type="submit">Save shop</button>
        </form>
      ) : null}

      {company ? (
        <form className="panel modal-body" style={{ marginBottom: '1rem' }} onSubmit={saveCompany}>
          <h2>Company header</h2>
          <div className="form-grid">
            <div className="field"><label>Company name</label><input value={company.company_name} onChange={(e) => setCompany({ ...company, company_name: e.target.value })} required /></div>
            <div className="field"><label>Tagline</label><input value={company.tagline} onChange={(e) => setCompany({ ...company, tagline: e.target.value })} required /></div>
            <div className="field span-2"><label>Primary phones</label><input value={company.phone_primary} onChange={(e) => setCompany({ ...company, phone_primary: e.target.value })} required /></div>
            <div className="field span-2"><label>Other phones</label><input value={company.phone_secondary || ''} onChange={(e) => setCompany({ ...company, phone_secondary: e.target.value })} /></div>
          </div>
          <button className="btn" type="submit">Save company</button>
        </form>
      ) : null}

      <form className="panel modal-body" style={{ marginBottom: '1rem' }} onSubmit={moveStock}>
        <h2>Move stock between shops</h2>
        <div className="form-grid">
          <div className="field span-2">
            <label>Product</label>
            <select value={transfer.product_id} onChange={(e) => setTransfer({ ...transfer, product_id: e.target.value })} required>
              <option value="">Select</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.product_name} (total {product.quantity})</option>)}
            </select>
          </div>
          <div className="field">
            <label>From</label>
            <select value={transfer.from_branch_id} onChange={(e) => setTransfer({ ...transfer, from_branch_id: e.target.value })} required>
              <option value="">Select</option>
              {data.branches.filter((branch) => branch.is_active).map((branch) => <option key={branch.id} value={branch.id}>{branch.shop_label}</option>)}
            </select>
          </div>
          <div className="field">
            <label>To</label>
            <select value={transfer.to_branch_id} onChange={(e) => setTransfer({ ...transfer, to_branch_id: e.target.value })} required>
              <option value="">Select</option>
              {data.branches.filter((branch) => branch.is_active).map((branch) => <option key={branch.id} value={branch.id}>{branch.shop_label}</option>)}
            </select>
          </div>
          <div className="field"><label>Quantity</label><input type="number" min="1" value={transfer.quantity} onChange={(e) => setTransfer({ ...transfer, quantity: e.target.value })} required /></div>
        </div>
        <button className="btn" type="submit">Transfer</button>
      </form>

      <form className="panel modal-body" onSubmit={addBranch}>
        <h2>Add a shop</h2>
        <div className="form-grid">
          <div className="field"><label>Code</label><input value={creating.code} onChange={(e) => setCreating({ ...creating, code: e.target.value })} required /></div>
          <div className="field"><label>Label</label><input value={creating.shop_label} onChange={(e) => setCreating({ ...creating, shop_label: e.target.value })} required /></div>
          <div className="field"><label>Name</label><input value={creating.shop_name} onChange={(e) => setCreating({ ...creating, shop_name: e.target.value })} required /></div>
          <div className="field"><label>Phone</label><input value={creating.phone} onChange={(e) => setCreating({ ...creating, phone: e.target.value })} /></div>
          <div className="field span-2"><label>Address</label><input value={creating.address} onChange={(e) => setCreating({ ...creating, address: e.target.value })} required /></div>
        </div>
        <button className="btn" type="submit">Add shop</button>
      </form>
    </div>
  );
}
