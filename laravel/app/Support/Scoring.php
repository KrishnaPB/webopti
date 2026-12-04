<?php

namespace App\Support;

/**
 * Deterministic scoring — port of the Node analyzer (server/analyse/catalog.mjs +
 * server/scan.mjs aggregation).
 *
 *   categoryScore = max(0, round(100 − Σ(sevPenalty × ruleWeight)))
 *   composite     = Σ(categoryWeight × categoryScore)
 */
final class Scoring
{
    public const CATEGORY_WEIGHTS = [
        'performance' => 0.25, 'technical' => 0.15, 'onpage' => 0.15, 'security' => 0.15,
        'accessibility' => 0.10, 'best_practices' => 0.10, 'content' => 0.05, 'mobile' => 0.05,
    ];

    public const SEV_PENALTY = ['critical' => 15.0, 'warning' => 6.0, 'notice' => 1.5];

    public static function gradeFor(int $score): string
    {
        return $score >= 90 ? 'A' : ($score >= 80 ? 'B' : ($score >= 70 ? 'C' : ($score >= 60 ? 'D' : 'F')));
    }

    /**
     * @param  array<int, array{rule_id:string, severity:string, category:string}>  $issues
     * @return array<string, int> category => 0..100
     */
    public static function categoryScores(array $issues): array
    {
        $rules = RuleCatalog::byId();
        $pen = array_fill_keys(array_keys(self::CATEGORY_WEIGHTS), 0.0);
        foreach ($issues as $issue) {
            $weight = $rules[$issue['rule_id']]['weight'] ?? 1.0;
            $category = $issue['category'] ?? 'technical';
            $pen[$category] = ($pen[$category] ?? 0.0) + (self::SEV_PENALTY[$issue['severity']] ?? 6.0) * $weight;
        }
        $out = [];
        foreach ($pen as $category => $p) {
            $out[$category] = max(0, (int) round(100 - $p));
        }
        return $out;
    }

    /** @param array<string, int> $categoryScores */
    public static function compositeOf(array $categoryScores): int
    {
        $sum = 0.0;
        foreach (self::CATEGORY_WEIGHTS as $category => $weight) {
            $sum += $weight * ($categoryScores[$category] ?? 100);
        }
        return (int) round($sum);
    }

    /**
     * Rank rules by aggregate penalty (pages affected × severity × weight), top 8.
     *
     * @param  array<int, array{rule_id:string, severity:string, category:string}>  $issues
     * @return array<int, array{ruleId:string, category:string, severity:string, count:int, name:string, penalty:float}>
     */
    public static function rankTopFixes(array $issues, ?int $limit = 8): array
    {
        $rules = RuleCatalog::byId();
        $byRule = [];
        foreach ($issues as $issue) {
            $id = $issue['rule_id'];
            $severity = $issue['severity'];
            $byRule[$id] ??= ['ruleId' => $id, 'name' => $rules[$id]['name'] ?? $id,
                'category' => $issue['category'] ?? 'technical', 'severity' => $severity, 'count' => 0, 'penalty' => 0.0];
            $byRule[$id]['count']++;
            $byRule[$id]['penalty'] += (self::SEV_PENALTY[$severity] ?? 6.0) * ($rules[$id]['weight'] ?? 1.0);
            if (self::SEV_PENALTY[$severity] > self::SEV_PENALTY[$byRule[$id]['severity']]) {
                $byRule[$id]['severity'] = $severity;
            }
        }
        $ranked = array_values($byRule);
        usort($ranked, fn ($a, $b) => ($b['penalty'] <=> $a['penalty']) ?: strcmp($a['ruleId'], $b['ruleId']));
        return array_slice($ranked, 0, $limit);
    }

    /** @param array<int, int> $composites */
    public static function percentile(array $composites, float $q): int
    {
        if ($composites === []) {
            return 0;
        }
        sort($composites);
        $idx = (int) floor($q * count($composites));
        return $composites[min(count($composites) - 1, max(0, $idx))];
    }
}
