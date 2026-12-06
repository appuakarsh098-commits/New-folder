// TasteBox API server: serves the frontend and stores all data in data/db.json
const path = require('path');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { seed } = require('./seed');
const { sign, customerOnly, adminOnly } = require('./auth');

if (!db.get().foods.length) seed(); // first run: create demo data

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const STEP = Number(process.env.ORDER_STEP_MS) || 12000;
const ST = ['Order Placed', 'Order Confirmed', 'Food Preparing', 'Food Ready',
  'Picked Up by Delivery Partner', 'Out for Delivery', 'Reached Customer Location', 'Order Delivered'];
const METHODS = ['UPI', 'Google Pay', 'PhonePe', 'Paytm', 'Credit Card', 'Debit Card',
  'Net Banking', 'Cash on Delivery (COD)', 'Wallet'];
const pending = new Map(); // registrations waiting for OTP (memory only)

const uid = p => p + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
const fail = (status, message) => Object.assign(new Error(message), { status });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ---------- helpers ---------- */
const publicUser = u => {
  const a = db.get().addresses.filter(x => x.userId === u.id).pop();
  return { id: u.id, name: u.name, email: u.email, mobile: u.mobile, lastAddress: a ? a.address : null };
};

// Order stage is calculated from time (demo), but admin can push it forward
const stageOf = o => Math.max(o.statusOverride || 0, Math.min(7, Math.floor((Date.now() - o.placedAt) / STEP)));

const viewOrder = o => {
  const d = db.get();
  const stage = stageOf(o);
  return {
    ...o, stage, stageName: ST[stage],
    feedback: d.feedback.find(f => f.orderId === o.id) || null,
    userEmail: (d.users.find(u => u.id === o.userId) || {}).email || null
  };
};

function evalCoupon(code, subtotal, userId) {
  const d = db.get();
  const c = d.coupons.find(x => x.code === code && x.active);
  if (!c) throw fail(400, 'Invalid coupon code');
  if (c.firstOrderOnly && d.orders.some(o => o.userId === userId)) throw fail(400, `${code} is only valid on your first order`);
  if (subtotal < c.minOrder) throw fail(400, `Add ₹${c.minOrder - subtotal} more to use ${code}`);
  if (c.type === 'percent') return { discount: Math.round(subtotal * c.value / 100), freeDelivery: false };
  if (c.type === 'flat') return { discount: Math.min(c.value, subtotal), freeDelivery: false };
  return { discount: 0, freeDelivery: true };
}

// All prices are calculated on the server from the menu, never trusted from the browser
function cartTotals(u) {
  const d = db.get();
  const lines = u.cart.map(l => {
    const f = d.foods.find(x => x.id === l.foodId && x.available);
    if (!f) return null;
    const unitPrice = f.discountPrice ?? f.price;
    return { foodId: f.id, name: f.name, image: f.image, unitPrice, qty: l.qty, lineTotal: unitPrice * l.qty };
  }).filter(Boolean);
  const subtotal = lines.reduce((a, l) => a + l.lineTotal, 0);
  let discount = 0, freeDelivery = false, couponError = null;
  if (u.couponCode) {
    try {
      const r = evalCoupon(u.couponCode, subtotal, u.id);
      discount = r.discount; freeDelivery = r.freeDelivery;
    } catch (e) { couponError = e.message; }
  }
  const deliveryFee = subtotal > 0 && subtotal < 300 && !freeDelivery ? 40 : 0;
  const tax = Math.round((subtotal - discount) * 0.05);
  return { lines, couponError, totals: { subtotal, discount, deliveryFee, tax, total: subtotal - discount + deliveryFee + tax } };
}

const cartView = u => {
  const c = cartTotals(u);
  return { items: c.lines, totals: c.totals, coupon: u.couponCode, couponError: c.couponError };
};

function foodFields(b, base) {
  const name = String(b.name ?? base.name ?? '').trim();
  const price = Number(b.price ?? base.price);
  if (!name) throw fail(400, 'Food name is required');
  if (!(price > 0)) throw fail(400, 'Price must be a positive number');
  return {
    ...base, name, price,
    category: b.category ?? base.category,
    description: b.description ?? base.description ?? '',
    discountPrice: Number(b.discountPrice ?? base.discountPrice ?? price),
    veg: b.veg ?? base.veg ?? true,
    prepTime: Number(b.prepTime ?? base.prepTime ?? 20),
    image: b.image ?? base.image ?? '🍽️',
    available: b.available ?? base.available ?? true
  };
}

/* ---------- public ---------- */
app.get('/api/foods', (req, res) => res.json({ foods: db.get().foods.filter(f => f.available) }));
app.get('/api/coupons', (req, res) => res.json({ coupons: db.get().coupons.filter(c => c.active) }));

/* ---------- auth ---------- */
app.post('/api/auth/register', wrap(async (req, res) => {
  const { name, email, mobile, password, confirm } = req.body || {};
  const e = String(email || '').trim().toLowerCase();
  const d = db.get();
  if (!String(name || '').trim() || !/^\S+@\S+\.\S+$/.test(e) || !/^\d{10}$/.test(mobile || '') || String(password || '').length < 6)
    throw fail(400, 'Check details: valid email, 10-digit mobile, password 6+ characters');
  if (password !== confirm) throw fail(400, 'Passwords do not match');
  if (d.users.some(u => u.email === e || u.mobile === mobile)) throw fail(409, 'Email or mobile already registered');
  pending.set(e, { name: name.trim(), email: e, mobile, passwordHash: await bcrypt.hash(password, 10), otp: '1234', exp: Date.now() + 600000 });
  res.json({ message: 'Demo OTP sent. Use 1234 to verify.' });
}));

app.post('/api/auth/verify-otp', wrap((req, res) => {
  const e = String(req.body?.email || '').trim().toLowerCase();
  const p = pending.get(e);
  const d = db.get();
  if (!p || p.exp < Date.now()) throw fail(400, 'OTP expired. Please register again');
  if (String(req.body?.otp || '').trim() !== p.otp) throw fail(400, 'Wrong OTP');
  if (d.users.some(u => u.email === e || u.mobile === p.mobile)) throw fail(409, 'Account already exists');
  pending.delete(e);
  const user = { id: uid('U'), name: p.name, email: e, mobile: p.mobile, passwordHash: p.passwordHash, createdAt: Date.now(), cart: [], couponCode: null };
  d.users.push(user);
  db.save();
  res.status(201).json({ token: sign({ sub: user.id, role: 'customer' }), user: publicUser(user) });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const id = String(req.body?.identifier || '').trim().toLowerCase();
  const u = db.get().users.find(x => x.email === id || x.mobile === id);
  if (!u || !(await bcrypt.compare(String(req.body?.password || ''), u.passwordHash))) throw fail(401, 'Invalid credentials');
  res.json({ token: sign({ sub: u.id, role: 'customer' }), user: publicUser(u) });
}));

app.post('/api/auth/forgot', (req, res) => res.json({ message: 'Demo: reset link simulated. Password unchanged.' }));

app.post('/api/admin/login', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const a = db.get().admins.find(x => x.email === email);
  if (!a || !(await bcrypt.compare(String(req.body?.password || ''), a.passwordHash))) throw fail(401, 'Invalid admin credentials');
  res.json({ token: sign({ sub: a.id, role: 'admin' }) });
}));

/* ---------- customer: profile ---------- */
app.get('/api/me', customerOnly, (req, res) => res.json({ user: publicUser(req.user) }));

app.put('/api/me', customerOnly, wrap((req, res) => {
  const name = String(req.body?.name || '').trim(), mobile = String(req.body?.mobile || '');
  if (!name || !/^\d{10}$/.test(mobile)) throw fail(400, 'Valid name and 10-digit mobile needed');
  if (db.get().users.some(u => u.mobile === mobile && u.id !== req.user.id)) throw fail(409, 'Mobile already in use');
  req.user.name = name; req.user.mobile = mobile;
  db.save();
  res.json({ user: publicUser(req.user) });
}));

/* ---------- customer: cart and coupons (cart is saved per user) ---------- */
app.get('/api/cart', customerOnly, (req, res) => res.json(cartView(req.user)));

app.post('/api/cart/add', customerOnly, wrap((req, res) => {
  const id = Number(req.body?.foodId);
  if (!db.get().foods.some(x => x.id === id && x.available)) throw fail(404, 'Item not available');
  const l = req.user.cart.find(x => x.foodId === id);
  if (l) l.qty = Math.min(20, l.qty + 1); else req.user.cart.push({ foodId: id, qty: 1 });
  db.save();
  res.json(cartView(req.user));
}));

app.post('/api/cart/update', customerOnly, wrap((req, res) => {
  const id = Number(req.body?.foodId), q = Math.floor(Number(req.body?.qty));
  if (!(q >= 0)) throw fail(400, 'Invalid quantity');
  const u = req.user, l = u.cart.find(x => x.foodId === id);
  if (q === 0) u.cart = u.cart.filter(x => x.foodId !== id);
  else if (l) l.qty = Math.min(20, q);
  else u.cart.push({ foodId: id, qty: Math.min(20, q) });
  db.save();
  res.json(cartView(u));
}));

app.post('/api/cart/clear', customerOnly, (req, res) => {
  req.user.cart = []; req.user.couponCode = null; db.save();
  res.json(cartView(req.user));
});

app.post('/api/coupon', customerOnly, wrap((req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!code) throw fail(400, 'Enter a coupon code');
  evalCoupon(code, cartTotals(req.user).totals.subtotal, req.user.id); // throws if invalid
  req.user.couponCode = code; db.save();
  res.json(cartView(req.user));
}));

app.post('/api/coupon/remove', customerOnly, (req, res) => {
  req.user.couponCode = null; db.save();
  res.json(cartView(req.user));
});

/* ---------- customer: orders, payments, feedback ---------- */
app.post('/api/orders', customerOnly, wrap((req, res) => {
  const d = db.get(), u = req.user, b = req.body || {};
  const name = String(b.name || '').trim(), mobile = String(b.mobile || '').trim(), address = String(b.address || '').trim();
  if (!name || !/^\d{10}$/.test(mobile) || address.length < 8) throw fail(400, 'Enter name, 10-digit mobile and full address');
  if (!METHODS.includes(b.paymentMethod)) throw fail(400, 'Choose a payment method');
  const c = cartTotals(u);
  if (!c.lines.length) throw fail(400, 'Your cart is empty');
  if (c.couponError) throw fail(400, c.couponError);

  const payment = { id: uid('PAY'), orderId: null, userId: u.id, method: b.paymentMethod, transactionRef: uid('DEMO'), amount: c.totals.total, status: 'failed', createdAt: Date.now() };
  if (b.simulateFailure) {
    d.payments.push(payment); db.save();
    throw fail(402, 'Demo payment failed (simulated). Your cart is kept, try again.');
  }
  payment.status = b.paymentMethod.startsWith('Cash') ? 'pending' : 'success';

  const order = {
    id: 'TB' + Math.floor(100000 + Math.random() * 900000), userId: u.id,
    items: c.lines.map(l => ({ foodId: l.foodId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
    ...c.totals, couponCode: u.couponCode, address: { name, mobile, address },
    paymentMethod: b.paymentMethod, paymentStatus: payment.status, placedAt: Date.now(), statusOverride: 0
  };
  payment.orderId = order.id;
  d.orders.unshift(order);
  d.payments.push(payment);
  d.addresses = d.addresses.filter(x => !(x.userId === u.id && x.address === address));
  d.addresses.push({ id: uid('ADR'), userId: u.id, label: 'Delivery', address });
  u.cart = []; u.couponCode = null;
  db.save();
  res.status(201).json({ order: viewOrder(order) });
}));

app.get('/api/orders', customerOnly, (req, res) =>
  res.json({ orders: db.get().orders.filter(o => o.userId === req.user.id).map(viewOrder) }));

app.get('/api/orders/:id', customerOnly, (req, res) => {
  const o = db.get().orders.find(x => x.id === req.params.id && x.userId === req.user.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json({ order: viewOrder(o) });
});

app.post('/api/orders/:id/feedback', customerOnly, wrap((req, res) => {
  const d = db.get();
  const o = d.orders.find(x => x.id === req.params.id && x.userId === req.user.id);
  if (!o) throw fail(404, 'Order not found');
  if (stageOf(o) < 7) throw fail(400, 'Feedback opens after delivery');
  if (d.feedback.some(f => f.orderId === o.id)) throw fail(409, 'Feedback already submitted');
  const rate = n => { const v = Number(n); if (!Number.isInteger(v) || v < 1 || v > 5) throw fail(400, 'Ratings must be 1 to 5'); return v; };
  const b = req.body || {};
  const fb = { id: uid('FB'), orderId: o.id, userId: req.user.id, overall: rate(b.overall), food: rate(b.food), delivery: rate(b.delivery),
    comment: String(b.comment || '').trim().slice(0, 500), createdAt: Date.now() };
  d.feedback.push(fb); db.save();
  res.status(201).json({ feedback: fb });
}));

app.get('/api/payments', customerOnly, (req, res) =>
  res.json({ payments: db.get().payments.filter(p => p.userId === req.user.id) }));

app.get('/api/feedback', customerOnly, (req, res) =>
  res.json({ feedback: db.get().feedback.filter(f => f.userId === req.user.id) }));

/* ---------- admin ---------- */
app.get('/api/admin/dashboard', adminOnly, (req, res) => {
  const d = db.get(), os = d.orders.map(viewOrder);
  res.json({
    customers: d.users.length, orders: os.length,
    revenue: os.filter(o => o.paymentStatus === 'success').reduce((a, o) => a + o.total, 0),
    pending: os.filter(o => o.stage < 7).length, delivered: os.filter(o => o.stage === 7).length
  });
});

app.get('/api/admin/orders', adminOnly, (req, res) => res.json({ orders: db.get().orders.map(viewOrder) }));

app.post('/api/admin/orders/:id/advance', adminOnly, wrap((req, res) => {
  const o = db.get().orders.find(x => x.id === req.params.id);
  if (!o) throw fail(404, 'Order not found');
  o.statusOverride = Math.min(7, stageOf(o) + 1); db.save();
  res.json({ order: viewOrder(o) });
}));

app.get('/api/admin/users', adminOnly, (req, res) =>
  res.json({ users: db.get().users.map(u => ({ id: u.id, name: u.name, email: u.email, mobile: u.mobile, createdAt: u.createdAt })) }));

app.get('/api/admin/payments', adminOnly, (req, res) => res.json({ payments: db.get().payments }));

app.get('/api/admin/feedback', adminOnly, (req, res) => {
  const d = db.get();
  res.json({ feedback: d.feedback.map(f => ({ ...f, userEmail: (d.users.find(u => u.id === f.userId) || {}).email || null })) });
});

app.get('/api/admin/foods', adminOnly, (req, res) => res.json({ foods: db.get().foods }));

app.post('/api/admin/foods', adminOnly, wrap((req, res) => {
  const d = db.get();
  const id = Math.max(0, ...d.foods.map(f => f.id)) + 1;
  const f = foodFields(req.body || {}, { id, rating: 4, available: true });
  d.foods.push(f); db.save();
  res.status(201).json({ food: f });
}));

app.put('/api/admin/foods/:id', adminOnly, wrap((req, res) => {
  const f = db.get().foods.find(x => x.id === Number(req.params.id));
  if (!f) throw fail(404, 'Food item not found');
  Object.assign(f, foodFields(req.body || {}, f)); db.save();
  res.json({ food: f });
}));

app.delete('/api/admin/foods/:id', adminOnly, (req, res) => {
  const d = db.get(), id = Number(req.params.id);
  if (!d.foods.some(f => f.id === id)) return res.status(404).json({ error: 'Food item not found' });
  d.foods = d.foods.filter(f => f.id !== id); db.save();
  res.json({ ok: true });
});

/* ---------- static frontend and errors ---------- */
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Server error' : err.message });
});

app.listen(PORT, () => console.log(`TasteBox running at http://localhost:${PORT}`));
