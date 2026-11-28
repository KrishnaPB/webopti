<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Scan extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'website_id', 'type', 'trigger_type', 'status', 'budget_pages',
        'pages_committed', 'pages_ok', 'pages_failed',
        'score_performance', 'score_technical', 'score_onpage', 'score_security',
        'score_accessibility', 'score_best_practices', 'score_content', 'score_mobile',
        'score_composite', 'grade', 'pages_count', 'bytes_total', 'requests_total',
        'summary_json', 'error', 'started_at', 'finished_at',
    ];

    protected $casts = [
        'summary_json' => 'array',
        'started_at' => 'datetime',
        'finished_at' => 'datetime',
        'created_at' => 'datetime',
    ];

    public function website(): BelongsTo
    {
        return $this->belongsTo(Website::class);
    }

    public function pages(): HasMany
    {
        return $this->hasMany(Page::class);
    }

    public function issues(): HasMany
    {
        return $this->hasMany(Issue::class);
    }

    public function summary(): HasOne
    {
        return $this->hasOne(ScanSummary::class, 'scan_id', 'id');
    }
}
