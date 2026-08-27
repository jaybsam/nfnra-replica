const { toIsoTimestamp } = require('./dateUtils');

function parseJson(value) {
  if (value === null || value === undefined || typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function transformFile(row) {
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    name: row.name,
    alternativeText: row.alternative_text,
    caption: row.caption,
    width: row.width,
    height: row.height,
    formats: parseJson(row.formats),
    hash: row.hash,
    ext: row.ext,
    mime: row.mime,
    size: row.size === null ? null : Number(row.size),
    url: row.url,
    previewUrl: row.preview_url,
    provider: row.provider,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

module.exports = { transformFile };
