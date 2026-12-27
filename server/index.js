import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { db, initDb, writeAudit } from './db/index.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';

const app = express();
const PORT = process.env.PORT || 4000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VALID_STATUSES = new Set(['Investigating', 'Action planned', 'Resolved']);

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:4000')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, cb) {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('Origin not allowed by CORS'));
  },
}));
app.use(express.json({ limit: '1mb' }));

await initDb();

app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'WasteLens', db: 'sqlite' }));
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

app.get('/api/lines', (_req, res) => {
  const lines = db
    .prepare('SELECT id, code, name, area, active FROM production_lines WHERE active = 1 ORDER BY code')
    .all();
  res.json(lines);
});

function listLosses(filters = {}) {
  const rows = db.prepare(`
    SELECT
      e.id, e.date, e.material, e.category, e.quantity, e.unit, e.cost, e.shift, e.status, e.note,
      l.id AS line_id, (l.code || ' · ' || l.name) AS line
    FROM loss_events e
    JOIN production_lines l ON l.id = e.line_id
    ORDER BY e.date DESC, e.created_at DESC
  `).all();

  return rows.filter(r => {
    if (filters.line && r.line !== filters.line && r.line_id !== filters.line) return false;
    if (filters.category && r.category !== filters.category) return false;
    if (filters.status && r.status !== filters.status) return false;
    if (filters.q) {
      const q = String(filters.q).toLowerCase();
      const hay = `${r.id} ${r.line} ${r.material} ${r.category} ${r.note}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function buildTrendSeries(losses, days) {
  const byDate = new Map();
  for (const loss of losses) {
    byDate.set(loss.date, (byDate.get(loss.date) || 0) + Number(loss.cost || 0));
  }
  const latest = [...byDate.keys()].sort().at(-1) || new Date().toISOString().slice(0, 10);
  const anchor = new Date(`${latest}T00:00:00Z`);
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(anchor);
    d.setUTCDate(anchor.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    series.push({ day: label, date: iso, loss: byDate.get(iso) || 0 });
  }
  return series;
}

app.get('/api/losses', (req, res) => {
  res.json(listLosses(req.query));
});

app.post('/api/losses', requireAuth, requireRole('operator', 'supervisor', 'admin'), (req, res) => {
  const { lineId, line, material, category, quantity, unit, cost, shift, note } = req.body || {};
  const qty = Number(quantity);
  const amt = Number(cost);
  if (!material || !category || !shift || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(amt) || amt < 0) {
    return res.status(400).json({ error: 'Provide line, material, category, shift, and valid quantity/cost.' });
  }

  const lineRow = lineId
    ? db.prepare('SELECT id, code, name FROM production_lines WHERE id = ?').get(lineId)
    : db.prepare("SELECT id, code, name FROM production_lines WHERE (code || ' · ' || name) = ? OR code = ?").get(line, line);

  if (!lineRow) return res.status(400).json({ error: 'Invalid production line.' });

  const id = `WL-${crypto.randomInt(1000, 9999)}`;
  const date = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO loss_events
      (id, date, line_id, material, category, quantity, unit, cost, shift, status, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Investigating', ?, ?, ?)
  `).run(
    id, date, lineRow.id, String(material).trim(), String(category).trim(),
    qty, String(unit || 'kg').trim(), amt, String(shift).trim(),
    String(note || '').trim(), req.user.id, now
  );

  writeAudit(req.user, 'LOSS_CREATE', 'loss_event', id, { lineId: lineRow.id, cost: amt });
  res.status(201).json({
    id, date, lineId: lineRow.id, line: `${lineRow.code} · ${lineRow.name}`,
    material: String(material).trim(), category: String(category).trim(),
    quantity: qty, unit: String(unit || 'kg').trim(), cost: amt,
    shift: String(shift).trim(), status: 'Investigating', note: String(note || '').trim(),
  });
});

app.patch('/api/losses/:id', requireAuth, requireRole('supervisor', 'admin'), (req, res) => {
  const existing = db.prepare('SELECT id, status FROM loss_events WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Loss event not found.' });
  if (!VALID_STATUSES.has(req.body?.status)) return res.status(400).json({ error: 'Invalid status.' });

  db.prepare('UPDATE loss_events SET status = ? WHERE id = ?').run(req.body.status, req.params.id);
  writeAudit(req.user, 'LOSS_STATUS_UPDATE', 'loss_event', req.params.id, {
    from: existing.status,
    to: req.body.status,
  });

  const updated = listLosses().find(r => r.id === req.params.id);
  res.json(updated);
});

app.delete('/api/losses/:id', requireAuth, requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT id, cost FROM loss_events WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Loss event not found.' });

  db.prepare('DELETE FROM loss_events WHERE id = ?').run(req.params.id);
  writeAudit(req.user, 'LOSS_DELETE', 'loss_event', req.params.id, { cost: existing.cost });
  res.status(204).send();
});

app.get('/api/insights', (req, res) => {
  const days = Number(req.query.days) === 30 ? 30 : 7;
  const losses = listLosses();
  const byLine = new Map();
  const byMaterial = new Map();
  const byCategory = new Map();
  const byShift = new Map();

  for (const r of losses) {
    const cost = Number(r.cost || 0);
    byLine.set(r.line, (byLine.get(r.line) || 0) + cost);
    byMaterial.set(r.material, (byMaterial.get(r.material) || 0) + cost);
    byCategory.set(r.category, (byCategory.get(r.category) || 0) + cost);
    byShift.set(r.shift, (byShift.get(r.shift) || 0) + cost);
  }

  const top = map => [...map.entries()].sort((a, b) => b[1] - a[1])[0];
  const [line, lineCost] = top(byLine) || ['No data', 0];
  const [material, materialCost] = top(byMaterial) || ['No data', 0];
  const [category, categoryCost] = top(byCategory) || ['No data', 0];
  const [shift, shiftCost] = top(byShift) || ['No data', 0];
  const totalCost = losses.reduce((s, r) => s + Number(r.cost || 0), 0);

  res.json({
    totalCost,
    lossCount: losses.length,
    topLine: { name: line, cost: lineCost },
    topMaterial: { name: material, cost: materialCost },
    topCategory: { name: category, cost: categoryCost },
    byLine: [...byLine.entries()].map(([name, cost]) => ({ name: name.split(' · ')[0], fullName: name, cost })).sort((a, b) => b.cost - a.cost),
    byCategory: [...byCategory.entries()].map(([name, value]) => ({ name, value })),
    trendSeries: buildTrendSeries(losses, days),
    actions: [
      { id: 'a1', priority: 'High impact', title: `${line.split(' · ')[0]} is your largest loss pocket`, detail: `${line} accounts for $${lineCost.toLocaleString()} in recorded losses.`, impact: `$${Math.round(lineCost * 0.3).toLocaleString()} recoverable`, color: 'mint' },
      { id: 'a2', priority: 'Pattern detected', title: `${shift} shift is driving the most loss`, detail: `${shift} shift represents $${shiftCost.toLocaleString()} of recorded impact.`, impact: `${totalCost ? Math.round((shiftCost / totalCost) * 100) : 0}% of impact`, color: 'amber' },
      { id: 'a3', priority: 'Material watch', title: `${material} needs a closer look`, detail: `${category} is the highest-cost loss type at $${categoryCost.toLocaleString()}.`, impact: `$${materialCost.toLocaleString()} exposed`, color: 'blue' },
    ],
  });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

if (process.env.NODE_ENV === 'production') {
  const web = path.resolve(__dirname, '../dist');
  app.use(express.static(web));
  app.get('*', (_req, res) => res.sendFile(path.join(web, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, () => console.log(`WasteLens API listening on port ${PORT}`));