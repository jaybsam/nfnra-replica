const fs = require('fs');
const path = require('path');

const CONTENT_TYPES_DIR = path.join(__dirname, '..', 'schemas', 'content-types');
const COMPONENTS_DIR = path.join(__dirname, '..', 'schemas', 'components');

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadContentTypes() {
  const contentTypes = new Map();

  for (const file of fs.readdirSync(CONTENT_TYPES_DIR)) {
    if (!file.endsWith('.json')) continue;
    const apiId = file.replace(/\.json$/, '');
    const schema = loadJson(path.join(CONTENT_TYPES_DIR, file));
    const uid = `api::${schema.info.singularName}.${schema.info.singularName}`;

    contentTypes.set(apiId, {
      apiId,
      uid,
      kind: schema.kind,
      collectionName: schema.collectionName,
      singularName: schema.info.singularName,
      pluralName: schema.info.pluralName,
      draftAndPublish: schema.options?.draftAndPublish !== false,
      localized: schema.pluginOptions?.i18n?.localized === true,
      attributes: schema.attributes,
    });
  }

  return contentTypes;
}

function walkComponentFiles(dir, categoryPrefix, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkComponentFiles(fullPath, entry.name, out);
    } else if (entry.name.endsWith('.json')) {
      const name = entry.name.replace(/\.json$/, '');
      out.push({ category: categoryPrefix, name, fullPath });
    }
  }
}

function loadComponents() {
  const components = new Map();
  const files = [];
  walkComponentFiles(COMPONENTS_DIR, null, files);

  for (const { category, name, fullPath } of files) {
    const schema = loadJson(fullPath);
    const uid = `${category}.${name}`;
    components.set(uid, {
      uid,
      collectionName: schema.collectionName,
      attributes: schema.attributes,
    });
  }

  return components;
}

const contentTypes = loadContentTypes();
const components = loadComponents();

module.exports = { contentTypes, components };
