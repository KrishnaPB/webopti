<?php

namespace Tests\Unit;

use App\Support\RuleCatalog;
use PHPUnit\Framework\TestCase;

/**
 * The 211-rule catalog is the port's single source of truth — these tests
 * pin its integrity (unique IDs, valid severities/categories, sane weights)
 * so a regeneration can never silently corrupt the scoring pipeline.
 */
final class RuleCatalogTest extends TestCase
{
    public function test_catalog_has_exactly_211_rules(): void
    {
        $this->assertCount(211, RuleCatalog::all());
    }

    public function test_rule_ids_are_unique_and_well_formed(): void
    {
        $seen = [];
        foreach (RuleCatalog::all() as [$id, , , $severity, $weight]) {
            $this->assertMatchesRegularExpression('/^[A-Z][A-Z0-9]+-\d{3}$/', $id);
            $this->assertArrayNotHasKey($id, $seen, "duplicate rule id {$id}");
            $seen[$id] = true;
            $this->assertContains($severity, ['critical', 'warning', 'notice']);
            $this->assertGreaterThanOrEqual(0, (float) $weight);
        }
    }

    public function test_by_id_map_is_consistent(): void
    {
        $byId = RuleCatalog::byId();
        $this->assertCount(211, $byId);
        foreach (RuleCatalog::all() as [$id, , , , , , ,]) {
            $this->assertArrayHasKey($id, $byId);
        }
    }

    public function test_categories_cover_the_scoring_weights(): void
    {
        $cats = array_unique(array_map(fn ($r) => $r[1], RuleCatalog::all()));
        sort($cats);
        $expected = ['accessibility', 'best_practices', 'content', 'mobile', 'onpage', 'performance', 'security', 'technical'];
        $this->assertSame($expected, $cats);
    }
}
