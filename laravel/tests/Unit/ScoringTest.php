<?php

namespace Tests\Unit;

use App\Support\Scoring;
use PHPUnit\Framework\TestCase;

final class ScoringTest extends TestCase
{
    public function test_grade_boundaries(): void
    {
        $this->assertSame('A', Scoring::gradeFor(90));
        $this->assertSame('B', Scoring::gradeFor(80));
        $this->assertSame('C', Scoring::gradeFor(70));
        $this->assertSame('D', Scoring::gradeFor(60));
        $this->assertSame('F', Scoring::gradeFor(59));
        $this->assertSame('F', Scoring::gradeFor(0));
    }

    public function test_empty_issue_set_scores_100(): void
    {
        $cat = Scoring::categoryScores([]);
        foreach ($cat as $score) {
            $this->assertSame(100, $score);
        }
        $this->assertSame(100, Scoring::compositeOf($cat));
    }

    public function test_critical_penalty_hits_category_and_composite(): void
    {
        // One critical, weight-2 performance rule → 100 - 15*2 = 70 in that category.
        // PERF-001 is a weight-2 critical performance rule in the catalog.
        $issues = [['rule_id' => 'PERF-001', 'severity' => 'critical', 'category' => 'performance']];
        $cat = Scoring::categoryScores($issues);
        $this->assertSame(70, $cat['performance']);
        $this->assertLessThan(100, Scoring::compositeOf($cat));
    }

    public function test_percentile_basics(): void
    {
        $values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
        $p10 = Scoring::percentile($values, 0.1);
        $p50 = Scoring::percentile($values, 0.5);
        $p90 = Scoring::percentile($values, 0.9);
        $this->assertSame(0, Scoring::percentile([], 0.5)); // documented: empty → 0
        $this->assertSame([20, 60, 100], [$p10, $p50, $p90]);
    }

    public function test_fix_priority_sums_actual_per_finding_severities(): void
    {
        $top = Scoring::rankTopFixes([
            ['rule_id' => 'PERF-001', 'severity' => 'warning', 'category' => 'performance'],
            ['rule_id' => 'PERF-001', 'severity' => 'critical', 'category' => 'performance'],
        ]);
        $this->assertSame(42.0, $top[0]['penalty']);
        $this->assertSame('critical', $top[0]['severity']);
    }

    public function test_rank_top_fixes_limits_to_eight(): void
    {
        $issues = [];
        foreach (['PERF-001', 'PERF-002', 'PERF-003', 'SEC-001', 'TECH-001', 'ONPAGE-001', 'A11Y-001', 'BP-001', 'MOBILE-001', 'CONTENT-001'] as $rule) {
            $issues[] = ['rule_id' => $rule, 'severity' => 'warning', 'category' => 'technical'];
        }
        $top = Scoring::rankTopFixes($issues);
        $this->assertLessThanOrEqual(8, count($top));
        $this->assertNotEmpty($top);
    }
}
