<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (! Schema::hasTable('page_audits')) {
            Schema::create('page_audits', function (Blueprint $table) {
                $table->foreignId('page_id')->primary()->constrained('pages')->cascadeOnDelete();
                $table->json('measurements');
            });
        }
    }
    public function down(): void { Schema::dropIfExists('page_audits'); }
};
