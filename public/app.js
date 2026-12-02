/* Bookstore storefront. Vanilla JS; every node is built with h() using textContent,
   so API data (titles, addresses, ...) is never interpreted as HTML. */
'use strict';

const state = { token: localStorage.getItem('token'), user: null, cartCount: 0 };
const $app = document.getElementById('app');

// ---------- helpers ----------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const fmtDate = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString();
// Accepts SQLite "YYYY-MM-DD HH:MM:SS" (UTC) and ISO-8601 timestamps.
const sqlTime = (s) => new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`).toISOString();

const COVER_COLORS = ['#35508a', '#7a3b69', '#2f6f5e', '#8a4b2a', '#4a4a8a', '#6b5b2a', '#2a6f8a', '#8a2a4b'];
const coverColor = (id) => COVER_COLORS[id % COVER_COLORS.length];
const cover = (book) => h('div', { class: 'cover', style: `background:${coverColor(book.id)}`, 'aria-hidden': 'true' }, book.title);

let toastTimer;
function toast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast${isError ? ' error' : ''}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && state.token) { signOut(true); }
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem('token', token);
}
function signOut(expired) {
  state.token = null; state.user = null; state.cartCount = 0;
  localStorage.removeItem('token');
  renderNav();
  if (expired) toast('Session expired. Please sign in again.', true);
  location.hash = '#/login';
}

async function refreshUser() {
  if (!state.token) { state.user = null; state.cartCount = 0; return; }
  try {
    state.user = await api('GET', '/api/me');
    const cart = await api('GET', '/api/cart');
    state.cartCount = cart.items.reduce((s, i) => s + i.quantity, 0);
  } catch { /* api() already handled 401 */ }
}

function renderNav() {
  const nav = document.getElementById('nav');
  nav.replaceChildren();
  nav.append(h('a', { href: '#/books' }, 'Browse'));
  if (state.user) {
    nav.append(
      h('a', { href: '#/orders' }, 'Orders'),
      h('a', { href: '#/cart' }, 'Cart', state.cartCount ? h('span', { class: 'badge' }, state.cartCount) : null),
      h('span', { class: 'points', title: 'Gift points' }, `★ ${state.user.gift_points} pts`),
      h('span', {}, state.user.name),
      h('button', { class: 'secondary', onclick: () => signOut(false) }, 'Sign out'),
    );
  } else {
    nav.append(h('a', { href: '#/login' }, 'Sign in'), h('a', { class: 'btn secondary', href: '#/register' }, 'Create account'));
  }
}

const needLogin = () => {
  if (state.token) return false;
  sessionStorage.setItem('after-login', location.hash);
  location.hash = '#/login';
  return true;
};
const showError = (err) => h('div', { class: 'alert error', role: 'alert' }, err.message);

// ---------- components ----------
async function addToCart(bookId, quantity = 1) {
  if (needLogin()) return;
  try {
    const cart = await api('POST', '/api/cart/items', { book_id: bookId, quantity });
    state.cartCount = cart.items.reduce((s, i) => s + i.quantity, 0);
    renderNav();
    toast('Added to basket');
  } catch (err) { toast(err.message, true); }
}

function stockTag(b) {
  if (b.stock === 0) return h('span', { class: 'tag bad' }, 'Out of stock');
  if (b.stock <= 5) return h('span', { class: 'tag warn' }, `Only ${b.stock} left`);
  return h('span', { class: 'tag ok' }, 'In stock');
}

function bookCard(b, extra) {
  return h('article', { class: 'card book' },
    h('a', { href: `#/book/${b.id}`, 'aria-label': b.title }, cover(b)),
    h('h3', {}, h('a', { href: `#/book/${b.id}` }, b.title)),
    h('div', { class: 'meta' }, b.author),
    h('div', { class: 'meta' }, `${b.brand} · ${b.category}`),
    extra?.reason ? h('div', { class: 'reason' }, extra.reason) : null,
    h('div', { class: 'grow' }),
    h('div', { class: 'price' }, money(b.price_cents)),
    h('div', { class: 'meta' }, `Delivery by ${fmtDate(b.estimated_delivery)}`),
    h('div', {}, stockTag(b)),
    h('button', { disabled: b.stock === 0, onclick: () => addToCart(b.id) }, extra?.buyAgain ? 'Buy again' : 'Add to basket'),
  );
}

const bookGrid = (books, extraFn) => books.length
  ? h('div', { class: 'grid' }, books.map((b) => bookCard(b, extraFn?.(b))))
  : h('p', { class: 'muted' }, 'No books found.');

// ---------- pages ----------
async function homePage() {
  const [cats, books] = await Promise.all([api('GET', '/api/categories'), api('GET', '/api/books?limit=8')]);
  const page = h('div', {},
    h('section', { class: 'hero' },
      h('h1', {}, 'Find your next great read'),
      h('p', {}, 'Browse by category or brand, see delivery dates up front, and earn gift points on every order.'),
      h('div', { class: 'chips' }, cats.map((c) => h('a', { class: 'chip', href: `#/books?category=${encodeURIComponent(c.name)}` }, `${c.name} (${c.count})`))),
    ),
  );
  if (state.user) {
    const [again, reco] = await Promise.all([api('GET', '/api/orders/buy-again'), api('GET', '/api/recommendations?limit=4')]);
    if (again.length) page.append(h('h2', {}, 'Buy it again'), bookGrid(again.slice(0, 4), () => ({ buyAgain: true })));
    page.append(h('h2', {}, 'Recommended for you'), bookGrid(reco, (b) => ({ reason: b.reason })));
  }
  page.append(h('h2', {}, 'Featured books'), bookGrid(books));
  return page;
}

async function catalogPage(params) {
  const category = params.get('category') || '';
  const brand = params.get('brand') || '';
  const q = params.get('q') || '';
  const qs = new URLSearchParams({ limit: '100' });
  for (const [k, v] of [['category', category], ['brand', brand], ['q', q]]) if (v) qs.set(k, v);
  const [cats, brands, books] = await Promise.all([
    api('GET', '/api/categories'),
    api('GET', `/api/brands${category ? `?category=${encodeURIComponent(category)}` : ''}`),
    api('GET', `/api/books?${qs}`),
  ]);
  const link = (over) => {
    const p = new URLSearchParams();
    const next = { category, brand, q, ...over };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    return `#/books${p.toString() ? `?${p}` : ''}`;
  };
  const facet = (title, items, key, current) => h('div', {},
    h('h3', {}, title),
    h('ul', {},
      h('li', {}, h('a', { href: link({ [key]: '', ...(key === 'category' ? { brand: '' } : {}) }), class: current ? '' : 'active' }, 'All')),
      items.map((i) => h('li', {}, h('a', {
        href: link({ [key]: i.name, ...(key === 'category' ? { brand: '' } : {}) }),
        class: current === i.name ? 'active' : '',
      }, h('span', {}, i.name), h('span', { class: 'muted' }, i.count)))),
    ));
  const heading = [q && `Results for "${q}"`, category, brand].filter(Boolean).join(' · ') || 'All books';
  return h('div', { class: 'layout' },
    h('aside', { class: 'side card', 'aria-label': 'Filters' }, facet('Category', cats, 'category', category), facet('Brand', brands, 'brand', brand)),
    h('section', {}, h('h1', {}, heading), h('p', { class: 'muted' }, `${books.length} ${books.length === 1 ? 'book' : 'books'}`), bookGrid(books)),
  );
}

async function bookPage(id) {
  const [book, related] = await Promise.all([api('GET', `/api/books/${id}`), api('GET', `/api/books/${id}/related`)]);
  const qty = h('input', { id: 'qty', class: 'qty', type: 'number', min: '1', max: String(book.stock), value: '1', 'aria-label': 'Quantity' });
  return h('div', {},
    h('p', { class: 'small' }, h('a', { href: '#/books' }, 'Books'), ' › ', h('a', { href: `#/books?category=${encodeURIComponent(book.category)}` }, book.category)),
    h('div', { class: 'detail' },
      cover(book),
      h('div', {},
        h('h1', {}, book.title),
        h('p', { class: 'muted' }, `by ${book.author}`),
        h('p', {}, h('a', { class: 'tag', href: `#/books?brand=${encodeURIComponent(book.brand)}` }, book.brand), ' ',
          h('a', { class: 'tag', href: `#/books?category=${encodeURIComponent(book.category)}` }, book.category)),
        h('p', {}, book.description),
        h('div', { class: 'big-price' }, money(book.price_cents)),
        h('p', {}, h('strong', {}, `Delivery by ${fmtDate(book.estimated_delivery)}`), ' · ', stockTag(book)),
        h('div', { class: 'row', style: 'max-width:260px;align-items:center' },
          qty,
          h('button', { disabled: book.stock === 0, onclick: () => addToCart(book.id, Math.max(1, Number(qty.value) || 1)) }, 'Add to basket')),
        h('p', { class: 'muted small' }, `ISBN ${book.isbn}`),
      ),
    ),
    related.length ? h('h2', {}, 'Related books') : null,
    related.length ? bookGrid(related) : null,
  );
}

async function cartPage() {
  if (needLogin()) return null;
  const cart = await api('GET', '/api/cart');
  state.cartCount = cart.items.reduce((s, i) => s + i.quantity, 0);
  renderNav();
  if (!cart.items.length) {
    return h('div', {}, h('h1', {}, 'Your basket'), h('p', {}, 'Your basket is empty. ', h('a', { href: '#/books' }, 'Browse books')));
  }
  const update = async (bookId, quantity) => {
    try { await api('PUT', `/api/cart/items/${bookId}`, { quantity }); route(); } catch (err) { toast(err.message, true); route(); }
  };
  const remove = async (bookId) => { await api('DELETE', `/api/cart/items/${bookId}`); route(); };
  const reco = await api('GET', '/api/recommendations?limit=4');
  return h('div', {},
    h('h1', {}, 'Your basket'),
    h('div', { class: 'two-col' },
      h('div', { class: 'card' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Book'), h('th', {}, 'Delivery'), h('th', {}, 'Qty'), h('th', { class: 'num' }, 'Total'), h('th', {}, ''))),
        h('tbody', {}, cart.items.map((i) => h('tr', {},
          h('td', {}, h('a', { href: `#/book/${i.book_id}` }, i.title), h('div', { class: 'muted small' }, `${money(i.price_cents)} each`)),
          h('td', {}, fmtDate(i.estimated_delivery)),
          h('td', {}, h('input', {
            class: 'qty', type: 'number', min: '1', value: i.quantity, 'aria-label': `Quantity for ${i.title}`,
            onchange: (e) => update(i.book_id, Number(e.target.value)),
          })),
          h('td', { class: 'num' }, money(i.line_cents)),
          h('td', {}, h('button', { class: 'link', onclick: () => remove(i.book_id) }, 'Remove')),
        ))),
      )),
      h('div', { class: 'card' },
        h('h3', {}, 'Order summary'),
        h('div', { class: 'summary-line total' }, h('span', {}, 'Subtotal'), h('span', {}, money(cart.total_cents))),
        h('p', { class: 'muted small' }, 'Address, payment and gift points are next.'),
        h('a', { class: 'btn', href: '#/checkout' }, 'Proceed to checkout'),
      ),
    ),
    reco.length ? h('h2', {}, 'You might also like') : null,
    reco.length ? bookGrid(reco, (b) => ({ reason: b.reason })) : null,
  );
}

async function checkoutPage() {
  if (needLogin()) return null;
  const [cart, addresses, me] = await Promise.all([api('GET', '/api/cart'), api('GET', '/api/addresses'), api('GET', '/api/me')]);
  if (!cart.items.length) { location.hash = '#/cart'; return null; }

  const sel = { addressId: addresses[0]?.id ?? 'new', method: 'credit_card', points: 0 };
  const errBox = h('div', { 'aria-live': 'assertive' });
  const summary = h('div', { class: 'card' });
  const addressBox = h('div', {});
  const newAddr = h('div', {});
  const cardBox = h('div', {});
  const pointsInput = h('input', { id: 'points', type: 'number', min: '0', step: '1', value: '0' });

  const maxPoints = () => Math.min(me.gift_points, Math.floor(cart.total_cents / me.point_value_cents));
  const discount = () => sel.points * me.point_value_cents;
  const payable = () => cart.total_cents - discount();

  const renderSummary = () => {
    const eta = cart.items.map((i) => i.estimated_delivery).sort().pop();
    summary.replaceChildren(
      h('h3', {}, 'Order summary'),
      h('div', { class: 'summary-line' }, h('span', {}, `Items (${cart.items.reduce((s, i) => s + i.quantity, 0)})`), h('span', {}, money(cart.total_cents))),
      sel.points ? h('div', { class: 'summary-line' }, h('span', {}, `Gift points (${sel.points})`), h('span', {}, `− ${money(discount())}`)) : null,
      h('div', { class: 'summary-line total' }, h('span', {}, 'To pay'), h('span', {}, money(payable()))),
      h('p', { class: 'muted small' }, `Estimated delivery by ${fmtDate(eta)}. You'll earn ${Math.floor(payable() / 100)} points.`),
      h('button', { id: 'place', onclick: placeOrder }, payable() > 0 ? `Pay ${money(payable())}` : 'Place order'),
    );
    cardBox.hidden = payable() === 0;
  };

  const renderAddresses = () => {
    addressBox.replaceChildren(...addresses.map((a) => h('label', { class: `radio${sel.addressId === a.id ? ' selected' : ''}` },
      h('input', { type: 'radio', name: 'addr', checked: sel.addressId === a.id, onchange: () => { sel.addressId = a.id; renderAddresses(); } }),
      h('span', {}, h('strong', {}, a.full_name), h('br'), `${a.line1}${a.line2 ? `, ${a.line2}` : ''}, ${a.city}${a.state ? `, ${a.state}` : ''} ${a.postal_code}, ${a.country}`),
    )), h('label', { class: `radio${sel.addressId === 'new' ? ' selected' : ''}` },
      h('input', { type: 'radio', name: 'addr', checked: sel.addressId === 'new', onchange: () => { sel.addressId = 'new'; renderAddresses(); } }),
      h('span', {}, 'Use a new address')));
    newAddr.hidden = sel.addressId !== 'new';
  };

  const f = (id, label, attrs = {}) => h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, ...attrs }));
  newAddr.append(
    f('a-name', 'Full name', { autocomplete: 'name' }), f('a-line1', 'Address line 1', { autocomplete: 'address-line1' }),
    f('a-line2', 'Address line 2 (optional)', { autocomplete: 'address-line2' }),
    h('div', { class: 'row' }, f('a-city', 'City'), f('a-state', 'State / region')),
    h('div', { class: 'row' }, f('a-zip', 'Postal code', { autocomplete: 'postal-code' }), f('a-country', 'Country', { autocomplete: 'country' })),
    f('a-phone', 'Phone (optional)', { type: 'tel' }),
  );

  const nowYear = new Date().getFullYear();
  cardBox.append(
    h('div', { class: 'field' }, h('label', { for: 'c-num' }, 'Card number'), h('input', { id: 'c-num', inputmode: 'numeric', autocomplete: 'cc-number', placeholder: '4242 4242 4242 4242' })),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', { for: 'c-mm' }, 'Expiry month'), h('input', { id: 'c-mm', type: 'number', min: '1', max: '12', placeholder: 'MM', autocomplete: 'cc-exp-month' })),
      h('div', { class: 'field' }, h('label', { for: 'c-yy' }, 'Expiry year'), h('input', { id: 'c-yy', type: 'number', min: String(nowYear), placeholder: 'YYYY', autocomplete: 'cc-exp-year' })),
      h('div', { class: 'field' }, h('label', { for: 'c-cvv' }, 'CVV'), h('input', { id: 'c-cvv', inputmode: 'numeric', maxlength: '4', autocomplete: 'cc-csc' })),
    ),
    h('p', { class: 'hint' }, 'Demo gateway: use 4242 4242 4242 4242 with any future date. 4000 0000 0000 0002 is always declined.'),
  );

  const methodBox = h('div', {}, [['credit_card', 'Credit card'], ['debit_card', 'Debit card']].map(([v, label]) => h('label', { class: `radio${sel.method === v ? ' selected' : ''}` },
    h('input', { type: 'radio', name: 'pm', checked: sel.method === v, onchange: (e) => {
      sel.method = v;
      for (const r of methodBox.children) r.classList.toggle('selected', r.contains(e.target));
    } }), h('span', {}, label))));

  pointsInput.addEventListener('input', () => {
    sel.points = Math.max(0, Math.min(maxPoints(), Math.floor(Number(pointsInput.value) || 0)));
    renderSummary();
  });

  async function placeOrder() {
    errBox.replaceChildren();
    const btn = document.getElementById('place');
    btn.disabled = true;
    try {
      let addressId = sel.addressId;
      if (addressId === 'new') {
        const v = (id) => document.getElementById(id).value.trim();
        const created = await api('POST', '/api/addresses', {
          full_name: v('a-name'), line1: v('a-line1'), line2: v('a-line2'), city: v('a-city'), state: v('a-state'),
          postal_code: v('a-zip'), country: v('a-country'), phone: v('a-phone'),
        });
        addresses.push(created);
        sel.addressId = addressId = created.id;
      }
      const body = { address_id: addressId, points_to_redeem: sel.points };
      if (payable() > 0) {
        body.payment_method = sel.method;
        body.card = {
          number: document.getElementById('c-num').value,
          exp_month: Number(document.getElementById('c-mm').value),
          exp_year: Number(document.getElementById('c-yy').value),
          cvv: document.getElementById('c-cvv').value.trim(),
        };
      }
      const order = await api('POST', '/api/orders', body);
      await refreshUser();
      renderNav();
      location.hash = `#/confirmation/${order.id}`;
    } catch (err) {
      errBox.replaceChildren(showError(err));
      btn.disabled = false;
    }
  }

  renderAddresses();
  renderSummary();
  return h('div', {},
    h('h1', {}, 'Checkout'),
    h('div', { class: 'two-col' },
      h('div', {},
        h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, '1. Delivery address'), addressBox, newAddr),
        h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', { style: 'margin-top:0' }, '2. Redeem gift points'),
          h('p', { class: 'muted' }, `You have ${me.gift_points} points. Each point is worth ${money(me.point_value_cents)}. Up to ${maxPoints()} usable on this order.`),
          h('div', { class: 'field', style: 'max-width:200px' }, h('label', { for: 'points' }, 'Points to redeem'), pointsInput)),
        h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', { style: 'margin-top:0' }, '3. Payment'), methodBox, cardBox),
        errBox,
      ),
      summary,
    ),
  );
}

async function confirmationPage(id) {
  if (needLogin()) return null;
  const o = await api('GET', `/api/orders/${id}`);
  const a = o.shipping_address;
  return h('div', { class: 'card confirm' },
    h('div', { class: 'tick', 'aria-hidden': 'true' }, '✓'),
    h('h1', {}, 'Thank you! Your purchase is complete.'),
    h('p', {}, `Order #${o.id} is confirmed.${o.card_last4 ? ` Paid ${money(o.amount_paid_cents)} with card ending ${o.card_last4}.` : ' Paid with gift points.'}`),
    h('p', {}, h('strong', {}, `Estimated delivery: ${fmtDate(o.estimated_delivery)}`)),
    h('p', { class: 'muted' }, `Shipping to ${a.full_name}, ${a.line1}, ${a.city} ${a.postal_code}, ${a.country}`),
    h('p', {}, `You earned ${o.points_earned} gift points.`),
    h('p', { class: 'muted small' }, `You can cancel this order until ${fmtDateTime(o.cancel_deadline)}.`),
    h('p', {}, h('a', { class: 'btn', href: `#/order/${o.id}` }, 'View order'), ' ', h('a', { class: 'btn secondary', href: '#/books' }, 'Continue shopping')),
  );
}

const statusTag = (s) => h('span', { class: `tag ${s === 'cancelled' ? 'bad' : s === 'delivered' ? 'ok' : ''}` }, s);

async function ordersPage() {
  if (needLogin()) return null;
  const [orders, again] = await Promise.all([api('GET', '/api/orders'), api('GET', '/api/orders/buy-again')]);
  return h('div', {},
    h('h1', {}, 'Your orders'),
    again.length ? h('div', {}, h('h2', {}, 'Buy it again'), bookGrid(again.slice(0, 4), () => ({ buyAgain: true }))) : null,
    h('h2', {}, 'Order history'),
    orders.length ? h('div', {}, orders.map((o) => h('div', { class: 'card', style: 'margin-bottom:.75rem' },
      h('div', { class: 'order-head' },
        h('div', {}, h('strong', {}, `Order #${o.id}`), ' ', statusTag(o.status), h('div', { class: 'muted small' }, fmtDateTime(sqlTime(o.created_at)))),
        h('div', {}, h('strong', {}, money(o.amount_paid_cents)), ' ', h('a', { href: `#/order/${o.id}` }, 'Details'))),
      h('p', { class: 'muted' }, o.items.map((i) => `${i.quantity}× ${i.title}`).join(', ')),
    ))) : h('p', { class: 'muted' }, 'No orders yet.'),
  );
}

async function orderPage(id) {
  if (needLogin()) return null;
  const o = await api('GET', `/api/orders/${id}`);
  const a = o.shipping_address;
  const cancel = async () => {
    if (!confirm('Cancel this order? Stock is released and your gift points are adjusted.')) return;
    try { await api('POST', `/api/orders/${o.id}/cancel`); await refreshUser(); renderNav(); toast('Order cancelled'); route(); } catch (err) { toast(err.message, true); }
  };
  return h('div', {},
    h('p', { class: 'small' }, h('a', { href: '#/orders' }, '‹ All orders')),
    h('div', { class: 'order-head' }, h('h1', {}, `Order #${o.id} `, statusTag(o.status)),
      o.cancellable ? h('button', { class: 'danger', onclick: cancel }, 'Cancel order') : null),
    o.cancellable ? h('p', { class: 'muted' }, `Free cancellation until ${fmtDateTime(o.cancel_deadline)}.`) : null,
    o.status === 'cancelled' ? h('div', { class: 'alert success' }, `Cancelled. ${money(o.refunded_cents)} refunded to your original payment method.`) : null,
    h('div', { class: 'two-col' },
      h('div', { class: 'card' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Book'), h('th', {}, 'Qty'), h('th', { class: 'num' }, 'Price'))),
        h('tbody', {}, o.items.map((i) => h('tr', {},
          h('td', {}, h('a', { href: `#/book/${i.book_id}` }, i.title)), h('td', {}, i.quantity), h('td', { class: 'num' }, money(i.unit_price_cents * i.quantity))))),
      )),
      h('div', { class: 'card' },
        h('div', { class: 'summary-line' }, h('span', {}, 'Subtotal'), h('span', {}, money(o.total_cents))),
        o.discount_cents ? h('div', { class: 'summary-line' }, h('span', {}, `Gift points (${o.points_redeemed})`), h('span', {}, `− ${money(o.discount_cents)}`)) : null,
        h('div', { class: 'summary-line total' }, h('span', {}, 'Paid'), h('span', {}, money(o.amount_paid_cents))),
        h('p', { class: 'muted small' }, o.card_last4 ? `${o.payment_method.replace('_', ' ')} ending ${o.card_last4} · ref ${o.payment_ref}` : 'Paid with gift points'),
        h('h3', {}, 'Ship to'),
        h('p', { class: 'muted' }, `${a.full_name}, ${a.line1}${a.line2 ? `, ${a.line2}` : ''}, ${a.city} ${a.postal_code}, ${a.country}`),
        h('p', {}, `Estimated delivery: ${fmtDate(o.estimated_delivery)}`),
      ),
    ),
  );
}

function authPage(mode) {
  const isReg = mode === 'register';
  const err = h('div', { 'aria-live': 'assertive' });
  const field = (id, label, type, extra = {}) => h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, type, required: true, ...extra }));
  const form = h('form', { class: 'card auth', onsubmit: async (e) => {
    e.preventDefault();
    err.replaceChildren();
    try {
      const body = { email: form.email.value.trim(), password: form.password.value };
      if (isReg) body.name = form.name.value.trim();
      const res = await api('POST', `/api/auth/${isReg ? 'register' : 'login'}`, body);
      setSession(res.token, res.user);
      await refreshUser();
      renderNav();
      const back = sessionStorage.getItem('after-login');
      sessionStorage.removeItem('after-login');
      toast(isReg ? `Welcome! ${res.user.gift_points} gift points added.` : 'Signed in');
      location.hash = back || '#/';
    } catch (ex) { err.replaceChildren(showError(ex)); }
  } },
  h('h1', {}, isReg ? 'Create account' : 'Sign in'),
  isReg ? field('name', 'Name', 'text', { autocomplete: 'name' }) : null,
  field('email', 'Email', 'email', { autocomplete: 'email' }),
  field('password', 'Password', 'password', { minlength: isReg ? '8' : null, autocomplete: isReg ? 'new-password' : 'current-password' }),
  isReg ? h('p', { class: 'muted small' }, 'At least 8 characters. New accounts get 100 gift points.') : null,
  err,
  h('button', { type: 'submit' }, isReg ? 'Create account' : 'Sign in'),
  h('p', { class: 'small' }, isReg ? h('span', {}, 'Have an account? ', h('a', { href: '#/login' }, 'Sign in'))
    : h('span', {}, 'New here? ', h('a', { href: '#/register' }, 'Create an account'))),
  );
  return form;
}

// ---------- router ----------
async function route() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const seg = path.split('/').filter(Boolean);
  let view;
  try {
    switch (seg[0]) {
      case undefined: view = await homePage(); break;
      case 'books': view = await catalogPage(params); break;
      case 'book': view = await bookPage(seg[1]); break;
      case 'cart': view = await cartPage(); break;
      case 'checkout': view = await checkoutPage(); break;
      case 'confirmation': view = await confirmationPage(seg[1]); break;
      case 'orders': view = await ordersPage(); break;
      case 'order': view = await orderPage(seg[1]); break;
      case 'login': view = authPage('login'); break;
      case 'register': view = authPage('register'); break;
      default: view = h('div', {}, h('h1', {}, 'Page not found'), h('a', { href: '#/' }, 'Back to the store'));
    }
  } catch (err) {
    view = h('div', {}, h('h1', {}, 'Something went wrong'), showError(err), h('a', { href: '#/' }, 'Back to the store'));
  }
  if (view) {
    $app.replaceChildren(view);
    $app.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  location.hash = q ? `#/books?q=${encodeURIComponent(q)}` : '#/books';
});
window.addEventListener('hashchange', route);
(async () => { await refreshUser(); renderNav(); route(); })();
