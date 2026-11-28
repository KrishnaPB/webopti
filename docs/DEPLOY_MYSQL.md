# Deploying WebOpti against MySQL 8

The committed runtime speaks to MySQL 8 through `mysql2` behind the same
`query()`/`run()` helpers used for SQLite — no code changes are required.
(The Laravel 13 + MySQL 8 production variant from the spec is a separate,
not-yet-written port; see the honesty notice in README.md.)

## 1. Create the database and user

```sql
CREATE DATABASE webopti CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'webopti'@'%' IDENTIFIED BY 'change-me-strong-password';
GRANT ALL PRIVILEGES ON webopti.* TO 'webopti'@'%';
FLUSH PRIVILEGES;
```

## 2. Apply the schema

```bash
mysql -h 127.0.0.1 -u webopti -p webopti < database/schema.mysql8.sql
```

The DDL creates every table the app needs (`websites`, `scans`, `pages`,
`page_contents`, `page_resources`, `links`, `rules`, `issues`, `recommendations`,
`scan_summaries`, plus indexes) using InnoDB + utf8mb4. It is the authoritative
production schema; `schema.sqlite.sql` is a syntax-adjusted mirror for local use.

## 3. Point the app at MySQL

```bash
export DB_CONNECTION=mysql
export DB_HOST=127.0.0.1
export DB_PORT=3306
export DB_USER=webopti
export DB_PASS='change-me-strong-password'
export DB_NAME=webopti
npm install
SEED_DEMO=false npm start
```

`initSchema()` is a no-op under MySQL (DDL is applied by step 2, by design — the
app never mutates production schema at boot). The 211-rule catalog sync is
written with `INSERT IGNORE` and is safe to run on every boot.

## 4. Verify

```bash
curl -s localhost:8080/api/v1/health
# {"ok":true,"dialect":"mysql", ...}

curl -s localhost:8080/api/v1/rules | jq '{total, implemented}'
# { "total": 211, "implemented": 140 }
```

## Notes

- **MariaDB 10.6+** works as a drop-in for this schema *except* features used
  only by MySQL 8 (none are required at runtime); per the spec, MySQL 8.0/8.4 LTS
  is the supported target. `utf8mb4_0900_ai_ci` collation is MySQL-specific —
  under MariaDB substitute `utf8mb4_unicode_ci` when applying the DDL.
- **Connection pool**: tuned via `DB_POOL` (default 10).
- **Security**: put the app behind TLS (HSTS is emitted by the app itself);
  never expose `WEBOPTI_ALLOW_PRIVATE=1` on a public instance; it exists so the
  bundled demo (loopback) can be scanned.
- **Backups**: `mysqldump --single-transaction webopti` is sufficient — no
  on-disk state outside the database except `database/*.sqlite*` (unused here).
