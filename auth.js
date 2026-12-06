// Token signing and authorization middleware
const jwt = require('jsonwebtoken');
const db = require('./db');

const SECRET = process.env.JWT_SECRET || 'tastebox-demo-secret-change-me';

const sign = payload => jwt.sign(payload, SECRET, { expiresIn: '7d' });

function verify(req, role) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  try {
    const p = jwt.verify(token, SECRET);
    return p.role === role ? p : null;
  } catch {
    return null;
  }
}

// Only a logged-in customer can reach this route, and only their own data is attached
function customerOnly(req, res, next) {
  const p = verify(req, 'customer');
  const user = p && db.get().users.find(u => u.id === p.sub);
  if (!user) return res.status(401).json({ error: 'Please log in' });
  req.user = user;
  next();
}

// Only a logged-in admin can reach this route
function adminOnly(req, res, next) {
  const p = verify(req, 'admin');
  if (!p) return res.status(401).json({ error: 'Admin login required' });
  req.admin = p;
  next();
}

module.exports = { sign, customerOnly, adminOnly };
