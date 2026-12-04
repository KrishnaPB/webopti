<?php

namespace App\Services\Crawler;

/** Only transport failures may be counted and skipped; programming/SQL errors must fail the scan. */
final class FetchFailure extends \RuntimeException {}
