// Shared idempotent rules sync — required before inserting any issues (FK constraint).
// Used by the server boot path, the CLI and the scan pipeline itself so every
// entry point (HTTP API, CLI, tests, workers) is self-healing.
import { CATALOG } from './analyse/catalog.mjs';
import { run, dialect } from './db.mjs';

export async function seedRules() {
  for (const r of CATALOG) {
    const [id, cat, name, sev, w, effort, fix, impl] = r;
    await run(
      'INSERT INTO rules (id, category, name, severity, weight, effort, fix_type, implemented) VALUES (?,?,?,?,?,?,?,?) ' +
      (dialect === 'sqlite' ? 'ON CONFLICT(id) DO UPDATE SET implemented=excluded.implemented, name=excluded.name, category=excluded.category, severity=excluded.severity, weight=excluded.weight, effort=excluded.effort, fix_type=excluded.fix_type' : 'ON DUPLICATE KEY UPDATE implemented=VALUES(implemented), name=VALUES(name), category=VALUES(category), severity=VALUES(severity), weight=VALUES(weight), effort=VALUES(effort), fix_type=VALUES(fix_type)'),
      [id, cat, name, sev, w, effort, fix, impl ? 1 : 0]
    );
  }
}
