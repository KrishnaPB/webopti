import { CATALOG, SEV_PENALTY } from '../analyse/catalog.mjs';

const rules = new Map(CATALOG.map((r) => [r[0], r]));
// A rule can be critical on one page and a warning on another. Sum the actual
// penalties rather than multiplying the severity of an arbitrary first row.
export function rankFixes(issues, limit = 8) {
  const grouped = new Map();
  for (const { rule_id: id, severity, category } of issues) {
    const rule = rules.get(id);
    const row = grouped.get(id) ?? {
      ruleId: id,
      name: rule?.[2] ?? id,
      severity,
      category,
      count: 0,
      penalty: 0,
    };
    row.count++;
    row.penalty += (SEV_PENALTY[severity] ?? 6) * (rule?.[4] ?? 1);
    if (SEV_PENALTY[severity] > SEV_PENALTY[row.severity]) row.severity = severity;
    grouped.set(id, row);
  }
  return [...grouped.values()]
    .sort((a, b) => b.penalty - a.penalty || a.ruleId.localeCompare(b.ruleId))
    .slice(0, limit);
}
