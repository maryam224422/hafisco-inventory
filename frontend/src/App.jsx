import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Products from './pages/Products';
import ProductDetail from './pages/ProductDetail';
import Categories from './pages/Categories';
import Stock from './pages/Stock';
import Reports from './pages/Reports';
import Login from './pages/Login';
import Pos from './pages/Pos';
import SalesHistory from './pages/SalesHistory';
import SaleDetail from './pages/SaleDetail';
import InvoicePage from './pages/InvoicePage';
import ReceiptPage from './pages/ReceiptPage';
import CreditSales from './pages/CreditSales';
import SalesReports from './pages/SalesReports';
import Branches from './pages/Branches';

function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <p style={{ padding: '2rem' }}>Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

function RequireRole({ roles, children }) {
  const { user } = useAuth();
  if (!roles.includes(user?.role)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="login" element={<Login />} />
      <Route
        path="sales/:id/invoice"
        element={<RequireAuth><InvoicePage /></RequireAuth>}
      />
      <Route
        path="sales/:id/receipt"
        element={<RequireAuth><ReceiptPage /></RequireAuth>}
      />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="pos" element={<Pos />} />
        <Route path="sales" element={<SalesHistory />} />
        <Route path="sales/:id" element={<SaleDetail />} />
        <Route path="credit" element={<CreditSales />} />
        <Route
          path="sales-reports"
          element={<RequireRole roles={['admin', 'manager']}><SalesReports /></RequireRole>}
        />
        <Route path="products" element={<Products />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route
          path="categories"
          element={<RequireRole roles={['admin', 'manager']}><Categories /></RequireRole>}
        />
        <Route
          path="stock"
          element={<RequireRole roles={['admin', 'manager']}><Stock /></RequireRole>}
        />
        <Route
          path="reports"
          element={<RequireRole roles={['admin', 'manager']}><Reports /></RequireRole>}
        />
        <Route
          path="branches"
          element={<RequireRole roles={['admin']}><Branches /></RequireRole>}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
