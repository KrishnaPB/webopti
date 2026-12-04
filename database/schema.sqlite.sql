-- WebOpti — SQLite mirror of the MySQL 8 schema (zero-setup local/preview only).
-- Production: database/schema.mysql8.sql on MySQL 8.0+/8.4 LTS.
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS websites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, root_url TEXT NOT NULL, domain TEXT,
  url_hash TEXT NOT NULL UNIQUE,
  platform_hint TEXT, badge_token TEXT UNIQUE,
  crawl_config TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'full', trigger_type TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'queued',
  budget_pages INTEGER NOT NULL DEFAULT 5000, pages_committed INTEGER NOT NULL DEFAULT 0,
  pages_ok INTEGER NOT NULL DEFAULT 0, pages_failed INTEGER NOT NULL DEFAULT 0,
  score_performance INTEGER, score_technical INTEGER, score_onpage INTEGER, score_security INTEGER,
  score_accessibility INTEGER, score_best_practices INTEGER, score_content INTEGER, score_mobile INTEGER,
  score_composite INTEGER, grade TEXT,
  pages_count INTEGER, bytes_total INTEGER, requests_total INTEGER,
  summary_json TEXT, error TEXT, started_at TEXT, finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (score_composite BETWEEN 0 AND 100)
);
CREATE INDEX IF NOT EXISTS ix_scans_site_created ON scans(website_id, created_at);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  url TEXT NOT NULL, url_hash TEXT NOT NULL, path TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0, discovered_via TEXT NOT NULL DEFAULT 'seed', parent_url TEXT,
  http_status INTEGER, content_type TEXT, final_url TEXT, redirect_chain TEXT,
  response_ms INTEGER, dns_ms INTEGER, tcp_ms INTEGER, tls_ms INTEGER, ttfb_ms INTEGER,
  bytes INTEGER, title TEXT, meta_description TEXT, h1 TEXT, word_count INTEGER,
  canonical TEXT, meta_robots TEXT, lang TEXT, has_viewport INTEGER NOT NULL DEFAULT 0,
  compression TEXT NOT NULL DEFAULT 'unknown', cache_control TEXT,
  security_headers TEXT, set_cookie TEXT, content_sha256 TEXT,
  indexability TEXT NOT NULL DEFAULT 'indexable', score_composite INTEGER,
  fetched_at TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(scan_id, url_hash)
);
CREATE INDEX IF NOT EXISTS ix_page_scan_status ON pages(scan_id, http_status);
CREATE TABLE IF NOT EXISTS page_contents (
  page_id INTEGER PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  text_content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS page_resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  url TEXT NOT NULL, type TEXT NOT NULL, mime TEXT, bytes INTEGER,
  is_third_party INTEGER NOT NULL DEFAULT 0, is_render_blocking INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  from_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  to_url TEXT NOT NULL, to_url_hash TEXT NOT NULL, anchor_text TEXT, rel TEXT,
  is_nofollow INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_links_to ON links(scan_id, to_url_hash);
CREATE INDEX IF NOT EXISTS ix_links_from ON links(from_page_id);
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning', weight REAL NOT NULL DEFAULT 1.0,
  effort TEXT NOT NULL DEFAULT 'M', fix_type TEXT NOT NULL DEFAULT 'generic',
  implemented INTEGER NOT NULL DEFAULT 1, docs_url TEXT
);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL REFERENCES rules(id),
  fingerprint TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL,
  title TEXT NOT NULL, detail TEXT, status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_issues_scan_sev ON issues(scan_id, severity);
CREATE INDEX IF NOT EXISTS ix_issues_site ON issues(website_id, status, severity);
CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  fix_title TEXT NOT NULL, fix_type TEXT NOT NULL, effort TEXT NOT NULL DEFAULT 'M',
  impact TEXT NOT NULL DEFAULT 'medium', snippet TEXT, snippets_json TEXT,
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS scan_summaries (
  scan_id INTEGER PRIMARY KEY REFERENCES scans(id) ON DELETE CASCADE,
  website_id INTEGER NOT NULL,
  p10_score INTEGER, p50_score INTEGER, p90_score INTEGER, pct_pages_90plus INTEGER,
  issues_by_severity TEXT NOT NULL, category_scores TEXT NOT NULL, top_fixes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS page_audits (
  page_id INTEGER PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  measurements TEXT NOT NULL
);
