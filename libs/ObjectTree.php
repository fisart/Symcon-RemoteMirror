<?php
declare(strict_types=1);

final class RemoteSyncObjectTree
{
    public static function read(array $roots, int $parent, int $after, int $id): array
    {
        $roots = array_values(array_unique(array_map('intval', $roots)));
        if ($id > 0) {
            $path = [];
            $current = $id;
            for ($depth = 0; $current > 0 && $depth < 64; $depth++) {
                if (!IPS_ObjectExists($current)) break;
                $object = IPS_GetObject($current);
                $path[] = self::metadata($current, $object);
                if (in_array($current, $roots, true)) {
                    $path[count($path) - 1]['parent'] = 0;
                    return ['nodes' => array_reverse($path), 'next' => null];
                }
                $current = $object['ParentID'];
            }
            return ['nodes' => [], 'next' => null];
        }
        if ($parent) {
            $path = self::read($roots, 0, 0, $parent)['nodes'];
            if (!$path) throw new RuntimeException('Parent is outside this route or has been removed.');
        }
        $children = $parent ? IPS_GetChildrenIDs($parent) : $roots;
        sort($children, SORT_NUMERIC);
        $nodes = [];
        $next = null;
        foreach ($children as $child) {
            if ($child <= $after || !IPS_ObjectExists($child)) continue;
            if (count($nodes) === 100) {
                $next = $nodes[99]['id'];
                break;
            }
            $node = self::metadata($child, IPS_GetObject($child));
            if (!$parent) $node['parent'] = 0;
            $nodes[] = $node;
        }
        return ['nodes' => $nodes, 'next' => $next];
    }

    private static function metadata(int $id, array $object): array
    {
        return [
            'id' => $id,
            'parent' => (int) $object['ParentID'],
            'name' => substr((string) $object['ObjectName'], 0, 256),
            'type' => (int) $object['ObjectType'],
            'children' => (bool) $object['HasChildren']
        ];
    }
}
