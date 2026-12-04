<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Page extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'scan_id', 'website_id', 'url', 'url_hash', 'path', 'depth', 'discovered_via', 'parent_url',
        'http_status', 'content_type', 'final_url', 'redirect_chain',
        'response_ms', 'dns_ms', 'tcp_ms', 'tls_ms', 'ttfb_ms', 'bytes',
        'title', 'meta_description', 'h1', 'word_count', 'canonical', 'meta_robots', 'lang',
        'has_viewport', 'compression', 'cache_control', 'security_headers', 'set_cookie',
        'content_sha256', 'indexability', 'score_composite', 'fetched_at',
    ];

    protected $casts = [
        'redirect_chain' => 'array',
        'security_headers' => 'array',
        'fetched_at' => 'datetime',
        'created_at' => 'datetime',
        'has_viewport' => 'boolean',
    ];

    public function scan(): BelongsTo
    {
        return $this->belongsTo(Scan::class);
    }

    public function content(): HasOne
    {
        return $this->hasOne(PageContent::class);
    }

    public function issues(): HasMany
    {
        return $this->hasMany(Issue::class);
    }
}
