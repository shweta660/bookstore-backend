# Development workflow with IBM Bob + video script

## Steps taken with Bob

1. **Requirements from the capstone deck.** Bob read the instruction deck (`.pptx`) with its Office tools and turned slides 3-10 into a feature list: categories and brands, delivery-date tags, related products, basket, recommendations, address, card payment, gift points, confirmation, order history with Buy Again, and 48-hour cancellation.
2. **Environment check and recovery.** Bob inspected the machine: Node 24 only, with no Java, Maven, PostgreSQL or Docker. It also found the previous project's files deleted from the working tree, restored them from git, and confirmed the baseline (8/8 tests) before changing anything.
3. **Design before code.** The schema was extended with `addresses`, user `gift_points`, book `brand` / `delivery_days`, and order payment, discount and cancellation fields. Columns are added idempotently so an existing `bookstore.db` upgrades in place. Bob verified this by building a database with the old schema and opening it with the new code.
4. **API-first spec.** `openapi.yaml` documents every endpoint and is served at `/openapi.yaml`.
5. **Implementation (Agent mode).** Transactional checkout (stock, points, simulated card payment, order, cart clear in one transaction), cancellation with restock and points reversal, related products, history-based recommendations, Buy Again, and a vanilla-JS storefront.
6. **Test-driven verification.** 20 integration tests cover the purchase flow, payment failures leaving no side effects, the 48-hour window (by back-dating an order), ownership isolation and recommendations.
7. **Real end-to-end check.** Bob ran a smoke script over real HTTP against a file-backed DB, then rendered every UI page in headless Edge, signed in and signed out, and read back the DOM text.
8. **Self-correction during the session.**
   - A one-off script used the wrong git working directory. Bob traced it and fixed the path.
   - The first headless-browser harness returned empty pages. Bob found that a synchronous `spawnSync` was blocking the in-process server, and switched to async.
   - The same script also needed a login hook to render authenticated pages.
   - Bob deleted the scratch scripts afterwards.

## Honest deviations from the capstone deck

| Deck says | Done | Why |
|---|---|---|
| Spring Boot, Maven | Node + Express | No Java or Maven on the machine |
| PostgreSQL | SQLite (`node:sqlite`) | PostgreSQL not installed. SQL is kept simple so the port is small |
| ICA test agent | Hand-written integration tests | ICA Agent is not available here |
| Deploy to ROSA/ROKS | Local only | No cloud access |

## Video script (~3 min)

**0:00-0:20 Intro.** "I'm building an eCommerce bookstore with IBM Bob as my agentic pair-programmer, following the capstone customer journey."

**0:20-0:55 Analysis and planning.** Show Bob reading the deck, then the feature list and data model it produced. Mention the environment check and why the stack is Node and SQLite rather than Spring Boot and PostgreSQL.

**0:55-1:30 Backend.** Show `openapi.yaml`, then the transactional checkout in `src/app.js` and the payment module `src/payment.js`. Point out that card numbers are never stored, only the last four digits.

**1:30-2:00 Verification.** Run `npm test` (20 passing). Mention the test that proves a declined card changes nothing, and the one that back-dates an order to test the 48-hour rule.

**2:00-2:45 Live demo in the browser.** Register (100 gift points), browse by category and brand, open a book (related items, delivery date), add to basket, check out with an address, 50 points and the test card, show the confirmation, then Order History, Buy Again and cancel.

**2:45-3:00 Wrap-up.** "Bob took the deck to a tested, working store. I reviewed the design decisions: integer cents, atomic checkout, ownership checks. Next steps: PostgreSQL, a real payment gateway, and deployment."

## Tips for recording
- Record the real Bob session (prompts and tool actions), not only the finished code.
- Run `npm start`, open <http://localhost:3000>, and use card `4242 4242 4242 4242` with any future expiry.
- `4000 0000 0000 0002` is always declined, which is useful to show the failure path.
