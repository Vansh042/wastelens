import express from 'express';
import cors from 'cors';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const app = express();
const PORT = process.env.PORT || 4000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataPath = process.env.DATA_PATH || path.join(__dirname, 'data', 'losses.json');
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const seed = [
  { id: 'WL-2048', date: '2025-02-24', line: 'Line 04 · Filling', material: 'PET Resin', category: 'Material scrap', quantity: 186, unit: 'kg', cost: 1290, shift: 'Night', status: 'Investigating', note: 'Higher-than-usual trim waste after mold changeover.' },
  { id: 'WL-2047', date: '2025-02-24', line: 'Line 02 · Molding', material: 'Aluminum 6061', category: 'Rework', quantity: 42, unit: 'pcs', cost: 980, shift: 'Day', status: 'Action planned', note: 'Dimensional rework concentrated on cavity 3.' },
  { id: 'WL-2046', date: '2025-02-23', line: 'Line 01 · Extrusion', material: 'HDPE Granules', category: 'Material scrap', quantity: 320, unit: 'kg', cost: 2240, shift: 'Night', status: 'Investigating', note: 'Start-up scrap increased on the night shift.' },
  { id: 'WL-2045', date: '2025-02-23', line: 'Line 05 · Assembly', material: 'Copper Wire', category: 'Unplanned downtime', quantity: 54, unit: 'min', cost: 1680, shift: 'Day', status: 'Resolved', note: 'Feeder jam cleared; preventive check completed.' },
  { id: 'WL-2044', date: '2025-02-22', line: 'Line 04 · Filling', material: 'PET Resin', category: 'Quality defect', quantity: 74, unit: 'kg', cost: 840, shift: 'Night', status: 'Investigating', note: 'Seal failures and inconsistent fill weights.' },
  { id: 'WL-2043', date: '2025-02-21', line: 'Line 03 · Packaging', material: 'Corrugated Board', category: 'Material scrap', quantity: 215, unit: 'pcs', cost: 710, shift: 'Day', status: 'Action planned', note: 'Misaligned guides damaged finished cartons.' },
  { id: 'WL-2042', date: '2025-02-20', line: 'Line 02 · Molding', material: 'Aluminum 6061', category: 'Quality defect', quantity: 31, unit: 'pcs', cost: 735, shift: 'Night', status: 'Investigating', note: 'Surface pitting appeared after coolant refill.' },
  { id: 'WL-2041', date: '2025-02-19', line: 'Line 01 · Extrusion', material: 'HDPE Granules', category: 'Unplanned downtime', quantity: 68, unit: 'min', cost: 1250, shift: 'Day', status: 'Resolved', note: 'Temperature sensor was out of calibration.' },
];

async function loadLosses() {
  try { return JSON.parse(await readFile(dataPath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await mkdir(path.dirname(dataPath), { recursive: true });
    await saveLosses(seed);
    return seed;
  }
}
async function saveLosses(losses) {
  await mkdir(path.dirname(dataPath), { recursive: true });
  await writeFile(dataPath, JSON.stringify(losses, null, 2));
}

function analyze(losses) {
  const byLine = new Map();
  const byMaterial = new Map();
  const byCategory = new Map();
  const shifts = new Map();
  for (const loss of losses) {
    byLine.set(loss.line, (byLine.get(loss.line) || 0) + Number(loss.cost));
    byMaterial.set(loss.material, (byMaterial.get(loss.material) || 0) + Number(loss.cost));
    byCategory.set(loss.category, (byCategory.get(loss.category) || 0) + Number(loss.cost));
    shifts.set(loss.shift, (shifts.get(loss.shift) || 0) + Number(loss.cost));
  }
  const top = map => [...map.entries()].sort((a, b) => b[1] - a[1])[0];
  const [line, lineCost] = top(byLine) || ['No data', 0];
  const [material, materialCost] = top(byMaterial) || ['No data', 0];
  const [category, categoryCost] = top(byCategory) || ['No data', 0];
  const [shift, shiftCost] = top(shifts) || ['No data', 0];
  const total = losses.reduce((sum, item) => sum + Number(item.cost || 0), 0);
  const actions = [
    { id: 'a1', priority: 'High impact', title: `${line.split(' · ')[0]} is your largest loss pocket`, detail: `${line} accounts for $${lineCost.toLocaleString()} in recorded losses. Run a focused 5-why with the shift lead and compare setup parameters.`, impact: `$${Math.round(lineCost * 0.3).toLocaleString()} recoverable`, color: 'mint' },
    { id: 'a2', priority: 'Pattern detected', title: `${shift} shift is driving the most loss`, detail: `${shift} shift represents $${shiftCost.toLocaleString()} of recorded impact. Compare staffing, handover notes, and machine settings with the other shift.`, impact: `${total ? Math.round(shiftCost / total * 100) : 0}% of impact`, color: 'amber' },
    { id: 'a3', priority: 'Material watch', title: `${material} needs a closer look`, detail: `${category} is the highest-cost loss type at $${categoryCost.toLocaleString()}. Check incoming material lots and first-piece inspection records.`, impact: `$${materialCost.toLocaleString()} exposed`, color: 'blue' },
  ];
  return { totalCost: total, lossCount: losses.length, topLine: { name: line, cost: lineCost }, topMaterial: { name: material, cost: materialCost }, topCategory: { name: category, cost: categoryCost }, byLine: [...byLine.entries()].map(([name, cost]) => ({ name: name.split(' · ')[0], fullName: name, cost })).sort((a, b) => b.cost - a.cost), byCategory: [...byCategory.entries()].map(([name, value]) => ({ name, value })), actions };
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'WasteLens' }));
app.get('/api/losses', async (_req, res, next) => { try { res.json(await loadLosses()); } catch (error) { next(error); } });
app.post('/api/losses', async (req, res, next) => {
  try {
    const { line, material, category, quantity, unit, cost, shift, note } = req.body;
    if (![line, material, category, shift].every(value => typeof value === 'string' && value.trim()) || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0 || !Number.isFinite(Number(cost)) || Number(cost) < 0) return res.status(400).json({ error: 'Add a line, material, loss type, shift, and valid quantity and cost.' });
    const losses = await loadLosses();
    const loss = { id: `WL-${crypto.randomInt(1000, 9999)}`, date: new Date().toISOString().slice(0, 10), line: line.trim(), material: material.trim(), category: category.trim(), quantity: Number(quantity), unit: unit || 'kg', cost: Number(cost), shift: shift.trim(), status: 'Investigating', note: String(note || '').trim() };
    losses.unshift(loss); await saveLosses(losses); res.status(201).json(loss);
  } catch (error) { next(error); }
});
app.patch('/api/losses/:id', async (req, res, next) => {
  try {
    const losses = await loadLosses(); const loss = losses.find(item => item.id === req.params.id);
    if (!loss) return res.status(404).json({ error: 'Loss event not found.' });
    if (!['Investigating', 'Action planned', 'Resolved'].includes(req.body.status)) return res.status(400).json({ error: 'Choose a valid status.' });
    loss.status = req.body.status; await saveLosses(losses); res.json(loss);
  } catch (error) { next(error); }
});
app.get('/api/insights', async (_req, res, next) => { try { res.json(analyze(await loadLosses())); } catch (error) { next(error); } });

if (process.env.NODE_ENV === 'production') {
  const web = path.resolve(__dirname, '../dist');
  app.use(express.static(web));
  app.get('*', (_req, res) => res.sendFile(path.join(web, 'index.html')));
}
app.use((error, _req, res, _next) => { console.error(error); res.status(500).json({ error: 'Something went wrong while processing this request.' }); });
app.listen(PORT, () => console.log(`WasteLens API listening on port ${PORT}`));
