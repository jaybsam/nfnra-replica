const { db } = require('../db');

// Strapi truncates + hashes generated table identifiers that would exceed
// MySQL's 64-char identifier limit (e.g. the
// "sponsorships-page-section.service-area-section" component's real table
// is `components_sponsorships_page_section_service_area_d52f6`, not the
// literal `collectionName` from its schema.json) - that quirk survived the
// mysqldump -> SQLite conversion verbatim, since the converter preserves
// original table names as-is. We resolve real table/column names two ways:
//   - base tables (content types & components): exact name match, with a
//     longest-common-prefix fallback for the truncated-name edge case.
//   - join tables (`_cmps` component links, `_lnk` relation links): found
//     via real FK metadata (PRAGMA foreign_key_list), which is fully
//     deterministic and immune to truncation entirely.

let allTableNamesCache = null;
const baseTableCache = new Map(); // expectedCollectionName -> actualName | null
const columnsCache = new Map(); // tableName -> Set(columnNames)
const cmpsTableCache = new Map(); // baseTable -> actualCmpsTable | null
const relationLinkCache = new Map(); // `${sourceTable}|${targetTable}|${attribute}` -> info | null
let fkIndexCache = null; // tableName -> [{ column, refTable, refColumn }]

function getAllTableNames() {
  if (!allTableNamesCache) {
    allTableNamesCache = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
  }
  return allTableNamesCache;
}

function getForeignKeyIndex() {
  if (!fkIndexCache) {
    fkIndexCache = new Map();
    for (const table of getAllTableNames()) {
      const rows = db.prepare(`PRAGMA foreign_key_list("${table}")`).all();
      fkIndexCache.set(
        table,
        rows.map((r) => ({ column: r.from, refTable: r.table, refColumn: r.to }))
      );
    }
  }
  return fkIndexCache;
}

function longestCommonPrefixLength(a, b) {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

// Resolves declared `collectionName`s (base tables only - never `_cmps`/
// `_lnk` join tables, which are resolved via FK metadata instead) against
// the database's real table list.
async function resolveBaseTableNames(expectedNames) {
  const allTables = getAllTableNames();
  const baseCandidates = allTables.filter((t) => !t.endsWith('_cmps') && !t.endsWith('_lnk'));
  const available = new Set(baseCandidates);
  const result = new Map();
  const unresolved = [];

  for (const expected of expectedNames) {
    if (baseTableCache.has(expected)) {
      result.set(expected, baseTableCache.get(expected));
      continue;
    }
    if (available.has(expected)) {
      result.set(expected, expected);
      available.delete(expected);
    } else {
      unresolved.push(expected);
    }
  }

  // Fallback for MySQL-truncated+hashed names: require the shared prefix to
  // cover all but roughly the last ~15 chars of the expected name, so an
  // incidental short shared prefix between unrelated tables can't win.
  for (const expected of unresolved) {
    const minLen = Math.max(20, expected.length - 15);
    let best = null;
    let bestLen = minLen - 1;
    for (const candidate of available) {
      const len = longestCommonPrefixLength(expected, candidate);
      if (len > bestLen) {
        bestLen = len;
        best = candidate;
      }
    }
    result.set(expected, best);
    if (best) available.delete(best);
  }

  for (const [expected, actual] of result) {
    baseTableCache.set(expected, actual);
  }

  return result;
}

async function resolveBaseTableName(expectedName) {
  if (baseTableCache.has(expectedName)) return baseTableCache.get(expectedName);
  const map = await resolveBaseTableNames([expectedName]);
  return map.get(expectedName) || null;
}

async function getColumns(tableName) {
  if (!tableName) return new Set();
  if (columnsCache.has(tableName)) return columnsCache.get(tableName);
  const rows = db.prepare(`PRAGMA table_info("${tableName}")`).all();
  const set = new Set(rows.map((r) => r.name));
  columnsCache.set(tableName, set);
  return set;
}

// Finds the `_cmps` join table for a base table via its real FK: every
// `_cmps` table has exactly one `entity_id` column FK'd to its owner.
// Returns null when the entity/component genuinely has no child components.
async function resolveCmpsTable(baseTable) {
  if (!baseTable) return null;
  if (cmpsTableCache.has(baseTable)) return cmpsTableCache.get(baseTable);

  const index = getForeignKeyIndex();
  let result = null;
  for (const [table, fks] of index) {
    if (fks.some((fk) => fk.refTable === baseTable && fk.column === 'entity_id' && fk.refColumn === 'id')) {
      result = table;
      break;
    }
  }

  cmpsTableCache.set(baseTable, result);
  return result;
}

// Finds the join table + FK column names for a relation attribute purely
// from real FK metadata, so no singularization/naming guesses are needed.
async function getRelationLinkInfo(sourceTable, targetTable, attribute) {
  const cacheKey = `${sourceTable}|${targetTable}|${attribute}`;
  if (relationLinkCache.has(cacheKey)) return relationLinkCache.get(cacheKey);

  const index = getForeignKeyIndex();
  const expectedLnk = `${sourceTable}_${attribute}_lnk`;

  let lnkTable = index.has(expectedLnk) ? expectedLnk : null;

  if (!lnkTable) {
    for (const [table, fks] of index) {
      const refs = new Set(fks.map((fk) => fk.refTable));
      if (refs.has(sourceTable) && refs.has(targetTable)) {
        lnkTable = table;
        break;
      }
    }
  }

  if (!lnkTable) {
    relationLinkCache.set(cacheKey, null);
    return null;
  }

  const fks = index.get(lnkTable) || [];
  const sourceFk = fks.find((fk) => fk.refTable === sourceTable);
  const targetFk = fks.find((fk) => fk.refTable === targetTable);
  if (!sourceFk || !targetFk) {
    relationLinkCache.set(cacheKey, null);
    return null;
  }

  const columns = await getColumns(lnkTable);
  const ordColumn = [...columns].find(
    (c) => c.endsWith('_ord') && c !== sourceFk.column && c !== targetFk.column
  );

  const info = {
    table: lnkTable,
    sourceColumn: sourceFk.column,
    targetColumn: targetFk.column,
    orderColumn: ordColumn || null,
  };
  relationLinkCache.set(cacheKey, info);
  return info;
}

module.exports = {
  resolveBaseTableName,
  resolveBaseTableNames,
  resolveCmpsTable,
  getColumns,
  getRelationLinkInfo,
};
