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


---

# Word-for-word narration (~3 min, about 430 words)

Read at a relaxed pace. The bracketed text is what to show on screen.

**[0:00 Show the GitHub repo page]**
"Hi, I'm Shweta. For this capstone I designed and built the backend for an eCommerce bookstore, using IBM Bob as my agentic development partner. The goal was a REST API with a searchable catalog, user accounts, a shopping cart and checkout."

**[0:25 Show Bob, with the plan]**
"I started in Bob's Plan mode. I gave it a one-line requirement, and Bob broke it into scope: a data model, authentication with customer and admin roles, and the API endpoints. Before choosing a stack, Bob checked my machine. It found Node but no Python, so it chose Node with Express and built-in SQLite. That means no native compilation and no setup problems."

**[1:00 Show the project tree, then `src/db.js`]**
"Then I switched to Agent mode and Bob generated the code. Here's the database schema. It has constraints, so stock can never go negative, and prices are stored as integer cents to avoid rounding errors."

**[1:20 Show the checkout code in `src/app.js`]**
"This is the most important part: checkout. It runs in a single database transaction. It validates stock, creates the order, reduces inventory and empties the cart. If anything fails, everything rolls back, so we never end up with half an order."

**[1:40 Show `src/auth.js`]**
"Security is handled with JWT tokens and hashed passwords. Admin-only routes, like managing books or updating order status, are protected by a role check. Customers can only see their own orders."

**[2:00 Run `npm test`]**
"Bob also wrote integration tests, and I ran them. All eight pass. They cover the whole purchase flow, authorization rules and stock limits. While building, Bob hit two errors, a blocked file write and a test command that failed on Node 24, and it diagnosed and fixed both itself."

**[2:20 Run `npm start`, then `./demo.ps1` in a second terminal]**
"Now a live demo. A new customer registers, searches Technology books, adds items to the cart and checks out. You can see the total, and the stock dropped from fifteen to thirteen. When the customer tries to mark the order shipped, they get a 403. When the admin does it, it works."

**[2:50 Back to the GitHub page]**
"Everything is in my GitHub repo, with a README and the workflow notes. Bob took me from a one-line idea to a tested API, and I reviewed the key design decisions. Next steps would be payment integration and a frontend. Thanks for watching."

