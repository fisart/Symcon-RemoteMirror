<?php
declare(strict_types=1);
require_once __DIR__ . '/../libs/Journal.php';
require_once __DIR__ . '/../libs/Transport.php';
require_once __DIR__ . '/../libs/ObjectTree.php';

class RemoteSyncReceiver extends IPSModule
{
    public function Create()
    {
        parent::Create();
        $this->RegisterAttributeString('Binding', '{}');
        $this->RegisterPropertyBoolean('DebugMode', false);
        $this->MaintainVariable('Debug', 'Debug log', 3, '', 900, true);
    }

    public function ApplyChanges()
    {
        parent::ApplyChanges();
        $this->SetBuffer('BatchSeen', '');
        if (IPS_GetKernelRunlevel() !== KR_READY) return;
        try {
            $binding = $this->binding();
            $this->logReceiver($binding
                ? 'Receiver ready. Configured mapping count is ' . count($binding['maps']) . '. Waiting for a batch.'
                : 'Receiver ready. Waiting for the sender to configure it.');
        } catch (Throwable) {
            $this->logReceiver('Receiver could not read its saved binding.');
        }
    }

    private function binding(): array
    {
        return json_decode($this->ReadAttributeString('Binding'), true, 64, JSON_THROW_ON_ERROR);
    }

    private function withLock(string $name, callable $operation)
    {
        $global = str_starts_with($name, 'root_') || $name === 'profiles';
        $lock = 'RSR_' . ($global ? '' : $this->InstanceID . '_') . $name;
        if (!IPS_SemaphoreEnter($lock, 10000)) throw new RuntimeException('Receiver busy.');
        try { return $operation(); } finally { IPS_SemaphoreLeave($lock); }
    }

    /** Called by the sender over the existing authenticated Symcon JSON-RPC connection. */
    public function Configure(string $Source, string $Settings): int
    {
        $stage = 'acquiring the setup lock';
        try {
            $reply = $this->withLock('setup', function () use ($Source, $Settings, &$stage) {
                $stage = 'validating the sender and roots';
                $new = json_decode($Settings, true, 32, JSON_THROW_ON_ERROR);
                $old = $this->binding();
                if (!preg_match('/^[a-f0-9]{32}$/D', $Source) || ($old && $old['source'] !== $Source)) throw new RuntimeException('Receiver belongs to another sender.');
                if (!is_string($new['key'] ?? null) || !is_array($new['maps'] ?? null) || !is_int($new['secrets'] ?? null)
                    || ($new['scriptRoot'] ?? null) !== IPS_GetParent($this->InstanceID)) throw new RuntimeException('Invalid receiver configuration.');
                foreach ($new['maps'] as $mapping => $root) {
                    if (!preg_match('/^[a-f0-9]{64}$/D', $mapping) || !is_int($root) || $root <= 0
                        || (IPS_ObjectExists($root) && !in_array(IPS_GetObject($root)['ObjectType'], [0, 1], true))) {
                        throw new RuntimeException('Invalid remote root.');
                    }
                    // Receive checks the root again before writing any item. A deletion during setup
                    // can therefore leave this mapping paused without rejecting the other mappings.
                    if (!IPS_ObjectExists($root)) $this->logReceiver('Synchronization paused because destination root #' . $root . ' is missing.');
                }
                if (!empty($new['actions'])) {
                    $stage = 'checking reverse HTTPS';
                    $secret = SEC_GetSecret($new['secrets'], $new['key']);
                    $connection = RemoteSyncConnectionV2::credentials($secret);
                    $version = RemoteSyncConnectionV2::call($connection, 'IPS_GetKernelVersion', [], $new['timeout']);
                    if (!is_string($version) || $version === '') throw new RuntimeException('Cannot verify the reverse HTTPS endpoint.');
                }
                $stage = 'setting up the action adapter';
                $this->SetBuffer('LegacyIndex', '');
                $new['source'] = $Source;
                $new['gateway'] = $this->configureGateway($new['scriptRoot']);
                $stage = 'saving the receiver binding';
                $this->WriteAttributeString('Binding', json_encode($new, JSON_THROW_ON_ERROR));
                return 2;
            });
        } catch (Throwable $failure) {
            $this->logReceiver('RSR_Configure failed while ' . $stage . ' (' . get_class($failure) . ').');
            throw $failure;
        }
        $this->logReceiver('RSR_Configure saved the receiver binding and returned int (' . $reply . ').');
        return $reply;
    }

    /** Exposes bounded metadata for the already configured sender over authenticated JSON-RPC. */
    public function InspectRoute(string $Source, string $Operation, int $ParentID, int $AfterID, int $ObjectID): string
    {
        $binding = $this->binding();
        if (($binding['source'] ?? '') !== $Source || $Source === '' ||
            ($binding['scriptRoot'] ?? 0) !== IPS_GetParent($this->InstanceID)) {
            throw new RuntimeException('Receiver binding does not match this route.');
        }
        if ($Operation === 'health') {
            return json_encode(['version' => 1, 'receiver' => $this->InstanceID], JSON_THROW_ON_ERROR);
        }
        if (!in_array($Operation, ['tree', 'picker'], true) || min($ParentID, $AfterID, $ObjectID) < 0) {
            throw new RuntimeException('Unsupported receiver inspection request.');
        }
        $picker = $Operation === 'picker';
        return json_encode(RemoteSyncObjectTree::read($picker ? [] : array_values($binding['maps']), $ParentID, $AfterID, $ObjectID, $picker),
            JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    public function SearchRoute(string $Source, int $AfterID, string $Query): string
    {
        $binding = $this->binding();
        if (($binding['source'] ?? '') !== $Source || $Source === '' || $AfterID < 0 ||
            ($binding['scriptRoot'] ?? 0) !== IPS_GetParent($this->InstanceID)) {
            throw new RuntimeException('Receiver binding does not match this route.');
        }
        return json_encode(RemoteSyncObjectTree::search($Query, $AfterID), JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    public function ValidateMappingPaths(string $Source, string $MappingJSON): string
    {
        $binding = $this->binding();
        if (($binding['source'] ?? '') !== $Source || $Source === '' ||
            ($binding['scriptRoot'] ?? 0) !== IPS_GetParent($this->InstanceID)) {
            throw new RuntimeException('Receiver binding does not match this route.');
        }
        $mappings = json_decode($MappingJSON, true, 32, JSON_THROW_ON_ERROR);
        if (!is_array($mappings) || count($mappings) > 200 || strlen($MappingJSON) > 131072) {
            throw new RuntimeException('Too many paths for interactive validation.');
        }
        $childrenByName = [];
        foreach ($mappings as $mapping) {
            $root = $mapping['root'];
            if (!is_int($root) || !IPS_ObjectExists($root) || !in_array(IPS_GetObject($root)['ObjectType'], [0, 1], true)) {
                throw new RuntimeException('Destination folder no longer exists or has the wrong type.');
            }
            $parent = $root;
            foreach ($mapping['path'] as $index => $name) {
                if (!isset($childrenByName[$parent])) {
                    $children = IPS_GetChildrenIDs($parent);
                    if (count($children) > 2000 || count($childrenByName) >= 128) throw new RuntimeException('Destination is too large for interactive validation.');
                    $childrenByName[$parent] = [];
                    foreach ($children as $child) $childrenByName[$parent][IPS_GetName($child)][] = $child;
                }
                $matches = $childrenByName[$parent][$name] ?? [];
                if (!$matches) break;
                if (count($matches) !== 1) throw new RuntimeException('Destination path is ambiguous.');
                $parent = $matches[0];
                $object = IPS_GetObject($parent);
                if ($index === count($mapping['path']) - 1) {
                    $reference = 'RS_REF:' . $binding['key'] . ':' . $mapping['id'];
                    if ($object['ObjectType'] !== 2 || $object['ObjectInfo'] !== $reference) {
                        throw new RuntimeException('An existing object occupies the destination path.');
                    }
                } elseif (!in_array($object['ObjectType'], [0, 1], true)) {
                    throw new RuntimeException('Destination path conflicts with an existing object.');
                }
            }
        }
        return 'ok';
    }

    private function logReceiver(string $message): void
    {
        try {
            $this->LogMessage($message, KL_MESSAGE);
            $lock = 'RSR_Debug_' . $this->InstanceID;
            if (!IPS_SemaphoreEnter($lock, 0)) return;
            try {
                $id = @IPS_GetObjectIDByIdent('Debug', $this->InstanceID);
                if (!$id) return;
                $value = (string)GetValue($id) . date('c') . ' ' . $message . "\n";
                if (strlen($value) > 65536) {
                    $value = substr($value, -65536);
                    $value = substr($value, strpos($value, "\n") + 1);
                }
                SetValue($id, $value);
            } finally {
                IPS_SemaphoreLeave($lock);
            }
        } catch (Throwable) {
            // A diagnostic write must not alter setup or delivery.
        }
    }

    private function configureGateway(int $root): int
    {
        $script = @IPS_GetObjectIDByIdent('RS_Gateway', $root);
        $forward = '<?php RSR_ForwardAction(' . $this->InstanceID . ', (int)$_IPS["VARIABLE"], json_encode($_IPS["VALUE"], JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION));';
        if (!$script) {
            foreach (IPS_GetChildrenIDs($root) as $id) {
                if (in_array(IPS_GetName($id), ['RemoteSync Gateway', 'RemoteSync_Gateway'], true)) {
                    if ($script) return $this->privateGateway($forward);
                    $script = $id;
                }
            }
        }
        if ($script) {
            if (IPS_GetObject($script)['ObjectType'] !== 3) return $this->privateGateway($forward);
            $code = trim(str_replace("\r\n", "\n", IPS_GetScriptContent($script)));
            if ($code === $forward) return $script;
            $normalized = preg_replace('/^\$secID = [0-9]+;$/m', '$secID = 0;', $code);
            if (!hash_equals('4d01cb3e0c5362731f3ca462b4f470ee2f5e87f928084c78e7bd40397138714a', hash('sha256', $normalized))) {
                return $this->privateGateway($forward);
            }
        } else {
            return $this->privateGateway($forward);
        }
        if (!IPS_SetScriptContent($script, $forward)) throw new RuntimeException('Cannot upgrade the action script.');
        return $script;
    }

    private function privateGateway(string $forward): int
    {
        $id = @IPS_GetObjectIDByIdent('ActionGateway', $this->InstanceID);
        if ($id) {
            if (IPS_GetObject($id)['ObjectType'] !== 3 || trim(IPS_GetScriptContent($id)) !== $forward) throw new RuntimeException('The companion action adapter has been modified.');
            return $id;
        }
        $id = IPS_CreateScript(0);
        IPS_SetParent($id, $this->InstanceID);
        IPS_SetName($id, 'RemoteSync action adapter');
        if (!IPS_SetScriptContent($id, $forward)) throw new RuntimeException('Cannot create the companion action adapter.');
        IPS_SetIdent($id, 'ActionGateway');
        return $id;
    }

    private function storage(): string
    {
        return IPS_GetKernelDir() . 'remotesync-received/' . $this->InstanceID;
    }

    public function Receive(string $Packet): string
    {
        $first = $this->GetBuffer('BatchSeen') === '';
        $trace = $first || $this->ReadPropertyBoolean('DebugMode');
        if ($trace) $this->logReceiver('RSR_Receive started.');
        $stage = 'decoding the batch';
        try {
            $packet = json_decode($Packet, true, 64, JSON_THROW_ON_ERROR);
            $stage = 'reading the saved binding';
            $binding = $this->binding();
            $stage = 'checking the sender, protocol and batch';
            if (!$binding || ($packet['Protocol'] ?? null) !== 2 || ($packet['Source'] ?? null) !== $binding['source']
                || !is_array($packet['Batch'] ?? null) || count($packet['Batch']) > 400) throw new RuntimeException('Incompatible sender or protocol.');
        } catch (Throwable $failure) {
            $this->logReceiver('RSR_Receive failed while ' . $stage . ' (' . get_class($failure) . ').');
            throw $failure;
        }
        $accepted = $errors = $blocked = [];
        $mirrors = [];
        $replayed = 0;
        foreach ($packet['Batch'] as $item) {
            $id = $item['EventID'] ?? '';
            $stream = ($item['MappingID'] ?? '') . '/' . ($item['LocalID'] ?? '');
            $stage = 'checking stream order and item ownership';
            $verifiedRoot = 0;
            try {
                if (isset($blocked[$stream])) throw new RuntimeException('Earlier value in this stream is pending.');
                if (!preg_match('/^[a-f0-9]{32}$/D', $id) || ($item['Source'] ?? null) !== $binding['source']
                    || !isset($binding['maps'][$item['MappingID'] ?? '']) || $binding['maps'][$item['MappingID']] !== ($item['RemoteRootID'] ?? null)
                    || !is_int($item['LocalID'] ?? null) || $item['LocalID'] <= 0 || ($item['Key'] ?? null) !== $binding['key']) throw new RuntimeException('Invalid item ownership.');
                $verifiedRoot = $item['RemoteRootID'];
                $stage = 'acquiring the stream lock';
                $mirror = $this->withLock(hash('sha256', $stream), function () use ($item, $binding, $packet, &$stage): ?int {
                    $stage = 'preparing the Full History receipt';
                    $reliable = !empty($item['Reliable']);
                    $receipt = $this->storage() . '/history/' . substr($item['EventID'], 0, 2) . '/' . $item['EventID'] . '.json';
                    if ($reliable && is_file($receipt)) return null;
                    $stage = 'checking the destination root';
                    if (!IPS_ObjectExists($item['RemoteRootID'])) throw new RuntimeException('Destination root #' . $item['RemoteRootID'] . ' is missing.');
                    if (!in_array(IPS_GetObject($item['RemoteRootID'])['ObjectType'], [0, 1], true)) {
                        throw new RuntimeException('Destination root #' . $item['RemoteRootID'] . ' is not a category or instance.');
                    }
                    $intent = $receipt . '.pending';
                    $resuming = $reliable && is_file($intent);
                    if ($reliable && !$resuming) {
                        RemoteSyncJournalV2::durableWrite($intent, json_encode($item, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION));
                    }
                    $remote = $this->applyMirror($item, $binding, $packet, $resuming, $stage);
                    $stage = 'committing the Full History receipt';
                    if ($reliable) RemoteSyncJournalV2::finish($intent, $receipt);
                    return $remote;
                });
                $accepted[] = $id;
                if ($mirror === null) $replayed++;
                if ($trace && $mirror > 0 && count($mirrors) < 8) {
                    $mirrors[$item['LocalID'] . ' -> ' . $mirror] = true;
                }
            } catch (Throwable $e) {
                if (!empty($item['Reliable'])) $blocked[$stream] = true;
                $error = ['EventID' => $id, 'message' => $e->getMessage()];
                if ($verifiedRoot && !IPS_ObjectExists($verifiedRoot)) $error['MissingRootID'] = $verifiedRoot;
                $errors[] = $error;
                if (count($errors) <= 5) {
                    $this->logReceiver('RSR_Receive rejected source variable #' . (int)($item['LocalID'] ?? 0)
                        . ' for remote root #' . (int)($item['RemoteRootID'] ?? 0) . ' while ' . $stage
                        . ' (' . get_class($e) . ').');
                }
            }
        }
        $reply = json_encode(['Protocol' => 2, 'Accepted' => $accepted, 'Errors' => $errors], JSON_THROW_ON_ERROR);
        if ($first) $this->SetBuffer('BatchSeen', '1');
        if ($trace || $errors) {
            $message = 'RSR_Receive finished. Items ' . count($packet['Batch']) . ', accepted ' . count($accepted)
                . ', rejected ' . count($errors) . ', already recorded ' . $replayed . '.';
            if ($mirrors) $message .= ' Source -> mirror IDs: ' . implode(', ', array_keys($mirrors)) . '.';
            $this->logReceiver($message);
        }
        return $reply;
    }

    private function applyMirror(array $item, array $binding, array $packet, bool $resuming, string &$stage): int
    {
        $stage = 'validating the mirror value and path';
        $type = $item['Type'] ?? -1;
        $value = $item['Value'] ?? null;
        if (!match ($type) {0 => is_bool($value), 1 => is_int($value), 2 => is_float($value) || is_int($value), 3 => is_string($value), default => false}) {
            throw new RuntimeException('Variable type and value differ.');
        }
        $path = $item['Path'] ?? null;
        if (!is_array($path) || !$path || count($path) > 128 || !is_string($item['Name'] ?? null)) throw new RuntimeException('Invalid variable path.');
        $root = $item['RemoteRootID'];
        $ref = 'RS_REF:' . $binding['key'] . ':' . $item['LocalID'];
        $owner = ['source' => $binding['source'], 'mapping' => $item['MappingID'], 'localID' => $item['LocalID']];
        $auto = !empty($packet['AutoCreate']);
        $delete = !empty($item['Delete']);
        $stage = 'finding or creating the destination mirror';
        $remote = $this->withLock('root_' . $root, function () use ($root, $ref, $owner, $auto, $delete, $type, $path, $item) {
            $cacheKey = 'Mirror_' . $owner['mapping'] . '_' . $owner['localID'];
            $remembered = (int)$this->GetBuffer($cacheKey);
            $hasRemembered = $remembered && IPS_ObjectExists($remembered);
            if ($hasRemembered) {
                $object = IPS_GetObject($remembered);
                $ancestor = $remembered;
                while ($ancestor && $ancestor !== $root) $ancestor = IPS_GetParent($ancestor);
                if ($ancestor !== $root || $object['ObjectType'] !== 2 || $object['ObjectInfo'] !== $ref || IPS_GetVariable($remembered)['VariableType'] !== $type) {
                    throw new RuntimeException('Previously matched mirror has changed ownership, type or root.');
                }
            }
            $parent = $root;
            $cached = $this->legacyCandidates($root, $ref);
            if ($hasRemembered && !in_array($remembered, $cached, true)) $cached[] = $remembered;
            $preferred = 0;
            $duplicates = count($cached) > 1;
            if ($duplicates) {
                if ($delete) throw new RuntimeException('Cannot delete a mirror while its source reference is duplicated.');
                $exact = [];
                $components = array_reverse($path);
                foreach ($cached as $candidate) {
                    $current = $candidate;
                    foreach ($components as $component) {
                        if (!$current || $current === $root || IPS_GetName($current) !== $component) continue 2;
                        $current = IPS_GetParent($current);
                    }
                    if ($current === $root) $exact[] = $candidate;
                }
                if (count($exact) !== 1) {
                    throw new RuntimeException('Multiple mirrors share the source reference and no single mirror matches its exact relative path.');
                }
                $preferred = $exact[0];
                $cached = $exact;
            }
            if ($hasRemembered && ($cached[0] ?? 0) === $remembered) {
                if (!$delete && !$duplicates) $this->followMirrorLayout($remembered, $root, $owner, $item, $auto);
                return $remembered;
            }
            if ($cached) {
                $parent = IPS_GetParent($cached[0]);
                $path = [IPS_GetName($cached[0])];
            }
            foreach (array_slice($path, 0, -1) as $name) {
                if (!is_string($name) || $name === '') throw new RuntimeException('Invalid path component.');
                $children = array_values(array_filter(IPS_GetChildrenIDs($parent), static fn($child) => IPS_GetName($child) === $name));
                if (count($children) > 1) throw new RuntimeException('Ambiguous destination path.');
                $next = $children[0] ?? 0;
                if (!$next) {
                    if (!$auto || $delete) break;
                    $next = IPS_CreateCategory();
                    if (!$next || IPS_SetName($next, $name) === false || IPS_SetParent($next, $parent) === false) throw new RuntimeException('Cannot create destination container.');
                }
                if (!in_array(IPS_GetObject($next)['ObjectType'], [0, 1], true)) throw new RuntimeException('Destination path conflict.');
                $parent = $next;
            }
            $ident = 'Rem_' . $item['LocalID'];
            $byIdent = @IPS_GetObjectIDByIdent($ident, $parent);
            $matches = [];
            foreach (IPS_GetChildrenIDs($parent) as $child) {
                if (IPS_GetObject($child)['ObjectInfo'] === $ref) $matches[] = $child;
            }
            if (($preferred && !in_array($preferred, $matches, true)) || (!$preferred && count($matches) > 1)
                || ($byIdent && !in_array($byIdent, $matches, true))) throw new RuntimeException('Ambiguous mirror or ownership conflict.');
            $remote = $preferred ?: ($matches[0] ?? 0);
            if (!$remote) {
                if ($delete) return 0;
                if (!$auto) {
                    if ($remembered) {
                        $message = 'Destination mirror #' . $remembered . ' is missing and automatic creation is disabled.';
                        $this->logReceiver($message);
                        throw new RuntimeException($message);
                    }
                    throw new RuntimeException('Existing mirror missing and automatic creation disabled.');
                }
                $remote = IPS_CreateVariable($type);
                if (!$remote || IPS_SetInfo($remote, $ref) === false || IPS_SetName($remote, $item['Name']) === false
                    || IPS_SetParent($remote, $parent) === false || IPS_SetIdent($remote, $ident) === false) throw new RuntimeException('Cannot create destination mirror.');
            }
            if (IPS_GetObject($remote)['ObjectType'] !== 2 || IPS_GetVariable($remote)['VariableType'] !== $type) throw new RuntimeException('Mirror variable type conflict.');
            $file = $this->storage() . '/bindings/' . $remote . '.json';
            $claim = IPS_GetKernelDir() . 'remotesync-received/owners/' . $remote . '.json';
            $identity = ['receiver' => $this->InstanceID] + $owner;
            if (is_file($claim) && json_decode(file_get_contents($claim), true, 16, JSON_THROW_ON_ERROR) !== $identity) throw new RuntimeException('Mirror already claimed by another receiver or mapping.');
            if (is_file($file) && json_decode(file_get_contents($file), true, 16, JSON_THROW_ON_ERROR) !== $owner) throw new RuntimeException('Mirror belongs to another mapping.');
            if (!is_file($claim)) RemoteSyncJournalV2::durableWrite($claim, json_encode($identity, JSON_THROW_ON_ERROR));
            if (!is_file($file)) RemoteSyncJournalV2::durableWrite($file, json_encode($owner, JSON_THROW_ON_ERROR));
            $this->SetBuffer($cacheKey, (string)$remote);
            if (!$delete && !$duplicates) $this->followMirrorLayout($remote, $root, $owner, $item, $auto);
            return $remote;
        });
        if (!$remote) return 0;
        if ($delete) {
            $stage = 'removing the destination mirror';
            if (IPS_GetChildrenIDs($remote)) throw new RuntimeException('Mirror has children. Delete refused.');
            if (!IPS_DeleteVariable($remote)) throw new RuntimeException('Mirror deletion failed.');
            $file = $this->storage() . '/bindings/' . $remote . '.json';
            if (is_file($file)) unlink($file);
            $claim = IPS_GetKernelDir() . 'remotesync-received/owners/' . $remote . '.json';
            if (is_file($claim)) unlink($claim);
            $layout = $this->storage() . '/layout/' . $remote . '.json';
            if (is_file($layout)) unlink($layout);
            $this->SetBuffer('LayoutSeen_' . $remote, '');
            return $remote;
        }
        $stage = 'applying the mirror profile and action';
        $profile = $item['Profile'] ?? '';
        if ($profile !== '') $this->applyProfile($remote, $profile, $packet['Profiles'][$profile] ?? null);
        $action = !empty($item['Action']) ? $binding['gateway'] : 0;
        if ((IPS_GetVariable($remote)['VariableCustomAction'] ?? 0) !== $action && !IPS_SetVariableCustomAction($remote, $action)) throw new RuntimeException('Action binding failed.');
        $stage = 'writing the mirror value';
        if ($resuming && GetValue($remote) === $value) return $remote;
        if (SetValue($remote, $value) === false) throw new RuntimeException('Value update failed.');
        return $remote;
    }

    private function mirrorPath(int $id, int $root): ?array
    {
        $path = [];
        while ($id !== $root) {
            if (!$id || count($path) >= 128 || !IPS_ObjectExists($id)) return null;
            $path[] = IPS_GetName($id);
            $id = IPS_GetParent($id);
        }
        return array_reverse($path);
    }

    private function mirrorSlotIsFree(int $id, int $parent, string $name): bool
    {
        $ident = IPS_GetObject($id)['ObjectIdent'];
        foreach (IPS_GetChildrenIDs($parent) as $child) {
            if ($child === $id) continue;
            $object = IPS_GetObject($child);
            if ($object['ObjectName'] === $name || ($ident !== '' && $object['ObjectIdent'] === $ident)) return false;
        }
        return true;
    }

    private function finishMirrorLayout(int $id, int $root, string $file, array $layout): array
    {
        $pending = $layout['pending'];
        $steps = $pending['steps'];
        $last = count($steps) - 1;
        $position = fn(): array => [IPS_GetParent($id), IPS_GetName($id)];
        $start = array_search($position(), $steps, true);
        if ($start === false) throw new RuntimeException('Mirror was edited during a layout change.');

        $oldParentPath = array_slice($layout['path'], 0, -1);
        $newParentPath = array_slice($pending['path'], 0, -1);
        if ($this->mirrorPath($steps[$last][0], $root) !== $newParentPath
            || ($steps[$start][0] === $steps[0][0] && $this->mirrorPath($steps[0][0], $root) !== $oldParentPath)) {
            throw new RuntimeException('A parent folder changed during the layout change.');
        }

        $place = function (array $from, array $to) use ($id, $position): void {
            if ($position() !== $from || !$this->mirrorSlotIsFree($id, $to[0], $to[1])) {
                throw new RuntimeException('The mirror location changed or the destination is occupied.');
            }
            $result = $from[0] === $to[0] ? IPS_SetName($id, $to[1]) : IPS_SetParent($id, $to[0]);
            if ($result === false || $position() !== $to) throw new RuntimeException('Symcon could not change the mirror location.');
        };

        try {
            for ($i = $start; $i < $last; $i++) $place($steps[$i], $steps[$i + 1]);
        } catch (Throwable $failure) {
            // The saved positions also let a later update recover an interrupted rollback.
            $current = array_search($position(), $steps, true);
            if ($current !== false && $current > 0 && $current < $last
                && $this->mirrorPath($steps[0][0], $root) === $oldParentPath) {
                try {
                    for ($i = $current; $i > 0; $i--) $place($steps[$i], $steps[$i - 1]);
                } catch (Throwable) {
                    throw new RuntimeException('The mirror move and its rollback are pending.', 0, $failure);
                }
            }
            throw $failure;
        }

        $layout['path'] = $pending['path'];
        $layout['parent'] = $steps[$last][0];
        $layout['at'] = $pending['at'];
        unset($layout['pending']);
        RemoteSyncJournalV2::durableWrite($file, json_encode($layout, JSON_THROW_ON_ERROR));
        return $layout;
    }

    private function followMirrorLayout(int $id, int $root, array $owner, array $item, bool $auto): void
    {
        $path = $item['Path'];
        $at = $item['Timestamp'] ?? null;
        if ((!is_int($at) && !is_float($at)) || !is_finite((float)$at) || !array_is_list($path)
            || array_filter($path, static fn($part): bool => !is_string($part) || $part === '')) return;

        $seenKey = 'LayoutSeen_' . $id;
        $warningKey = 'LayoutWarning_' . $id;
        $seen = json_decode($this->GetBuffer($seenKey), true);
        if (($seen['owner'] ?? null) === $owner && $at < $seen['at']) return;
        $ready = ($seen['owner'] ?? null) === $owner && $seen['path'] === $path && $seen['ready'];
        $snapshot = ['owner' => $owner, 'at' => $at, 'path' => $path, 'ready' => $ready];
        $this->SetBuffer($seenKey, json_encode($snapshot, JSON_THROW_ON_ERROR));
        if ($ready) return;

        $file = $this->storage() . '/layout/' . $id . '.json';
        try {
            $layout = is_file($file) ? json_decode(file_get_contents($file), true, 32, JSON_THROW_ON_ERROR) : null;
            if ($layout !== null && ($layout['owner'] ?? null) !== $owner) {
                throw new RuntimeException('The saved layout belongs to another mapping.');
            }
            if (isset($layout['pending'])) {
                $pending = $layout['pending'];
                if ($at >= $pending['at'] && $path !== $pending['path']
                    && [IPS_GetParent($id), IPS_GetName($id)] === $pending['steps'][0]) {
                    unset($layout['pending']);
                    RemoteSyncJournalV2::durableWrite($file, json_encode($layout, JSON_THROW_ON_ERROR));
                } else {
                    $layout = $this->finishMirrorLayout($id, $root, $file, $layout);
                }
            }
            if ($layout !== null && $at < $layout['at']) return;

            $currentPath = $this->mirrorPath($id, $root);
            $currentParent = IPS_GetParent($id);
            if ($currentPath === $path) {
                // An aligned existing mirror can establish a baseline without any object changes.
                if ($layout === null || $layout['path'] !== $path || $layout['parent'] !== $currentParent) {
                    $layout = ['owner' => $owner, 'path' => $path, 'parent' => $currentParent, 'at' => $at];
                    RemoteSyncJournalV2::durableWrite($file, json_encode($layout, JSON_THROW_ON_ERROR));
                }
            } else {
                if ($layout === null || $currentPath !== $layout['path'] || $currentParent !== $layout['parent']) return;

                $parent = $root;
                foreach (array_slice($path, 0, -1) as $folder) {
                    $matches = array_values(array_filter(IPS_GetChildrenIDs($parent), static fn(int $child): bool => IPS_GetName($child) === $folder));
                    if (count($matches) > 1) throw new RuntimeException('The destination folder path is ambiguous.');
                    $next = $matches[0] ?? 0;
                    if (!$next) {
                        if (!$auto) throw new RuntimeException('The destination folder is missing and Auto-Create is disabled.');
                        $next = IPS_CreateCategory();
                        if (!$next || IPS_SetName($next, $folder) === false || IPS_SetParent($next, $parent) === false) {
                            throw new RuntimeException('Symcon could not create the destination folder.');
                        }
                    }
                    if (!in_array(IPS_GetObject($next)['ObjectType'], [0, 1], true)) {
                        throw new RuntimeException('The destination path contains an object that cannot hold this mirror.');
                    }
                    $parent = $next;
                }

                $oldName = IPS_GetName($id);
                $name = $path[count($path) - 1];
                if (!$this->mirrorSlotIsFree($id, $parent, $name)) throw new RuntimeException('The destination is occupied.');
                $steps = [[$currentParent, $oldName]];
                if ($parent !== $currentParent && $name !== $oldName) {
                    if ($this->mirrorSlotIsFree($id, $currentParent, $name)) $steps[] = [$currentParent, $name];
                    elseif ($this->mirrorSlotIsFree($id, $parent, $oldName)) $steps[] = [$parent, $oldName];
                    else throw new RuntimeException('Both intermediate locations are occupied.');
                }
                $steps[] = [$parent, $name];
                $layout['pending'] = ['path' => $path, 'at' => $at, 'steps' => $steps];
                RemoteSyncJournalV2::durableWrite($file, json_encode($layout, JSON_THROW_ON_ERROR));
                $this->finishMirrorLayout($id, $root, $file, $layout);
                $this->logReceiver('Followed source layout for mirror #' . $id . '.');
            }
            $snapshot['ready'] = true;
            $this->SetBuffer($seenKey, json_encode($snapshot, JSON_THROW_ON_ERROR));
            $this->SetBuffer($warningKey, '');
        } catch (Throwable $failure) {
            $warning = 'Layout change deferred for mirror #' . $id . '. ' . $failure->getMessage();
            if ($this->GetBuffer($warningKey) !== $warning) {
                $this->logReceiver($warning);
                $this->SetBuffer($warningKey, $warning);
            }
        }
    }

    private function legacyCandidates(int $root, string $reference): array
    {
        $known = json_decode($this->GetBuffer('LegacyIndex'), true) ?: [];
        if (!isset($known[$root])) {
            $known[$root] = [];
            $todo = [$root];
            while ($todo) {
                foreach (IPS_GetChildrenIDs(array_pop($todo)) as $child) {
                    $object = IPS_GetObject($child);
                    if ($object['ObjectType'] === 2 && str_starts_with($object['ObjectInfo'], 'RS_REF:')) {
                        $known[$root][$object['ObjectInfo']][] = $child;
                    }
                    if (!empty($object['HasChildren']) || in_array($object['ObjectType'], [0, 1], true)) $todo[] = $child;
                }
            }
            $this->SetBuffer('LegacyIndex', json_encode($known, JSON_THROW_ON_ERROR));
        }
        $matches = [];
        foreach ($known[$root][$reference] ?? [] as $id) {
            if (!IPS_ObjectExists($id) || IPS_GetObject($id)['ObjectInfo'] !== $reference) continue;
            $parent = $id;
            while ($parent && $parent !== $root) $parent = IPS_GetParent($parent);
            if ($parent !== $root) throw new RuntimeException('Existing mirror moved outside the configured root.');
            $matches[] = $id;
        }
        return $matches;
    }

    private function applyProfile(int $id, string $profile, ?array $definition): void
    {
        $this->withLock('profiles', static function () use ($profile, $definition, $id) {
            if (!IPS_VariableProfileExists($profile) && $definition !== null) {
                IPS_CreateVariableProfile($profile, $definition['ProfileType']);
                IPS_SetVariableProfileText($profile, $definition['Prefix'], $definition['Suffix']);
                IPS_SetVariableProfileIcon($profile, $definition['Icon']);
                IPS_SetVariableProfileValues($profile, $definition['MinValue'], $definition['MaxValue'], $definition['StepSize']);
                IPS_SetVariableProfileDigits($profile, $definition['Digits']);
                foreach ($definition['Associations'] ?? [] as $a) IPS_SetVariableProfileAssociation($profile, $a['Value'], $a['Name'], $a['Icon'], $a['Color']);
            }
            if (IPS_VariableProfileExists($profile) && IPS_GetVariable($id)['VariableCustomProfile'] !== $profile) IPS_SetVariableCustomProfile($id, $profile);
        });
    }

    public function ForwardAction(int $VariableID, string $JSONValue): void
    {
        $binding = $this->binding();
        $path = $this->storage() . '/bindings/' . $VariableID . '.json';
        if (!$binding || !is_file($path)) throw new RuntimeException('Mirror has not yet been confirmed by its sender.');
        $owner = json_decode(file_get_contents($path), true, 16, JSON_THROW_ON_ERROR);
        $root = $binding['maps'][$owner['mapping']] ?? 0;
        if (!$root || $owner['source'] !== $binding['source'] || IPS_GetVariable($VariableID)['VariableCustomAction'] !== $binding['gateway']
            || IPS_GetObject($VariableID)['ObjectInfo'] !== 'RS_REF:' . $binding['key'] . ':' . $owner['localID']) throw new RuntimeException('Unverified action binding.');
        $parent = $VariableID;
        while ($parent && $parent !== $root) $parent = IPS_GetParent($parent);
        if ($parent !== $root) throw new RuntimeException('Mirror moved outside its mapped root.');
        $secret = SEC_GetSecret($binding['secrets'], $binding['key']);
        $connection = RemoteSyncConnectionV2::credentials($secret);
        $result = RemoteSyncConnectionV2::call($connection, 'RequestAction', [$owner['localID'], json_decode($JSONValue, true, 16, JSON_THROW_ON_ERROR)], $binding['timeout']);
        if ($result === false) throw new RuntimeException('The source action handler refused the request.');
    }
}
