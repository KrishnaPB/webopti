<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ScanSummary extends Model
{
    public $timestamps = false;
    protected $table = 'scan_summaries';
    protected $primaryKey = 'scan_id';
    public $incrementing = false;

    protected $fillable = ['scan_id', 'website_id', 'p10_score', 'p50_score', 'p90_score', 'pct_pages_90plus', 'issues_by_severity', 'category_scores', 'top_fixes'];

    protected $casts = [
        'issues_by_severity' => 'array',
        'category_scores' => 'array',
        'top_fixes' => 'array',
    ];

    public function scan(): BelongsTo
    {
        return $this->belongsTo(Scan::class, 'scan_id');
    }
}
