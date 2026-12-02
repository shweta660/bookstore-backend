# Development workflow with IBM Bob + 3-minute video script

## Steps taken with Bob

1. **Requirements → plan (Plan mode).** I asked Bob to turn "eCommerce bookstore backend" into scope: users/auth, catalog with search, cart, orders, admin. Bob proposed the data model and endpoints.
2. **Environment check.** Bob inspected the machine (Node 24, no Python), so the stack was chosen to fit: Node + Express + built-in SQLite, with no native compilation.
3. **Scaffold & implement (Agent mode).** Bob generated the schema (`src/db.js`), JWT auth middleware (`src/auth.js`), routes (`src/app.js`) and seed data.
4. **Test-driven verification.** Bob wrote 8 integration tests covering the full purchase flow, authorization rules, and stock limits.
5. **Self-correction.** Two tool issues came up while building. (a) The file tool refused to write `.gitignore`, so Bob created it via the shell. (b) `node --test test/` failed on Node 24, so Bob changed the script to a glob. After the second fix, all 8 tests passed.
6. **Documentation & delivery.** Bob wrote the README and this script, then committed the code to git.

## Video script (~3 min)

**0:00–0:25 Intro.** "I'm building the backend for an eCommerce bookstore with IBM Bob as my agentic pair-programmer. Goal: catalog, accounts, cart, checkout."

**0:25–1:00 Planning.** Show the prompt given to Bob in Plan mode and the plan it produced (tables, endpoints). Mention that Bob checked my environment first and adapted the tech choice.

**1:00–2:00 Implementation.** Show the project tree. Highlight three things Bob built:
- the schema, with constraints and indexes
- the transactional checkout in `src/app.js` (stock check, order creation, stock decrement and cart clear in one transaction)
- the admin-only role guard

**2:00–2:40 Verification.** Run `npm test` on screen and show 8/8 passing. Show a few curl calls: register, search books, add to cart, place an order. Mention the two errors Bob hit and fixed itself.

**2:40–3:00 Wrap-up.** Show the GitHub repo and README. "Agentic tooling took me from a one-line requirement to a tested API. I still reviewed design choices like integer cents, atomic checkout, and role-based access. Next steps: payments and a frontend."

## Tips for recording
- Record the real Bob session (the prompts and the tool actions) rather than only the finished code.
- Keep the repo link in the submission text field.
