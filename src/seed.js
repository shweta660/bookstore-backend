const bcrypt = require('bcryptjs');

// [isbn, title, author, category, brand, description, price_cents, stock, delivery_days]
const BOOKS = [
  ['9780743273565', 'The Great Gatsby', 'F. Scott Fitzgerald', 'Fiction', 'Scribner', 'A portrait of the Jazz Age.', 1099, 25, 2],
  ['9780061120084', 'To Kill a Mockingbird', 'Harper Lee', 'Fiction', 'Harper Perennial', 'Justice and race in the American South.', 1299, 30, 3],
  ['9780451524935', '1984', 'George Orwell', 'Fiction', 'Signet Classics', 'A dystopia of surveillance and doublethink.', 999, 40, 2],
  ['9780141439518', 'Pride and Prejudice', 'Jane Austen', 'Fiction', 'Penguin Classics', 'Manners, marriage and misjudgment in Regency England.', 899, 35, 4],
  ['9780132350884', 'Clean Code', 'Robert C. Martin', 'Technology', 'Pearson', 'A handbook of agile software craftsmanship.', 4499, 15, 3],
  ['9781492052203', 'Fluent Python', 'Luciano Ramalho', 'Technology', "O'Reilly", 'Clear, concise, effective Python programming.', 5499, 10, 5],
  ['9780135957059', 'The Pragmatic Programmer', 'David Thomas', 'Technology', 'Addison-Wesley', 'Your journey to mastery in software development.', 4999, 12, 3],
  ['9781449373320', 'Designing Data-Intensive Applications', 'Martin Kleppmann', 'Technology', "O'Reilly", 'The big ideas behind reliable, scalable systems.', 5999, 8, 4],
  ['9780062316097', 'Sapiens', 'Yuval Noah Harari', 'History', 'Harper', 'A brief history of humankind.', 1799, 20, 3],
  ['9780375726262', 'Guns, Germs, and Steel', 'Jared Diamond', 'History', 'W. W. Norton', 'The fates of human societies.', 1599, 12, 4],
  ['9780062397348', "A People's History of the United States", 'Howard Zinn', 'History', 'Harper Perennial', 'American history from the bottom up.', 1699, 14, 3],
  ['9780441013593', 'Dune', 'Frank Herbert', 'Science Fiction', 'Ace', 'Epic of politics and spice on Arrakis.', 1499, 18, 3],
  ['9780553293357', 'Foundation', 'Isaac Asimov', 'Science Fiction', 'Bantam Spectra', 'The fall and rebirth of a galactic empire.', 1199, 22, 2],
  ['9780441569595', 'Neuromancer', 'William Gibson', 'Science Fiction', 'Ace', 'The novel that defined cyberpunk.', 1399, 16, 3],
  ['9780441478125', 'The Left Hand of Darkness', 'Ursula K. Le Guin', 'Science Fiction', 'Ace', 'An envoy on a world without fixed gender.', 1299, 9, 5],
];

function seed(db) {
  // Upsert so databases created before brands/delivery times existed get the new fields.
  const upsertBook = db.prepare(`
    INSERT INTO books (isbn, title, author, category, brand, description, price_cents, stock, delivery_days)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(isbn) DO UPDATE SET brand = excluded.brand, delivery_days = excluded.delivery_days`);
  for (const b of BOOKS) upsertBook.run(...b);

  const adminEmail = process.env.ADMIN_EMAIL || 'admin@bookstore.local';
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin12345';
  db.prepare("INSERT OR IGNORE INTO users (email, name, password_hash, role) VALUES (?, 'Admin', ?, 'admin')")
    .run(adminEmail, bcrypt.hashSync(adminPassword, 10));
}

module.exports = { seed, BOOKS };

if (require.main === module) {
  const { openDb } = require('./db');
  const db = openDb(process.env.DB_FILE || 'bookstore.db');
  seed(db);
  console.log('Seeded books and admin user.');
}
