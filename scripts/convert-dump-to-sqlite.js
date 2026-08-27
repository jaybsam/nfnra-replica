#!/usr/bin/env node
// Converts the MySQL/MariaDB mysqldump file (strapi_db_backup.sql) into a
// SQLite database file, preserving table structure (including FOREIGN KEY
// constraints - the app's schema introspection relies on real FK metadata
// at runtime) and all row data. Indexes/uniqueness constraints from the
// original dump are intentionally dropped: this is a read-only mirror, so
// they add nothing but startup cost.
//
// Usage: node scripts/convert-dump-to-sqlite.js <path-to-dump.sql> [output.sqlite]

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { splitStatements, splitTopLevelByComma, extractTuples, decodeLiteral } = require('./sqlDumpParser');

const dumpPath = process.argv[2];
const outputPath = process.argv[3] || path.join(__dirname, '..', 'data', 'data.sqlite');

if (!dumpPath) {
  console.error('Usage: node scripts/convert-dump-to-sqlite.js <path-to-dump.sql> [output.sqlite]');
  process.exit(1);
}

function mysqlTypeToSqlite(typeText) {
  const t = typeText.toLowerCase();
  if (/^int\b|^bigint\b|^smallint\b|^tinyint\b|^mediumint\b/.test(t)) return 'INTEGER';
  if (/^decimal\b|^numeric\b/.test(t)) return 'NUMERIC';
  if (/^double\b|^float\b|^real\b/.test(t)) return 'REAL';
  return 'TEXT'; // varchar, text, longtext, datetime, date, json, char, etc.
}

function parseCreateTable(stmt) {
  const headerMatch = /^CREATE TABLE\s+`([a-z0-9_]+)`\s*\(([\s\S]*)\)\s*ENGINE=/i.exec(stmt);
  if (!headerMatch) return null;
  const [, tableName, body] = headerMatch;

  const columnDefs = [];
  const constraintLines = [];

  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  for (let rawLine of lines) {
    const line = rawLine.replace(/,\s*$/, '');

    if (line.startsWith('`')) {
      const colMatch = /^`([a-z0-9_]+)`\s+(.+)$/.exec(line);
      if (!colMatch) continue;
      const [, colName, rest] = colMatch;
      if (colName === 'id') {
        columnDefs.push('`id` INTEGER PRIMARY KEY');
      } else {
        columnDefs.push(`\`${colName}\` ${mysqlTypeToSqlite(rest)}`);
      }
      continue;
    }

    if (/^CONSTRAINT\s/i.test(line)) {
      // Keep FK constraints verbatim (SQLite's FK syntax is compatible)
      // so PRAGMA foreign_key_list can be used for schema resolution.
      constraintLines.push(line);
      continue;
    }

    // PRIMARY KEY (...) / KEY name (...) / UNIQUE KEY name (...): dropped.
  }

  const allDefs = [...columnDefs, ...constraintLines];
  const sql = `CREATE TABLE \`${tableName}\` (\n  ${allDefs.join(',\n  ')}\n)`;
  return { tableName, sql };
}

function parseInsert(stmt) {
  const headerMatch = /^INSERT INTO\s+`([a-z0-9_]+)`\s+VALUES\s*([\s\S]*)$/i.exec(stmt);
  if (!headerMatch) return null;
  const [, tableName, valuesClause] = headerMatch;
  const tuples = extractTuples(valuesClause);
  const rows = tuples.map((tuple) => splitTopLevelByComma(tuple).map(decodeLiteral));
  return { tableName, rows };
}

function main() {
  console.log(`Reading dump: ${dumpPath}`);
  const sql = fs.readFileSync(dumpPath, 'utf8');

  console.log('Splitting into statements...');
  const statements = splitStatements(sql);
  console.log(`  ${statements.length} statements found`);

  const tables = []; // { tableName, sql }
  const inserts = []; // { tableName, rows }

  for (const raw of statements) {
    const stmt = raw.trim();
    if (/^CREATE TABLE/i.test(stmt)) {
      const parsed = parseCreateTable(stmt);
      if (parsed) tables.push(parsed);
      else console.warn('  WARNING: could not parse a CREATE TABLE statement');
    } else if (/^INSERT INTO/i.test(stmt)) {
      const parsed = parseInsert(stmt);
      if (parsed) inserts.push(parsed);
      else console.warn('  WARNING: could not parse an INSERT statement');
    }
    // everything else (DROP TABLE, LOCK/UNLOCK TABLES, SET, comments,
    // CREATE DATABASE, USE, ALTER TABLE ENABLE/DISABLE KEYS, ...) is
    // intentionally ignored - we only need structure + data.
  }

  console.log(`  ${tables.length} tables, ${inserts.length} insert statements`);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);

  const db = new DatabaseSync(outputPath);
  db.exec('PRAGMA journal_mode = WAL;');
  // We only keep FK constraints so PRAGMA foreign_key_list is queryable at
  // app startup; we don't want them *enforced* during a bulk import loading
  // rows in dump order (child rows can precede parents there), nor at
  // runtime for a read-only mirror.
  db.exec('PRAGMA foreign_keys = OFF;');

  console.log('Creating tables...');
  for (const { tableName, sql: createSql } of tables) {
    try {
      db.exec(createSql);
    } catch (err) {
      console.error(`Failed to create table ${tableName}:\n${createSql}`);
      throw err;
    }
  }

  console.log('Inserting rows...');
  db.exec('BEGIN');
  let totalRows = 0;
  try {
    for (const { tableName, rows } of inserts) {
      if (!rows.length) continue;
      const placeholders = rows[0].map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO \`${tableName}\` VALUES (${placeholders})`);
      for (const row of rows) {
        stmt.run(...row);
        totalRows++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  console.log(`Inserted ${totalRows} rows total.`);
  db.close();
  console.log(`Done. SQLite DB written to: ${outputPath}`);
}

main();
