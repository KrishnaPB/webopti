<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PageContent extends Model
{
    public $timestamps = false;
    protected $table = 'page_contents';
    protected $primaryKey = 'page_id';
    public $incrementing = false;

    protected $fillable = ['page_id', 'text_content'];

    public function page(): BelongsTo
    {
        return $this->belongsTo(Page::class, 'page_id');
    }
}
