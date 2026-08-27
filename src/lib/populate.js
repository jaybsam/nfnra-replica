const { query } = require('../db');
const registry = require('./registry');
const { getRelationLinkInfo } = require('./dbIntrospection');
const { camelToSnake } = require('./caseUtils');
const { toIsoTimestamp } = require('./dateUtils');
const { transformFile } = require('./mediaTransform');

const SCALAR_TYPES = new Set([
  'string',
  'text',
  'richtext',
  'blocks',
  'json',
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
  'password',
  'enumeration',
  'uid',
]);

const NUMERIC_TYPES = new Set(['integer', 'biginteger', 'float', 'decimal']);
const JSON_TYPES = new Set(['json', 'blocks']);

async function fetchOne(sql, params) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

function castScalar(row, attrName, attrDef) {
  const column = camelToSnake(attrName);
  let value = row[column] !== undefined ? row[column] : row[attrName];
  if (value === undefined) value = null;
  if (value !== null && attrDef.type === 'boolean') value = !!value;
  if (value !== null && NUMERIC_TYPES.has(attrDef.type)) value = Number(value);
  if (value !== null && JSON_TYPES.has(attrDef.type) && typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      // leave as raw text if it somehow isn't valid JSON
    }
  }
  return value;
}

async function getCmpsRows(cmpsTable, entityId, field) {
  if (!cmpsTable) return [];
  return query(
    `SELECT cmp_id AS cmpId, component_type AS componentType FROM \`${cmpsTable}\` WHERE entity_id = ? AND field = ? ORDER BY \`order\` ASC, id ASC`,
    [entityId, field]
  );
}

async function getMediaFiles(relatedType, relatedId, field) {
  return query(
    `SELECT f.*
       FROM files_related_mph m
       JOIN files f ON f.id = m.file_id
      WHERE m.related_id = ? AND m.related_type = ? AND m.field = ?
      ORDER BY m.\`order\` ASC, m.id ASC`,
    [relatedId, relatedType, field]
  );
}

async function buildComponentValue(componentType, cmpId, depth) {
  const component = registry.getComponent(componentType);
  if (!component) return null;
  const row = await fetchOne(`SELECT * FROM \`${component.table}\` WHERE id = ? LIMIT 1`, [cmpId]);
  if (!row) return null;
  const attrs = await resolveAttributes(row, component, depth + 1);
  return { id: row.id, ...attrs };
}

async function resolveRelation(sourceTable, sourceId, attrName, attrDef, depth) {
  const isMany = /Many$/.test(attrDef.relation);
  const targetCt = registry.getContentTypeByUid(attrDef.target);
  if (!targetCt) return isMany ? [] : null;

  const linkInfo = await getRelationLinkInfo(sourceTable, targetCt.table, attrName);
  if (!linkInfo) return isMany ? [] : null;

  const orderClause = linkInfo.orderColumn ? `ORDER BY \`${linkInfo.orderColumn}\` ASC` : '';
  const rows = await query(
    `SELECT \`${linkInfo.targetColumn}\` AS targetId FROM \`${linkInfo.table}\` WHERE \`${linkInfo.sourceColumn}\` = ? ${orderClause}`,
    [sourceId]
  );

  const entities = (
    await Promise.all(rows.map((r) => buildEntity(targetCt, r.targetId, depth + 1)))
  ).filter(Boolean);

  return isMany ? entities : entities[0] || null;
}

async function resolveAttributes(row, schemaEntry, depth) {
  const out = {};
  if (depth > 12) return out; // guard against unexpected cycles

  for (const [attrName, attrDef] of Object.entries(schemaEntry.attributes)) {
    if (attrDef.type === 'component') {
      const cmpRows = await getCmpsRows(schemaEntry.cmpsTable, row.id, attrName);
      if (attrDef.repeatable) {
        out[attrName] = await Promise.all(
          cmpRows.map((r) => buildComponentValue(r.componentType, r.cmpId, depth))
        );
      } else {
        out[attrName] = cmpRows.length
          ? await buildComponentValue(cmpRows[0].componentType, cmpRows[0].cmpId, depth)
          : null;
      }
    } else if (attrDef.type === 'dynamiczone') {
      const cmpRows = await getCmpsRows(schemaEntry.cmpsTable, row.id, attrName);
      out[attrName] = await Promise.all(
        cmpRows.map(async (r) => {
          const value = await buildComponentValue(r.componentType, r.cmpId, depth);
          return value ? { __component: r.componentType, ...value } : null;
        })
      );
      out[attrName] = out[attrName].filter(Boolean);
    } else if (attrDef.type === 'media') {
      const files = await getMediaFiles(schemaEntry.uid, row.id, attrName);
      out[attrName] = attrDef.multiple ? files.map(transformFile) : transformFile(files[0]);
    } else if (attrDef.type === 'relation') {
      out[attrName] = await resolveRelation(schemaEntry.table, row.id, attrName, attrDef, depth);
    } else if (SCALAR_TYPES.has(attrDef.type)) {
      out[attrName] = castScalar(row, attrName, attrDef);
    }
  }

  return out;
}

// Builds a fully populated, Strapi-v5-shaped entity object for a content
// type row (id, documentId, ...attributes, createdAt, updatedAt, publishedAt[, locale]).
async function buildEntity(contentType, id, depth = 0) {
  const row = await fetchOne(
    `SELECT * FROM \`${contentType.table}\` WHERE id = ? AND published_at IS NOT NULL LIMIT 1`,
    [id]
  );
  if (!row) return null;
  return rowToEntity(contentType, row, depth);
}

async function rowToEntity(contentType, row, depth = 0) {
  const attrs = await resolveAttributes(row, contentType, depth);
  return {
    id: row.id,
    documentId: row.document_id,
    ...attrs,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    publishedAt: toIsoTimestamp(row.published_at),
    ...(contentType.localized ? { locale: row.locale } : {}),
  };
}

module.exports = { buildEntity, rowToEntity, fetchOne };
