const {
  checkout,
  listSales,
  loadSale,
  recordPayment,
  createReturn,
  reverseSale,
  catalog,
  salesReport,
} = require('../services/salesService');
const { query } = require('../config/db');

function sendError(res, err, next) {
  if (err.status) {
    return res.status(err.status).json({ error: err.message, ...(err.payload || {}) });
  }
  return next(err);
}

function filtersFrom(req) {
  return {
    search: String(req.query.search || '').trim(),
    branchId: req.query.branch_id ? Number(req.query.branch_id) : null,
    paymentStatus: req.query.payment_status || '',
    recordStatus: req.query.record_status || '',
    paymentMethod: req.query.payment_method || '',
    from: req.query.from || '',
    to: req.query.to || '',
    limit: req.query.limit,
  };
}

async function getCatalog(req, res, next) {
  try {
    const rows = await catalog({
      branchId: req.query.branch_id,
      search: req.query.search,
      categoryId: req.query.category_id,
    });
    res.json(rows);
  } catch (err) {
    sendError(res, err, next);
  }
}

async function postCheckout(req, res, next) {
  try {
    const result = await checkout(req.user, req.body || {});
    res.status(result.already_completed ? 200 : 201).json(result);
  } catch (err) {
    sendError(res, err, next);
  }
}

async function getSales(req, res, next) {
  try {
    const rows = await listSales(req.user, filtersFrom(req));
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

async function getCreditSales(req, res, next) {
  try {
    const rows = await listSales(req.user, {
      ...filtersFrom(req),
      outstandingOnly: true,
      recordStatus: 'active',
    });
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

async function getSale(req, res, next) {
  try {
    const sale = await loadSale(query, req.params.id, req.user);
    if (!sale) return res.status(404).json({ error: 'Sale not found' });
    return res.json(sale);
  } catch (err) {
    return next(err);
  }
}

async function postPayment(req, res, next) {
  try {
    const sale = await recordPayment(req.user, Number(req.params.id), req.body || {});
    res.status(201).json(sale);
  } catch (err) {
    sendError(res, err, next);
  }
}

async function postReturn(req, res, next) {
  try {
    const sale = await createReturn(req.user, Number(req.params.id), req.body || {});
    res.status(201).json(sale);
  } catch (err) {
    sendError(res, err, next);
  }
}

async function postReverse(req, res, next) {
  try {
    const sale = await reverseSale(req.user, Number(req.params.id), req.body || {});
    res.json(sale);
  } catch (err) {
    sendError(res, err, next);
  }
}

function reportRange(req) {
  const preset = String(req.query.preset || 'month');
  const now = new Date(Date.now() + 60 * 60 * 1000);
  const today = now.toISOString().slice(0, 10);
  let from = '';
  let to = today;
  if (preset === 'today') from = today;
  else if (preset === 'yesterday') {
    const y = new Date(now);
    y.setUTCDate(y.getUTCDate() - 1);
    from = y.toISOString().slice(0, 10);
    to = from;
  } else if (preset === 'week') {
    const day = now.getUTCDay();
    const diff = day === 0 ? 6 : day - 1;
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - diff);
    from = start.toISOString().slice(0, 10);
  } else if (preset === 'month') {
    from = `${today.slice(0, 8)}01`;
  } else if (preset === 'custom') {
    from = req.query.from || '';
    to = req.query.to || '';
  } else if (preset === 'all') {
    from = '';
    to = '';
  }
  return {
    branchId: req.query.branch_id ? Number(req.query.branch_id) : null,
    from,
    to,
  };
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toExcel(rows) {
  const headers = [
    'Date', 'Invoice', 'Customer', 'Products', 'Quantity', 'Sales Revenue',
    'Cost of Goods', 'Gross Profit', 'Payment Status', 'Outstanding',
  ];
  const body = rows.map((row) => [
    row.sold_at, row.invoice_number, row.customer_name, row.products, row.quantity,
    row.revenue, row.cogs, row.gross_profit, row.payment_status, row.outstanding_balance,
  ]);
  const headerXml = headers.map((cell) => `<Cell><Data ss:Type="String">${xmlEscape(cell)}</Data></Cell>`).join('');
  const rowXml = body.map((cells) => {
    const inner = cells.map((cell, index) => {
      const numeric = index >= 4 && index !== 8;
      const type = numeric && cell !== '' && Number.isFinite(Number(cell)) ? 'Number' : 'String';
      return `<Cell><Data ss:Type="${type}">${xmlEscape(cell)}</Data></Cell>`;
    }).join('');
    return `<Row>${inner}</Row>`;
  }).join('');
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Sales">
<Table>
<Row>${headerXml}</Row>
${rowXml}
</Table>
</Worksheet>
</Workbook>`;
}

async function getReport(req, res, next) {
  try {
    const report = await salesReport(reportRange(req));
    if (req.query.format === 'xls') {
      res.setHeader('Content-Type', 'application/vnd.ms-excel');
      res.setHeader('Content-Disposition', 'attachment; filename="hafisco-sales.xls"');
      return res.send(toExcel(report.rows));
    }
    if (req.query.format === 'csv') {
      const lines = [
        'Date,Invoice,Customer,Products,Quantity,Sales Revenue,Cost of Goods,Gross Profit,Payment Status,Outstanding',
        ...report.rows.map((row) => [
          row.sold_at, row.invoice_number, row.customer_name, row.products, row.quantity,
          row.revenue, row.cogs, row.gross_profit, row.payment_status, row.outstanding_balance,
        ].map((value) => {
          const text = String(value ?? '');
          return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        }).join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="hafisco-sales.csv"');
      return res.send(lines.join('\n'));
    }
    return res.json(report);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getCatalog,
  postCheckout,
  getSales,
  getCreditSales,
  getSale,
  postPayment,
  postReturn,
  postReverse,
  getReport,
};
