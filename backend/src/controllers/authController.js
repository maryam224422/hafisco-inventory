const { query } = require('../config/db');
const { hashPassword, verifyPassword, newSessionToken, hashToken } = require('../utils/password');

const SESSION_DAYS = 7;

function publicUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    username: row.username,
    role: row.role,
  };
}

async function login(req, res, next) {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!username || !password) {
      return res.status(400).json({ error: 'Enter your username and password' });
    }
    const { rows } = await query(
      `SELECT id, full_name, username, password_hash, role, is_active
       FROM users WHERE LOWER(username) = ?`,
      [username]
    );
    const user = rows[0];
    if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Username or password is incorrect' });
    }
    const token = newSessionToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
    await query(
      'INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
      [user.id, hashToken(token), expires.toISOString()]
    );
    return res.json({ token, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
}

async function me(req, res) {
  res.json(req.user);
}

async function logout(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) {
      await query('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
    }
    return res.json({ message: 'Signed out' });
  } catch (err) {
    return next(err);
  }
}

module.exports = { login, me, logout };
