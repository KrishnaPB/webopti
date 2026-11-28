// WebOpti — data access layer.
// Default driver: node:sqlite (zero setup). Production: MySQL 8 via mysql2.
//   DB_CONNECTION=mysql DB_HOST=127.0.0.1 DB_USER=webopti DB_PASS=… DB_NAME=webopti
// All queries use '?' placeholders (supported by both drivers).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(__dirname);
const DB_CONNECTION = process.env.DB_CONNECTION || 'sqlite';

let _sqlite = null, _mysql = null;

async function sqlite() {
  if (_sqlite) return _sqlite;
  const { DatabaseSync } = await import('node:sqlite');
  const file = process.env.DB_SQLITE_PATH || join(ROOT, 'database', 'webopti.sqlite');
  _sqlite = new DatabaseSync(file);
  return _sqlite;
}
async function mysqlPool() {
  if (_mysql) return _mysql;
  const mysql = (await import('mysql2/promise')).default;
  _mysql = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'webopti', password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'webopti', waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL || 10), namedPlaceholders: false,
  });
  return _mysql;
}

export const dialect = DB_CONNECTION; // 'sqlite' | 'mysql'

export async function initSchema() {
  if (dialect === 'mysql') return; // apply database/schema.mysql8.sql manually (see docs/DEPLOY_MYSQL.md)
  const db = await sqlite();
  db.exec(readFileSync(join(ROOT, 'database', 'schema.sqlite.sql'), 'utf8'));
}

/** Run a query, return array of row objects. */
export async function query(sql, params = []) {
  if (dialect === 'sqlite') {
    const db = await sqlite();
    const stmt = db.prepare(sql);
    return stmt.all(...params);
  }
  const pool = await mysqlPool();
  const [rows] = await pool.query(sql, params);
  return rows;
}

/** Run a write query, return { lastInsertRowid, changes }. */
export async function run(sql, params = []) {
  if (dialect === 'sqlite') {
    const db = await sqlite();
    const stmt = db.prepare(sql);
    const info = stmt.run(...params);
    return { lastInsertRowid: Number(info.lastInsertRowid), changes: info.changes };
  }
  const pool = await mysqlPool();
  const [result] = await pool.query(sql, params);
  return { lastInsertRowid: Number(result.insertId), changes: result.affectedRows };
}

// Dialect-aware upsert helpers -------------------------------------------
export function insertIgnoreSql(sql) {
  return dialect === 'sqlite' ? sql.replace(/^INSERT/i, 'INSERT OR IGNORE') : sql.replace(/^INSERT/i, 'INSERT IGNORE');
}
export async function tx(fn) {
  if (dialect === 'sqlite') {
    const db = await sqlite();
    db.exec('BEGIN');
    try { const v = await fn(); db.exec('COMMIT'); return v; }
    catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  }
  const pool = await mysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // expose conn via global handle for this tx (kept simple on purpose)
    const prev = _mysql; _mysql = { query: (s, p) => conn.query(s, p).then(([r]) => [r]) };
    try { const v = await fn(); await conn.commit(); return v; }
    catch (e) { await conn.rollback(); throw e; }
    finally { _mysql = prev; conn.release(); }
  } finally { /* already released */ }
}

export function nowIso() { return new Date().toISOString(); }
