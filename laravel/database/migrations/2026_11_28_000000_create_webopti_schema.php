<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * WebOpti schema — authoritative DDL lives in database/schema.mysql8.sql
 * (kept byte-identical to the repository's top-level schema so the Laravel
 * port and the standalone Node runtime share one source of truth).
 *
 * Tables: websites, scans, pages, page_contents, page_resources, links,
 * rules, issues, recommendations, scan_summaries (+ Laravel jobs tables below).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (DB::connection()->getDriverName() !== 'mysql') {
            throw new RuntimeException(
                'WebOpti schema requires MySQL 8 (utf8mb4 + CHECK constraints). '
                . 'Set DB_CONNECTION=mysql and DB_* in .env, or use the Node runtime for SQLite local dev.'
            );
        }

        $sql = file_get_contents(database_path('schema.mysql8.sql'));
        // The standalone DDL creates/uses the database; Laravel already selected one.
        $sql = preg_replace('/^\s*(CREATE DATABASE|USE)\b[^;]*;/mi', '', $sql);
        DB::unprepared($sql);

        if (! Schema::hasTable('jobs')) {
            Schema::create('jobs', function (Blueprint $table): void {
                $table->id();
                $table->string('queue')->index();
                $table->longText('payload');
                $table->unsignedTinyInteger('attempts');
                $table->unsignedInteger('reserved_at')->nullable();
                $table->unsignedInteger('available_at');
                $table->unsignedInteger('created_at');
            });
        }

        if (! Schema::hasTable('failed_jobs')) {
            Schema::create('failed_jobs', function (Blueprint $table): void {
                $table->id();
                $table->string('uuid')->unique();
                $table->text('connection');
                $table->text('queue');
                $table->longText('payload');
                $table->longText('exception');
                $table->timestamp('failed_at')->useCurrent();
            });
        }
    }

    public function down(): void
    {
        foreach (['failed_jobs', 'jobs', 'scan_summaries', 'recommendations', 'issues', 'rules', 'links', 'page_resources', 'page_contents', 'pages', 'scans', 'websites'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
