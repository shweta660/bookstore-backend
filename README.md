# Bookstore (built with IBM Bob)

An eCommerce bookstore: a REST API plus a storefront UI, following the capstone customer journey
(login, catalogue by category and brand, basket, address, payment, confirmation, order history,
Buy Again, recommendations, gift points, 48-hour cancellation).

**Stack:** Node.js 22.13+ (built-in `node:sqlite`), Express, JWT, bcryptjs, vanilla-JS single-page UI.
No native build step and no frontend toolchain.

## Run

```bash
npm install
npm start          # http://localhost:3000  (storefront, creates bookstore.db, seeds 15 books + admin)
npm test           # 20 integration tests, in-memory DB
```

- Storefront: <http://localhost:3000>
- OpenAPI spec: [`openapi.yaml`](openapi.yaml), also served at `/openapi.yaml`
- Scripted demo of the API: `./demo.ps1` (with the server running)

Environment variables: `PORT`, `DB_FILE`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`.
Default admin: `admin@bookstore.local` / `admin12345`. Change it, and set `JWT_SECRET`, outside local dev.
Existing `bookstore.db` files are upgraded in place on startup.

## Customer journey -> where it lives

| Step in the use case | Implementation |
|---|---|
| Login, user authentication | `POST /api/auth/register`, `/login`, `GET /api/me` (JWT) |
| Select category, browse brands, product catalogue | `GET /api/categories`, `/api/brands?category=`, `/api/books?category=&brand=&q=` |
| Product tagged with tentative delivery date | `estimated_delivery` on every book, cart line and order (today + the book's `delivery_days`) |
| Related products | `GET /api/books/:id/related` (same author, then category, then brand) |
| Add to basket | `POST /api/cart/items`, `PUT /api/cart/items/:bookId`, `DELETE ...` |
| Recommends items based on order history | `GET /api/recommendations` (scored by author/category/brand affinity, popular titles for new users) |
| Select delivery address | `GET/POST/DELETE /api/addresses` |
| Redeem gift points | `points_to_redeem` at checkout: 1 point = 10 cents; 100 points on sign-up; 1 point earned per whole currency unit paid |
| Pay by credit / debit card | `POST /api/orders` with `payment_method` and `card` (simulated gateway, see below) |
| Purchase confirmation | `201` order response + the `#/confirmation/:id` page |
| Order history with Buy Again | `GET /api/orders`, `GET /api/orders/buy-again` |
| Cancel within 48 hours | `POST /api/orders/:id/cancel` |

Full request and response schemas are in the OpenAPI spec.

## Design decisions

- **Prices in integer cents** to avoid floating-point errors.
- **Checkout is one SQL transaction.** It validates stock and points, charges the card, creates the order and items, decrements stock, adjusts points and clears the cart. A decline or any other failure rolls everything back (tested).
- **Simulated payment gateway** (`src/payment.js`): Luhn check, expiry, CVV. The full card number and CVV are never stored or logged, only the last four digits and a payment reference. Test card `4000 0000 0000 0002` is always declined. A real gateway (Stripe, Razorpay, ...) would replace `chargeCard`.
- **Cancellation** is allowed while the order is `pending`/`paid` and within 48 hours of creation. It restocks the books, returns redeemed points and reverses points earned. Admins can cancel outside the window.
- **Order items snapshot title and price**, and orders snapshot the shipping address, so later edits don't change history.
- **Authorization:** customers can only read or cancel their own orders and addresses. Other users' orders return 404, so IDs aren't revealed.
- **Frontend safety:** the UI builds DOM nodes with `textContent`, never `innerHTML`, so catalogue data can't inject markup.
- **Parameterized SQL everywhere**, passwords hashed with bcrypt.

## How Bob was used

See [`BOB_WORKFLOW.md`](BOB_WORKFLOW.md) for the steps and the video script.

## Two backends

This folder holds the original Node/Express + SQLite backend (above). [`springboot/`](springboot/README.md) holds a port that matches the capstone deck's stack: Spring Boot 3 (Java 17, Maven) and PostgreSQL. It has the same REST API and 20 integration tests, which run against a real PostgreSQL database. Both backends serve the same `public/` UI and `openapi.yaml`, and both use port 3000 by default, so run only one at a time.

## Known limitations

- The Node version uses SQLite (`node:sqlite`, experimental). Use `springboot/` for the deck-compliant PostgreSQL stack.
- Payment is simulated; no real charge or refund happens. Cancelling only records `refunded_cents`.
- Book covers are generated colour blocks, since there is no image storage.
- `node:sqlite` is marked experimental in Node and prints a warning.
