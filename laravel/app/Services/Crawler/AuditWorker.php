<?php

namespace App\Services\Crawler;

/** One local JSON-lines process per scan; reuses the rules, parsers and dictionaries across pages. */
final class AuditWorker
{
    private $process;
    private array $pipes = [];

    public function __construct()
    {
        $env = [];
        foreach (['PATH', 'HOME', 'SystemRoot', 'LD_LIBRARY_PATH', 'CHROME_BIN', 'WEBOPTI_FIXTURE_BROWSER',
            'WEBOPTI_AUDIT_ORIGINS', 'WEBOPTI_ALLOW_PRIVATE', 'WEBOPTI_EXTERNAL_LINKS', 'WEBOPTI_DNS',
            'WEBOPTI_SPELLCHECK', 'WEBOPTI_LHR_DIR', 'PSI_API_KEY', 'CRUX_API_KEY'] as $key) {
            if (($value = env($key)) !== null) {
                $env[$key] = (string) $value;
            }
        }
        $root = dirname(base_path());
        $this->process = proc_open(['node', $root . '/server/audit/worker.mjs'], [
            0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', storage_path('logs/audit-worker.log'), 'a'],
        ], $this->pipes, $root, $env);
        if (! is_resource($this->process)) {
            throw new \RuntimeException('Cannot start audit worker. Install Node 22 and run npm ci at the repository root.');
        }
        stream_set_timeout($this->pipes[1], 120);
    }

    public function request(string $op, array $input): array
    {
        $line = json_encode(compact('op', 'input'), JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
        if (fwrite($this->pipes[0], $line) !== strlen($line) || ! fflush($this->pipes[0])) {
            throw new \RuntimeException('Could not write to local audit worker.');
        }
        $reply = fgets($this->pipes[1]);
        if ($reply === false) {
            throw new \RuntimeException('Local audit worker stopped or timed out; check storage/logs/audit-worker.log and npm ci.');
        }
        $reply = json_decode($reply, true, 512, JSON_THROW_ON_ERROR);
        return $reply['data'] ?? throw new \RuntimeException($reply['error'] ?? 'Invalid audit worker response');
    }

    public function __destruct()
    {
        foreach ($this->pipes as $pipe) { if (is_resource($pipe)) { fclose($pipe); } }
        if (is_resource($this->process)) { proc_terminate($this->process); proc_close($this->process); }
    }
}
