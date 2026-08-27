const { camelToSnake } = require('./caseUtils');

const SCALAR_TYPES = new Set([
  'string',
  'text',
  'richtext',
  'integer',
  'biginteger',
  'float',
  'decimal',
  'boolean',
  'date',
  'time',
  'datetime',
  'timestamp',
  'email',
  'enumeration',
  'uid',
]);

function getFilterableFields(contentType) {
  const fields = new Set(['id', 'createdAt', 'updatedAt', 'publishedAt']);
  for (const [name, def] of Object.entries(contentType.attributes)) {
    if (SCALAR_TYPES.has(def.type)) fields.add(name);
  }
  return fields;
}

function parsePagination(q) {
  const raw = q.pagination && typeof q.pagination === 'object' ? q.pagination : {};
  let page = parseInt(raw.page, 10);
  let pageSize = parseInt(raw.pageSize, 10);
  if (!Number.isFinite(page) || page < 1) page = 1;
  if (!Number.isFinite(pageSize) || pageSize < 1) pageSize = 25;
  pageSize = Math.min(pageSize, 100);
  return { page, pageSize };
}

function parseSort(q, allowedFields) {
  const raw = Array.isArray(q.sort) ? q.sort[0] : q.sort;
  if (!raw) return null;
  const [fieldRaw, dirRaw] = String(raw).split(':');
  if (!allowedFields.has(fieldRaw)) return null;
  const dir = /^desc$/i.test(dirRaw || '') ? 'DESC' : 'ASC';
  return { column: camelToSnake(fieldRaw), dir };
}

function buildFilterClause(filters, allowedFields) {
  const clauses = [];
  const params = [];
  if (!filters || typeof filters !== 'object') return { clause: '', params };

  for (const [field, ops] of Object.entries(filters)) {
    if (!allowedFields.has(field)) continue;
    const column = camelToSnake(field);

    if (ops === null || typeof ops !== 'object') {
      clauses.push(`\`${column}\` = ?`);
      params.push(ops);
      continue;
    }

    for (const [op, val] of Object.entries(ops)) {
      switch (op) {
        case '$eq':
          clauses.push(`\`${column}\` = ?`);
          params.push(val);
          break;
        case '$ne':
          clauses.push(`\`${column}\` != ?`);
          params.push(val);
          break;
        case '$contains':
        case '$containsi':
          clauses.push(`\`${column}\` LIKE ?`);
          params.push(`%${val}%`);
          break;
        case '$in':
          if (Array.isArray(val) && val.length) {
            clauses.push(`\`${column}\` IN (${val.map(() => '?').join(',')})`);
            params.push(...val);
          }
          break;
        case '$notIn':
          if (Array.isArray(val) && val.length) {
            clauses.push(`\`${column}\` NOT IN (${val.map(() => '?').join(',')})`);
            params.push(...val);
          }
          break;
        case '$null':
          clauses.push(String(val) === 'false' ? `\`${column}\` IS NOT NULL` : `\`${column}\` IS NULL`);
          break;
        case '$notNull':
          clauses.push(String(val) === 'false' ? `\`${column}\` IS NULL` : `\`${column}\` IS NOT NULL`);
          break;
        default:
          break; // unsupported operator: ignore rather than error
      }
    }
  }

  return { clause: clauses.length ? clauses.join(' AND ') : '', params };
}

module.exports = { getFilterableFields, parsePagination, parseSort, buildFilterClause };
