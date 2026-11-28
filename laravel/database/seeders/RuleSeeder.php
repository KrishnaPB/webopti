<?php

namespace Database\Seeders;

use App\Support\RuleCatalog;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Idempotent sync of the 211-rule catalog into the rules table.
 * Issues carry an FK to rules.id, so this must run before any scan —
 * the CrawlManager also calls ensureSeeded() defensively.
 */
class RuleSeeder extends Seeder
{
    public static function ensureSeeded(): void
    {
        foreach (RuleCatalog::all() as [$id, $category, $name, $severity, $weight, $effort, $fixType, $implemented]) {
            DB::statement(
                'INSERT IGNORE INTO rules (id, category, name, severity, weight, effort, fix_type, implemented) VALUES (?,?,?,?,?,?,?,?)',
                [$id, $category, $name, $severity, $weight, $effort, $fixType, $implemented]
            );
        }
    }

    public function run(): void
    {
        self::ensureSeeded();
    }
}
