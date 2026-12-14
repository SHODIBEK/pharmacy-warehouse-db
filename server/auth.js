const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'change-me-in-.env';

function sign(user) {
  return jwt.sign({ id: user.employee_id, role: user.role, name: user.full_name }, SECRET, { expiresIn: '8h' });
}

// Проверка токена из заголовка Authorization: Bearer <token>
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Требуется вход в систему' });
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Сессия истекла, войдите заново' });
  }
}

// Ограничение по ролям: allow('admin', 'pharmacist')
const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Недостаточно прав для этой операции' });

module.exports = { sign, requireAuth, allow };
