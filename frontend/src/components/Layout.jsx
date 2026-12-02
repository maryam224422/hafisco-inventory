import { NavLink, Outlet } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';

export default function Layout() {
  const [open, setOpen] = useState(false);
  const { user, logout } = useAuth();
  const links = [
    { to: '/', label: 'Dashboard', end: true },
    { to: '/pos', label: 'Point of Sale' },
    { to: '/sales', label: 'Sales History' },
    { to: '/credit', label: 'Credit Sales' },
  ];
  if (user?.role === 'admin' || user?.role === 'manager') {
    links.push(
      { to: '/sales-reports', label: 'Sales Reports' },
      { to: '/products', label: 'Products' },
      { to: '/categories', label: 'Categories' },
      { to: '/stock', label: 'Stock' },
      { to: '/reports', label: 'Inventory Reports' },
    );
  } else {
    links.push({ to: '/products', label: 'Products' });
  }
  if (user?.role === 'admin') links.push({ to: '/branches', label: 'Shops' });

  return (
    <div className="app-shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">HAFISCO</div>
          <div className="brand-sub">Inventory & Sales</div>
        </div>
        <nav className="nav" onClick={() => setOpen(false)}>
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.end}>
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-user">
          <div>{user?.full_name}</div>
          <div className="brand-sub">{user?.role}</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>Sign out</button>
        </div>
      </aside>

      <div className="main">
        <button
          type="button"
          className="btn btn-secondary btn-sm mobile-toggle"
          onClick={() => setOpen((v) => !v)}
          style={{ marginBottom: '0.75rem' }}
        >
          Menu
        </button>
        <Outlet />
      </div>
    </div>
  );
}

