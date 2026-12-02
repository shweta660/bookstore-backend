const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { createApp } = require('../src/app');

let server, base, db;

before(async () => {
  db = openDb(':memory:');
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

const ADDRESS = { full_name: 'Test User', line1: '1 Main St', city: 'Pune', postal_code: '411001', country: 'IN' };
const CARD = { number: '4242 4242 4242 4242', exp_month: 12, exp_year: new Date().getUTCFullYear() + 2, cvv: '123' };

const addAddress = async (token) => (await api('POST', '/api/addresses', { body: ADDRESS, token })).body.id;
const addToCart = (token, book_id, quantity = 1) => api('POST', '/api/cart/items', { body: { book_id, quantity }, token });
const bookByTitle = async (q) => (await api('GET', `/api/books?q=${encodeURIComponent(q)}`)).body[0];

async function checkout(token, extra = {}) {
  const address_id = await addAddress(token);
  return api('POST', '/api/orders', {
    body: { address_id, payment_method: 'credit_card', card: CARD, ...extra },
    token,
  });
}

test('health endpoint', async () => {
  assert.deepEqual((await api('GET', '/health')).body, { status: 'ok' });
});

test('storefront and OpenAPI spec are served', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<html/i);
  const spec = await fetch(base + '/openapi.yaml');
  assert.equal(spec.status, 200);
  assert.match(await spec.text(), /^openapi: 3\./m);
});

test('auth: register, duplicate, bad login, validation, welcome points', async () => {
  const r = await api('POST', '/api/auth/register', { body: { email: 'a@example.com', name: 'A', password: 'password123' } });
  assert.equal(r.body.user.gift_points, 100);
  assert.equal((await api('GET', '/api/me', { token: r.body.token })).body.gift_points, 100);
  const dup = await api('POST', '/api/auth/register', { body: { email: 'a@example.com', name: 'x', password: 'password123' } });
  assert.equal(dup.status, 409);
  const bad = await api('POST', '/api/auth/login', { body: { email: 'a@example.com', password: 'wrong' } });
  assert.equal(bad.status, 401);
  const weak = await api('POST', '/api/auth/register', { body: { email: 'b@example.com', name: 'x', password: 'short' } });
  assert.equal(weak.status, 400);
});

test('catalogue: list, search, filter by category/brand, get, 404', async () => {
  const all = await api('GET', '/api/books');
  assert.equal(all.body.length, 15);
  assert.equal((await api('GET', '/api/books?category=Technology')).body.length, 4);
  assert.equal((await api('GET', '/api/books?q=python')).body[0].title, 'Fluent Python');
  const oreilly = await api('GET', `/api/books?brand=${encodeURIComponent("O'Reilly")}`);
  assert.equal(oreilly.body.length, 2);
  const one = await api('GET', `/api/books/${all.body[0].id}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.estimated_delivery, new Date(Date.now() + one.body.delivery_days * 864e5).toISOString().slice(0, 10));
  assert.equal((await api('GET', '/api/books/9999')).status, 404);
  assert.equal((await api('GET', '/api/books/abc')).status, 400);
});

test('catalogue: categories and brands listings', async () => {
  const cats = (await api('GET', '/api/categories')).body;
  assert.deepEqual(cats.map((c) => c.name), ['Fiction', 'History', 'Science Fiction', 'Technology']);
  const brands = (await api('GET', '/api/brands?category=Technology')).body;
  assert.ok(brands.find((b) => b.name === "O'Reilly" && b.count === 2));
  assert.ok(!brands.find((b) => b.name === 'Ace'));
});

test('related products: same author/category/brand, never itself', async () => {
  const dune = await bookByTitle('Dune');
  const related = (await api('GET', `/api/books/${dune.id}/related`)).body;
  assert.ok(related.length > 0 && related.length <= 4);
  assert.ok(related.every((b) => b.id !== dune.id));
  assert.ok(related.every((b) => b.category === dune.category || b.brand === dune.brand));
  assert.equal(related[0].brand, 'Ace'); // category + brand beats category-only
  assert.equal((await api('GET', '/api/books/9999/related')).status, 404);
});

test('books: only admin can create/update/delete', async () => {
  const cust = await registerCustomer('c@example.com');
  const admin = await adminToken();
  const newBook = { isbn: '123', title: 'New', author: 'Me', category: 'Fiction', brand: 'Indie', price_cents: 500, stock: 3 };

  assert.equal((await api('POST', '/api/books', { body: newBook })).status, 401);
  assert.equal((await api('POST', '/api/books', { body: newBook, token: cust })).status, 403);

  const created = await api('POST', '/api/books', { body: newBook, token: admin });
  assert.equal(created.status, 201);
  assert.equal((await api('POST', '/api/books', { body: newBook, token: admin })).status, 409);
  assert.equal((await api('POST', '/api/books', { body: { ...newBook, isbn: '9', price_cents: -1 }, token: admin })).status, 400);
  assert.equal((await api('POST', '/api/books', { body: { ...newBook, isbn: '8', delivery_days: 0 }, token: admin })).status, 400);

  const id = created.body.id;
  const upd = await api('PUT', `/api/books/${id}`, { body: { price_cents: 700 }, token: admin });
  assert.equal(upd.body.price_cents, 700);
  assert.equal((await api('DELETE', `/api/books/${id}`, { token: admin })).status, 204);
  assert.equal((await api('DELETE', `/api/books/${id}`, { token: admin })).status, 404);
});

test('cart: add, set quantity, remove, stock limit, delivery date', async () => {
  const token = await registerCustomer('cart@example.com');
  const book = await bookByTitle('Foundation');
  const cart = await addToCart(token, book.id, 2);
  assert.equal(cart.body.total_cents, book.price_cents * 2);
  assert.ok(cart.body.items[0].estimated_delivery);

  const set = await api('PUT', `/api/cart/items/${book.id}`, { body: { quantity: 5 }, token });
  assert.equal(set.body.items[0].quantity, 5);
  assert.equal((await api('PUT', `/api/cart/items/${book.id}`, { body: { quantity: book.stock + 1 }, token })).status, 409);
  const other = await bookByTitle('Neuromancer');
  assert.equal((await api('PUT', `/api/cart/items/${other.id}`, { body: { quantity: 1 }, token })).status, 404);

  assert.equal((await addToCart(token, book.id, book.stock)).status, 409);
  assert.equal((await addToCart(token, 9999)).status, 404);
  assert.equal((await api('DELETE', `/api/cart/items/${book.id}`, { token })).body.items.length, 0);
});

test('addresses: create, list, isolation, delete, validation', async () => {
  const a = await registerCustomer('addr1@example.com');
  const b = await registerCustomer('addr2@example.com');
  assert.equal((await api('POST', '/api/addresses', { body: { full_name: 'x' }, token: a })).status, 400);
  const id = await addAddress(a);
  assert.equal((await api('GET', '/api/addresses', { token: a })).body.length, 1);
  assert.equal((await api('GET', '/api/addresses', { token: b })).body.length, 0);
  assert.equal((await api('DELETE', `/api/addresses/${id}`, { token: b })).status, 404);
  assert.equal((await api('DELETE', `/api/addresses/${id}`, { token: a })).status, 204);
});

test('checkout: pays by card, decrements stock, clears cart, awards points, masks card', async () => {
  const token = await registerCustomer('buyer@example.com');
  const [b1, b2] = (await api('GET', '/api/books?category=Technology')).body;
  await addToCart(token, b1.id, 2);
  const cart = await addToCart(token, b2.id);

  const order = await checkout(token);
  assert.equal(order.status, 201);
  assert.equal(order.body.status, 'paid');
  assert.equal(order.body.total_cents, cart.body.total_cents);
  assert.equal(order.body.amount_paid_cents, cart.body.total_cents);
  assert.equal(order.body.items.length, 2);
  assert.equal(order.body.card_last4, '4242');
  assert.match(order.body.payment_ref, /^PAY-/);
  assert.equal(order.body.shipping_address.city, 'Pune');
  assert.equal(order.body.cancellable, true);
  assert.ok(order.body.estimated_delivery);
  assert.ok(!JSON.stringify(order.body).includes('4242 4242'));

  const expectedPoints = 100 + Math.floor(cart.body.total_cents / 100);
  assert.equal(order.body.points_earned, Math.floor(cart.body.total_cents / 100));
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, expectedPoints);
  assert.equal((await api('GET', '/api/cart', { token })).body.items.length, 0);
  assert.equal((await api('GET', `/api/books/${b1.id}`)).body.stock, b1.stock - 2);
  assert.equal((await api('POST', '/api/orders', { body: { address_id: 1, payment_method: 'credit_card', card: CARD }, token })).status, 400);
});

test('checkout: validates address, payment method and card; failures change nothing', async () => {
  const token = await registerCustomer('badpay@example.com');
  const book = await bookByTitle('1984');
  await addToCart(token, book.id);
  const address_id = await addAddress(token);
  const post = (body) => api('POST', '/api/orders', { body: { address_id, ...body }, token });

  assert.equal((await api('POST', '/api/orders', { body: { payment_method: 'credit_card', card: CARD }, token })).status, 400);
  assert.equal((await api('POST', '/api/orders', { body: { address_id: 9999, payment_method: 'credit_card', card: CARD }, token })).status, 400);
  assert.equal((await post({ payment_method: 'bitcoin', card: CARD })).status, 400);
  assert.equal((await post({ payment_method: 'debit_card', card: { ...CARD, number: '4242424242424241' } })).status, 400); // Luhn
  assert.equal((await post({ payment_method: 'debit_card', card: { ...CARD, exp_year: 2020 } })).status, 400); // expired
  assert.equal((await post({ payment_method: 'debit_card', card: { ...CARD, cvv: '1' } })).status, 400);
  const declined = await post({ payment_method: 'credit_card', card: { ...CARD, number: '4000000000000002' } });
  assert.equal(declined.status, 402);

  // Nothing was committed: cart intact, stock untouched, no orders, points unchanged.
  assert.equal((await api('GET', '/api/cart', { token })).body.items.length, 1);
  assert.equal((await api('GET', `/api/books/${book.id}`)).body.stock, book.stock);
  assert.equal((await api('GET', '/api/orders', { token })).body.length, 0);
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, 100);

  assert.equal((await post({ payment_method: 'debit_card', card: CARD })).status, 201);
});

test('checkout: gift points reduce the amount charged; limits enforced', async () => {
  const token = await registerCustomer('points@example.com');
  const book = await bookByTitle('Pride and Prejudice'); // 899
  await addToCart(token, book.id);

  assert.equal((await checkout(token, { points_to_redeem: 101 })).status, 400); // more than balance
  assert.equal((await checkout(token, { points_to_redeem: -1 })).status, 400);
  assert.equal((await checkout(token, { points_to_redeem: 90 })).status, 400); // 900 > 899 total

  const order = await checkout(token, { points_to_redeem: 50 }); // 500 cents off
  assert.equal(order.status, 201);
  assert.equal(order.body.discount_cents, 500);
  assert.equal(order.body.amount_paid_cents, 399);
  assert.equal(order.body.points_earned, 3);
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, 100 - 50 + 3);
});

test('checkout: order fully covered by points needs no card', async () => {
  const token = await registerCustomer('freebie@example.com');
  const admin = await adminToken();
  const cheap = (await api('POST', '/api/books', {
    body: { isbn: 'cheap-1', title: 'Pamphlet', author: 'X', category: 'Fiction', brand: 'Indie', price_cents: 500, stock: 5 },
    token: admin,
  })).body;
  await addToCart(token, cheap.id);
  const address_id = await addAddress(token);
  const order = await api('POST', '/api/orders', { body: { address_id, points_to_redeem: 50 }, token });
  assert.equal(order.status, 201);
  assert.equal(order.body.payment_method, 'gift_points');
  assert.equal(order.body.amount_paid_cents, 0);
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, 50);
});

test('cancel: within 48h restores stock and points; not twice; not by others', async () => {
  const token = await registerCustomer('cancel@example.com');
  const other = await registerCustomer('cancel-other@example.com');
  const book = await bookByTitle('Neuromancer');
  await addToCart(token, book.id, 2);
  const order = (await checkout(token, { points_to_redeem: 20 })).body;
  assert.equal((await api('GET', `/api/books/${book.id}`)).body.stock, book.stock - 2);

  assert.equal((await api('POST', `/api/orders/${order.id}/cancel`, { token: other })).status, 404);
  const cancelled = await api('POST', `/api/orders/${order.id}/cancel`, { token });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, 'cancelled');
  assert.equal(cancelled.body.refunded_cents, order.amount_paid_cents);
  assert.equal(cancelled.body.cancellable, false);
  assert.equal((await api('GET', `/api/books/${book.id}`)).body.stock, book.stock);
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, 100);
  assert.equal((await api('POST', `/api/orders/${order.id}/cancel`, { token })).status, 409);
});

test('cancel: refused after the 48-hour window and once shipped; admin may override the window', async () => {
  const token = await registerCustomer('late@example.com');
  const admin = await adminToken();
  const book = await bookByTitle('Dune');
  await addToCart(token, book.id);
  const order = (await checkout(token)).body;

  db.prepare("UPDATE orders SET created_at = datetime('now', '-49 hours') WHERE id = ?").run(order.id);
  const late = await api('POST', `/api/orders/${order.id}/cancel`, { token });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /48-hour/);
  assert.equal((await api('GET', `/api/orders/${order.id}`, { token })).body.cancellable, false);

  const byAdmin = await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'cancelled' }, token: admin });
  assert.equal(byAdmin.body.status, 'cancelled');

  await addToCart(token, book.id);
  const second = (await checkout(token)).body;
  await api('PATCH', `/api/orders/${second.id}/status`, { body: { status: 'shipped' }, token: admin });
  assert.equal((await api('POST', `/api/orders/${second.id}/cancel`, { token })).status, 409);
});

test('buy again: lists previously purchased books, excludes cancelled orders', async () => {
  const token = await registerCustomer('again@example.com');
  assert.deepEqual((await api('GET', '/api/orders/buy-again', { token })).body, []);
  const [dune, found] = [await bookByTitle('Dune'), await bookByTitle('Foundation')];
  await addToCart(token, dune.id);
  await checkout(token);
  await addToCart(token, found.id);
  const second = (await checkout(token)).body;

  let again = (await api('GET', '/api/orders/buy-again', { token })).body;
  assert.deepEqual(again.map((b) => b.title).sort(), ['Dune', 'Foundation']);
  assert.equal(again[0].in_stock, true);

  await api('POST', `/api/orders/${second.id}/cancel`, { token });
  again = (await api('GET', '/api/orders/buy-again', { token })).body;
  assert.deepEqual(again.map((b) => b.title), ['Dune']);
  assert.equal((await api('GET', '/api/orders/buy-again')).status, 401);
});

test('recommendations: popular for new users, history-based afterwards, never already-owned', async () => {
  const token = await registerCustomer('reco@example.com');
  const fresh = (await api('GET', '/api/recommendations', { token })).body;
  assert.ok(fresh.length > 0);
  assert.ok(fresh.every((b) => b.reason === 'Popular right now'));

  const herbert = await bookByTitle('Dune');
  await addToCart(token, herbert.id);
  await checkout(token);
  const reco = (await api('GET', '/api/recommendations?limit=3', { token })).body;
  assert.equal(reco.length, 3);
  assert.ok(reco.every((b) => b.id !== herbert.id));
  assert.ok(reco.every((b) => b.category === 'Science Fiction' || b.brand === 'Ace'));
  assert.ok(reco[0].reason);
  assert.equal((await api('GET', '/api/recommendations')).status, 401);
});

test('orders: owner isolation and admin status updates', async () => {
  const owner = await registerCustomer('owner@example.com');
  const other = await registerCustomer('other@example.com');
  const admin = await adminToken();
  const book = await bookByTitle('Sapiens');

  await addToCart(owner, book.id);
  const order = (await checkout(owner)).body;

  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: owner })).status, 200);
  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: other })).status, 404);
  assert.equal((await api('GET', '/api/orders', { token: other })).body.length, 0);
  assert.equal((await api('GET', `/api/orders/${order.id}`, { token: admin })).status, 200);

  assert.equal((await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'shipped' }, token: owner })).status, 403);
  assert.equal((await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'bogus' }, token: admin })).status, 400);
  const shipped = await api('PATCH', `/api/orders/${order.id}/status`, { body: { status: 'shipped' }, token: admin });
  assert.equal(shipped.body.status, 'shipped');
});

test('checkout: insufficient stock returns 409 and rolls back', async () => {
  const token = await registerCustomer('race@example.com');
  const book = await bookByTitle('The Left Hand of Darkness');
  await addToCart(token, book.id, 3);
  db.prepare('UPDATE books SET stock = 1 WHERE id = ?').run(book.id); // someone else bought it meanwhile
  assert.equal((await checkout(token)).status, 409);
  assert.equal((await api('GET', '/api/cart', { token })).body.items[0].quantity, 3);
  assert.equal((await api('GET', '/api/me', { token })).body.gift_points, 100);
});

test('unknown routes return JSON 404', async () => {
  const r = await api('GET', '/nope');
  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'Route not found');
});
