// Shared idempotent rules sync — required before inserting any issues (FK constraint).
// Used by the server boot path, the CLI and the scan pipeline itself so every
// entry point (HTTP API, CLI, tests, workers) is self-healing.
import { CATALOG } from './analyse/catalog.mjs';
import { run, insertIgnoreSql } from './db.mjs';

export async function seedRules() {
  for (const r of CATALOG) {
    const [id, cat, name, sev, w, effort, fix, impl] = r;
    await run(
      insertIgnoreSql('INSERT INTO rules (id, category, name, severity, weight, effort, fix_type, implemented) VALUES (?,?,?,?,?,?,?,?)'),
      [id, cat, name, sev, w, effort, fix, impl ? 1 : 0]
    );
  }
}
