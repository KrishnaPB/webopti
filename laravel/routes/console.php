<?php

/*
| WebOpti console scheduling.
| Laravel 11+ auto-discovers commands in app/Console/Commands
| (webopti:scan, webopti:demo). Nothing is scheduled by default.
|
| Nightly re-audit example:
|
| Schedule::command('webopti:scan', ['url' => 'https://yoursite.com', '--max-pages' => 500])->dailyAt('03:30');
*/

// Intentionally empty — define schedules per deployment.
