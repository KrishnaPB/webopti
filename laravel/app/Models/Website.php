<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Website extends Model
{
    public $timestamps = false;           // MySQL DEFAULT CURRENT_TIMESTAMP(3) (+ ON UPDATE) own the clock
    protected $fillable = ['name', 'root_url', 'url_hash', 'platform_hint', 'badge_token', 'crawl_config', 'status'];

    protected $casts = [
        'crawl_config' => 'array',
        'created_at' => 'datetime',
        'updated_at' => 'datetime',
    ];

    public function scans(): HasMany
    {
        return $this->hasMany(Scan::class);
    }

    public function latestScan(): ?Scan
    {
        return $this->scans()->latest('id')->first();
    }
}
