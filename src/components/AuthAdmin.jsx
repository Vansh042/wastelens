import React, { useEffect, useState } from 'react';
import { Plus, Shield, X } from 'lucide-react';
import { apiFetch } from '../authClient.js';

export function LoginModal({ onClose, onLogin }) {
  const [email, setEmail] = useState('admin@wastelens.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async e => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onLogin(email, password);
      onClose();
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <div className="modal-icon"><Shield size={17} /></div>
            <h2>Sign in to WasteLens</h2>
            <p>Operator, supervisor, or admin credentials.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="full-field">Email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label className="full-field">Password<input type="password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
          </div>
          {error && <p className="muted" style={{ marginTop: 8 }}>{error}</p>}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AdminPanel({ onToast }) {
  const [lines, setLines] = useState([]);
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [lineForm, setLineForm] = useState({ code: '', name: '', area: '' });

  const load = async () => {
    const [l, u, a] = await Promise.all([
      apiFetch('/api/admin/lines'),
      apiFetch('/api/admin/users'),
      apiFetch('/api/admin/audit-logs?limit=50'),
    ]);
    if (l.ok) setLines(await l.json());
    if (u.ok) setUsers(await u.json());
    if (a.ok) setLogs(await a.json());
  };

  useEffect(() => { load(); }, []);

  const addLine = async e => {
    e.preventDefault();
    const res = await apiFetch('/api/admin/lines', { method: 'POST', body: JSON.stringify(lineForm) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return onToast(data.error || 'Could not create line.');
    setLineForm({ code: '', name: '', area: '' });
    onToast(`Created ${data.code} · ${data.name}`);
    load();
  };

  const toggleLine = async line => {
    const res = await apiFetch(`/api/admin/lines/${encodeURIComponent(line.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !line.active }),
    });
    if (res.ok) load();
  };

  const updateUser = async (u, role, active) => {
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(u.id)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role, active }),
    });
    if (res.ok) { onToast(`Updated ${u.email}`); load(); }
  };

  return (
    <section className="lower-grid" style={{ gridTemplateColumns: '1fr', gap: 18 }}>
      <article className="panel">
        <div className="panel-heading"><div><h2>Production lines</h2><p>Create lines and toggle active status</p></div></div>
        <form onSubmit={addLine} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <input required placeholder="Code (Line 06)" value={lineForm.code} onChange={e => setLineForm({ ...lineForm, code: e.target.value })} />
          <input required placeholder="Name (Coating)" value={lineForm.name} onChange={e => setLineForm({ ...lineForm, name: e.target.value })} />
          <input required placeholder="Area (Bay C)" value={lineForm.area} onChange={e => setLineForm({ ...lineForm, area: e.target.value })} />
          <button type="submit" className="button button-primary"><Plus size={15} /> Add line</button>
        </form>
        <div className="table-wrap"><table><thead><tr><th>CODE</th><th>NAME</th><th>AREA</th><th>STATUS</th><th></th></tr></thead><tbody>{lines.map(l => <tr key={l.id}><td><strong>{l.code}</strong></td><td>{l.name}</td><td>{l.area}</td><td>{l.active ? 'Active' : 'Inactive'}</td><td><button type="button" className="button button-quiet" onClick={() => toggleLine(l)}>{l.active ? 'Disable' : 'Enable'}</button></td></tr>)}</tbody></table></div>
      </article>
      <article className="panel">
        <div className="panel-heading"><div><h2>Users & roles</h2><p>Operator, supervisor, and admin RBAC</p></div></div>
        <div className="table-wrap"><table><thead><tr><th>EMAIL</th><th>NAME</th><th>ROLE</th><th>ACTIVE</th></tr></thead><tbody>{users.map(u => <tr key={u.id}><td>{u.email}</td><td>{u.name}</td><td><select value={u.role} onChange={e => updateUser(u, e.target.value, Boolean(u.active))}><option value="operator">operator</option><option value="supervisor">supervisor</option><option value="admin">admin</option></select></td><td><button type="button" className="button button-quiet" onClick={() => updateUser(u, u.role, !u.active)}>{u.active ? 'Active' : 'Disabled'}</button></td></tr>)}</tbody></table></div>
      </article>
      <article className="panel">
        <div className="panel-heading"><div><h2>Audit logs</h2><p>Security and mutation history</p></div></div>
        <div className="table-wrap"><table><thead><tr><th>ACTOR</th><th>ACTION</th><th>ENTITY</th><th>TIME</th></tr></thead><tbody>{logs.map(log => <tr key={log.id}><td>{log.actor_email}</td><td><span className="category-chip">{log.action}</span></td><td>{log.entity_type} · {log.entity_id}</td><td>{new Date(log.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>
      </article>
    </section>
  );
}