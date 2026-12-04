<?php
// Both editions read the same fix templates.
namespace App\Support;

final class FixCatalog
{
    /** @return array<string, array{title:string,effort:string,impact:string,snippets:array<string,string>}> */
    public static function templates(): array
    {
        static $templates;
        return $templates ??= json_decode(file_get_contents(dirname(__DIR__, 3) . '/shared/fixes.json'), true, flags: JSON_THROW_ON_ERROR);
    }

    /** Mirror of the Node fixFor(): catalog fix_type → template (with generic fallback). */
    public static function for(string $ruleId): array
    {
        $map = RuleCatalog::byId();
        $fixType = $map[$ruleId]['fixType'] ?? null;
        $templates = self::templates();
        if ($fixType && isset($templates[$fixType])) {
            $t = $templates[$fixType];
            return ['title' => $t['title'], 'fixType' => $fixType, 'effort' => $t['effort'], 'impact' => $t['impact'],
                'primary' => self::primarySnippet($t['snippets']), 'snippets' => $t['snippets']];
        }
        return ['title' => "Review and remediate {$ruleId} — see https://web.dev or https://developer.mozilla.org for guidance",
            'fixType' => $fixType ?? 'generic', 'effort' => 'M', 'impact' => 'medium', 'primary' => null, 'snippets' => []];
    }

    private static function primarySnippet(array $snippets): ?string
    {
        foreach (['html', 'nginx', 'laravel', 'shell', 'apache', 'node', 'css'] as $k) {
            if (isset($snippets[$k])) return $snippets[$k];
        }
        return null;
    }
}
