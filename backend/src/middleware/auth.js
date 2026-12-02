const { query } = require('../config/db');
const { hashToken } = require('../utils/password');

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Login required' });
    }
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.username, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP AND u.is_active = TRUE`,
      [hashToken(token)]
    );
    if (!rows.length) {
      return res.status(401).json({ error: 'Login expired. Sign in again.' });
    }
    req.user = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Login required' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do that.' });
    }
    return next();
  };
}

function canViewCosts(user) {
  return user && (user.role === 'admin' || user.role === 'manager');
}

module.exports = { requireAuth, requireRole, canViewCosts };
