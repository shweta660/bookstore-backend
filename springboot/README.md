# Spring Boot + PostgreSQL version

The same bookstore (identical REST API, identical storefront UI) implemented as the capstone deck specifies:
**Java 17, Spring Boot 3.3, Maven, PostgreSQL**. It shares [`../openapi.yaml`](../openapi.yaml) and
[`../public`](../public) with the Node version, so there is one API contract and one UI.

## Prerequisites

| Tool | Version used |
|---|---|
| JDK | 17 (Temurin 17.0.21) |
| Maven | 3.9.9 |
| PostgreSQL | 16.4 |

## Database setup (once)

```sql
CREATE USER bookstore WITH PASSWORD 'bookstore';
CREATE DATABASE bookstore OWNER bookstore;
CREATE DATABASE bookstore_test OWNER bookstore;   -- used by the tests only
```

Connection settings live in [`application.properties`](src/main/resources/application.properties) and can be
overridden with environment variables: `DB_URL`, `DB_USER`, `DB_PASSWORD`, `PORT`, `JWT_SECRET`,
`ADMIN_EMAIL`, `ADMIN_PASSWORD`. Tables are created and 15 books plus the admin user are seeded on startup
(idempotent).

## Build, test, run

```bash
cd springboot
mvn clean install          # compiles, runs 20 integration tests against PostgreSQL, builds target/bookstore-2.0.0.jar
mvn spring-boot:run        # http://localhost:3000   (or: java -jar target/bookstore-2.0.0.jar)
```

Open <http://localhost:3000> for the storefront and <http://localhost:3000/openapi.yaml> for the spec.
Do not run this and the Node version on the same port at the same time. Set `PORT` to use another one.

`smoke-test.ps1` starts the built jar on port 3088, walks register, basket, checkout, recommendations, cancel
and the 403/404 cases against the real database, then stops it.

## Layout

| File | Responsibility |
|---|---|
| `AuthController`, `Auth` | register, login, `/api/me`; JWT (8 h) and role checks |
| `CatalogController` | categories, brands, search, related products, admin book CRUD |
| `CartController` | basket add, set quantity, remove, with stock checks |
| `AddressController` | delivery addresses, owner-only |
| `OrderController` | checkout, order history, Buy Again, cancel, admin status, recommendations |
| `PaymentService` | simulated card gateway (Luhn, expiry, CVV), points constants |
| `DataSeeder` | catalogue and admin account |
| `schema.sql` | PostgreSQL tables, constraints and indexes |

## Notes on the PostgreSQL port

- Checkout and cancel run in a transaction with row locks (`SELECT ... FOR UPDATE` on the user, the books, or the order).
  This is stronger than the SQLite version: two shoppers racing for the last copy cannot both succeed, and the test
  `concurrentCheckoutsCannotOversellLastCopy` proves it.
- Search uses `ILIKE`, so it is case-insensitive like the SQLite `LIKE`.
- Timestamps are `TIMESTAMPTZ` and are returned as ISO-8601 (`2026-12-02T15:34:15Z`). The UI accepts both formats.
- Money is still integer cents.
- Card numbers and CVVs are validated but never stored or logged.
