const express = require('express');
const { searchCustomers } = require('../controllers/customersController');

const router = express.Router();
router.get('/', searchCustomers);
module.exports = router;
