const bcrypt = require('bcryptjs');

const BOOKS = [
  ['9780743273565', 'The Great Gatsby', 'F. Scott Fitzgerald', 'Fiction', 'A portrait of the Jazz Age.', 1099, 25],
  ['9780061120084', 'To Kill a Mockingbird', 'Harper Lee', 'Fiction', 'Justice and race in the American South.', 1299, 30],
  ['9780132350884', 'Clean Code', 'Robert C. Martin', 'Technology', 'A handbook of agile software craftsmanship.', 4499, 15],
  ['9781492052203', 'Fluent Python', 'Luciano Ramalho', 'Technology', 'Clear, concise, effective Python programming.', 5499, 10],
  ['9780062316097', 'Sapiens', 'Yuval Noah Harari', 'History', 'A brief history of humankind.', 1799, 20],
  ['9780375726262', 'Guns, Germs, and Steel', 'Jared Diamond', 'History', 'The fates of human societies.', 1599, 12],
  ['9780441013593', 'Dune', 'Frank Herbert', 'Science Fiction', 'Epic of politics and spice on Arrakis.', 1499, 18],
  ['9780553293357', 'Foundation', 'Isaac Asimov', 'Science Fiction', 'The fall and rebirth of a galactic empire.', 1199, 22],
];

function seed(db) {
  const insBook = db.prepare(
    'INSERT OR IGNORE INTO books (isbn, title, author, category, description, price_cents, stock) VALUES (?,?,?,?,?,?,?)'
  );
  for (const b of BOOKS) insBook.run(...b);

  const adminEmail = process.env.ADMIN_EMAIL || 'admin@bookstore.local';
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin12345';
  db.prepare("INSERT OR IGNORE INTO users (email, name, password_hash, role) VALUES (?, 'Admin', ?, 'admin')")
    .run(adminEmail, bcrypt.hashSync(adminPassword, 10));
}

module.exports = { seed };

if (require.main === module) {
  const { openDb } = require('./db');
  const db = openDb(process.env.DB_FILE || 'bookstore.db');
  seed(db);
  console.log('Seeded books and admin user.');
}
