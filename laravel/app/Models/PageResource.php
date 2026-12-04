<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PageResource extends Model
{
    public $timestamps = false;
    protected $table = 'page_resources';

    protected $fillable = ['page_id', 'url', 'type', 'mime', 'bytes', 'is_third_party', 'is_render_blocking'];

    protected $casts = [
        'is_third_party' => 'boolean',
        'is_render_blocking' => 'boolean',
    ];
}
