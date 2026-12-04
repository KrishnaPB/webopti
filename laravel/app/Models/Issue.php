<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Issue extends Model
{
    public $timestamps = false;

    protected $fillable = ['scan_id', 'page_id', 'website_id', 'rule_id', 'fingerprint', 'severity', 'category', 'title', 'detail', 'status'];

    protected $casts = [
        'detail' => 'array',
        'created_at' => 'datetime',
    ];

    public function page(): BelongsTo
    {
        return $this->belongsTo(Page::class);
    }

    public function rule(): BelongsTo
    {
        return $this->belongsTo(Rule::class, 'rule_id', 'id');
    }

    public function recommendation(): HasOne
    {
        return $this->hasOne(Recommendation::class, 'issue_id');
    }
}
