const { openDb } = require('./db');
const { seed } = require('./seed');
const { createApp } = require('./app');

const db = openDb(process.env.DB_FILE || 'bookstore.db');
seed(db);
const port = process.env.PORT || 3000;
createApp(db).listen(port, () => console.log(`Bookstore API listening on http://localhost:${port}`));
