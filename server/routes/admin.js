import { Router } from 'express';
import crypto from 'node:crypto';
import { db, writeAudit } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
const VALID_ROLES = new Set(['operator', 'supervisor', 'admin']);

router.use(requireAuth, requireRole('admin'));

router.get('/lines', (_req, res) => {
  const lines = db
    .prepare('SELECT id, code, name, area, active, created_at FROM production_lines ORDER BY code')
    .all();
  res.json(lines);
});

router.post('/lines', (req, res) => {
  const code = String(req.body?.code || '').trim();
  const name = String(req.body?.name || '').trim();
  const area = String(req.body?.area || '').trim();
  if (!code || !name || !area) {
    return res.status(400).json({ error: 'Code, name, and area are required.' });
  }

  const id = `LINE-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO production_lines (id, code, name, area, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `).run(id, code, name, area, now);
  } catch {
    return res.status(409).json({ error: 'A production line with that code already exists.' });
  }

  const line = db.prepare('SELECT * FROM production_lines WHERE id = ?').get(id);
  writeAudit(req.user, 'LINE_CREATE', 'production_line', id, { code, name, area });
  res.status(201).json(line);
});

router.patch('/lines/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM production_lines WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Production line not found.' });

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const area = req.body?.area !== undefined ? String(req.body.area).trim() : existing.area;
  const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;

  db.prepare('UPDATE production_lines SET name = ?, area = ?, active = ? WHERE id = ?')
    .run(name, area, active, req.params.id);

  const updated = db.prepare('SELECT * FROM production_lines WHERE id = ?').get(req.params.id);
  writeAudit(req.user, 'LINE_UPDATE', 'production_line', req.params.id, { name, area, active });
  res.json(updated);
});

router.get('/users', (_req, res) => {
  const users = db
    .prepare('SELECT id, email, name, role, active, created_at FROM users ORDER BY created_at DESC')
    .all();
  res.json(users);
});

router.patch('/users/:id/role', (req, res) => {
  const role = String(req.body?.role || '');
  const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : undefined;
  if (!VALID_ROLES.has(role)) return res.status(400).json({ error: 'Invalid role.' });

  const existing = db.prepare('SELECT id, email, role, active FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const nextActive = active !== undefined ? active : existing.active;
  db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?')
    .run(role, nextActive, req.params.id);

  writeAudit(req.user, 'USER_ROLE_UPDATE', 'user', req.params.id, {
    email: existing.email,
    from: existing.role,
    to: role,
    active: nextActive,
  });
  res.json({ id: existing.id, email: existing.email, role, active: nextActive });
});

router.get('/audit-logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const logs = db
    .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
    .all(limit);
  res.json(logs);
});

export default router;