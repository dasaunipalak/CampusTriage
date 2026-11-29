const { randomBytes, createHash, scryptSync, timingSafeEqual } = require('node:crypto');

const COOKIE = 'campustriage_admin';
const MAX_AGE = 12 * 60 * 60;
const digest = token => createHash('sha256').update(token).digest('hex');
function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
function verifyPassword(password, encoded) {
  const [salt, hash] = String(encoded || '').split(':');
  if (!salt || !/^[a-f0-9]{128}$/i.test(hash || '') || typeof password !== 'string' || password.length > 1024) return false;
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
function mountAdminAuth(app, { db, now, adminUsername = process.env.ADMIN_USERNAME,
  adminPasswordHash = process.env.ADMIN_PASSWORD_HASH, appOrigin = null, secureCookies = false }) {
  const cookieOptions = req => `Path=/; HttpOnly; SameSite=Strict${(secureCookies || req.secure) ? '; Secure' : ''}`;
  const readToken = req => (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  function requireAdmin(req, res, next) {
    const token = readToken(req);
    const session = token && db.prepare('SELECT * FROM admin_sessions WHERE token_hash = ? AND expires_at > ?').get(digest(token), now().getTime());
    if (!session || !adminUsername || session.username !== adminUsername) return res.status(401).json({ error: 'Admin login required.' });
    req.admin = { username: session.username };
    next();
  }
  // Same-origin browser mutations plus a strict cookie prevent cross-site admin actions.
  function sameOrigin(req, res, next) {
    const origin = req.headers.origin;
    if (origin && origin !== (appOrigin || `${req.protocol}://${req.get('host')}`)) return res.status(403).json({ error: 'Cross-origin admin request rejected.' });
    next();
  }
  const attempts = new Map();
  app.use('/api/auth/admin', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.post('/api/auth/admin/login', sameOrigin, (req, res) => {
    if (!adminUsername || !adminPasswordHash) return res.status(503).json({ error: 'Admin access is not configured. Contact the project administrator.' });
    const time = now().getTime();
    const address = req.ip;
    for (const [ip, entry] of attempts) if (entry.resetAt <= time) attempts.delete(ip);
    let bucket = attempts.get(address);
    if (!bucket) {
      if (attempts.size >= 10000) return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
      bucket = { count: 0, resetAt: time + 60000 }; attempts.set(address, bucket);
    }
    if (++bucket.count > 10) { res.set('Retry-After', String(Math.ceil((bucket.resetAt - time) / 1000))); return res.status(429).json({ error: 'Too many login attempts. Try again in a minute.' }); }
    // Verify the password even when the username differs.
    const valid = verifyPassword(req.body?.password, adminPasswordHash);
    if (!valid || req.body?.username !== adminUsername) return res.status(401).json({ error: 'Invalid admin username or password.' });
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(time);
    db.prepare('INSERT INTO admin_sessions (token_hash, username, expires_at) VALUES (?, ?, ?)').run(digest(token), adminUsername, time + MAX_AGE * 1000);
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${cookieOptions(req)}; Max-Age=${MAX_AGE}`);
    res.json({ admin: { username: adminUsername } });
  });
  app.get('/api/auth/admin/me', requireAdmin, (req, res) => res.json({ admin: req.admin }));
  app.post('/api/auth/admin/logout', sameOrigin, requireAdmin, (req, res) => {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(digest(readToken(req)));
    res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieOptions(req)}; Max-Age=0`);
    res.json({ message: 'Logged out.' });
  });
  return { requireAdmin, sameOrigin };
}
module.exports = { mountAdminAuth, hashPassword, verifyPassword };
