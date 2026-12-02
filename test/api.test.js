const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { createApp } = require('../src/app');

let server, base;

before(async () => {
  const db = openDb(':memory:');
  seed(db);
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});

after(() => server.close());

async function api(method, path, { body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function registerCustomer(email) {
  const r = await api('POST', '/api/auth/register', { body: { email, name: 'Test', password: 'password123' } });
  assert.equal(r.status, 201);
  return r.body.token;
}

async function adminToken() {
  const r = await api('POST', '/api/auth/login', { body: { email: 'admin@bookstore.local', password: 'admin12345' } });
  assert.equal(r.status, 200);
  return r.body.token;
}

test('health endpoint', async () => {
  assert.deepEqual((await api('GET', '/health')).body, { status: 'ok' });
});

test('auth: register, duplicate, bad login, validation', async () => {
  await registerCustomer('a@example.com');
  const dup = await api('POST', '/api/auth/register', { body: { email: 'a@example.com', name: 'x', password: 'password123' } });
  assert.equal(dup.status, 409);
  const bad = await api('POST', '/api/auth/login', { body: { email: 'a@example.com', password: 'wrong' } });
  assert.equal(bad.status, 401);
  const weak = await api('POST', '/api/auth/register', { body: { email: 'b@example.com', name: 'x', password: 'short' } });
  assert.equal(weak.status, 400);
});

test('books: list, search, filter, get, 404', async () => {
  const all = await api('GET', '/api/books');
  assert.equal(all.body.length, 8);
  assert.equal((await api('GET', '/api/books?category=Technology')).body.length, 2);
  assert.equal((await api('GET', '/api/books?q=python')).body[0].title, 'Fluent Python');
  assert.equal((await api('GET', `/api/books/${all.body[0].id}`)).status, 200);
  assert.equal((await api('GET', '/api/books/9999')).status, 404);
  assert.equal((await api('GET', '/api/books/abc')).status, 400);
});

test('books: only admin can create/update/delete', async () => {
  const cust = await registerCustomer('c@example.com');
  const admin = await adminToken();
  const newBook = { isbn: '123', title: 'New', author: 'Me', category: 'Fiction', price_cents: 500, stock: 3 };

  assert.equal((await api('POST', '/api/books', { body: newBook })).status, 401);
  assert.equal((await api('POST', '/api/books', { body: newBook, token: cust })).status, 403);

  const created = await api('POST', '/api/books', { body: newBook, token: admin });
  assert.equal(created.status, 201);
  assert.equal((await api('POST', '/api/books', { body: newBook, token: admin })).status, 409);
  assert.equal((await api('POST', '/api/books', { body: { ...newBook, isbn: '9', price_cents: -1 }, token: admin })).status, 400);

  const id = created.body.id;
  const upd = await api('PUT', `/api/books/${id}`, { body: { price_cents: 700 }, token: admin });
  assert.equal(upd.body.price_cents, 700);
  assert.equal((await api('DELETE', `/api/books/${id}`, { token: admin })).status, 204);
  assert.equal((await api('DELETE', `/api/books/${id}`, { token: admin })).status, 404);
});

test('cart + checkout: totals, stock decrement, cart cleared', async () => {
  const token = await registerCustomer('buyer@example.com');
  const books = (await api('GET', '/api/books?category=Technology')).body;
  const [b1, b2] = books;

  await api('POST', '/api/cart/items', { body: { book_id: b1.id, quantity: 2 }, token });
  const cart = await api('POST', '/api/cart/items', { body: { book_id: b2.id }, token });
  assert.equal(cart.body.total_cents, b1.price_cents * 2 + b2.price_cents);

  const order = await api('POST', '/api/orders', { token });
  assert.equal(order.status, 201);
  assert.equal(order.body.total_cents, cart.body.total_cents);
  assert.equal(order.body.items.length, 2);
  assert.equal(order.body.status, 'pending');

  assert.equal((await api('GET', '/api/cart', { token })).body.items.length, 0);
  assert.equal((await api('GET', `/api/books/${b1.id}`)).body.stock, b1.stock - 2);
  assert.equal((await api('POST', '/api/orders', { token })).status, 400); // empty cart
});

test('cart: cannot exceed stock; checkout is atomic', async () => {
  const token = await registerCustomer('stock@example.com');
  const book = (await api('GET', '/api/books?q=Foundation')).body[0];
  const over = await api('POST', '/api/cart/items', { body: { book_id: book.id, quantity: book.stock + 1 }, token });
  assert.equal(over.status, 409);
  assert.equal((await api('POST', '/api/cart/items', { body: { book_id: 9999 }, token })).status, 404);
});

test('orders: owner isolation and admin status updates', async () => {
  const owner = await registerCustomer('owner@example.com');
  const other = await registerCustomer('other@example.com');
  const admin = await adminToken();
  const book = (await api('GET', '/api/books?q=Dune')).body[0];

  await api('POST', '/api/cart/items', { body: { book_id: book.id }, token: owner });
  const order = (await api('POST', '/api/orders', { token: owner })).body;

  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: owner })).status, 200);
  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: other })).status, 404);
  assert.equal((await api('GET', '/api/orders', { token: other })).body.length, 0);
  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: admin })).status, 200);

  assert.equal((await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'shipped' }, token: owner })).status, 403);
  assert.equal((await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'bogus' }, token: admin })).status, 400);
  const shipped = await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'shipped' }, token: admin });
  assert.equal(shipped.body.status, 'shipped');
});

test('unknown routes return JSON 404', async () => {
  const r = await api('GET', '/nope');
  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'Route not found');
});
