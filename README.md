# Bookstore Backend (built with IBM Bob)

REST API for an eCommerce bookstore: catalog, search, auth, cart, and checkout.

**Stack:** Node.js 22.13+ (built-in `node:sqlite`), Express, JWT, bcryptjs. There is no native build step.

## Run

```bash
npm install
npm start          # http://localhost:3000 (creates bookstore.db, seeds 8 books + admin)
npm test           # 8 integration tests, in-memory DB
```

Environment variables: `PORT`, `DB_FILE`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`.
Default admin: `admin@bookstore.local` / `admin12345`. Change it, and set `JWT_SECRET`, outside local dev.

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | – | Create customer, returns JWT |
| POST | `/api/auth/login` | – | Returns JWT |
| GET | `/api/books?q=&category=&author=&limit=&offset=` | – | Search / filter / paginate |
| GET | `/api/books/:id` | – | Book detail |
| POST / PUT / DELETE | `/api/books[/:id]` | admin | Manage catalog |
| GET | `/api/cart` | user | View cart with totals |
| POST | `/api/cart/items` `{book_id, quantity}` | user | Add (stock-checked) |
| DELETE | `/api/cart/items/:bookId` | user | Remove |
| POST | `/api/orders` | user | Checkout cart (transactional) |
| GET | `/api/orders`, `/api/orders/:id` | user/admin | Own orders (admin sees all) |
| PATCH | `/api/orders/:id/status` | admin | pending/paid/shipped/delivered/cancelled |

Example:

```bash
curl -X POST localhost:3000/api/auth/register -H "Content-Type: application/json" \
  -d '{"email":"me@x.com","name":"Me","password":"password123"}'
```

## Design decisions

- **Prices in integer cents** to avoid floating-point errors.
- **Checkout is one SQL transaction.** It validates stock, creates the order and items, decrements stock, and clears the cart. If any step fails, everything rolls back.
- **Order items snapshot title and price**, so later catalog edits don't change history.
- **Authorization:** customers can only read their own orders. Other users' orders return 404, so order IDs aren't revealed.
- **Parameterized SQL everywhere**, with passwords hashed using bcrypt.

## How Bob was used

See [`BOB_WORKFLOW.md`](BOB_WORKFLOW.md) for the steps and the 3-minute video script.

## Known limitations

- Payment is not integrated. Orders start as `pending`, and an admin sets the status.
- `node:sqlite` is marked experimental in Node and prints a warning.
