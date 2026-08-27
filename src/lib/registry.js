const { contentTypes, components } = require('./schemaLoader');
const { resolveBaseTableNames, resolveCmpsTable } = require('./dbIntrospection');

let initialized = false;
const contentTypeByUid = new Map();

async function init() {
  if (initialized) return;

  const expectedBaseNames = [
    ...[...contentTypes.values()].map((ct) => ct.collectionName),
    ...[...components.values()].map((cmp) => cmp.collectionName),
  ];
  const resolvedBase = await resolveBaseTableNames(expectedBaseNames);

  for (const ct of contentTypes.values()) {
    ct.table = resolvedBase.get(ct.collectionName);
    if (!ct.table) {
      throw new Error(
        `Could not resolve DB table for content type "${ct.apiId}" (expected "${ct.collectionName}")`
      );
    }
    contentTypeByUid.set(ct.uid, ct);
  }

  for (const cmp of components.values()) {
    cmp.table = resolvedBase.get(cmp.collectionName);
    if (!cmp.table) {
      throw new Error(
        `Could not resolve DB table for component "${cmp.uid}" (expected "${cmp.collectionName}")`
      );
    }
  }

  // _cmps join tables are resolved from real FK metadata now that every
  // base table name is known, so truncated/hashed names cause no ambiguity.
  await Promise.all([
    ...[...contentTypes.values()].map(async (ct) => {
      ct.cmpsTable = await resolveCmpsTable(ct.table);
    }),
    ...[...components.values()].map(async (cmp) => {
      cmp.cmpsTable = await resolveCmpsTable(cmp.table);
    }),
  ]);

  initialized = true;
}

function getContentType(apiId) {
  return contentTypes.get(apiId);
}

function getContentTypeByUid(uid) {
  return contentTypeByUid.get(uid);
}

function getComponent(uid) {
  return components.get(uid);
}

function listContentTypes() {
  return [...contentTypes.values()];
}

module.exports = {
  init,
  getContentType,
  getContentTypeByUid,
  getComponent,
  listContentTypes,
};
