<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Link extends Model
{
    public $timestamps = false;

    protected $fillable = ['scan_id', 'from_page_id', 'to_url', 'to_url_hash', 'anchor_text', 'rel', 'is_nofollow'];

    protected $casts = [
        'is_nofollow' => 'boolean',
    ];
}
