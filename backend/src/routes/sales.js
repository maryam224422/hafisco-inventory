const express = require('express');
const { requireRole } = require('../middleware/auth');
const {
  getCatalog,
  postCheckout,
  getSales,
  getCreditSales,
  getSale,
  postPayment,
  postReturn,
  postReverse,
  getReport,
} = require('../controllers/salesController');

const router = express.Router();
const managers = requireRole('admin', 'manager');

router.get('/catalog', getCatalog);
router.get('/credit', getCreditSales);
router.get('/reports', managers, getReport);
router.post('/checkout', postCheckout);
router.get('/', getSales);
router.get('/:id', getSale);
router.post('/:id/payments', postPayment);
router.post('/:id/returns', managers, postReturn);
router.post('/:id/reverse', managers, postReverse);

module.exports = router;
