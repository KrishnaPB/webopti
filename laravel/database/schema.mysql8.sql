-- =====================================================================
-- WebOpti — authoritative MySQL 8 / 8.4 LTS schema
-- Requires: MySQL >= 8.0.16 (CHECK enforcement) | utf8mb4_0900_ai_ci
-- Apply:  mysql -u root -p webopti < database/schema.mysql8.sql
-- Notes:  recursive CTEs (link-graph crawl depth), window functions,
--         FULLTEXT on page contents, generated columns, JSON_TABLE-ready
--         JSON columns, CHECK constraints, InnoDB everywhere.
-- =====================================================================
CREATE DATABASE IF NOT EXISTS webopti CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE webopti;

CREATE TABLE IF NOT EXISTS websites (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name             VARCHAR(255) NOT NULL,
  root_url         VARCHAR(2048) NOT NULL,
  domain           VARCHAR(255) GENERATED ALWAYS AS (SUBSTRING_INDEX(SUBSTRING_INDEX(root_url, '://', -1), '/', 1)) VIRTUAL,
  url_hash         CHAR(64)  NOT NULL,
  platform_hint    VARCHAR(64)  NULL,
  badge_token      CHAR(64)  NULL UNIQUE,
  crawl_config     JSON NOT NULL,          -- {maxPages,maxDepth,includeSubdomains,concurrency,respectRobots,excludePaths[],userAgent}
  status           ENUM('active','paused','archived') NOT NULL DEFAULT 'active',
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_site_urlhash (url_hash),
  KEY ix_site_domain (domain)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS scans (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  website_id       BIGINT UNSIGNED NOT NULL,
  type             ENUM('full','sitemap_only','list','delta') NOT NULL DEFAULT 'full',
  trigger_type     ENUM('manual','schedule','api','cli') NOT NULL DEFAULT 'manual',
  status           ENUM('queued','crawling','analyzing','completed','failed','canceled') NOT NULL DEFAULT 'queued',
  budget_pages     INT UNSIGNED NOT NULL DEFAULT 5000,
  pages_committed  INT UNSIGNED NOT NULL DEFAULT 0,
  pages_ok         INT UNSIGNED NOT NULL DEFAULT 0,
  pages_failed     INT UNSIGNED NOT NULL DEFAULT 0,
  score_performance TINYINT UNSIGNED NULL, score_technical TINYINT UNSIGNED NULL,
  score_onpage      TINYINT UNSIGNED NULL, score_security   TINYINT UNSIGNED NULL,
  score_accessibility TINYINT UNSIGNED NULL, score_best_practices TINYINT UNSIGNED NULL,
  score_content     TINYINT UNSIGNED NULL, score_mobile     TINYINT UNSIGNED NULL,
  score_composite   TINYINT UNSIGNED NULL,
  grade             CHAR(1) NULL,
  pages_count       INT UNSIGNED NULL,
  bytes_total       BIGINT UNSIGNED NULL,
  requests_total    INT UNSIGNED NULL,
  summary_json      JSON NULL,
  error             TEXT NULL,
  started_at        DATETIME(3) NULL,
  finished_at       DATETIME(3) NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_scans_site_created (website_id, created_at),
  KEY ix_scans_status (status),
  CONSTRAINT fk_scans_website FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE,
  CONSTRAINT chk_composite CHECK (score_composite BETWEEN 0 AND 100)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pages (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scan_id          BIGINT UNSIGNED NOT NULL,
  website_id       BIGINT UNSIGNED NOT NULL,
  url              VARCHAR(2048) NOT NULL,
  url_hash         CHAR(64)  NOT NULL,
  path             VARCHAR(1024) NOT NULL,
  depth            TINYINT UNSIGNED NOT NULL DEFAULT 0,
  discovered_via   ENUM('seed','sitemap','robots','link','manual','demo') NOT NULL DEFAULT 'seed',
  parent_url       VARCHAR(2048) NULL,
  http_status      SMALLINT UNSIGNED NULL,
  content_type     VARCHAR(127) NULL,
  final_url        VARCHAR(2048) NULL,
  redirect_chain   JSON NULL,              -- [{url,status,location,ms}]
  response_ms      INT UNSIGNED NULL,
  dns_ms INT UNSIGNED NULL, tcp_ms INT UNSIGNED NULL, tls_ms INT UNSIGNED NULL, ttfb_ms INT UNSIGNED NULL,
  bytes            INT UNSIGNED NULL,
  title            VARCHAR(512) NULL,
  meta_description VARCHAR(1024) NULL,
  h1               VARCHAR(512) NULL,
  word_count       SMALLINT UNSIGNED NULL,
  canonical        VARCHAR(2048) NULL,
  meta_robots      VARCHAR(255) NULL,
  lang             VARCHAR(35) NULL,
  has_viewport     TINYINT(1) NOT NULL DEFAULT 0,
  compression      ENUM('br','gzip','none','unknown') NOT NULL DEFAULT 'unknown',
  cache_control    VARCHAR(255) NULL,
  security_headers JSON NULL,              -- {hsts:'…',csp:'…',xfo:'…',xcto:'…',referrer:'…',permissions:'…'}
  set_cookie       TEXT NULL,
  content_sha256   CHAR(64) NULL,
  indexability     ENUM('indexable','noindex','canonicalized') NOT NULL DEFAULT 'indexable',
  score_composite  TINYINT UNSIGNED NULL,
  fetched_at       DATETIME(3) NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_page_scan_url (scan_id, url_hash),
  KEY ix_page_site_hash (website_id, url_hash),
  KEY ix_page_scan_status (scan_id, http_status),
  CONSTRAINT fk_pages_scan FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE,
  CONSTRAINT fk_pages_website FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS page_contents (
  page_id BIGINT UNSIGNED PRIMARY KEY,
  text_content MEDIUMTEXT NOT NULL,
  FULLTEXT KEY ft_page_text (text_content),
  CONSTRAINT fk_contents_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS page_resources (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  page_id       BIGINT UNSIGNED NOT NULL,
  url           VARCHAR(2048) NOT NULL,
  type          ENUM('script','style','image','font','media','iframe','other') NOT NULL,
  mime          VARCHAR(127) NULL,
  bytes         INT UNSIGNED NULL,
  is_third_party TINYINT(1) NOT NULL DEFAULT 0,
  is_render_blocking TINYINT(1) NOT NULL DEFAULT 0,
  KEY ix_res_page (page_id, type),
  CONSTRAINT fk_res_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS links (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scan_id      BIGINT UNSIGNED NOT NULL,
  from_page_id BIGINT UNSIGNED NOT NULL,
  to_url       VARCHAR(2048) NOT NULL,
  to_url_hash  CHAR(64) NOT NULL,
  anchor_text  VARCHAR(512) NULL,
  rel          VARCHAR(127) NULL,
  is_nofollow  TINYINT(1) NOT NULL DEFAULT 0,
  KEY ix_links_from (from_page_id),
  KEY ix_links_to (scan_id, to_url_hash),
  CONSTRAINT fk_links_scan FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE,
  CONSTRAINT fk_links_page FOREIGN KEY (from_page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rules (                     -- catalog seeded from database/rules.seed.sql (211 checks)
  id             VARCHAR(16) PRIMARY KEY, -- e.g. PERF-001
  category       ENUM('technical','onpage','performance','security','accessibility','best_practices','content','mobile') NOT NULL,
  name           VARCHAR(255) NOT NULL,
  severity       ENUM('critical','warning','notice') NOT NULL DEFAULT 'warning',
  weight         DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  effort         ENUM('S','M','L') NOT NULL DEFAULT 'M',
  fix_type       VARCHAR(64) NOT NULL DEFAULT 'generic',
  implemented    TINYINT(1) NOT NULL DEFAULT 1,
  docs_url       VARCHAR(512) NULL,
  KEY ix_rules_cat (category, severity)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS issues (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scan_id         BIGINT UNSIGNED NOT NULL,
  page_id         BIGINT UNSIGNED NULL,   -- NULL = site-level finding
  website_id      BIGINT UNSIGNED NOT NULL,
  rule_id         VARCHAR(16) NOT NULL,
  fingerprint     CHAR(40) NOT NULL,      -- sha1(rule_id + page url_hash + element key)
  severity        ENUM('critical','warning','notice') NOT NULL,
  category        ENUM('technical','onpage','performance','security','accessibility','best_practices','content','mobile') NOT NULL,
  title           VARCHAR(512) NOT NULL,
  detail          JSON NULL,              -- evidence: expected/actual/selector/header
  status          ENUM('open','in_progress','ignored','wontfix','fixed') NOT NULL DEFAULT 'open',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_issues_scan_sev (scan_id, severity),
  KEY ix_issues_site_status (website_id, status, severity),
  KEY ix_issues_fingerprint (fingerprint),
  CONSTRAINT fk_issues_scan  FOREIGN KEY (scan_id)  REFERENCES scans(id)  ON DELETE CASCADE,
  CONSTRAINT fk_issues_page  FOREIGN KEY (page_id)  REFERENCES pages(id)  ON DELETE CASCADE,
  CONSTRAINT fk_issues_site  FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE CASCADE,
  CONSTRAINT fk_issues_rule  FOREIGN KEY (rule_id)  REFERENCES rules(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recommendations (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  issue_id      BIGINT UNSIGNED NOT NULL,
  fix_title     VARCHAR(512) NOT NULL,
  fix_type      VARCHAR(64)  NOT NULL,
  effort        ENUM('S','M','L') NOT NULL DEFAULT 'M',
  impact        ENUM('high','medium','low') NOT NULL DEFAULT 'medium',
  snippet       MEDIUMTEXT NULL,          -- primary snippet (HTML/config)
  snippets_json JSON NULL,                -- {html,nginx,apache,laravel,node,shell,css}
  ai_generated  TINYINT(1) NOT NULL DEFAULT 0,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_rec_issue (issue_id),
  CONSTRAINT fk_rec_issue FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS scan_summaries (
  scan_id        BIGINT UNSIGNED PRIMARY KEY,
  website_id     BIGINT UNSIGNED NOT NULL,
  p10_score      TINYINT UNSIGNED NULL,
  p50_score      TINYINT UNSIGNED NULL,
  p90_score      TINYINT UNSIGNED NULL,
  pct_pages_90plus TINYINT UNSIGNED NULL,
  issues_by_severity JSON NOT NULL,       -- {critical:n, warning:n, notice:n}
  category_scores    JSON NOT NULL,
  top_fixes          JSON NOT NULL,       -- ranked rule ids by affected pages × severity weight
  UNIQUE KEY uq_summary_scan (scan_id),
  CONSTRAINT fk_summary_scan FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Example of the recursive link-graph query WebOpti uses for crawl depth / orphans:
-- WITH RECURSIVE depth AS (
--   SELECT id AS page_id, 0 AS d FROM pages WHERE scan_id = ? AND depth = 0
--   UNION ALL
--   SELECT p.id, depth.d + 1 FROM depth
--   JOIN links l ON l.from_page_id = depth.page_id
--   JOIN pages p ON p.scan_id = l.scan_id AND p.url_hash = l.to_url_hash
--   WHERE depth.d < 10
-- )
-- SELECT page_id, MIN(d) AS crawl_depth FROM depth GROUP BY page_id;

-- Example window function for "top failing rules per site":
-- SELECT rule_id, COUNT(*) AS pages_affected,
--        RANK() OVER (PARTITION BY category ORDER BY COUNT(*) DESC) AS rnk
-- FROM issues WHERE scan_id = ? GROUP BY rule_id, category;

-- Separate table so adding measured data is safe on existing installations.
CREATE TABLE IF NOT EXISTS page_audits (
  page_id BIGINT UNSIGNED PRIMARY KEY,
  measurements JSON NOT NULL,
  CONSTRAINT fk_audits_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB;
