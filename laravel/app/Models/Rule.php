<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Rule extends Model
{
    public $timestamps = false;
    protected $primaryKey = 'id';
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = ['id', 'category', 'name', 'severity', 'weight', 'effort', 'fix_type', 'implemented', 'docs_url'];

    protected $casts = [
        'weight' => 'float',
        'implemented' => 'boolean',
    ];
}
