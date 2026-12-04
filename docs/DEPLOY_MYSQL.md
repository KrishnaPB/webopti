# Deploying WebOpti against MySQL 8

This guide covers the **Node reference edition's `mysql2` adapter**. For the Laravel application, use [the Laravel setup](../laravel/README.md) and `php artisan migrate --seed` instead. Laravel CI runs MySQL 8.4; the Node integration test uses SQLite.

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
`scan_summaries`, `page_audits`, plus indexes) using InnoDB + utf8mb4. It is the authoritative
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
an idempotent upsert and is safe to run on every boot.

## 4. Verify

```bash
curl -s localhost:8080/api/v1/health
# {"ok":true,"dialect":"mysql", ...}

curl -s localhost:8080/api/v1/rules | jq '{total, implemented}'
# { "total": 211, "implemented": 211 }
```

## Notes

- **Supported database:** MySQL 8 with `utf8mb4_0900_ai_ci`. MariaDB is not a tested drop-in.
- **Connection pool**: tuned via `DB_POOL` (default 10).
- **Security**: put the app behind TLS (HSTS is emitted by the app itself);
  never expose `WEBOPTI_ALLOW_PRIVATE=1` on a public instance; it exists so the
  bundled demo (loopback) can be scanned.
- **Backups**: `mysqldump --single-transaction webopti` is sufficient — no
  on-disk state outside the database except `database/*.sqlite*` (unused here).
