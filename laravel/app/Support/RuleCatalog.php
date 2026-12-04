<?php
namespace App\Support;

final class RuleCatalog
{
    public const SEVERITIES = ['critical', 'warning', 'notice'];

    /** @return array<int, array{0:string,1:string,2:string,3:string,4:float,5:string,6:string,7:int}> */
    public static function all(): array
    {
        static $rows;
        return $rows ??= json_decode(file_get_contents(dirname(__DIR__, 3) . '/shared/rules.json'), true, flags: JSON_THROW_ON_ERROR);
    }

    /** @return array<string, array{category:string,name:string,severity:string,weight:float,effort:string,fixType:string,implemented:int}> */
    public static function byId(): array
    {
        static $map;
        if ($map !== null) { return $map; }
        $map = [];
        foreach (self::all() as [$id, $cat, $name, $sev, $weight, $effort, $fixType, $impl]) {
            $map[$id] = ['category' => $cat, 'name' => $name, 'severity' => $sev, 'weight' => (float) $weight, 'effort' => $effort, 'fixType' => $fixType, 'implemented' => $impl];
        }
        return $map;
    }
}
