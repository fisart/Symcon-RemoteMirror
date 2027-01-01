<?php
declare(strict_types=1);

require_once __DIR__ . '/../libs/ObjectTree.php';

trait RemoteSyncRouteInspection
{
    private function connectionVariables(int $root): array
    {
        $branches = [$root];
        $variables = [];
        $visited = 0;
        while ($branches) {
            foreach (IPS_GetChildrenIDs(array_pop($branches)) as $id) {
                if (++$visited > 15000 || count($variables) >= 10000) {
                    throw new RuntimeException('Choose a smaller source root for this selection list.');
                }
                if (!IPS_ObjectExists($id)) continue;
                $object = IPS_GetObject($id);
                if ($object['ObjectType'] === 2) $variables[] = ['id' => $id, 'name' => substr($object['ObjectName'], 0, 256)];
                if ($object['HasChildren']) $branches[] = $id;
            }
        }
        return $variables;
    }

    private function inspectionRoute(array $target): string
    {
        return hash('sha256', json_encode([
            $target, $this->ReadPropertyString('Roots'), $this->ReadPropertyInteger('LocalPasswordModuleID'),
            $this->ReadAttributeString('SourceIdentity')
        ], JSON_THROW_ON_ERROR));
    }

    private function rememberInspectionPeer(array $target, int $receiver): void
    {
        $key = 'RS_Peer_' . hash('sha256', $target['Name']);
        $peer = [
            'route' => $this->inspectionRoute($target),
            'receiver' => $receiver,
            'endpoint' => $this->rpcClient->endpoint()
        ];
        $encoded = json_encode($peer, JSON_THROW_ON_ERROR);
        if ($this->GetBuffer($key) !== $encoded) $this->SetBuffer($key, $encoded);
        $issue = 'RS_SetupIssue_' . hash('sha256', $target['Name']);
        if ($this->GetBuffer($issue) !== '') $this->SetBuffer($issue, '');
    }

    private function inspectionPeer(array $target): ?array
    {
        $key = 'RS_Peer_' . hash('sha256', $target['Name']);
        $peer = json_decode($this->GetBuffer($key), true);
        return ($peer['route'] ?? '') === $this->inspectionRoute($target) ? $peer : null;
    }

    private function inspectionKey(array $peer): string
    {
        return hash('sha256', json_encode($peer, JSON_THROW_ON_ERROR));
    }

    private function inspectPeer(array $target, array $peer, string $operation, int $parent = 0, int $after = 0, int $object = 0, array $paths = [], string $query = ''): array
    {
        $lock = 'RS_Inspect_' . $this->InstanceID;
        if (!IPS_SemaphoreEnter($lock, 0)) throw new RuntimeException('A receiver metadata request is already running.', 409);
        try {
            $vault = $this->ReadPropertyInteger('LocalPasswordModuleID');
            if (!$vault || !function_exists('SEC_GetSecret')) throw new RuntimeException('Target Secrets instance is unavailable.');
            $credentials = RemoteSyncSystemAccess::resolve($vault, $target['RemoteKey'])['connection'];
            if ($credentials['url'] !== $peer['endpoint']) {
                $this->SetBuffer('RS_Peer_' . hash('sha256', $target['Name']), '');
                throw new RuntimeException('The target endpoint changed. Verify the receiver through setup.');
            }
            $client = new RemoteSync_RPCClient($credentials, 2, null);
            if ($operation === 'validate') return $client->validateMappingPaths($peer['receiver'], $this->ReadAttributeString('SourceIdentity'), $paths);
            return $client->inspect($peer['receiver'], $this->ReadAttributeString('SourceIdentity'), $operation, $parent, $after, $object, $query);
        } finally {
            IPS_SemaphoreLeave($lock);
        }
    }

    private function validateWebMappingPaths(array $next): void
    {
        $old = [];
        foreach (json_decode($this->ReadPropertyString('Roots'), true, 32, JSON_THROW_ON_ERROR) as $root) {
            $old[$root['TargetFolder']][$root['LocalRootID']] = $root['RemoteRootID'];
        }
        $moves = [];
        foreach (json_decode($next['Properties']['Roots'], true, 32, JSON_THROW_ON_ERROR) as $root) {
            $previous = $old[$root['TargetFolder']][$root['LocalRootID']] ?? null;
            if ($previous !== $root['RemoteRootID']) {
                $moves[$root['TargetFolder']][$root['LocalRootID']] = $root['RemoteRootID'];
            }
        }
        $rows = json_decode($next['Attributes']['SyncListCache'], true, 32, JSON_THROW_ON_ERROR);
        $active = [];
        foreach (json_decode($this->ReadAttributeString('SyncListCache'), true, 32, JSON_THROW_ON_ERROR) as $row) {
            if (!empty($row['Active'])) $active[$row['Folder']][$row['LocalRootID']][$row['ObjectID']] = true;
        }
        $pathsByFolder = [];
        foreach ($moves as $folder => $rootMap) {
            foreach ($rootMap as $remoteRoot) $pathsByFolder[$folder][] = ['root' => $remoteRoot, 'id' => 0, 'path' => []];
        }
        foreach ($rows as $row) {
            $folder = $row['Folder'];
            $source = $row['LocalRootID'];
            $id = $row['ObjectID'];
            $moving = isset($moves[$folder][$source]);
            $existingRoot = $old[$folder][$source] ?? null;
            if (!$moving && (!$existingRoot || empty($row['Active']) || isset($active[$folder][$source][$id]))) continue;
            if (!empty($row['Delete'])) throw new RuntimeException('Clear pending deletion selections before moving a root.');
            $parts = [];
            for ($object = $id; $object !== $source && IPS_ObjectExists($object) && count($parts) < 64; $object = IPS_GetParent($object)) {
                $parts[] = IPS_GetName($object);
            }
            if ($object !== $source || !$parts) throw new RuntimeException('A selected variable moved or is missing.');
            $pathsByFolder[$folder][] = ['root' => $moves[$folder][$source] ?? $existingRoot, 'id' => $id, 'path' => array_reverse($parts)];
        }
        $nextTargets = array_column(json_decode($next['Properties']['Targets'], true, 32, JSON_THROW_ON_ERROR), null, 'Name');
        foreach ($pathsByFolder as $folder => $paths) {
            $target = $this->GetTargetConfig($folder);
            if (($nextTargets[$folder] ?? null) != $target ||
                $next['Properties']['LocalPasswordModuleID'] !== $this->ReadPropertyInteger('LocalPasswordModuleID')) {
                throw new RuntimeException('Save connection settings separately before changing destination paths.');
            }
            $peer = $target ? $this->inspectionPeer($target) : null;
            if (!$peer) throw new RuntimeException('Verify the configured receiver before saving new destination paths.');
            if (count($paths) > 1000) throw new RuntimeException('Save destination paths in smaller groups.');
            foreach (array_chunk($paths, 100) as $batch) $this->inspectPeer($target, $peer, 'validate', paths: $batch);
        }
    }

    private function administrationTree(array $query): array
    {
        $folder = $query['folder'] ?? null;
        $side = $query['side'] ?? null;
        if (!is_string($folder) || !in_array($side, ['local', 'remote'], true) || !$target = $this->GetTargetConfig($folder)) {
            throw new RuntimeException('Select a configured route.');
        }
        $integers = [];
        foreach (['parent', 'after', 'id'] as $field) {
            $value = $query[$field] ?? '0';
            if (!is_string($value) || !preg_match('/^\d{1,9}$/D', $value)) throw new RuntimeException('Invalid tree object ID.');
            $integers[] = (int) $value;
        }
        [$parent, $after, $object] = $integers;
        $picker = ($query['scope'] ?? null) === 'picker';
        $name = $query['query'] ?? '';
        if (!is_string($name) || strlen($name) > 128) throw new RuntimeException('Invalid object name search.');
        $roots = array_filter(json_decode($this->ReadPropertyString('Roots'), true, 32, JSON_THROW_ON_ERROR),
            static fn(array $root): bool => $root['TargetFolder'] === $folder);
        if ($side === 'local') {
            return $name !== '' ? RemoteSyncObjectTree::search($name, $after) :
                RemoteSyncObjectTree::read($picker ? [] : array_column($roots, 'LocalRootID'), $parent, $after, $object, $picker);
        }
        $peer = $this->inspectionPeer($target);
        if (!$peer) return ['nodes' => [], 'next' => null, 'unavailable' => 'Live tree unavailable. Use the configured destination IDs.'];
        $key = 'RS_Tree_' . hash('sha256', $folder);
        $operation = $name !== '' ? 'search' : ($picker ? 'picker' : 'tree');
        $request = [$this->inspectionKey($peer), $operation, $parent, $after, $object, $name];
        $cached = json_decode($this->GetBuffer($key), true);
        if (($cached['request'] ?? null) === $request && time() - $cached['at'] < 30) return $cached['result'];
        try {
            $result = $this->inspectPeer($target, $peer, $operation, $parent, $after, $object, query: $name);
            $items = $result[$name === '' ? 'nodes' : 'paths'] ?? null;
            if (!is_array($items) || count($items) > 100) throw new RuntimeException('Invalid receiver tree.');
            $this->SetBuffer($key, json_encode(['request' => $request, 'at' => time(), 'result' => $result], JSON_THROW_ON_ERROR));
            return $result;
        } catch (Throwable $failure) {
            if ($failure->getCode() === -32601) return ['nodes' => [], 'next' => null, 'unavailable' => 'This receiver does not support live tree browsing.'];
            if (($cached['request'] ?? null) === $request && $this->inspectionPeer($target) === $peer) {
                return $cached['result'] + ['staleSince' => $cached['at']];
            }
            return ['nodes' => [], 'next' => null, 'unavailable' => 'Receiver metadata is unavailable. Try again.'];
        }
    }

    private function connectionSummary(): array
    {
        $routes = [];
        $roots = [];
        $active = [];
        $retrying = [];
        $retry = $this->retryState();
        if ($retry) {
            foreach ($this->lanes() as $key => $lane) {
                if (isset($retry[$key])) {
                    $retrying[$lane['folder']] = $retry[$key]['reason'] ?? ($retrying[$lane['folder']] ?? 'unavailable');
                }
            }
        }
        foreach (json_decode($this->ReadPropertyString('Roots'), true, 32, JSON_THROW_ON_ERROR) as $root) {
            $folder = $root['TargetFolder'];
            $roots[$folder] = ($roots[$folder] ?? 0) + 1;
        }
        foreach (json_decode($this->ReadAttributeString('SyncListCache'), true, 64, JSON_THROW_ON_ERROR) as $row) {
            if (empty($row['Active']) || !empty($row['Delete'])) continue;
            $folder = $row['Folder'];
            $active[$folder] = ($active[$folder] ?? 0) + 1;
        }
        foreach (json_decode($this->ReadPropertyString('Targets'), true, 32, JSON_THROW_ON_ERROR) as $target) {
            $peer = $this->inspectionPeer($target);
            $key = hash('sha256', $target['Name']);
            $identity = $peer ? $this->inspectionKey($peer) : null;
            $check = json_decode($this->GetBuffer('RS_Health_' . $key), true);
            $delivery = json_decode($this->GetBuffer('RS_Ack_' . $key), true);
            $setupIssue = json_decode($this->GetBuffer('RS_SetupIssue_' . $key), true);
            $host = $peer ? parse_url($peer['endpoint'], PHP_URL_HOST) : null;
            $routes[] = [
                'folder' => $target['Name'],
                'receiver' => $peer['receiver'] ?? null,
                'endpoint' => $peer['endpoint'] ?? null,
                'roots' => $roots[$target['Name']] ?? 0,
                'activeSelections' => $active[$target['Name']] ?? 0,
                'deliveryRetrying' => isset($retrying[$target['Name']]),
                'deliveryRetryReason' => $retrying[$target['Name']] ?? null,
                'receiverSetupIssue' => isset($setupIssue['route']) && $setupIssue['route'] === $this->inspectionRoute($target)
                    ? ($setupIssue['reason'] ?? null) : null,
                'type' => $host ? (str_ends_with(strtolower($host), '.ipmagic.de') ? 'IPMagic' : 'Own domain') : null,
                'lastDelivery' => $identity && ($delivery['identity'] ?? null) === $identity ? ($delivery['at'] ?? null) : null,
                'lastSynchronized' => $identity && ($delivery['identity'] ?? null) === $identity ? ($delivery['synchronized'] ?? null) : null,
                'lastDeliveryRejected' => $identity && ($delivery['identity'] ?? null) === $identity ? ($delivery['unacknowledged'] ?? 0) : 0,
                'lastReceiverCheck' => $identity && ($check['identity'] ?? null) === $identity ? ($check['check'] ?? null) : null
            ];
        }
        return $routes;
    }

    private function recordDeliveryEvidence(string $folder, array $target, int $receiver, array $batch, array $accepted): void
    {
        $peer = $this->inspectionPeer($target);
        if (!$peer || $peer['receiver'] !== $receiver) return;
        $key = 'RS_Ack_' . hash('sha256', $folder);
        $lock = $key . '_' . $this->InstanceID;
        if (!IPS_SemaphoreEnter($lock, 1000)) return;
        try {
            $identity = $this->inspectionKey($peer);
            $record = json_decode($this->GetBuffer($key), true);
            if (($record['identity'] ?? null) !== $identity) $record = ['identity'=>$identity];
            $now = time();
            if ($accepted) $record['at'] = $now;
            $record['unacknowledged'] = count($batch) - count($accepted);
            $variables = [];
            foreach ($batch as $item) {
                if (isset($accepted[$item['EventID']]) && empty($item['Delete'])) {
                    $id = (int) $item['LocalID'];
                    $variables[$id] = ['id'=>$id, 'name'=>substr((string) ($item['Name'] ?? ''), 0, 96)];
                }
            }
            if ($variables) {
                $record['synchronized'] = ['at'=>$now, 'count'=>count($variables), 'sample'=>array_slice(array_values($variables), 0, 5)];
            }
            $this->SetBuffer($key, json_encode($record, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
        } finally {
            IPS_SemaphoreLeave($lock);
        }
    }

    private function isRouteIdle(string $folder): bool
    {
        $retry = $this->retryState();
        foreach ($this->lanes() as $key => $lane) {
            if ($lane['folder'] !== $folder) continue;
            if (isset($retry[$key])) return false;
            $worker = 'RS_Lock_' . $this->InstanceID . '_' . $key;
            if (!IPS_SemaphoreEnter($worker, 0)) return false;
            try {
                $queue = 'RS_Queue_' . $this->InstanceID . '_' . $key;
                if (!IPS_SemaphoreEnter($queue, 0)) return false;
                try {
                    $meta = $this->laneMeta($key);
                    if ($meta['normal'] || $meta['scheduled'] || $this->journal($folder, $lane['lane'])->summary()['count']) return false;
                } finally {
                    IPS_SemaphoreLeave($queue);
                }
            } finally {
                IPS_SemaphoreLeave($worker);
            }
        }
        return true;
    }

    private function receiverFailureCode(Throwable $failure): string
    {
        $message = $failure->getMessage();
        return match (true) {
            preg_match('/cURL [56]\)/', $message) === 1 => 'dns_error',
            str_contains($message, 'cURL 7)') => 'connect_error',
            str_contains($message, 'cURL 28)') => 'timeout',
            preg_match('/cURL (?:35|51|58|60|77|83|90|91)\)/', $message) === 1 => 'tls_error',
            preg_match('/HTTP (?:401|403)\./', $message) === 1 => 'authentication_error',
            str_contains($message, 'HTTP 404.') => 'api_not_found',
            str_contains($message, 'HTTP 429.') => 'server_busy',
            preg_match('/HTTP 5\d\d\./', $message) === 1 => 'server_error',
            in_array($failure->getCode(), [-32601, -44001], true) ||
                str_contains($message, 'does not contain RemoteSync Receiver') => 'unsupported',
            str_contains($message, 'Receiver identity mismatch') ||
                str_contains($message, 'companion ident belongs') => 'identity_mismatch',
            str_contains($message, 'Secrets') || str_contains($message, 'Connection secret') => 'connection_settings',
            str_contains($message, 'invalid JSON') || str_contains($message, 'Invalid JSON-RPC') ||
                str_contains($message, 'Invalid receiver inspection response') ||
                str_contains($message, 'Invalid delivery acknowledgement') => 'unexpected_response',
            preg_match('/HTTP 4\d\d\./', $message) === 1 || str_contains($message, 'Remote API rejected') => 'api_rejected',
            default => 'unavailable'
        };
    }

    private function restartIdleIntervals(): void
    {
        foreach ($this->GetBufferList() as $key) {
            if (!str_starts_with($key, 'RS_Health_')) continue;
            $record = json_decode($this->GetBuffer($key), true);
            if (!is_array($record)) continue;
            unset($record['idleSince']);
            $this->SetBuffer($key, json_encode($record, JSON_THROW_ON_ERROR));
        }
    }

    public function CheckIdleReceivers(): void
    {
        if (IPS_GetKernelRunlevel() !== KR_READY || !$this->ReadPropertyBoolean('SyncEnabled')) return;
        $interval = $this->ReadPropertyInteger('IdleCheckInterval');
        if (!$interval) return;
        $lock = 'RS_HealthTick_' . $this->InstanceID;
        if (!IPS_SemaphoreEnter($lock, 0)) return;
        try {
            $probed = false;
            foreach (json_decode($this->ReadPropertyString('Targets'), true, 32, JSON_THROW_ON_ERROR) as $target) {
                $peer = $this->inspectionPeer($target);
                if (!$peer) continue;
                $suffix = hash('sha256', $target['Name']);
                $key = 'RS_Health_' . $suffix;
                $identity = $this->inspectionKey($peer);
                $record = json_decode($this->GetBuffer($key), true);
                if (($record['identity'] ?? '') !== $identity) $record = ['identity' => $identity];
                $now = time();
                if (!$this->isRouteIdle($target['Name'])) {
                    unset($record['idleSince']);
                    $this->SetBuffer($key, json_encode($record, JSON_THROW_ON_ERROR));
                    continue;
                }
                $record['idleSince'] ??= $now;
                $ack = json_decode($this->GetBuffer('RS_Ack_' . $suffix), true);
                $lastAck = ($ack['identity'] ?? '') === $identity ? ($ack['at'] ?? 0) : 0;
                if ($probed || $now - max($record['idleSince'], $lastAck) < $interval || ($record['next'] ?? 0) > $now) {
                    $this->SetBuffer($key, json_encode($record, JSON_THROW_ON_ERROR));
                    continue;
                }
                $probed = true;
                try {
                    $result = $this->inspectPeer($target, $peer, 'health');
                    if (($result['version'] ?? null) !== 1 || ($result['receiver'] ?? null) !== $peer['receiver']) {
                        throw new RuntimeException('Receiver identity mismatch.');
                    }
                    $status = 'reachable';
                } catch (Throwable $failure) {
                    if ($failure->getCode() === 409) continue;
                    $status = $this->receiverFailureCode($failure);
                }
                if ($this->inspectionPeer($target) !== $peer || !$this->ReadPropertyBoolean('SyncEnabled')) continue;
                $record['failures'] = $status === 'reachable' ? 0 : min(5, ($record['failures'] ?? 0) + 1);
                if ($status === 'reachable') $record['lastSuccess'] = time();
                $record['next'] = time() + $interval * (2 ** $record['failures']);
                if (($record['check']['status'] ?? null) !== $status) {
                    $this->Log('Receiver check for ' . $target['Name'] . ': ' . $status, KL_MESSAGE);
                }
                $record['check'] = ['at' => time(), 'status' => $status, 'lastSuccess' => $record['lastSuccess'] ?? null];
                $this->SetBuffer($key, json_encode($record, JSON_THROW_ON_ERROR));
            }
        } catch (Throwable $failure) {
            $this->Log('Could not read the idle receiver check state.', KL_MESSAGE);
        } finally {
            IPS_SemaphoreLeave($lock);
        }
    }
}
