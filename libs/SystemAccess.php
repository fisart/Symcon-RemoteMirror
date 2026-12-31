<?php
declare(strict_types=1);

/** Resolve a saved legacy key or an endpoint in the shared Symcon systems directory. */
final class RemoteSyncSystemAccess
{
    public const DIRECTORY = 'Symcon Systems Access Data';
    private const PREFIX = '@symcon/';

    public static function isReference(string $key): bool
    {
        return str_starts_with($key, self::PREFIX);
    }

    public static function type(string $endpoint): string
    {
        return preg_match('/\.(?:ipmagic\.de|symcon\.link)\z/i', (string) parse_url($endpoint, PHP_URL_HOST))
            ? 'IPMagic' : 'Own domain';
    }

    public static function resolve(int $vault, string $key): array
    {
        if (!self::isReference($key)) {
            return ['connection' => RemoteSyncConnectionV2::credentials(SEC_GetSecret($vault, $key)),
                'server' => '', 'secretsId' => 0];
        }
        if (!preg_match('~\A@symcon/([A-Z0-9-]{1,48})/(ipmagic|domain)\z~', $key, $parts)) {
            throw new RuntimeException('Invalid Symcon systems connection reference.');
        }
        $system = self::systems($vault)[$parts[1]] ?? null;
        $connection = $system ? (self::connections($system['record'])[$parts[2]] ?? null) : null;
        if (!$connection) throw new RuntimeException('The selected endpoint is unavailable in Symcon Systems Access Data.');
        $info = $system['record']['Access and Infrastructure'];
        return ['connection' => $connection, 'server' => (string) ($info['SystemName'] ?? ''),
            'secretsId' => (int) ($info['SecretsManagerID'] ?? 0)];
    }

    public static function options(int $vault): array
    {
        $options = [];
        foreach (self::systems($vault) as $id => $system) {
            if ($system === null) continue;
            foreach (self::connections($system['record']) as $kind => $connection) {
                $options[self::PREFIX . $id . '/' . $kind] = [
                    'name' => $system['label'], 'type' => self::type($connection['url']),
                    'endpoint' => $connection['url']
                ];
            }
        }
        return $options;
    }

    private static function systems(int $vault): array
    {
        $directory = json_decode(SEC_GetSecret($vault, self::DIRECTORY), true, 64, JSON_THROW_ON_ERROR);
        if (!is_array($directory)) throw new RuntimeException('Symcon Systems Access Data is unavailable.');
        $systems = [];
        foreach ($directory as $label => $record) {
            $id = $record['Access and Infrastructure']['SystemID'] ?? null;
            $name = $record['Access and Infrastructure']['SystemName'] ?? null;
            if (!is_string($label) || !is_string($id) || !preg_match('/\A[A-Z0-9-]{1,48}\z/', $id) ||
                !is_string($name) || $name === '') continue;
            // A duplicate ID must not silently resolve to a different system.
            $systems[$id] = array_key_exists($id, $systems) ? null : ['label' => $label, 'record' => $record];
        }
        return $systems;
    }

    private static function connections(array $system): array
    {
        $url = $system['Access and Infrastructure']['JsonRpcURL'] ?? null;
        $ipmagic = [];
        $direct = [];
        $domainUrl = '';
        foreach ([$system, ...array_values(array_filter($system, 'is_array'))] as $record) {
            if (!isset($record['URL'])) continue;
            try {
                $connection = RemoteSyncConnectionV2::credentials(json_encode($record, JSON_THROW_ON_ERROR));
                if (self::type($connection['url']) === 'IPMagic') $ipmagic[] = $connection;
                if (!is_string($url)) continue;
                $domain = RemoteSyncConnectionV2::credentials(json_encode([
                    'URL' => $url, 'User' => $connection['user'], 'PW' => $connection['pass']
                ], JSON_THROW_ON_ERROR));
                if (self::type($domain['url']) !== 'Own domain') continue;
                $domainUrl = $domain['url'];
                if (strcasecmp($connection['url'], $domainUrl) === 0) $direct[] = $domain;
            } catch (RuntimeException | JsonException $e) {
                // Malformed records are not connection candidates.
            }
        }
        $result = [];
        if (count($ipmagic) === 1) $result['ipmagic'] = reset($ipmagic);
        if (count($direct) === 1) $result['domain'] = $direct[0];
        if (!$direct && $domainUrl !== '' && isset($result['ipmagic'])) {
            $result['domain'] = array_replace($result['ipmagic'], ['url' => $domainUrl]);
        }
        return $result;
    }
}
