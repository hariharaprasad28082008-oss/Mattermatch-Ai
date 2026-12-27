import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import QRCode from 'qrcode';

const { DATABASE_URL, JWT_SECRET, AI_URL, FRONTEND_URL } = process.env;
if (!JWT_SECRET) throw new Error('Set JWT_SECRET in backend/.env');
const db = new pg.Pool({ connectionString: DATABASE_URL });
const q = async (sql, args) => (await db.query(sql, args)).rows;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const upload = multer({ limits: { fileSize: 5e6 }, fileFilter: (r, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)) });
const app = express();
app.use(helmet(), cors({ origin: FRONTEND_URL }), express.json({ limit: '100kb' }), rateLimit({ windowMs: 60000, limit: 200 }));

const auth = (...roles) => (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').slice(7), JWT_SECRET); }
  catch { return res.status(401).json({ error: 'Please log in' }); }
  if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'Not allowed for your role' });
  next();
};
const session = u => ({ token: jwt.sign({ id: u.id, role: u.role }, JWT_SECRET, { expiresIn: '8h' }), user: { org: u.org, role: u.role } });
const ai = async (path, options) => {
  const r = await fetch(AI_URL + path, options).catch(() => null);
  if (!r?.ok) fail(502, 'AI service is unavailable');
  return r.json();
};
const ownListing = async (req) =>
  (await q('SELECT * FROM listings WHERE id=$1 AND supplier_id=$2', [req.params.id, req.user.id]))[0] || fail(404, 'Listing not found');

app.get('/api/health', async (req, res) => { await q('SELECT 1'); res.json({ database: true, ai: await ai('/health') }); });

app.post('/api/register', async (req, res) => {
  const { email, password, org, role, lat, lon } = req.body;
  if (!email?.includes('@') || password?.length < 8 || !password || !org || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) fail(400, 'Check all fields (password: 8+ characters)');
  const [u] = await q('INSERT INTO users(email,password_hash,org,role,location) VALUES($1,$2,$3,$4,ST_MakePoint($5,$6)) RETURNING *',
    [email.toLowerCase(), await bcrypt.hash(password, 10), org, role, lon, lat]);
  res.status(201).json(session(u));
});
app.post('/api/login', async (req, res) => {
  const [u] = await q('SELECT * FROM users WHERE email=$1', [String(req.body.email).toLowerCase()]);
  if (!u || !(await bcrypt.compare(String(req.body.password), u.password_hash))) fail(401, 'Wrong email or password');
  res.json(session(u));
});

app.get('/api/listings', auth(), async (req, res) => res.json(await q(
  `SELECT l.id,l.name,l.category,l.quantity,l.grade,l.purity,l.price,l.token,u.org,(l.supplier_id=$1) AS mine
   FROM listings l JOIN users u ON u.id=l.supplier_id ORDER BY l.id DESC`, [req.user.id])));
app.post('/api/listings', auth('supplier'), async (req, res) => {
  const { name, category, quantity, grade, purity, price } = req.body;
  if (!name || !category) fail(400, 'Name and category are required');
  res.status(201).json((await q('INSERT INTO listings(supplier_id,name,category,quantity,grade,purity,price) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [req.user.id, name, category, quantity, grade, purity === '' ? null : purity, price]))[0]);
});
app.post('/api/listings/:id/analyze', auth('supplier'), upload.single('image'), async (req, res) => {
  await ownListing(req);
  if (!req.file) fail(400, 'Choose a JPG, PNG or WebP image');
  const form = new FormData();
  form.append('image', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);
  const result = await ai('/classify', { method: 'POST', body: form });
  await q('UPDATE listings SET ai_result=$1 WHERE id=$2', [result, req.params.id]);
  res.json(result);
});
app.get('/api/listings/:id/matches', auth('supplier'), async (req, res) => {
  const listing = await ownListing(req);
  const candidates = await q(`SELECT r.*,u.org,ST_Distance(u.location,s.location)/1000 AS km
    FROM requirements r JOIN users u ON u.id=r.buyer_id JOIN users s ON s.id=$1`, [req.user.id]);
  res.json(await ai('/match', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listing, candidates }) }));
});
app.post('/api/requirements', auth('buyer', 'recycler'), async (req, res) => {
  const { category, quantity, min_grade, min_purity, max_price, max_km } = req.body;
  await q('INSERT INTO requirements(buyer_id,category,quantity,min_grade,min_purity,max_price,max_km) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [req.user.id, category, quantity, min_grade, min_purity, max_price, max_km]);
  res.status(201).json({ ok: true });
});

app.post('/api/transactions', auth('buyer', 'recycler'), async (req, res) => {
  const [t] = await q(`INSERT INTO transactions(listing_id,buyer_id,quantity)
    SELECT id,$2,$3 FROM listings WHERE id=$1 AND quantity>=$3 RETURNING id`, [req.body.listing_id, req.user.id, req.body.quantity]);
  if (!t) fail(400, 'Quantity is not available');
  await q(`INSERT INTO history(transaction_id,status) VALUES($1,'requested')`, [t.id]);
  res.status(201).json(t);
});
// current status -> [next status, who may set it]
const FLOW = {
  requested: [['under negotiation', 'S'], ['accepted', 'S'], ['cancelled', 'SB']],
  'under negotiation': [['accepted', 'S'], ['cancelled', 'SB']],
  accepted: [['ready for dispatch', 'S'], ['cancelled', 'SB']],
  'ready for dispatch': [['in transit', 'S']], 'in transit': [['delivered', 'S']], delivered: [['completed', 'B']]
};
const nextFor = (t, id) => (FLOW[t.status] || []).filter(([, who]) => who.includes(t.supplier_id === id ? 'S' : 'B')).map(([s]) => s);
const TX = `SELECT t.*,l.name,l.supplier_id FROM transactions t JOIN listings l ON l.id=t.listing_id`;
app.get('/api/transactions', auth(), async (req, res) => {
  const rows = await q(`${TX} WHERE t.buyer_id=$1 OR l.supplier_id=$1 ORDER BY t.id DESC`, [req.user.id]);
  res.json(rows.map(t => ({ ...t, next: nextFor(t, req.user.id) })));
});
app.patch('/api/transactions/:id', auth(), async (req, res) => {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const { rows: [t] } = await c.query(`${TX} WHERE t.id=$1 AND (t.buyer_id=$2 OR l.supplier_id=$2) FOR UPDATE`, [req.params.id, req.user.id]);
    const status = req.body.status;
    if (!t || !nextFor(t, req.user.id).includes(status)) fail(400, 'That status change is not allowed');
    // reserve stock on accept, return it if an accepted order is cancelled
    const delta = status === 'accepted' ? -t.quantity : status === 'cancelled' && t.status === 'accepted' ? t.quantity : 0;
    await c.query('UPDATE listings SET quantity=quantity+$1 WHERE id=$2', [delta, t.listing_id]);
    await c.query('UPDATE transactions SET status=$1 WHERE id=$2', [status, t.id]);
    await c.query('INSERT INTO history(transaction_id,status) VALUES($1,$2)', [t.id, status]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); }
});

app.get('/api/passport/:token', async (req, res) => {
  const [p] = await q('SELECT id,name,category,quantity,grade,purity,ai_result,created_at FROM listings WHERE token::text=$1', [req.params.token]);
  if (!p) fail(404, 'Passport not found');
  const events = await q('SELECT h.status,h.at FROM history h JOIN transactions t ON t.id=h.transaction_id WHERE t.listing_id=$1 ORDER BY h.at', [p.id]);
  res.json({ ...p, events, qr: await QRCode.toDataURL(`${FRONTEND_URL}/?passport=${req.params.token}`) });
});

app.get('/api/map', auth(), async (req, res) => res.json(await q(
  `SELECT org,role,round(ST_Y(location::geometry)::numeric,2)::float AS lat,round(ST_X(location::geometry)::numeric,2)::float AS lon FROM users`)));
app.get('/api/impact', auth(), async (req, res) => res.json((await q(`SELECT
  (SELECT count(*) FROM listings) AS listed, (SELECT count(*) FROM users) AS organisations,
  (SELECT count(*) FROM transactions WHERE status='completed') AS exchanges,
  (SELECT coalesce(sum(quantity),0) FROM transactions WHERE status='completed') AS kg`))[0]));

app.use((e, req, res, next) => {
  const status = e.status || (e.code?.startsWith('23') || e.code === '22P02' ? 400 : 500);
  if (status === 500) console.error(e);
  res.status(status).json({ error: e.status ? e.message : status === 400 ? 'Invalid or duplicate data' : 'Server error' });
});
app.listen(5000, () => console.log('API on http://localhost:5000'));
