# dev_nfnra_replica

A plain Express/Node replica of the **public, unauthenticated, GET-only**
REST API surface of the original Strapi 5 project (`dev_nfnra`). No Strapi
runtime, no admin panel, no admin users, no auth — just the same data and
the same read endpoints the public role could already reach.

The original project's database is MySQL/MariaDB (`strapi_db_backup.sql`,
a mysqldump file). This server runs against **SQLite** instead: a one-time
conversion script (`scripts/convert-dump-to-sqlite.js`) turns that dump
into a local `.sqlite` file, and the server reads from that file using
Node's built-in `node:sqlite` module — no MySQL server, no native module
compilation, nothing else to install or run.

## How it works

Rather than hand-porting each content type, this server is schema-driven,
the same way Strapi itself is:

- `src/schemas/content-types/*.json` and `src/schemas/components/**/*.json`
  are the **actual `schema.json` files copied from the source Strapi
  project** (`src/api/*/content-types/*/schema.json` and
  `src/components/**/*.json`).
- At startup the server loads those schemas and resolves each one's
  declared `collectionName` against the real SQLite table list (carried
  over as-is from the MySQL dump by the conversion script). Strapi's join
  tables (`<table>_cmps` for components/dynamic zones, `<x>_<y>_lnk` for
  relations, `files_related_mph` for media) are located from actual
  foreign-key metadata (`PRAGMA foreign_key_list`), not by guessing table
  names — this is what makes it robust against the couple of component
  tables whose names MySQL truncated+hashed for exceeding the 64-char
  identifier limit (that truncation is baked into the table names and
  survives the conversion unchanged; only the FK-based lookup resolves it).
- A single generic resolver (`src/lib/populate.js`) then walks that schema
  graph for every request, recursively resolving components, repeatable
  components, dynamic zones, media, and relations — always fully populated
  (there's no `?populate=` query language to implement; you always get the
  full nested shape).

## Which endpoints exist

Only content types the original Strapi **Public** role actually had
`find`/`findOne` permissions for are exposed (checked against the
`up_permissions` table in the DB dump). Notably, `lead-form-submission` is
**excluded on purpose**: in the source project the public role only had
`create` on it (it's a lead-capture form target, and its rows contain
submitted emails), never `find`/`findOne`, so there is no public GET
endpoint for it here either.

```
GET /api/about-us-page
GET /api/board-members            GET /api/board-members/:documentId
GET /api/board-members-section
GET /api/footer-section
GET /api/gallery-page
GET /api/global                   (?locale=, defaults to DEFAULT_LOCALE)
GET /api/home-page
GET /api/newsletter-cards         GET /api/newsletter-cards/:documentId
GET /api/newsletter-page
GET /api/our-mission-page
GET /api/pages                    GET /api/pages/:documentId  (?locale=)
GET /api/photo-galleries          GET /api/photo-galleries/:documentId
GET /api/photo-gallery-categories GET /api/photo-gallery-categories/:documentId
GET /api/primary-navigation
GET /api/program-history-page
GET /api/scholarships-page
GET /api/sponsorships-page
GET /api/testimonials             GET /api/testimonials/:documentId
GET /api/testimonial-page
GET /api/tribal-partner
```

Single types (`GET /api/<singular-name>`) return the one published row.
Collection types support:

- `?pagination[page]=1&pagination[pageSize]=25` (default 25, max 100)
- `?sort=fieldName:asc` / `?sort=fieldName:desc` (any top-level scalar field)
- `?filters[field][$eq]=...` — also `$ne`, `$contains`, `$containsi`,
  `$in`, `$notIn`, `$null`, `$notNull`, on top-level scalar fields only
  (filtering/sorting on relations, components, or media fields is not
  supported).
- `/:documentId` on a single item looks up by Strapi's `documentId` first
  (matching real Strapi v5 REST semantics), falling back to the numeric
  `id` if the path segment is purely numeric.

Every response uses Strapi v5's flat response shape: `{ data, meta }` for
success, `{ data: null, error: { status, name, message, details } }` for a
404. Only **published** rows are ever returned (drafts are never exposed,
matching the public API with no auth).

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Convert the MySQL dump into a local SQLite file (one-time, or re-run
   whenever `strapi_db_backup.sql` changes). This writes
   `data/data.sqlite` by default:

   ```sh
   npm run db:convert -- "C:\path\to\strapi_db_backup.sql"
   ```

3. (Optional) Copy `.env.example` to `.env` if you want to change the port,
   host, default locale, or point `DATABASE_FILENAME` at a different
   `.sqlite` file:

   ```sh
   cp .env.example .env
   ```

4. Run it:

   ```sh
   npm start
   ```

   The server listens on `PORT` (default `1337`), matching Strapi's default.

### How the conversion works

`scripts/convert-dump-to-sqlite.js` parses the mysqldump file directly (no
MySQL server needed anywhere in this process) with a small hand-written
tokenizer (`scripts/sqlDumpParser.js`) that splits it into statements and
re-creates every `CREATE TABLE` / `INSERT INTO` in SQLite:

- Column types are mapped to SQLite's type affinities (MySQL `int` →
  `INTEGER`, `varchar`/`text`/`longtext`/`datetime`/`json` → `TEXT`,
  `decimal` → `NUMERIC`, `double`/`float` → `REAL`).
- `FOREIGN KEY` constraints are preserved verbatim — the app's schema
  resolution at startup depends on querying these via
  `PRAGMA foreign_key_list`.
- Secondary/unique indexes from the dump are dropped (irrelevant for a
  read-only mirror of this size).
- Row data is inserted via parameterized statements, not string-built SQL,
  so there's no re-escaping risk.
- MySQL `JSON` columns (rich text `blocks`, `formats`, etc.) are stored as
  plain `TEXT` in SQLite (containing the same JSON text) and are
  `JSON.parse`d back into objects by the app at query time, since SQLite
  has no native JSON column type.

## Known limitations

- Filtering/sorting is scalar-fields-only (see above); Strapi's full
  `filters` operator/relation DSL isn't reimplemented.
- No `?populate=` support — every response is always fully (deeply)
  populated instead, which covers everything this GET-only, public,
  no-`populate`-param use case needs.
- `en`/`fr` locales exist in the source DB (`global`, `page` are the only
  localized content types); everything else is locale-agnostic.
- Node's built-in `node:sqlite` module is still marked experimental
  (requires Node ≥ 22.5). You'll see an `ExperimentalWarning` on startup —
  it's harmless and doesn't affect behavior.
- `global` and `page` currently have zero rows in the source dump (they
  were never populated in the CMS), so `GET /api/global` correctly 404s
  and `GET /api/pages` correctly returns an empty list until content is
  added — this isn't a bug in the replica.
