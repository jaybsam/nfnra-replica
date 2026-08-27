// A small, purpose-built tokenizer for mysqldump (.sql) files. It does not
// attempt to understand full MySQL SQL grammar - it only needs to reliably
// split the file into statements, and split CREATE TABLE / INSERT INTO
// statements into their component pieces, while correctly skipping over the
// contents of quoted strings, backtick identifiers, and comments so that
// stray `;`, `,`, `(` or `)` characters inside string data never confuse it.

// Splits raw SQL text into an array of statement strings (semicolons
// stripped), respecting single-quoted strings (with backslash escaping),
// backtick-quoted identifiers, `/* ... */` block comments and `-- ` line
// comments.
function splitStatements(sql) {
  const statements = [];
  let buf = '';
  let state = 'normal';
  const n = sql.length;
  let i = 0;

  while (i < n) {
    const c = sql[i];

    if (state === 'normal') {
      if (c === "'") {
        state = 'squote';
        buf += c;
        i++;
        continue;
      }
      if (c === '`') {
        state = 'btick';
        buf += c;
        i++;
        continue;
      }
      if (c === '/' && sql[i + 1] === '*') {
        state = 'block_comment';
        buf += c;
        i++;
        continue;
      }
      if (c === '-' && sql[i + 1] === '-') {
        state = 'line_comment';
        buf += c;
        i++;
        continue;
      }
      if (c === ';') {
        statements.push(buf);
        buf = '';
        i++;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (state === 'squote') {
      if (c === '\\' && i + 1 < n) {
        buf += c + sql[i + 1];
        i += 2;
        continue;
      }
      if (c === "'") {
        if (sql[i + 1] === "'") {
          buf += "''";
          i += 2;
          continue;
        }
        buf += c;
        state = 'normal';
        i++;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (state === 'btick') {
      buf += c;
      if (c === '`') state = 'normal';
      i++;
      continue;
    }

    if (state === 'block_comment') {
      if (c === '*' && sql[i + 1] === '/') {
        buf += '*/';
        i += 2;
        state = 'normal';
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (state === 'line_comment') {
      buf += c;
      if (c === '\n') state = 'normal';
      i++;
      continue;
    }
  }

  if (buf.trim()) statements.push(buf);
  return statements;
}

// Splits a comma-separated list at the top level only (ignoring commas
// inside single-quoted strings). Does not need to track parens because it
// is only ever used *inside* an already-unwrapped single tuple, where no
// field itself contains a literal, unescaped '(' or ')' outside of a quoted
// string.
function splitTopLevelByComma(str) {
  const parts = [];
  let buf = '';
  let inQuote = false;
  const n = str.length;
  let i = 0;

  while (i < n) {
    const c = str[i];
    if (inQuote) {
      if (c === '\\' && i + 1 < n) {
        buf += c + str[i + 1];
        i += 2;
        continue;
      }
      if (c === "'") {
        if (str[i + 1] === "'") {
          buf += "''";
          i += 2;
          continue;
        }
        buf += c;
        inQuote = false;
        i++;
        continue;
      }
      buf += c;
      i++;
      continue;
    }
    if (c === "'") {
      inQuote = true;
      buf += c;
      i++;
      continue;
    }
    if (c === ',') {
      parts.push(buf);
      buf = '';
      i++;
      continue;
    }
    buf += c;
    i++;
  }
  if (buf.length) parts.push(buf);
  return parts;
}

// Extracts each top-level `(...)` tuple from a VALUES clause, respecting
// quoted strings so a `)` inside string data never closes a tuple early.
function extractTuples(valuesClause) {
  const tuples = [];
  let depth = 0;
  let inQuote = false;
  let buf = '';
  const n = valuesClause.length;
  let i = 0;

  while (i < n) {
    const c = valuesClause[i];
    if (inQuote) {
      buf += c;
      if (c === '\\' && i + 1 < n) {
        buf += valuesClause[i + 1];
        i += 2;
        continue;
      }
      if (c === "'") {
        if (valuesClause[i + 1] === "'") {
          buf += "'";
          i += 2;
          continue;
        }
        inQuote = false;
      }
      i++;
      continue;
    }
    if (c === "'") {
      inQuote = true;
      if (depth > 0) buf += c;
      i++;
      continue;
    }
    if (c === '(') {
      depth++;
      if (depth > 1) buf += c;
      i++;
      continue;
    }
    if (c === ')') {
      depth--;
      if (depth === 0) {
        tuples.push(buf);
        buf = '';
      } else {
        buf += c;
      }
      i++;
      continue;
    }
    if (depth > 0) buf += c;
    i++;
  }

  return tuples;
}

// Decodes a raw SQL literal token (as produced by splitTopLevelByComma) into
// a JS value: NULL -> null, 'quoted string' -> unescaped string, otherwise a
// number (falling back to the raw trimmed text).
function decodeLiteral(raw) {
  const trimmed = raw.trim();
  if (trimmed === 'NULL') return null;
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const inner = trimmed.slice(1, -1);
    let out = '';
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1];
        const map = { n: '\n', r: '\r', t: '\t', '0': '\0', b: '\b', Z: '\x1a', "'": "'", '"': '"', '\\': '\\' };
        out += map[next] !== undefined ? map[next] : next;
        i++;
        continue;
      }
      if (c === "'" && inner[i + 1] === "'") {
        out += "'";
        i++;
        continue;
      }
      out += c;
    }
    return out;
  }
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (/^-?\d+\.\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

module.exports = { splitStatements, splitTopLevelByComma, extractTuples, decodeLiteral };
