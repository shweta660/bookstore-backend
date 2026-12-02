const path = require('node:path');
const express = require('express');
const bcrypt = require('bcryptjs');
const { transaction } = require('./db');
const { HttpError, toPositiveInt } = require('./errors');
const { signToken, requireAuth, requireAdmin } = require('./auth');
const {
  POINT_VALUE_CENTS, WELCOME_POINTS, CANCEL_WINDOW_MS, chargeCard, addDays, parseSqliteUtc,
} = require('./payment');

const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'delivered', 'cancelled'];

function createApp(db) {
  const app = express();
  app.use(express.json());

  const wrap = (fn) => (req, res, next) => {
    try {
      fn(req, res, next);
    } catch (err) {
      next(err);
    }
  };

  // ---------- Static storefront + API docs ----------
  const root = path.join(__dirname, '..');
  app.use(express.static(path.join(root, 'public')));
  app.get('/openapi.yaml', (_req, res) => res.type('text/yaml').sendFile(path.join(root, 'openapi.yaml')));

  app.get('/api', (_req, res) => res.json({
    name: 'Bookstore API',
    status: 'running',
    spec: '/openapi.yaml',
    try: ['/health', '/api/books', '/api/categories', '/api/brands', '/api/books?q=python'],
  }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // ---------- Auth ----------
  app.post('/api/auth/register', wrap((req, res) => {
    const { email, name, password } = req.body || {};
    if (!email || !name || !password || password.length < 8) {
      throw new HttpError(400, 'email, name and password (min 8 chars) are required');
    }
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      throw new HttpError(409, 'Email already registered');
    }
    const hash = bcrypt.hashSync(password, 10);
    const info = db
      .prepare('INSERT INTO users (email, name, password_hash, gift_points) VALUES (?, ?, ?, ?)')
      .run(email, name, hash, WELCOME_POINTS);
    const user = { id: Number(info.lastInsertRowid), email, name, role: 'customer', gift_points: WELCOME_POINTS };
    res.status(201).json({ user, token: signToken(user) });
  }));

  app.post('/api/auth/login', wrap((req, res) => {
    const { email, password } = req.body || {};
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email || '');
    if (!row || !bcrypt.compareSync(password || '', row.password_hash)) {
      throw new HttpError(401, 'Invalid credentials');
    }
    const user = { id: row.id, email: row.email, name: row.name, role: row.role, gift_points: row.gift_points };
    res.json({ user, token: signToken(user) });
  }));

  app.get('/api/me', requireAuth, wrap((req, res) => {
    const u = db.prepare('SELECT id, email, name, role, gift_points FROM users WHERE id = ?').get(req.user.id);
    if (!u) throw new HttpError(401, 'User no longer exists');
    res.json({ ...u, point_value_cents: POINT_VALUE_CENTS });
  }));

  // ---------- Catalogue ----------
  const bookView = (b) => ({ ...b, estimated_delivery: addDays(new Date(), b.delivery_days) });

  app.get('/api/categories', wrap((_req, res) => {
    res.json(db.prepare('SELECT category AS name, COUNT(*) AS count FROM books GROUP BY category ORDER BY category').all());
  }));

  app.get('/api/brands', wrap((req, res) => {
    const { category } = req.query;
    const rows = category
      ? db.prepare('SELECT brand AS name, COUNT(*) AS count FROM books WHERE category = ? GROUP BY brand ORDER BY brand').all(category)
      : db.prepare('SELECT brand AS name, COUNT(*) AS count FROM books GROUP BY brand ORDER BY brand').all();
    res.json(rows);
  }));

  app.get('/api/books', wrap((req, res) => {
    const { q, category, author, brand } = req.query;
    const where = [];
    const params = [];
    if (q) {
      where.push('(title LIKE ? OR description LIKE ? OR author LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (category) { where.push('category = ?'); params.push(category); }
    if (brand) { where.push('brand = ?'); params.push(brand); }
    if (author) { where.push('author LIKE ?'); params.push(`%${author}%`); }
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const sql = `SELECT * FROM books ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY title LIMIT ? OFFSET ?`;
    res.json(db.prepare(sql).all(...params, limit, offset).map(bookView));
  }));

  app.get('/api/books/:id', wrap((req, res) => {
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(toPositiveInt(req.params.id, 'id'));
    if (!book) throw new HttpError(404, 'Book not found');
    res.json(bookView(book));
  }));

  // Related products: same author (strongest), then same category, then same brand.
  app.get('/api/books/:id/related', wrap((req, res) => {
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(toPositiveInt(req.params.id, 'id'));
    if (!book) throw new HttpError(404, 'Book not found');
    const rows = db.prepare(`
      SELECT *, (CASE WHEN author = ? THEN 3 ELSE 0 END)
              + (CASE WHEN category = ? THEN 2 ELSE 0 END)
              + (CASE WHEN brand = ? THEN 1 ELSE 0 END) AS score
      FROM books WHERE id != ? AND (author = ? OR category = ? OR brand = ?)
      ORDER BY score DESC, title LIMIT 4`)
      .all(book.author, book.category, book.brand, book.id, book.author, book.category, book.brand);
    res.json(rows.map(({ score, ...b }) => bookView(b)));
  }));

  function validateBook(b) {
    const { isbn, title, author, category, brand, price_cents, stock, delivery_days } = b || {};
    if (!isbn || !title || !author || !category || !brand) {
      throw new HttpError(400, 'isbn, title, author, category and brand are required');
    }
    if (!Number.isInteger(price_cents) || price_cents < 0) throw new HttpError(400, 'price_cents must be a non-negative integer');
    if (stock !== undefined && (!Number.isInteger(stock) || stock < 0)) throw new HttpError(400, 'stock must be a non-negative integer');
    if (delivery_days !== undefined && (!Number.isInteger(delivery_days) || delivery_days < 1)) {
      throw new HttpError(400, 'delivery_days must be a positive integer');
    }
  }

  app.post('/api/books', requireAuth, requireAdmin, wrap((req, res) => {
    const body = { brand: 'Independent', description: '', stock: 0, delivery_days: 3, ...req.body };
    validateBook(body);
    const { isbn, title, author, category, brand, description, price_cents, stock, delivery_days } = body;
    try {
      const info = db
        .prepare(`INSERT INTO books (isbn, title, author, category, brand, description, price_cents, stock, delivery_days)
                  VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(isbn, title, author, category, brand, description, price_cents, stock, delivery_days);
      res.status(201).json(bookView(db.prepare('SELECT * FROM books WHERE id = ?').get(Number(info.lastInsertRowid))));
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'ISBN already exists');
      throw err;
    }
  }));

  app.put('/api/books/:id', requireAuth, requireAdmin, wrap((req, res) => {
    const id = toPositiveInt(req.params.id, 'id');
    const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Book not found');
    const merged = { ...existing, ...req.body };
    validateBook(merged);
    db.prepare(`UPDATE books SET isbn=?, title=?, author=?, category=?, brand=?, description=?,
                price_cents=?, stock=?, delivery_days=? WHERE id=?`)
      .run(merged.isbn, merged.title, merged.author, merged.category, merged.brand, merged.description,
        merged.price_cents, merged.stock, merged.delivery_days, id);
    res.json(bookView(db.prepare('SELECT * FROM books WHERE id = ?').get(id)));
  }));

  app.delete('/api/books/:id', requireAuth, requireAdmin, wrap((req, res) => {
    const info = db.prepare('DELETE FROM books WHERE id = ?').run(toPositiveInt(req.params.id, 'id'));
    if (info.changes === 0) throw new HttpError(404, 'Book not found');
    res.status(204).end();
  }));

  // ---------- Cart ----------
  const cartFor = (userId) => {
    const items = db.prepare(`
      SELECT c.book_id, b.title, b.price_cents, c.quantity, b.price_cents * c.quantity AS line_cents,
             b.delivery_days
      FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ? ORDER BY b.title`).all(userId);
    const today = new Date();
    for (const i of items) {
      i.estimated_delivery = addDays(today, i.delivery_days);
      delete i.delivery_days;
    }
    return { items, total_cents: items.reduce((s, i) => s + i.line_cents, 0) };
  };

  app.get('/api/cart', requireAuth, wrap((req, res) => res.json(cartFor(req.user.id))));

  app.post('/api/cart/items', requireAuth, wrap((req, res) => {
    const bookId = toPositiveInt(req.body?.book_id, 'book_id');
    const qty = toPositiveInt(req.body?.quantity ?? 1, 'quantity');
    const book = db.prepare('SELECT stock FROM books WHERE id = ?').get(bookId);
    if (!book) throw new HttpError(404, 'Book not found');
    const current = db.prepare('SELECT quantity FROM cart_items WHERE user_id=? AND book_id=?').get(req.user.id, bookId);
    const newQty = (current?.quantity || 0) + qty;
    if (newQty > book.stock) throw new HttpError(409, `Only ${book.stock} in stock`);
    db.prepare(`INSERT INTO cart_items (user_id, book_id, quantity) VALUES (?,?,?)
                ON CONFLICT(user_id, book_id) DO UPDATE SET quantity = excluded.quantity`)
      .run(req.user.id, bookId, newQty);
    res.status(201).json(cartFor(req.user.id));
  }));

  // Set an absolute quantity for a line already in the cart.
  app.put('/api/cart/items/:bookId', requireAuth, wrap((req, res) => {
    const bookId = toPositiveInt(req.params.bookId, 'bookId');
    const qty = toPositiveInt(req.body?.quantity, 'quantity');
    const book = db.prepare('SELECT stock FROM books WHERE id = ?').get(bookId);
    if (!book) throw new HttpError(404, 'Book not found');
    if (qty > book.stock) throw new HttpError(409, `Only ${book.stock} in stock`);
    const info = db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND book_id = ?')
      .run(qty, req.user.id, bookId);
    if (info.changes === 0) throw new HttpError(404, 'Item not in cart');
    res.json(cartFor(req.user.id));
  }));

  app.delete('/api/cart/items/:bookId', requireAuth, wrap((req, res) => {
    db.prepare('DELETE FROM cart_items WHERE user_id=? AND book_id=?')
      .run(req.user.id, toPositiveInt(req.params.bookId, 'bookId'));
    res.json(cartFor(req.user.id));
  }));

  // ---------- Addresses ----------
  app.get('/api/addresses', requireAuth, wrap((req, res) => {
    res.json(db.prepare('SELECT * FROM addresses WHERE user_id = ? ORDER BY id').all(req.user.id));
  }));

  app.post('/api/addresses', requireAuth, wrap((req, res) => {
    const a = req.body || {};
    for (const f of ['full_name', 'line1', 'city', 'postal_code', 'country']) {
      if (typeof a[f] !== 'string' || !a[f].trim()) throw new HttpError(400, `${f} is required`);
    }
    const info = db.prepare(`INSERT INTO addresses (user_id, full_name, line1, line2, city, state, postal_code, country, phone)
                             VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(req.user.id, a.full_name, a.line1, a.line2 || '', a.city, a.state || '', a.postal_code, a.country, a.phone || '');
    res.status(201).json(db.prepare('SELECT * FROM addresses WHERE id = ?').get(Number(info.lastInsertRowid)));
  }));

  app.delete('/api/addresses/:id', requireAuth, wrap((req, res) => {
    const info = db.prepare('DELETE FROM addresses WHERE id = ? AND user_id = ?')
      .run(toPositiveInt(req.params.id, 'id'), req.user.id);
    if (info.changes === 0) throw new HttpError(404, 'Address not found');
    res.status(204).end();
  }));

  // ---------- Orders ----------
  function orderWithItems(id) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) return null;
    order.items = db.prepare('SELECT book_id, title, unit_price_cents, quantity FROM order_items WHERE order_id = ?').all(id);
    order.shipping_address = order.shipping_address ? JSON.parse(order.shipping_address) : null;
    const deadline = parseSqliteUtc(order.created_at) + CANCEL_WINDOW_MS;
    order.cancel_deadline = new Date(deadline).toISOString();
    order.cancellable = ['pending', 'paid'].includes(order.status) && Date.now() <= deadline;
    order.refunded_cents = order.status === 'cancelled' ? order.amount_paid_cents : 0;
    return order;
  }

  app.post('/api/orders', requireAuth, wrap((req, res) => {
    const { address_id, payment_method, card, points_to_redeem = 0 } = req.body || {};
    const points = points_to_redeem;
    if (!Number.isInteger(points) || points < 0) throw new HttpError(400, 'points_to_redeem must be a non-negative integer');
    const address = db.prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ?')
      .get(toPositiveInt(address_id, 'address_id'), req.user.id);
    if (!address) throw new HttpError(400, 'address_id does not match one of your addresses');

    const orderId = transaction(db, () => {
      const lines = db.prepare(`
        SELECT c.book_id, c.quantity, b.title, b.price_cents, b.stock, b.delivery_days
        FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ?`).all(req.user.id);
      if (lines.length === 0) throw new HttpError(400, 'Cart is empty');
      for (const l of lines) {
        if (l.quantity > l.stock) throw new HttpError(409, `Insufficient stock for "${l.title}"`);
      }
      const total = lines.reduce((s, l) => s + l.price_cents * l.quantity, 0);

      const balance = db.prepare('SELECT gift_points FROM users WHERE id = ?').get(req.user.id).gift_points;
      if (points > balance) throw new HttpError(400, `Not enough gift points (balance ${balance})`);
      const discount = points * POINT_VALUE_CENTS;
      if (discount > total) throw new HttpError(400, 'Redeemed points exceed the order total');
      const paid = total - discount;

      // Fully covered by points: no card needed. Otherwise charge; a decline rolls everything back.
      const payment = paid > 0
        ? { ...chargeCard(payment_method, card), method: payment_method }
        : { reference: null, last4: null, method: 'gift_points' };
      const earned = Math.floor(paid / 100); // 1 point per whole currency unit actually paid
      const eta = addDays(new Date(), Math.max(...lines.map((l) => l.delivery_days)));

      const { lastInsertRowid } = db.prepare(`
        INSERT INTO orders (user_id, total_cents, status, discount_cents, amount_paid_cents, points_redeemed,
                            points_earned, payment_method, card_last4, payment_ref, shipping_address, estimated_delivery)
        VALUES (?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(req.user.id, total, discount, paid, points, earned, payment.method, payment.last4, payment.reference,
          JSON.stringify({
            full_name: address.full_name, line1: address.line1, line2: address.line2, city: address.city,
            state: address.state, postal_code: address.postal_code, country: address.country, phone: address.phone,
          }), eta);
      const insItem = db.prepare('INSERT INTO order_items (order_id, book_id, title, unit_price_cents, quantity) VALUES (?,?,?,?,?)');
      const decStock = db.prepare('UPDATE books SET stock = stock - ? WHERE id = ?');
      for (const l of lines) {
        insItem.run(lastInsertRowid, l.book_id, l.title, l.price_cents, l.quantity);
        decStock.run(l.quantity, l.book_id);
      }
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.user.id);
      db.prepare('UPDATE users SET gift_points = gift_points - ? + ? WHERE id = ?').run(points, earned, req.user.id);
      return Number(lastInsertRowid);
    });
    res.status(201).json(orderWithItems(orderId));
  }));

  // Purchased books (excluding cancelled orders), most recently bought first.
  app.get('/api/orders/buy-again', requireAuth, wrap((req, res) => {
    const rows = db.prepare(`
      SELECT b.*, SUM(oi.quantity) AS times_bought, MAX(o.created_at) AS last_ordered
      FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN books b ON b.id = oi.book_id
      WHERE o.user_id = ? AND o.status != 'cancelled'
      GROUP BY b.id ORDER BY last_ordered DESC, b.id DESC`).all(req.user.id);
    res.json(rows.map((b) => ({ ...bookView(b), in_stock: b.stock > 0 })));
  }));

  app.get('/api/orders', requireAuth, wrap((req, res) => {
    const rows = req.user.role === 'admin'
      ? db.prepare('SELECT id FROM orders ORDER BY id DESC').all()
      : db.prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
    res.json(rows.map((r) => orderWithItems(r.id)));
  }));

  const visibleOrder = (req) => {
    const order = orderWithItems(toPositiveInt(req.params.id, 'id'));
    if (!order || (order.user_id !== req.user.id && req.user.role !== 'admin')) {
      throw new HttpError(404, 'Order not found');
    }
    return order;
  };

  app.get('/api/orders/:id', requireAuth, wrap((req, res) => res.json(visibleOrder(req))));

  // Cancel: restores stock, refunds redeemed points and takes back points earned from this order.
  function cancelOrder(order, { enforceWindow }) {
    if (order.status === 'cancelled') throw new HttpError(409, 'Order is already cancelled');
    if (!['pending', 'paid'].includes(order.status)) throw new HttpError(409, `Cannot cancel an order that is ${order.status}`);
    if (enforceWindow && Date.now() > parseSqliteUtc(order.created_at) + CANCEL_WINDOW_MS) {
      throw new HttpError(409, 'The 48-hour cancellation window has passed');
    }
    transaction(db, () => {
      db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
      const restock = db.prepare('UPDATE books SET stock = stock + ? WHERE id = ?');
      for (const i of order.items) restock.run(i.quantity, i.book_id);
      db.prepare('UPDATE users SET gift_points = MAX(0, gift_points + ? - ?) WHERE id = ?')
        .run(order.points_redeemed, order.points_earned, order.user_id);
    });
    return orderWithItems(order.id);
  }

  app.post('/api/orders/:id/cancel', requireAuth, wrap((req, res) => {
    res.json(cancelOrder(visibleOrder(req), { enforceWindow: req.user.role !== 'admin' }));
  }));

  app.patch('/api/orders/:id/status', requireAuth, requireAdmin, wrap((req, res) => {
    const order = visibleOrder(req);
    const { status } = req.body || {};
    if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');
    if (status === 'cancelled') return res.json(cancelOrder(order, { enforceWindow: false }));
    if (order.status === 'cancelled') throw new HttpError(409, 'A cancelled order cannot be changed');
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, order.id);
    res.json(orderWithItems(order.id));
  }));

  // ---------- Recommendations ----------
  // Score unpurchased in-stock books by affinity with what the user has bought (author > category > brand).
  // Users with no history get the best-selling titles overall.
  app.get('/api/recommendations', requireAuth, wrap((req, res) => {
    const bought = db.prepare(`
      SELECT b.id, b.author, b.category, b.brand, SUM(oi.quantity) AS qty
      FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN books b ON b.id = oi.book_id
      WHERE o.user_id = ? AND o.status != 'cancelled' GROUP BY b.id`).all(req.user.id);
    const limit = Math.min(Number(req.query.limit) || 4, 20);

    if (bought.length === 0) {
      const popular = db.prepare(`
        SELECT b.*, COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN oi.quantity END), 0) AS sold FROM books b
        LEFT JOIN order_items oi ON oi.book_id = b.id
        LEFT JOIN orders o ON o.id = oi.order_id AND o.status != 'cancelled'
        WHERE b.stock > 0 GROUP BY b.id ORDER BY sold DESC, b.title LIMIT ?`).all(limit);
      return res.json(popular.map(({ sold, ...b }) => ({ ...bookView(b), reason: 'Popular right now' })));
    }

    const weight = (key) => {
      const m = new Map();
      for (const b of bought) m.set(b[key], (m.get(b[key]) || 0) + b.qty);
      return m;
    };
    const authors = weight('author');
    const categories = weight('category');
    const brands = weight('brand');
    const owned = new Set(bought.map((b) => b.id));

    const ranked = db.prepare('SELECT * FROM books WHERE stock > 0').all()
      .filter((b) => !owned.has(b.id))
      .map((b) => {
        const score = 3 * (authors.get(b.author) || 0) + 2 * (categories.get(b.category) || 0) + (brands.get(b.brand) || 0);
        const reason = authors.has(b.author) ? `More by ${b.author}`
          : categories.has(b.category) ? `Because you bought ${b.category}` : `Because you bought from ${b.brand}`;
        return { ...bookView(b), score, reason };
      })
      .filter((b) => b.score > 0)
      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
      .slice(0, limit)
      .map(({ score, ...b }) => b);
    res.json(ranked);
  }));

  // ---------- Errors ----------
  app.use((_req, _res, next) => next(new HttpError(404, 'Route not found')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Internal server error' : err.message });
  });

  return app;
}

module.exports = { createApp };
