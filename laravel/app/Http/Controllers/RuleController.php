<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class RuleController extends Controller
{
    /** GET /api/v1/rules — full 211-rule catalog + implementation coverage. */
    public function index(): JsonResponse
    {
        $rows = DB::table('rules')
            ->orderBy('category')->orderBy('id')
            ->get(['id', 'category', 'name', 'severity', 'implemented']);
        $implemented = $rows->where('implemented', 1)->count();
        return response()->json([
            'total' => $rows->count(),
            'implemented' => $implemented,
            'rules' => $rows->map(fn ($r) => [
                'id' => $r->id,
                'category' => $r->category,
                'name' => $r->name,
                'severity' => $r->severity,
                'implemented' => (bool) $r->implemented,
            ]),
        ]);
    }
}
