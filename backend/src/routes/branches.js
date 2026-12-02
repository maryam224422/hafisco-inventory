const express = require('express');
const { requireRole } = require('../middleware/auth');
const {
  listBranches,
  createBranch,
  updateBranch,
  updateCompany,
  transferStock,
} = require('../controllers/branchesController');

const router = express.Router();

router.get('/', listBranches);
router.post('/transfer', requireRole('admin', 'manager'), transferStock);
router.put('/company', requireRole('admin'), updateCompany);
router.post('/', requireRole('admin'), createBranch);
router.put('/:id', requireRole('admin'), updateBranch);

module.exports = router;
