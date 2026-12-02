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
9. **Port to the deck's stack.** With no admin rights, Bob installed JDK 17, Maven 3.9.9 and PostgreSQL 16 into a user folder from portable archives (winget had no JDK or Maven packages). It then ported the backend to Spring Boot 3 + PostgreSQL in `springboot/`, reusing `public/` and `openapi.yaml`.
10. **Verification of the port.** `mvn clean install` runs 20 JUnit integration tests against a real PostgreSQL database, including a concurrency test showing the last copy of a book can't be oversold (`FOR UPDATE` row locks). `springboot/smoke-test.ps1` checks the live app over HTTP, and the UI was rendered in headless Edge.
11. **Self-correction in the port.** A test assumed an exact book count and was fixed to be robust to seed data. A smoke script used the wrong path and was corrected. Bob also fixed the Node popular-recommendations query so cancelled orders no longer count.

## Honest deviations from the capstone deck

| Deck says | Done | Notes |
|---|---|---|
| Spring Boot, Maven | Done in `springboot/` (Java 17, Spring Boot 3.3.5) | The Node version is kept as the first implementation |
| PostgreSQL | Done in `springboot/` | The Node version still uses SQLite |
| OpenAPI spec | Done (`openapi.yaml`) | Shared by both backends |
| ICA test agent | Not done: hand-written integration tests instead | ICA is an IBM tool the agent can't run |
| Deploy to ROSA/ROKS | Not done: local only | Needs a cloud account |
| GitHub PR, video | Left to the user | Needs the user's credentials and screen recording |

## Video script (~3 min)

**0:00-0:20 Intro.** "I'm building an eCommerce bookstore with IBM Bob as my agentic pair-programmer, following the capstone customer journey."

**0:20-0:55 Analysis and planning.** Show Bob reading the deck, then the feature list and data model it produced. Mention the environment check, the Node and SQLite first version, and the port to Spring Boot and PostgreSQL.

**0:55-1:30 Backend.** Show `openapi.yaml`, then the transactional checkout in `OrderController.java` (or `src/app.js` for the Node version) and the payment module. Point out that card numbers are never stored, only the last four digits.

**1:30-2:00 Verification.** Run `mvn clean install` in `springboot/` (20 passing against PostgreSQL) and optionally `npm test`. Mention the test that proves a declined card changes nothing, the concurrency test, and the one that back-dates an order to test the 48-hour rule.

**2:00-2:45 Live demo in the browser.** Register (100 gift points), browse by category and brand, open a book (related items, delivery date), add to basket, check out with an address, 50 points and the test card, show the confirmation, then Order History, Buy Again and cancel.

**2:45-3:00 Wrap-up.** "Bob took the deck to a tested, working store. I reviewed the design decisions: integer cents, atomic checkout, ownership checks. Next steps: a real payment gateway and cloud deployment."

## Tips for recording
- Record the real Bob session (prompts and tool actions), not only the finished code.
- Run `npm start`, open <http://localhost:3000>, and use card `4242 4242 4242 4242` with any future expiry.
- `4000 0000 0000 0002` is always declined, which is useful to show the failure path.
