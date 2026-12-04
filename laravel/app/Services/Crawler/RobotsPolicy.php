<?php

namespace App\Services\Crawler;

/** Applicable WebOptiBot group (or *), longest path wins; Allow wins ties. */
final class RobotsPolicy
{
    private array $rules = [];

    public function __construct(string $body)
    {
        $groups = []; $agents = []; $rules = [];
        foreach (explode("\n", $body) as $line) {
            $line = trim(explode('#', $line, 2)[0]);
            if (! str_contains($line, ':')) { continue; }
            [$field, $value] = array_map('trim', explode(':', $line, 2));
            $field = strtolower($field);
            if ($field === 'user-agent') {
                if ($rules !== []) { $groups[] = [$agents, $rules]; $agents = []; $rules = []; }
                $agents[] = strtolower($value);
            } elseif (in_array($field, ['allow', 'disallow'], true)) {
                $rules[] = [$value, $field === 'allow'];
            }
        }
        $groups[] = [$agents, $rules]; $specific = []; $fallback = [];
        foreach ($groups as [$agents, $rules]) {
            if (in_array('weboptibot', $agents, true)) { array_push($specific, ...$rules); }
            elseif (in_array('*', $agents, true)) { array_push($fallback, ...$rules); }
        }
        $this->rules = $specific ?: $fallback;
    }

    public function allows(string $url): bool
    {
        $path = (parse_url($url, PHP_URL_PATH) ?: '/') . (($query = parse_url($url, PHP_URL_QUERY)) !== null ? '?' . $query : '');
        $length = -1; $allow = true;
        foreach ($this->rules as [$pattern, $yes]) {
            if ($pattern === '') { continue; }
            $anchored = str_ends_with($pattern, '$');
            $regex = str_replace('\\*', '.*', preg_quote($anchored ? substr($pattern, 0, -1) : $pattern, '~'));
            $n = strlen($pattern);
            if (($n > $length || ($n === $length && $yes)) && preg_match('~^' . $regex . ($anchored ? '$' : '') . '~', $path)) {
                $length = $n; $allow = $yes;
            }
        }
        return $allow;
    }
}
