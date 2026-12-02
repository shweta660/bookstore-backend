const express = require('express');
const bcrypt = require('bcryptjs');
const { transaction } = require('./db');
const { HttpError, toPositiveInt } = require('./errors');
const { signToken, requireAuth, requireAdmin } = require('./auth');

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

  app.get('/', (_req, res) => res.json({
    name: 'Bookstore API',
    status: 'running',
    try: ['/health', '/api/books', '/api/books?category=Technology', '/api/books?q=python'],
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
      .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
      .run(email, name, hash);
    const user = { id: Number(info.lastInsertRowid), email, name, role: 'customer' };
    res.status(201).json({ user, token: signToken(user) });
  }));

  app.post('/api/auth/login', wrap((req, res) => {
    const { email, password } = req.body || {};
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email || '');
    if (!row || !bcrypt.compareSync(password || '', row.password_hash)) {
      throw new HttpError(401, 'Invalid credentials');
    }
    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    res.json({ user, token: signToken(user) });
  }));

  // ---------- Books ----------
  app.get('/api/books', wrap((req, res) => {
    const { q, category, author } = req.query;
    const where = [];
    const params = [];
    if (q) {
      where.push('(title LIKE ? OR description LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    if (category) { where.push('category = ?'); params.push(category); }
    if (author) { where.push('author LIKE ?'); params.push(`%${author}%`); }
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const sql = `SELECT * FROM books ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY title LIMIT ? OFFSET ?`;
    res.json(db.prepare(sql).all(...params, limit, offset));
  }));

  app.get('/api/books/:id', wrap((req, res) => {
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(toPositiveInt(req.params.id, 'id'));
    if (!book) throw new HttpError(404, 'Book not found');
    res.json(book);
  }));

  function validateBook(b) {
    const { isbn, title, author, category, price_cents, stock } = b || {};
    if (!isbn || !title || !author || !category) {
      throw new HttpError(400, 'isbn, title, author and category are required');
    }
    if (!Number.isInteger(price_cents) || price_cents < 0) throw new HttpError(400, 'price_cents must be a non-negative integer');
    if (stock !== undefined && (!Number.isInteger(stock) || stock < 0)) throw new HttpError(400, 'stock must be a non-negative integer');
  }

  app.post('/api/books', requireAuth, requireAdmin, wrap((req, res) => {
    validateBook(req.body);
    const { isbn, title, author, category, description = '', price_cents, stock = 0 } = req.body;
    try {
      const info = db
        .prepare('INSERT INTO books (isbn, title, author, category, description, price_cents, stock) VALUES (?,?,?,?,?,?,?)')
        .run(isbn, title, author, category, description, price_cents, stock);
      res.status(201).json(db.prepare('SELECT * FROM books WHERE id = ?').get(Number(info.lastInsertRowid)));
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
    db.prepare('UPDATE books SET isbn=?, title=?, author=?, category=?, description=?, price_cents=?, stock=? WHERE id=?')
      .run(merged.isbn, merged.title, merged.author, merged.category, merged.description, merged.price_cents, merged.stock, id);
    res.json(db.prepare('SELECT * FROM books WHERE id = ?').get(id));
  }));

  app.delete('/api/books/:id', requireAuth, requireAdmin, wrap((req, res) => {
    const info = db.prepare('DELETE FROM books WHERE id = ?').run(toPositiveInt(req.params.id, 'id'));
    if (info.changes === 0) throw new HttpError(404, 'Book not found');
    res.status(204).end();
  }));

  // ---------- Cart ----------
  const cartFor = (userId) => {
    const items = db.prepare(`
      SELECT c.book_id, b.title, b.price_cents, c.quantity, b.price_cents * c.quantity AS line_cents
      FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ? ORDER BY b.title`).all(userId);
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

  app.delete('/api/cart/items/:bookId', requireAuth, wrap((req, res) => {
    db.prepare('DELETE FROM cart_items WHERE user_id=? AND book_id=?')
      .run(req.user.id, toPositiveInt(req.params.bookId, 'bookId'));
    res.json(cartFor(req.user.id));
  }));

  // ---------- Orders ----------
  app.post('/api/orders', requireAuth, wrap((req, res) => {
    const orderId = transaction(db, () => {
      const lines = db.prepare(`
        SELECT c.book_id, c.quantity, b.title, b.price_cents, b.stock
        FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ?`).all(req.user.id);
      if (lines.length === 0) throw new HttpError(400, 'Cart is empty');
      for (const l of lines) {
        if (l.quantity > l.stock) throw new HttpError(409, `Insufficient stock for "${l.title}"`);
      }
      const total = lines.reduce((s, l) => s + l.price_cents * l.quantity, 0);
      const { lastInsertRowid } = db
        .prepare('INSERT INTO orders (user_id, total_cents) VALUES (?, ?)').run(req.user.id, total);
      const insItem = db.prepare('INSERT INTO order_items (order_id, book_id, title, unit_price_cents, quantity) VALUES (?,?,?,?,?)');
      const decStock = db.prepare('UPDATE books SET stock = stock - ? WHERE id = ?');
      for (const l of lines) {
        insItem.run(lastInsertRowid, l.book_id, l.title, l.price_cents, l.quantity);
        decStock.run(l.quantity, l.book_id);
      }
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.user.id);
      return Number(lastInsertRowid);
    });
    res.status(201).json(orderWithItems(orderId));
  }));

  function orderWithItems(id) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) return null;
    order.items = db.prepare('SELECT book_id, title, unit_price_cents, quantity FROM order_items WHERE order_id = ?').all(id);
    return order;
  }

  app.get('/api/orders', requireAuth, wrap((req, res) => {
    const rows = req.user.role === 'admin'
      ? db.prepare('SELECT id FROM orders ORDER BY id DESC').all()
      : db.prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
    res.json(rows.map((r) => orderWithItems(r.id)));
  }));

  app.get('/api/orders/:id', requireAuth, wrap((req, res) => {
    const order = orderWithItems(toPositiveInt(req.params.id, 'id'));
    if (!order || (order.user_id !== req.user.id && req.user.role !== 'admin')) {
      throw new HttpError(404, 'Order not found');
    }
    res.json(order);
  }));

  app.patch('/api/orders/:id/status', requireAuth, requireAdmin, wrap((req, res) => {
    const id = toPositiveInt(req.params.id, 'id');
    const { status } = req.body || {};
    if (!['pending', 'paid', 'shipped', 'delivered', 'cancelled'].includes(status)) {
      throw new HttpError(400, 'Invalid status');
    }
    const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    if (info.changes === 0) throw new HttpError(404, 'Order not found');
    res.json(orderWithItems(id));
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
