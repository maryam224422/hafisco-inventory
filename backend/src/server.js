require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { query } = require('./config/db');
const errorHandler = require('./middleware/errorHandler');
const { initDatabase } = require('./utils/initDb');

const dashboardRoutes = require('./routes/dashboard');
const categoryRoutes = require('./routes/categories');
const productRoutes = require('./routes/products');
const stockRoutes = require('./routes/stock');
const reportRoutes = require('./routes/reports');
const authRoutes = require('./routes/auth');
const branchRoutes = require('./routes/branches');
const customerRoutes = require('./routes/customers');
const salesRoutes = require('./routes/sales');
const { requireAuth, requireRole } = require('./middleware/auth');

const app = express();
const PORT = Number(process.env.PORT) || 4000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    // Keep the process reachable so Render can finish a deploy and the error is visible.
    res.status(200).json({ status: 'degraded', database: 'disconnected', error: err.message });
  }
});

// One-time DB setup for hosts without Shell (e.g. Render free).
// Set SETUP_SECRET on the service, then open:
//   GET /api/setup/init-db?key=YOUR_SECRET
app.get('/api/setup/init-db', async (req, res) => {
  const expected = process.env.SETUP_SECRET;
  if (!expected) {
    return res.status(503).json({
      error: 'SETUP_SECRET is not configured on this service',
    });
  }
  if (req.query.key !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const result = await initDatabase();
    return res.json({ status: 'ok', ...result });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
});

app.use('/api/auth', authRoutes);

const inventoryEditors = requireRole('admin', 'manager');

function guardWrites(guard) {
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    return guard(req, res, next);
  };
}

app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/categories', requireAuth, guardWrites(inventoryEditors), categoryRoutes);
app.use('/api/products', requireAuth, guardWrites(inventoryEditors), productRoutes);
app.use('/api/stock', requireAuth, guardWrites(inventoryEditors), stockRoutes);
app.use('/api/reports', requireAuth, reportRoutes);
app.use('/api/branches', requireAuth, branchRoutes);
app.use('/api/customers', requireAuth, customerRoutes);
app.use('/api/sales', requireAuth, salesRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(errorHandler);

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`HAFISCO inventory API listening on http://localhost:${PORT}`);
});

initDatabase()
  .then((result) => {
    // eslint-disable-next-line no-console
    console.log('Database ready', result);
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Database init failed:', err.message);
  });
