import { Router } from 'express';
import crypto from 'node:crypto';
import { db, writeAudit } from '../db/index.js';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../middleware/auth.js';

const router = Router();

router.post('/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const user = db
    .prepare('SELECT id, email, name, role, password_hash, active FROM users WHERE lower(email) = ?')
    .get(email);

  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials.' });
  }

  const token = signToken(user);
  writeAudit(user, 'AUTH_LOGIN', 'user', user.id, { email: user.email });
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
  });
});

router.post('/register', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  if (!email || !name || password.length < 8) {
    return res.status(400).json({ error: 'Name, email, and an 8+ character password are required.' });
  }

  const exists = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(email);
  if (exists) return res.status(409).json({ error: 'Email is already registered.' });

  const id = `USR-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO users (id, email, name, role, password_hash, active, created_at)
    VALUES (?, ?, ?, 'operator', ?, 1, ?)
  `).run(id, email, name, hashPassword(password), now);

  const user = { id, email, name, role: 'operator' };
  writeAudit(user, 'AUTH_REGISTER', 'user', id, { email });
  res.status(201).json({ token: signToken(user), user });
});

router.get('/me', requireAuth, (req, res) => {
  const user = db
    .prepare('SELECT id, email, name, role, active FROM users WHERE id = ?')
    .get(req.user.id);
  if (!user || !user.active) return res.status(401).json({ error: 'Account inactive.' });
  res.json({ user });
});

export default router;