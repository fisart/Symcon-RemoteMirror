<?php
declare(strict_types=1);

trait RemoteSyncProvision
{
    private const RECEIVER_MODULE = '{D07F247A-9FC0-49BF-961D-D2D54D0B9648}';

    private function receiverFor(string $folder, array $target, ?array $draft = null): array
    {
        $source = $this->ReadAttributeString('SourceIdentity');
        $maps = [];
        $localMappings = [];
        $missingSourceRoot = false;
        foreach (json_decode($draft['Properties']['Roots'] ?? $this->ReadPropertyString('Roots'), true, 64, JSON_THROW_ON_ERROR) as $root) {
            if ($root['TargetFolder'] !== $folder) continue;
            $localRoot = (int)$root['LocalRootID'];
            if (!IPS_ObjectExists($localRoot)) {
                $this->logPausedMapping($folder, 'source root', $localRoot, (int)$root['RemoteRootID']);
                $missingSourceRoot = true;
                continue;
            }
            $mapping = hash('sha256', $folder . '|' . $localRoot . '|' . (int)$root['RemoteRootID']);
            $maps[$mapping] = (int)$root['RemoteRootID'];
            $localMappings[$localRoot] = $mapping;
        }
        $actionMappings = [];
        foreach (json_decode($draft['Attributes']['SyncListCache'] ?? $this->ReadAttributeString('SyncListCache'), true, 64, JSON_THROW_ON_ERROR) as $row) {
            if ($row['Folder'] === $folder && !empty($row['Active']) && !empty($row['Action']) && IPS_ObjectExists((int)$row['ObjectID'])) {
                $mapping = $localMappings[(int)$row['LocalRootID']] ?? null;
                if ($mapping !== null) $actionMappings[$mapping] = true;
            }
        }
        $settings = [
            'actions' => false,
            'key' => $this->ReadPropertyString('LocalServerKey'), 'maps' => $maps,
            'scriptRoot' => (int)$target['RemoteScriptRootID'], 'secrets' => (int)$target['RemoteSecretsID'],
            'timeout' => $this->ReadPropertyInteger('RequestTimeout')
        ];
        $fingerprint = hash('sha256', json_encode([$target, $settings, $actionMappings, $missingSourceRoot, $this->rpcClient->endpoint(), $source], JSON_THROW_ON_ERROR));
        $key = 'Companion_' . hash('sha256', $folder);
        $lock = 'RS_Setup_' . $this->InstanceID . '_' . hash('sha256', $folder);
        if (!IPS_SemaphoreEnter($lock, 10000)) throw new RuntimeException('Destination setup is busy.');
        try {
            $cache = json_decode($this->GetBuffer($key), true);
            if (($cache['signature'] ?? '') === $fingerprint && isset($cache['maps'])
                && (!$cache['recheckAt'] || $cache['recheckAt'] > time())) {
                if ($draft === null) $this->rememberInspectionPeer($target, $cache['id']);
                return $cache;
            }

            $available = [];
            foreach (array_unique($maps) as $remoteRoot) {
                $exists = $this->rpcClient->IPS_ObjectExists($remoteRoot);
                if (!is_bool($exists)) throw new RuntimeException('Cannot verify remote root #' . $remoteRoot . '.');
                $available[$remoteRoot] = $exists;
                if (!$exists) $this->logPausedMapping($folder, 'destination root', $remoteRoot);
            }
            $settings['maps'] = array_filter($maps, static fn(int $root): bool => $available[$root]);
            $settings['actions'] = (bool)array_intersect_key($actionMappings, $settings['maps']);
            $recheckAt = $missingSourceRoot || count($settings['maps']) !== count($maps) ? time() + 30 : 0;
            if (($cache['signature'] ?? '') === $fingerprint && ($cache['maps'] ?? null) === $settings['maps']) {
                $cache['recheckAt'] = $recheckAt;
                $this->SetBuffer($key, json_encode($cache, JSON_THROW_ON_ERROR));
                if ($draft === null) $this->rememberInspectionPeer($target, $cache['id']);
                return $cache;
            }

            $ident = 'RS_Companion_' . substr(hash('sha256', $source . '/' . $folder), 0, 32);
            $id = 0;
            foreach ($this->rpcClient->IPS_GetChildrenIDs($settings['scriptRoot']) as $child) {
                $object = $this->rpcClient->IPS_GetObject($child);
                if ($object['ObjectIdent'] !== $ident) continue;
                if ($object['ObjectType'] !== 1 || strtoupper($this->rpcClient->IPS_GetInstance($child)['ModuleInfo']['ModuleID']) !== self::RECEIVER_MODULE) {
                    throw new RuntimeException('Destination companion ident belongs to another object.');
                }
                $id = $child;
                break;
            }
            if (!$id) {
                if (!in_array(self::RECEIVER_MODULE, array_map('strtoupper', $this->rpcClient->IPS_GetModuleList()), true)) {
                    throw new RuntimeException('Destination library does not contain RemoteSync Receiver. Upgrade the RemoteSync library on that installation.');
                }
                // Recover an interrupted attachment before creating another instance.
                foreach ($this->rpcClient->IPS_GetInstanceListByModuleID(self::RECEIVER_MODULE) as $candidate) {
                    $object = $this->rpcClient->IPS_GetObject($candidate);
                    if ($object['ParentID'] === 0 && $object['ObjectIdent'] === $ident) { $id = $candidate; break; }
                }
                if (!$id) {
                    $id = $this->rpcClient->IPS_CreateInstance(self::RECEIVER_MODULE);
                    if (!$id || $this->rpcClient->IPS_SetIdent($id, $ident) === false) throw new RuntimeException('Could not identify new companion.');
                }
                if ($this->rpcClient->IPS_SetName($id, 'RemoteSync Receiver ' . $folder) === false ||
                    $this->rpcClient->IPS_SetParent($id, $settings['scriptRoot']) === false) throw new RuntimeException('Could not attach destination companion.');
            }
            $context = 'RSR_Configure on receiver #' . $id;
            $this->Log('Destination ' . $folder . ': calling ' . $context . '.');
            $reply = $this->rpcClient->RSR_Configure($id, $source, json_encode($settings, JSON_THROW_ON_ERROR));
            // Symcon can serialize the receiver's integer return value as a string over JSON-RPC.
            if ($reply !== 2 && $reply !== '2') {
                $detail = get_debug_type($reply);
                if (is_int($reply) || is_float($reply) || is_bool($reply)) {
                    $detail .= ' (' . json_encode($reply, JSON_PRESERVE_ZERO_FRACTION) . ')';
                } elseif (is_string($reply)) {
                    $detail .= preg_match('/\A[+-]?[0-9]{1,6}\z/', $reply)
                        ? ' (' . json_encode($reply) . ')'
                        : ' (' . strlen($reply) . ' bytes)';
                }
                throw new RuntimeException($context . ' returned ' . $detail . '. Expected int (2) or string ("2").');
            }
            $setup = ['signature' => $fingerprint, 'id' => $id, 'maps' => $settings['maps'], 'recheckAt' => $recheckAt];
            $this->SetBuffer($key, json_encode($setup, JSON_THROW_ON_ERROR));
            if ($draft === null) $this->rememberInspectionPeer($target, $id);
            $detail = $reply === 2 ? 'int (2)' : 'string ("2")';
            $this->Log('Destination ' . $folder . ': ' . $context . ' returned ' . $detail . '.');
            return $setup;
        } finally { IPS_SemaphoreLeave($lock); }
    }

    public function ProvisionTargets(): void
    {
        $this->SetTimerInterval('ProvisionTargets', 0);
        if (IPS_GetKernelRunlevel() !== KR_READY || !$this->ReadPropertyBoolean('SyncEnabled')) return;
        $startupRetry = $this->secretsStartupRetryInterval();
        if ($startupRetry > 0) {
            $this->SetTimerInterval('ProvisionTargets', $startupRetry);
            return;
        }
        $retry = false;
        foreach (json_decode($this->ReadPropertyString('Targets'), true) ?: [] as $target) {
            try {
                if (!$this->InitConnectionForFolder($target)) throw new RuntimeException('Check the target Secrets reference and HTTPS endpoint.');
                $setup = $this->receiverFor($target['Name'], $target);
                $retry = $retry || $setup['recheckAt'] > 0;
            } catch (Throwable $e) {
                $this->SetBuffer('RS_SetupIssue_' . hash('sha256', $target['Name']), json_encode([
                    'route'=>$this->inspectionRoute($target), 'reason'=>$this->receiverFailureCode($e)
                ], JSON_THROW_ON_ERROR));
                $this->Log('Destination ' . $target['Name'] . ': ' . $e->getMessage(), KL_ERROR);
                $retry = true;
            }
        }
        if ($retry) $this->SetTimerInterval('ProvisionTargets', 60000);
    }

    private function secretsStartupRetryInterval(): int
    {
        $vault = $this->ReadPropertyInteger('LocalPasswordModuleID');
        if ($vault <= 0 || !function_exists('SEC_GetReplacementInfo')) return 0;

        // Share one readiness probe between the provisioning and delivery timers.
        $boot = IPS_GetKernelStartTime();
        $state = json_decode($this->GetBuffer('RS_SecretsStartup'), true);
        if (($state['boot'] ?? 0) !== $boot || ($state['vault'] ?? 0) !== $vault) $state = [];
        $retry = $state['retry'] ?? 0;
        $now = microtime(true);
        if (isset($state['retry']) && ($retry === 0 || $now < $state['next'])) return $retry;

        $earlyStartup = $now - $boot < 60;
        $info = [];
        if ($earlyStartup || $retry > 0) {
            try {
                if (IPS_InstanceExists($vault) && strtoupper(IPS_GetInstance($vault)['ModuleInfo']['ModuleID'] ?? '') === RemoteSyncSecrets::OLD) {
                    $info = json_decode(SEC_GetReplacementInfo($vault), true, 32, JSON_THROW_ON_ERROR);
                }
            } catch (Throwable $error) {
                // Let the normal connection path report errors without a startup readiness code.
            }
        }

        $waiting = in_array($info['code'] ?? '', ['BACKEND_NOT_READY', 'NO_READY_BACKEND'], true);
        if ($waiting && $retry === 0) $this->LogMessage('Waiting for the Secrets backend to become ready.', KL_MESSAGE);
        $retry = $waiting ? ($earlyStartup ? 1000 : 5000) : 0;
        $this->SetBuffer('RS_SecretsStartup', json_encode([
            'boot' => $boot, 'vault' => $vault, 'retry' => $retry, 'next' => $now + $retry / 1000
        ], JSON_THROW_ON_ERROR));
        return $retry;
    }
}
