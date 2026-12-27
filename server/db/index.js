import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { hashPassword } from '../middleware/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SQLITE_PATH || path.resolve(__dirname, '../data/wastelens.db');
const legacyJsonPath = process.env.DATA_PATH || path.resolve(__dirname, '../data/losses.json');

mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function writeAudit(actor, action, entityType, entityId, meta = {}) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, meta_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `AUD-${crypto.randomUUID().slice(0, 8)}`,
    actor?.id || null,
    actor?.email || 'system',
    action,
    entityType,
    entityId,
    JSON.stringify(meta),
    new Date().toISOString()
  );
}

export async function initDb() {
  const schemaSql = await readFile(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schemaSql);

  const hasMigration = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('001_initial');

  if (!hasMigration) {
    const now = new Date().toISOString();

    const defaultLines = [
      ['LINE-01', 'Line 01', 'Extrusion', 'Extrusion Bay', 1],
      ['LINE-02', 'Line 02', 'Molding', 'Molding Hall', 1],
      ['LINE-03', 'Line 03', 'Packaging', 'Packout Zone', 1],
      ['LINE-04', 'Line 04', 'Filling', 'Filling Bay', 1],
      ['LINE-05', 'Line 05', 'Assembly', 'Assembly Cell', 1],
    ];

    const insertLine = db.prepare(`
      INSERT OR IGNORE INTO production_lines (id, code, name, area, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const [id, code, name, area, active] of defaultLines) {
      insertLine.run(id, code, name, area, active, now);
    }

    const seedUsers = [
      ['USR-ADMIN', 'admin@wastelens.local', 'Plant Admin', 'admin', 'Admin@123'],
      ['USR-SUP', 'supervisor@wastelens.local', 'Shift Supervisor', 'supervisor', 'Super@123'],
      ['USR-OP', 'operator@wastelens.local', 'Line Operator', 'operator', 'Oper@123'],
    ];

    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users (id, email, name, role, password_hash, active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);
    for (const [id, email, name, role, plain] of seedUsers) {
      insertUser.run(id, email, name, role, hashPassword(plain), now);
    }

    if (existsSync(legacyJsonPath)) {
      const raw = (await readFile(legacyJsonPath, 'utf8')).replace(/^\uFEFF/, '');
      const legacyLosses = JSON.parse(raw);
      const lines = db.prepare('SELECT id, code, name FROM production_lines').all();

      const insertLoss = db.prepare(`
        INSERT OR IGNORE INTO loss_events
          (id, date, line_id, material, category, quantity, unit, cost, shift, status, note, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of legacyLosses) {
        const prefix = String(item.line || '').split('·')[0].trim();
        const match = lines.find(l => l.code === prefix || `${l.code} · ${l.name}` === item.line);
        const lineId = match ? match.id : 'LINE-01';
        insertLoss.run(
          item.id,
          item.date,
          lineId,
          item.material,
          item.category,
          Number(item.quantity || 0),
          item.unit || 'kg',
          Number(item.cost || 0),
          item.shift || 'Day',
          item.status || 'Investigating',
          item.note || '',
          'USR-ADMIN',
          now
        );
      }
    }

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run('001_initial', now);
    writeAudit({ id: 'USR-ADMIN', email: 'admin@wastelens.local' }, 'MIGRATE', 'schema', '001_initial', {
      source: existsSync(legacyJsonPath) ? 'losses.json' : 'seed',
    });
  }
}