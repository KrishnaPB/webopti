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
        $columns = ['id','category','name','severity','weight','effort','fix_type','implemented'];
        $rows = array_map(fn ($rule) => array_combine($columns, $rule), RuleCatalog::all());
        DB::table('rules')->upsert($rows, ['id'], array_slice($columns, 1));
    }

    public function run(): void
    {
        self::ensureSeeded();
    }
}
