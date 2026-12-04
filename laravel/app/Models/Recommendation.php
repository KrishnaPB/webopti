<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Recommendation extends Model
{
    public $timestamps = false;

    protected $fillable = ['issue_id', 'fix_title', 'fix_type', 'effort', 'impact', 'snippet', 'snippets_json', 'ai_generated'];

    protected $casts = [
        'snippets_json' => 'array',
        'ai_generated' => 'boolean',
    ];

    public function issue(): BelongsTo
    {
        return $this->belongsTo(Issue::class);
    }
}
