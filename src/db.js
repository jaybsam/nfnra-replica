const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.env.DATABASE_FILENAME
  ? path.resolve(process.cwd(), process.env.DATABASE_FILENAME)
  : path.join(__dirname, '..', 'data', 'data.sqlite');

const db = new DatabaseSync(dbPath, { readOnly: true });

async function query(sql, params = []) {
  return db.prepare(sql).all(...params);
}

module.exports = { db, query };
