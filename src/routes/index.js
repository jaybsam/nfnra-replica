const express = require('express');
const { query } = require('../db');
const registry = require('../lib/registry');
const { buildEntity } = require('../lib/populate');
const { getFilterableFields, parsePagination, parseSort, buildFilterClause } = require('../lib/queryParams');
const { notFound, serverError } = require('../lib/respond');

const DEFAULT_LOCALE = process.env.DEFAULT_LOCALE || 'en';

function buildBaseWhere(contentType, req) {
  const clauses = ['published_at IS NOT NULL'];
  const params = [];

  if (contentType.localized) {
    const locale = (req.query.locale && String(req.query.locale)) || DEFAULT_LOCALE;
    clauses.push('locale = ?');
    params.push(locale);
  }

  return { clauses, params };
}

function singleTypeHandler(contentType) {
  return async (req, res) => {
    try {
      const { clauses, params } = buildBaseWhere(contentType, req);
      const rows = await query(
        `SELECT id FROM \`${contentType.table}\` WHERE ${clauses.join(' AND ')} ORDER BY id ASC LIMIT 1`,
        params
      );
      if (!rows.length) return notFound(res);

      const entity = await buildEntity(contentType, rows[0].id);
      res.json({ data: entity, meta: {} });
    } catch (err) {
      serverError(res, err);
    }
  };
}

function collectionListHandler(contentType) {
  const allowedFields = getFilterableFields(contentType);

  return async (req, res) => {
    try {
      const { clauses, params } = buildBaseWhere(contentType, req);

      const { clause: filterClause, params: filterParams } = buildFilterClause(req.query.filters, allowedFields);
      if (filterClause) {
        clauses.push(filterClause);
        params.push(...filterParams);
      }

      const sort = parseSort(req.query, allowedFields) || { column: 'id', dir: 'ASC' };
      const { page, pageSize } = parsePagination(req.query);
      const whereSql = clauses.join(' AND ');

      const [{ total }] = await query(
        `SELECT COUNT(*) AS total FROM \`${contentType.table}\` WHERE ${whereSql}`,
        params
      );

      const rows = await query(
        `SELECT id FROM \`${contentType.table}\` WHERE ${whereSql} ORDER BY \`${sort.column}\` ${sort.dir} LIMIT ? OFFSET ?`,
        [...params, pageSize, (page - 1) * pageSize]
      );

      const entities = await Promise.all(rows.map((r) => buildEntity(contentType, r.id)));

      res.json({
        data: entities,
        meta: {
          pagination: {
            page,
            pageSize,
            pageCount: Math.max(1, Math.ceil(total / pageSize)),
            total,
          },
        },
      });
    } catch (err) {
      serverError(res, err);
    }
  };
}

function collectionFindOneHandler(contentType) {
  return async (req, res) => {
    try {
      const param = req.params.id;
      const { clauses, params } = buildBaseWhere(contentType, req);

      let idClauses = ['document_id = ?'];
      let idParams = [param];
      if (/^\d+$/.test(param)) {
        idClauses.push('id = ?');
        idParams.push(Number(param));
      }

      const rows = await query(
        `SELECT id FROM \`${contentType.table}\` WHERE (${idClauses.join(' OR ')}) AND ${clauses.join(' AND ')} LIMIT 1`,
        [...idParams, ...params]
      );
      if (!rows.length) return notFound(res);

      const entity = await buildEntity(contentType, rows[0].id);
      res.json({ data: entity, meta: {} });
    } catch (err) {
      serverError(res, err);
    }
  };
}

async function buildRouter() {
  await registry.init();
  const router = express.Router();

  for (const contentType of registry.listContentTypes()) {
    const path = `/${contentType.kind === 'singleType' ? contentType.singularName : contentType.pluralName}`;

    if (contentType.kind === 'singleType') {
      router.get(path, singleTypeHandler(contentType));
    } else {
      router.get(path, collectionListHandler(contentType));
      router.get(`${path}/:id`, collectionFindOneHandler(contentType));
    }
  }

  return router;
}

module.exports = { buildRouter };
