import FIX_TEMPLATES from '../../shared/fixes.json' with { type: 'json' };
export { FIX_TEMPLATES };

// --- rule id -> fix_type mapping (catalog is the single source of truth) ---
import { CATALOG } from './catalog.mjs';
const catalogFixType = new Map(CATALOG.map(r => [r[0], r[6]]));

export function fixFor(ruleId) {
  const fixType = catalogFixType.get(ruleId);
  const t = fixType && FIX_TEMPLATES[fixType];
  if (t) return { title: t.title, fixType, effort: t.effort, impact: t.impact, primary: primarySnippet(t.snippets), snippets: t.snippets };
  return {
    title: `Review and remediate ${ruleId} — see https://web.dev or https://developer.mozilla.org for guidance`,
    fixType: fixType || 'generic', effort: 'M', impact: 'medium', primary: null, snippets: {},
  };
}
function primarySnippet(snips) {
  if (!snips) return null;
  return snips.html || snips.nginx || snips.laravel || snips.shell || snips.apache || snips.node || snips.css || null;
}
