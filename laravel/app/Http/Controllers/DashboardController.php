<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * GET / → the dashboard (public/index.html, same assets as any static host).
 * The SPA talks to /api/v1/* on the same origin.
 */
class DashboardController extends Controller
{
    public function index(): Response
    {
        return response(file_get_contents(public_path('index.html')), 200, [
            'Content-Type' => 'text/html; charset=utf-8',
            'Cache-Control' => 'no-store',
        ]);
    }
}
