<?php
declare(strict_types=1);

trait RemoteSyncRouteWizard
{
    private function routeWizardSourceTree(array $query): array
    {
        $ids = [];
        foreach (['parent', 'after', 'object'] as $field) {
            $value = $query[$field] ?? '0';
            if (!is_string($value) || !preg_match('/^\d{1,5}$/D', $value)) throw new RuntimeException('Invalid local object ID.');
            $ids[] = (int) $value;
        }
        [$parent, $after, $object] = $ids;
        $result = RemoteSyncObjectTree::read([], $parent, $after, $object, true);
        foreach ($result['nodes'] as &$node) $node['selectable'] = in_array($node['type'], [0, 1], true);
        unset($node);
        if ($object) return ['path' => $result['nodes'], 'ancestor' => 0];
        $result['nodes'] = array_values(array_filter($result['nodes'], static fn(array $node): bool => $node['selectable']));
        return $result;
    }

    private function routeWizardReadiness(string $export, $revision): array
    {
        $delivery = json_decode($this->GetDeliveryStatus(), true, 64, JSON_THROW_ON_ERROR);
        $ordinary = array_sum(array_column($delivery['lanes'], 'normalPending'));
        $history = array_sum(array_column($delivery['lanes'], 'historyPending'));
        $blockers = [];
        if (!is_string($revision) || !hash_equals(hash('sha256', $export), $revision)) {
            $blockers[] = ['problem'=>'The sender configuration changed.', 'action'=>'Reopen the wizard to use the current configuration.'];
        }
        if (IPS_HasChanges($this->InstanceID)) {
            $blockers[] = ['problem'=>'The Symcon console has unsaved changes.', 'action'=>'Apply or discard them in the console, then check again.'];
        }
        if ($ordinary || $history) {
            $blockers[] = ['problem'=>"Delivery still has $ordinary ordinary and $history Full History items.",
                'action'=>'Wait for both delivery queues to empty, then check again.'];
        }
        return ['blockers' => $blockers, 'capture' => $this->ReadPropertyBoolean('SyncEnabled'),
            'ordinary' => $ordinary, 'history' => $history];
    }

    private function routeWizardDraft(array $config, array $body): array
    {
        $name = $body['name'] ?? null;
        $key = $body['key'] ?? null;
        $folder = $body['folder'] ?? null;
        $source = $body['source'] ?? null;
        $destination = $body['destination'] ?? null;
        $secrets = $body['secrets'] ?? 0;
        $variables = $body['variables'] ?? null;
        if (!is_string($name) || trim($name) === '' || strlen($name) > 120 || !is_string($key) || $key === '' ||
            !is_int($secrets) || $secrets < 0 || $secrets > 99999 || !is_array($variables) ||
            !array_is_list($variables) || !$variables || count($variables) > 999) {
            throw new RuntimeException('Enter a route name, choose a server, and select between 1 and 999 variables.');
        }
        foreach ([$folder, $source, $destination] as $id) {
            if (!is_int($id) || $id < 10000 || $id > 99999) throw new RuntimeException('Choose the receiver, source and destination folders.');
        }
        $name = trim($name);
        if (!IPS_ObjectExists($source) || !in_array(IPS_GetObject($source)['ObjectType'], [0, 1], true)) {
            throw new RuntimeException('The local source folder no longer exists.');
        }
        $targets = json_decode($config['Properties']['Targets'], true, 32, JSON_THROW_ON_ERROR);
        if (in_array($name, array_column($targets, 'Name'), true)) throw new RuntimeException('A target with that name already exists.');
        $roots = json_decode($config['Properties']['Roots'], true, 32, JSON_THROW_ON_ERROR);
        $rows = json_decode($config['Attributes']['SyncListCache'], true, 32, JSON_THROW_ON_ERROR);
        $target = ['Name'=>$name, 'RemoteKey'=>$key, 'RemoteScriptRootID'=>$folder, 'RemoteSecretsID'=>$secrets];
        $targets[] = $target;
        $roots[] = ['TargetFolder'=>$name, 'LocalRootID'=>$source, 'RemoteRootID'=>$destination];
        $paths = [['root'=>$destination, 'id'=>0, 'path'=>[]]];
        $seen = [];
        foreach ($variables as $id) {
            if (!is_int($id) || isset($seen[$id]) || !IPS_ObjectExists($id) || IPS_GetObject($id)['ObjectType'] !== 2) {
                throw new RuntimeException('A selected variable is missing or repeated. Check the variable list.');
            }
            $seen[$id] = true;
            $path = [];
            for ($cursor = $id; $cursor !== $source && IPS_ObjectExists($cursor) && count($path) < 64; $cursor = IPS_GetParent($cursor)) {
                $path[] = IPS_GetName($cursor);
            }
            if ($cursor !== $source || !$path) throw new RuntimeException('A selected variable moved outside the source folder.');
            $rows[] = ['Folder'=>$name, 'LocalRootID'=>$source, 'ObjectID'=>$id, 'Name'=>$path[0], 'Active'=>true,
                'FullHistory'=>false, 'Immediate'=>false, 'Action'=>false, 'Delete'=>false];
            $paths[] = ['root'=>$destination, 'id'=>$id, 'path'=>array_reverse($path)];
        }
        $config['Properties']['Targets'] = json_encode($targets, JSON_THROW_ON_ERROR);
        $config['Properties']['Roots'] = json_encode($roots, JSON_THROW_ON_ERROR);
        $config['Attributes']['SyncListCache'] = json_encode($rows, JSON_THROW_ON_ERROR);
        return [$config, $target, $destination, $paths];
    }

    private function routeWizard(array $body, bool $apply): array
    {
        $lock = 'RS_RouteWizard_' . $this->InstanceID;
        if (!IPS_SemaphoreEnter($lock, 0)) throw new RuntimeException('Another route review or save is running.');
        try {
            $export = $this->ExportConfig();
            $status = $this->routeWizardReadiness($export, $body['revision'] ?? null);
            if ($status['blockers']) return $status;
            $blocked = static function (string $problem, string $action) use ($status): array {
                $status['blockers'][] = ['problem'=>$problem, 'action'=>$action];
                return $status;
            };
            if ($apply && $status['capture'] && ($body['pause'] ?? false) !== true) {
                return $blocked('Capture is enabled on this sender.', 'Check again, then use Pause and apply route.');
            }
            [$draft, $target, $destination, $paths] = $this->routeWizardDraft(
                json_decode($export, true, 64, JSON_THROW_ON_ERROR), $body);
            $json = json_encode($draft, JSON_THROW_ON_ERROR);
            $this->validatedConfig($json);
            $id = (int) $draft['Properties']['LocalPasswordModuleID'];
            $key = $target['RemoteKey'];
            $resolved = RemoteSyncSystemAccess::resolve($id, $key);
            $connection = $resolved['connection'];
            $ticket = $this->wizardFolderTicket($id, $key, $connection['url'], $body['csrf']);
            if (!is_string($body['ticket'] ?? null) || !hash_equals($ticket, $body['ticket'])) {
                throw new RuntimeException('Verify the selected server again before saving.');
            }
            $remote = static fn(string $method, array $params = []) =>
                RemoteSyncConnectionV2::call($connection, $method, $params, 2, null, true);
            $server = $remote('IPS_GetName', [0]);
            if (!is_string($server) || $server === '' || ($resolved['server'] && $resolved['server'] !== $server)) {
                throw new RuntimeException('The destination server identity could not be verified.');
            }
            $modules = $remote('IPS_GetModuleList');
            if (!is_array($modules) || !in_array(self::RECEIVER_MODULE, array_map('strtoupper', $modules), true)) {
                return $blocked("RemoteSync Receiver is missing on $server.", 'Install RemoteSync there through Symcon Module Control, then check again.');
            }
            foreach (['Receiver folder' => $target['RemoteScriptRootID'], 'Destination folder' => $destination] as $label => $folder) {
                $step = $label === 'Receiver folder' ? 'Receiver setup' : 'Folder pair';
                try {
                    $object = $remote('IPS_GetObject', [$folder]);
                } catch (RuntimeException $error) {
                    if ($error->getCode() !== -32603) {
                        return $blocked("Could not verify $label #$folder on $server.",
                            'Check the remote connection and its object-tree permissions, then check again.');
                    }
                    return $blocked("$label #$folder could not be found on $server.",
                        "Go back to $step and select a folder from the remote tree.");
                }
                if (!in_array($object['ObjectType'] ?? null, [0, 1], true)) {
                    return $blocked("$label #$folder on $server is not a category or instance.",
                        "Go back to $step and select an eligible folder.");
                }
            }
            try {
                $functions = $remote('IPS_GetFunctionListByModuleID', [self::RECEIVER_MODULE]);
            } catch (RuntimeException $error) {
                return $blocked("Could not verify mapping support on $server.",
                    'Check the selected connection and that its account can read RemoteSync module capabilities.');
            }
            if (!is_array($functions) || !in_array('RSR_ValidateMappingPaths', $functions, true)) {
                return $blocked("RemoteSync on $server does not support mapping validation.",
                    'Update RemoteSync there through Symcon Module Control, then check again.');
            }
            if ($target['RemoteSecretsID']) {
                $adapters = $remote('IPS_GetInstanceListByModuleID', [RemoteSyncSecrets::OLD]);
                if (!is_array($adapters) || !in_array($target['RemoteSecretsID'], $adapters, true)) {
                    throw new RuntimeException('The selected remote Secrets Manager instance is unavailable.');
                }
            }
            if (!$apply) return $status;

            if (!$this->InitConnectionForFolder($target) || $this->rpcClient->endpoint() !== $connection['url']) {
                throw new RuntimeException('The destination connection changed. Verify the selected server again.');
            }
            $client = $this->rpcClient;
            $setup = $this->receiverFor($target['Name'], $target, $draft);
            foreach (array_chunk($paths, 100) as $batch) {
                try {
                    $client->validateMappingPaths($setup['id'], $this->ReadAttributeString('SourceIdentity'), $batch);
                } catch (RuntimeException $error) {
                    return $blocked("Receiver #{$setup['id']} on $server could not validate the selected variable paths.",
                        'Check the destination folder for conflicting objects, or choose another folder before trying again.');
                }
            }
            $saved = $this->importNative($json, $body['revision'], ($body['pause'] ?? false) === true);
            if (!$saved['status']) {
                throw new RuntimeException('The receiver was prepared, but the route was not saved. ' . implode(' ', $saved['messages']));
            }
            $this->rpcClient = $client;
            $this->rememberInspectionPeer($target, $setup['id']);
            return ['name'=>$target['Name'], 'receiver'=>$setup['id']];
        } finally {
            IPS_SemaphoreLeave($lock);
        }
    }
}
