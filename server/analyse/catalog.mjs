export { default as CATALOG } from '../../shared/rules.json' with { type: 'json' };

export const CATEGORY_WEIGHTS = {
  performance: 0.25, technical: 0.15, onpage: 0.15, security: 0.15,
  accessibility: 0.10, best_practices: 0.10, content: 0.05, mobile: 0.05,
};
export const SEV_PENALTY = { critical: 15, warning: 6, notice: 1.5 };
export const gradeFor = (s) => s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'F';
