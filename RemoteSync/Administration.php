<?php
declare(strict_types=1);
require_once __DIR__.'/../libs/SecretsSession.php';

trait RemoteSyncAdministration
{
    private function createAdministration(): void
    {
        $this->RegisterPropertyBoolean('WebEnabled',false);
        $this->RegisterPropertyInteger('PortalInstanceID',0);$this->RegisterPropertyInteger('DocumentationInstanceID',0);
        $this->RegisterAttributeString('WebCSRFKey','');
        $this->RegisterTimer('RegisterWebHook',0,'RS_RegisterWebHook($_IPS[\'TARGET\']);');
    }
    private function applyAdministration(): void
    {
        $this->MaintainVariable('Debug','Debug log',3,'',900,true);
        if($this->ReadAttributeString('WebCSRFKey')==='')$this->WriteAttributeString('WebCSRFKey',bin2hex(random_bytes(32)));
        if(IPS_GetKernelRunlevel()===KR_READY)$this->RegisterWebHook();
    }
    public function GetWebURL(): string {return '/hook/remote_sync_'.$this->InstanceID;}
    public function RegisterWebHook(): void
    {
        $this->SetTimerInterval('RegisterWebHook',0);
        $this->manageWebHook($this->ReadPropertyBoolean('WebEnabled'));
    }
    private function removeWebHook(): void {$this->manageWebHook(false);}
    private function manageWebHook(bool $enabled): void
    {
        $controllers=IPS_GetInstanceListByModuleID('{015A6EB8-D6E5-4B93-B496-0D3F77AE9FE1}');if(!$controllers)return;
        $lock='ALPORT.WebhookControl';if(!IPS_SemaphoreEnter($lock,10000)){$this->SetTimerInterval('RegisterWebHook',5000);return;}
        try {
            $id=$controllers[0];if(IPS_HasChanges($id)){$this->SetTimerInterval('RegisterWebHook',5000);return;}
            $hooks=json_decode(IPS_GetProperty($id,'Hooks'),true,32,JSON_THROW_ON_ERROR);if(!is_array($hooks))throw new RuntimeException('Invalid WebHook registry.');
            $new=[];$found=false;foreach($hooks as $hook){
                if(($hook['Hook']??'')!==$this->GetWebURL()){$new[]=$hook;continue;}
                if((int)($hook['TargetID']??0)!==$this->InstanceID)throw new RuntimeException('Administration WebHook belongs to another instance.');
                $found=true;if($enabled)$new[]=$hook;
            }
            if($enabled&&!$found)$new[]=['Hook'=>$this->GetWebURL(),'TargetID'=>$this->InstanceID];
            if($new!==$hooks){IPS_SetProperty($id,'Hooks',json_encode($new,JSON_THROW_ON_ERROR));IPS_ApplyChanges($id);}
        }catch(Throwable $e){$this->Log('Administration WebHook registration failed. Check WebHook Control configuration.',KL_ERROR);}
        finally{IPS_SemaphoreLeave($lock);}
    }
    public function AddToPortal(): string
    {
        $id=$this->ReadPropertyInteger('PortalInstanceID');
        try {
            if(!$id||!IPS_InstanceExists($id)||strtoupper(IPS_GetInstance($id)['ModuleInfo']['ModuleID']??'')!=='{922E5A10-A048-463D-A973-97B4BBD9096B}')throw new RuntimeException('Select a Portal instance first.');
            if(!$this->ReadPropertyBoolean('WebEnabled'))throw new RuntimeException('Enable the administration page first.');
            if(IPS_HasChanges($id))throw new RuntimeException('Apply or discard pending Portal changes first.');
            $rows=json_decode(IPS_GetProperty($id,'AdditionalPages'),true,32,JSON_THROW_ON_ERROR);if(!is_array($rows))throw new RuntimeException('Invalid Portal page list.');
            $entry=['Name'=>'RemoteSync','Description'=>'Replication, delivery status and configuration','Cluster'=>'smart','Hook'=>$this->GetWebURL(),'TargetID'=>$this->InstanceID];$found=false;
            foreach($rows as &$row)if(($row['Hook']??'')===$entry['Hook']){$row=$entry;$found=true;}unset($row);if(!$found)$rows[]=$entry;
            IPS_SetProperty($id,'AdditionalPages',json_encode($rows,JSON_THROW_ON_ERROR));IPS_ApplyChanges($id);return 'RemoteSync added to Portal.';
        }catch(Throwable $e){return $e->getMessage();}
    }
    private function appendDebug(string $message,int $severity): void
    {
        $lock='RS_Debug_'.$this->InstanceID;if(!IPS_SemaphoreEnter($lock,1000))return;
        try{$id=@IPS_GetObjectIDByIdent('Debug',$this->InstanceID);if(!$id)return;$line=date('c').' ['.$severity.'] '.str_replace(["\r","\n"],' ',$message)."\n";$value=(string)GetValue($id).$line;
            if(strlen($value)>65536){$value=substr($value,-65536);$p=strpos($value,"\n");if($p!==false)$value=substr($value,$p+1);}SetValue($id,$value);
        }finally{IPS_SemaphoreLeave($lock);}
    }
    public function ClearDebug(): void {$lock='RS_Debug_'.$this->InstanceID;if(!IPS_SemaphoreEnter($lock,1000))return;try{$id=@IPS_GetObjectIDByIdent('Debug',$this->InstanceID);if($id)SetValue($id,'');}finally{IPS_SemaphoreLeave($lock);}}
    private function sessionFingerprint(int $vault): string
    {
        $backend=RemoteSyncSecrets::backend($vault);
        if ($backend) {
            // Follow Secrets' portal-first selection for the authenticated backend only.
            foreach (['__Host-SECBP_', '__Host-SECB_'] as $prefix) {
                $count = preg_match_all('/(?:^|;\s*)'.$prefix.$backend.'=([^;]*)/', $_SERVER['HTTP_COOKIE'] ?? '', $matches);
                if ($count === 0) continue;
                if ($count !== 1 || !preg_match('/^[A-Za-z0-9_-]{43}$/D', $matches[1][0])) break;
                return $matches[1][0];
            }
            throw new RuntimeException('Session cookie missing or ambiguous.');
        }
        $cookie=$_COOKIE['SEC_PORTAL_V2_'.$vault]??'';if(!is_string($cookie)||$cookie===''||strlen($cookie)>4096)throw new RuntimeException('Session cookie unavailable.');return $cookie;
    }
    private function csrf(int $vault,int $slot): string {return hash_hmac('sha256',$this->GetWebURL().'|'.$vault.'|'.$this->sessionFingerprint($vault).'|'.$slot,$this->ReadAttributeString('WebCSRFKey'));}
    private function verifyWebMutation(int $vault,array $body): void
    {
        $origin=$_SERVER['HTTP_ORIGIN']??'';$host=$_SERVER['HTTP_HOST']??'';
        if($origin===''||!hash_equals('https://'.$host,$origin))throw new RuntimeException('Request origin mismatch. Reload the page.');
        $token=$body['csrf']??'';$slot=(int)floor(time()/3600);
        if(!is_string($token)||(!hash_equals($this->csrf($vault,$slot),$token)&&!hash_equals($this->csrf($vault,$slot-1),$token)))throw new RuntimeException('Session verification failed. Reload the page.');
    }
    private function wizardFolderTicket(int $secrets, string $key, string $endpoint, string $csrf): string
    {
        return hash_hmac('sha256', json_encode(['wizard-folders', $secrets, $key, $endpoint, $csrf], JSON_THROW_ON_ERROR),
            $this->ReadAttributeString('WebCSRFKey'));
    }
    public function SetSynchronization(bool $Enabled): void
    {
        if(IPS_HasChanges($this->InstanceID))throw new RuntimeException('Apply or discard pending console changes first.');
        $lock = 'RS_Config_' . $this->InstanceID;
        if (!IPS_SemaphoreEnter($lock, 10000)) throw new RuntimeException('Configuration busy.');
        try {
            if ($Enabled) $this->validatedConfig($this->ExportConfig());
            IPS_SetProperty($this->InstanceID,'SyncEnabled',$Enabled);
            IPS_ApplyChanges($this->InstanceID);
        } finally { IPS_SemaphoreLeave($lock); }
    }
    private function wizardTargetFolders(callable $remote, array $body, int $deadline): array
    {
        $parent = $body['parent'] ?? 0;
        $after = $body['after'] ?? 0;
        $id = $body['object'] ?? 0;
        foreach ([$parent, $after, $id] as $value) {
            if (!is_int($value) || $value < 0 || $value > 99999) throw new RuntimeException('Invalid receiver folder ID.');
        }
        $describe = static function (int $child) use ($remote): array {
            $object = $remote('IPS_GetObject', [$child]);
            if (!is_array($object) || !is_int($object['ParentID'] ?? null) || !is_string($object['ObjectName'] ?? null)) {
                throw new RuntimeException('Object metadata is unavailable.');
            }
            return ['id' => $child, 'parent' => $object['ParentID'], 'name' => substr($object['ObjectName'], 0, 256),
                'children' => (bool) ($object['HasChildren'] ?? false),
                'type' => (int) ($object['ObjectType'] ?? -1),
                'selectable' => in_array($object['ObjectType'] ?? null, [0, 1], true)];
        };
        if ($id) {
            $path = [];
            $ancestor = $id;
            while ($ancestor && count($path) < 6 && hrtime(true) < $deadline) {
                $path[] = $node = $describe($ancestor);
                $ancestor = $node['parent'];
            }
            if (!$path) throw new RuntimeException('The destination took too long to locate this object. Try again.');
            return ['path' => array_reverse($path), 'ancestor' => $ancestor];
        }
        $children = $remote('IPS_GetChildrenIDs', [$parent]);
        if (!is_array($children)) throw new RuntimeException('The destination did not return an object list.');
        $children = array_filter($children, static fn($child): bool => is_int($child) && $child > $after && $child <= 99999);
        sort($children, SORT_NUMERIC);
        $nodes = [];
        $cursor = 0;
        foreach ($children as $index => $child) {
            if ($index === 24 || hrtime(true) >= $deadline) {
                if (!$cursor) throw new RuntimeException('The destination took too long to return folders. Try again.');
                return ['nodes' => $nodes, 'next' => $cursor];
            }
            $cursor = $child;
            $node = $describe($child);
            if ($node['selectable']) $nodes[] = $node;
        }
        return ['nodes' => $nodes, 'next' => null];
    }

    private function createWizardTargetFolder(callable $remote, array $body): array
    {
        $parent = $body['parent'] ?? null;
        $name = $body['name'] ?? null;
        if (!is_int($parent) || ($parent !== 0 && ($parent < 10000 || $parent > 99999)) ||
            !is_string($name) || trim($name) === '' || strlen(trim($name)) > 128 || preg_match('/[\x00-\x1f\x7f]/', $name)) {
            throw new RuntimeException('Choose a parent and enter a folder name of at most 128 bytes.');
        }
        $name = trim($name);
        if ($parent && !in_array($remote('IPS_GetObject', [$parent])['ObjectType'] ?? null, [0, 1], true)) {
            throw new RuntimeException('The parent must be an existing category or instance.');
        }
        $id = $remote('IPS_CreateCategory', []);
        if (!is_int($id) || $id < 10000 || $id > 99999) throw new RuntimeException('The destination did not return a new category ID.');
        $created = ['id' => $id, 'parent' => $parent, 'name' => $name];
        $defaultName = null;
        $matches = static fn($object): bool => ($object['ObjectType'] ?? null) === 0
            && ($object['ParentID'] ?? null) === $parent && ($object['ObjectName'] ?? null) === $name;
        try {
            $defaultName = $remote('IPS_GetObject', [$id])['ObjectName'] ?? null;
            if ($remote('IPS_SetName', [$id, $name]) !== true ||
                ($parent && $remote('IPS_SetParent', [$id, $parent]) !== true) ||
                !$matches($remote('IPS_GetObject', [$id]))) {
                throw new RuntimeException('Folder setup failed.');
            }
            return $created;
        } catch (Throwable $e) {
            try {
                $object = $remote('IPS_GetObject', [$id]);
                if ($matches($object)) return $created;
                $owned = ($object['ObjectType'] ?? null) === 0 && ($object['HasChildren'] ?? null) === false
                    && in_array($object['ObjectName'] ?? null, array_filter([$defaultName, $name], 'is_string'), true)
                    && in_array($object['ParentID'] ?? null, [0, $parent], true);
                $removed = $owned && $remote('IPS_DeleteCategory', [$id]) === true;
            } catch (Throwable $rollback) {
                $removed = false;
            }
            if ($removed) throw new RuntimeException('The folder could not be placed under the chosen parent. The incomplete folder was removed.');
            throw new RuntimeException('Folder #' . $id . ' was created but its placement could not be verified. Check it on the destination before retrying.');
        }
    }

    public function ProcessHookData()
    {
        header('Cache-Control: no-store');header('X-Content-Type-Options: nosniff');header('Referrer-Policy: no-referrer');header('X-Frame-Options: DENY');
        try {
            if(!$this->ReadPropertyBoolean('WebEnabled')){http_response_code(404);echo 'Administration page disabled.';return;}
            $vault=RemoteSyncSecrets::resolve($this->ReadPropertyInteger('LocalPasswordModuleID'));
            if(!$vault){http_response_code(503);echo 'Select a Secrets instance with Portal/passkey access in the RemoteSync console configuration.';return;}
            if(!RemoteSyncSecrets::authenticated($vault)){
                http_response_code(401);header('Content-Type: text/html; charset=utf-8');$login=RemoteSyncSecrets::login($vault,$this->GetWebURL(),$_SERVER);
                echo '<!doctype html><meta name="viewport" content="width=device-width"><title>RemoteSync sign in</title><p>Sign in with your existing passkey to administer RemoteSync.</p><a href="'.htmlspecialchars($login,ENT_QUOTES,'UTF-8').'">Sign in</a>';return;
            }
            $method=$_SERVER['REQUEST_METHOD']??'GET';$action=$_GET['action']??'';
            $wizardIpMagic = '/\.(?:ipmagic\.de|symcon\.link)\z/i';
            if($method==='POST'){
                $raw=file_get_contents('php://input',false,null,0,8*1024*1024+1);if(strlen($raw)>8*1024*1024)throw new RuntimeException('Request too large.');
                $body=json_decode($raw,true,64,JSON_THROW_ON_ERROR);if(!is_array($body))throw new RuntimeException('Invalid request.');$this->verifyWebMutation($vault,$body);
                $action=$body['action']??'';$message='Done.';
                switch($action){
                    case 'save':
                        if(!is_string($body['revision']??null)||!hash_equals(hash('sha256',$this->ExportConfig()),$body['revision']))throw new RuntimeException('Configuration changed elsewhere. Refresh before saving.');
                        if ($this->ReadPropertyBoolean('SyncEnabled') || $this->hasPendingDelivery()) throw new RuntimeException('Drain delivery and pause capture before saving.');
                        $json = json_encode($body['config'] ?? null, JSON_THROW_ON_ERROR);
                        $this->validateWebMappingPaths($this->validatedConfig($json));
                        $r=$this->importNative($json,$body['revision']);if(!$r['status'])throw new RuntimeException(implode(' ',$r['messages']));$message=implode(' ',$r['messages']);break;
                    case 'validate':$message=json_decode($this->ValidateConfigurationBackup(json_encode($body['config']??null,JSON_THROW_ON_ERROR)),true);break;
                    case 'review-new-route':
                    case 'apply-new-route':
                        $message = $this->routeWizard($body, $action === 'apply-new-route');
                        break;
                    case 'create-local-source-folder':
                        $local = static fn(string $method, array $params) => match ($method) {
                            'IPS_GetObject' => IPS_GetObject($params[0]),
                            'IPS_CreateCategory' => IPS_CreateCategory(),
                            'IPS_SetName' => IPS_SetName(...$params),
                            'IPS_SetParent' => IPS_SetParent(...$params),
                            'IPS_DeleteCategory' => IPS_DeleteCategory($params[0]),
                        };
                        $message = $this->createWizardTargetFolder($local, $body);
                        break;
                    case 'create-target-folder':
                    case 'target-folders':
                    case 'discover-target':
                        $id = $this->ReadPropertyInteger('LocalPasswordModuleID');
                        $key = $body['key'] ?? null;
                        $folder = $body['folder'] ?? 0;
                        $secrets = $body['secrets'] ?? 0;
                        if (!$id || !is_string($key) || !is_int($folder) || !is_int($secrets) ||
                            $folder < 0 || $folder > 99999 || $secrets < 0 || $secrets > 99999 ||
                            !function_exists('SEC_GetKeys') || !function_exists('SEC_GetSecret') ||
                            (!RemoteSyncSystemAccess::isReference($key) &&
                                !in_array($key, json_decode(SEC_GetKeys($id), true, 32, JSON_THROW_ON_ERROR) ?? [], true))) {
                            throw new RuntimeException('Select an available Password Manager key and valid object IDs.');
                        }
                        $lock = 'RS_TargetDiscovery_' . $this->InstanceID;
                        if (!IPS_SemaphoreEnter($lock, 0)) throw new RuntimeException('Another target lookup is running. Try again in a moment.');
                        try {
                            try {
                                $resolved = RemoteSyncSystemAccess::resolve($id, $key);
                                $connection = $resolved['connection'];
                                $deadline = hrtime(true) + ($action === 'create-target-folder' ? 12_000_000_000 : 3_000_000_000);
                                $remote = static function (string $method, array $params = []) use ($connection, $deadline) {
                                    if (hrtime(true) >= $deadline) throw new RuntimeException('Target discovery time limit reached.');
                                    return RemoteSyncConnectionV2::call($connection, $method, $params, 2, null, true);
                                };
                                if ($action === 'discover-target') {
                                    $server = $remote('IPS_GetName', [0]);
                                    if (!is_string($server) || $server === '') throw new RuntimeException('Invalid server name.');
                                }
                            } catch (Throwable $e) {
                                throw new RuntimeException('Could not verify this key as a Symcon HTTPS connection. Check the saved endpoint and API permissions.');
                            }
                            $treeTicket = $this->wizardFolderTicket($id, $key, $connection['url'], $body['csrf']);
                            if ($action !== 'discover-target') {
                                if (!is_string($body['ticket'] ?? null) || !hash_equals($treeTicket, $body['ticket'])) {
                                    throw new RuntimeException('Verify the selected server again before using the remote tree.');
                                }
                                $message = $action === 'create-target-folder'
                                    ? $this->createWizardTargetFolder($remote, $body)
                                    : $this->wizardTargetFolders($remote, $body, $deadline);
                                break;
                            }
                            if ($resolved['server'] !== '' && $resolved['server'] !== $server) {
                                throw new RuntimeException('The destination reports a different name from Symcon Systems Access Data.');
                            }
                            $host = parse_url($connection['url'], PHP_URL_HOST);
                            $message = ['server' => $server, 'endpoint' => $connection['url'],
                                'type' => preg_match($wizardIpMagic, $host) ? 'IPMagic' : 'Own domain',
                                'treeTicket' => $treeTicket,
                                'folder' => 0, 'folderName' => '', 'secrets' => 0, 'returnKey' => false];
                            $saved = array_filter(json_decode($this->ReadPropertyString('Targets'), true, 32, JSON_THROW_ON_ERROR),
                                static fn(array $target): bool => $target['RemoteKey'] === $key);
                            try {
                                if (!$folder) {
                                    $roots = array_values(array_unique(array_column($saved, 'RemoteScriptRootID')));
                                    if (count($roots) === 1) $folder = $roots[0];
                                    if (!$roots) {
                                        $receivers = $remote('IPS_GetInstanceListByModuleID', [self::RECEIVER_MODULE]);
                                        if (is_array($receivers) && count($receivers) === 1) {
                                            $folder = $remote('IPS_GetObject', [reset($receivers)])['ParentID'] ?? 0;
                                        }
                                    }
                                }
                                if ($folder > 0) {
                                    $object = $remote('IPS_GetObject', [$folder]);
                                    if (in_array($object['ObjectType'] ?? null, [0, 1], true)) {
                                        $message['folder'] = $folder;
                                        $message['folderName'] = $object['ObjectName'];
                                    }
                                }
                            } catch (Throwable $e) {
                                // This API account may allow connection verification and deny object metadata.
                            }
                            try {
                                $adapters = $remote('IPS_GetInstanceListByModuleID', [RemoteSyncSecrets::OLD]);
                                if (!$secrets && is_array($adapters) && in_array($resolved['secretsId'], $adapters, true)) {
                                    $secrets = $resolved['secretsId'];
                                }
                                $savedAdapters = array_values(array_unique(array_filter(array_column($saved, 'RemoteSecretsID'))));
                                if (!$secrets && count($savedAdapters) === 1 && is_array($adapters) && in_array($savedAdapters[0], $adapters, true)) {
                                    $secrets = $savedAdapters[0];
                                }
                                if (!$secrets && is_array($adapters) && count($adapters) === 1) $secrets = reset($adapters);
                                if ($secrets && is_array($adapters) && in_array($secrets, $adapters, true)) {
                                    $message['secrets'] = $secrets;
                                    if (!empty($body['reverse'])) {
                                        $keys = $remote('SEC_GetKeys', [$secrets]);
                                        if (is_string($keys)) $keys = json_decode($keys, true, 32, JSON_THROW_ON_ERROR);
                                        $returnKey = $this->ReadPropertyString('LocalServerKey');
                                        $message['returnKey'] = $returnKey !== '' && is_array($keys) && in_array($returnKey, $keys, true);
                                    }
                                }
                            } catch (Throwable $e) {
                                // Leave unavailable suggestions unset and let the wizard explain the fallback.
                            }
                        } finally {
                            IPS_SemaphoreLeave($lock);
                        }
                        break;
                    case 'enable':$this->SetSynchronization(true);$message='Synchronization enabled. Queued history will resume.';break;
                    case 'pause':$this->SetSynchronization(false);$message='Synchronization paused. New source events are not captured while paused; pending history is retained.';break;
                    case 'sync':$this->ProcessSync();$message='Current values queued.';break;
                    case 'clearDebug':$this->ClearDebug();break;
                    case 'resetCounters':$this->ResetTrafficStatistics();break;
                    case 'portal':$message=$this->AddToPortal();break;
                    case 'install':ob_start();try{$this->InstallRemoteScripts((string)($body['folder']??''));$message=ob_get_contents();}finally{ob_end_clean();}if(str_starts_with($message,'Error:'))throw new RuntimeException($message);break;
                    default:throw new RuntimeException('Unknown action.');
                }
                header('Content-Type: application/json');echo json_encode(['ok'=>true,'message'=>$message],JSON_THROW_ON_ERROR);return;
            }
            if($method!=='GET'){http_response_code(405);return;}
            if ($action === 'connection-health') {
                header('Content-Type: application/json');
                echo json_encode([
                    'capture' => $this->ReadPropertyBoolean('SyncEnabled'),
                    'idleCheckInterval' => $this->ReadPropertyInteger('IdleCheckInterval'),
                    'connections' => $this->connectionSummary()
                ], JSON_THROW_ON_ERROR);
                return;
            }
            if ($action === 'summary') {
                $portal = $this->ReadPropertyInteger('PortalInstanceID');
                if (!$portal || !IPS_InstanceExists($portal) || strtoupper(IPS_GetInstance($portal)['ModuleInfo']['ModuleID'] ?? '') !== '{922E5A10-A048-463D-A973-97B4BBD9096B}') {
                    $portal = 0;
                }
                header('Content-Type: application/json');
                echo json_encode([
                    'ok' => true,
                    'version' => self::VERSION,
                    'capture' => $this->ReadPropertyBoolean('SyncEnabled'),
                    'idleCheckInterval' => $this->ReadPropertyInteger('IdleCheckInterval'),
                    'portal' => $portal ? '/hook/alarm_portal_' . $portal : '',
                    'documentation' => $this->ReadPropertyInteger('DocumentationInstanceID') ? '/hook/alarm_documentation_' . $this->ReadPropertyInteger('DocumentationInstanceID') : '',
                    'csrf' => $this->csrf($vault, (int) floor(time() / 3600)),
                    'sender' => ['id' => $this->InstanceID, 'name' => IPS_GetName(0), 'instance' => IPS_GetName($this->InstanceID)],
                    'connections' => $this->connectionSummary()
                ], JSON_THROW_ON_ERROR);
                return;
            }
            if ($action === 'tree') {
                header('Content-Type: application/json');
                echo json_encode($this->administrationTree($_GET), JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
                return;
            }
            if ($action === 'route-source-tree') {
                header('Content-Type: application/json');
                echo json_encode($this->routeWizardSourceTree($_GET), JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
                return;
            }
            if ($action === 'connection-options') {
                $id = $this->ReadPropertyInteger('LocalPasswordModuleID');
                $keys = $id > 0 && function_exists('SEC_GetKeys') ? json_decode(SEC_GetKeys($id), true, 32, JSON_THROW_ON_ERROR) : [];
                $keys = array_values(array_filter($keys ?? [], 'is_string'));
                header('Content-Type: application/json');
                $fingerprint = hash('sha256', json_encode([$id, $keys, $wizardIpMagic], JSON_THROW_ON_ERROR));
                $cached = json_decode($this->GetBuffer('WizardMeshServers'), true);
                $fresh = ($cached['fingerprint'] ?? '') === $fingerprint && ($cached['until'] ?? 0) > time();
                if (($_GET['mesh'] ?? '') === '1') {
                    $servers = $fresh ? $cached['servers'] : [];
                    $lock = 'RS_WizardMesh_' . $this->InstanceID;
                    if (!$fresh && $keys && function_exists('SECB_ExportMeshConfiguration') &&
                        function_exists('SEC_GetSecret') && IPS_SemaphoreEnter($lock, 0)) {
                        try {
                            $backend = RemoteSyncSecrets::backend($id);
                            $mesh = $backend ? json_decode(SECB_ExportMeshConfiguration($backend), true, 64, JSON_THROW_ON_ERROR) : [];
                            if (($mesh['schema'] ?? '') === 'SECB.MeshConfigurationReport.v1') {
                                $configuration = $mesh['configuration'];
                                $authority = static function (string $url): string {
                                    $parts = parse_url($url);
                                    if (($parts['scheme'] ?? '') !== 'https' || empty($parts['host']) ||
                                        isset($parts['user']) || isset($parts['pass'])) return '';
                                    return strtolower($parts['host']) . ((int) ($parts['port'] ?? 443) === 443 ? '' : ':' . $parts['port']);
                                };
                                $hosts = [];
                                $local = $authority($configuration['origin'] ?? '');
                                foreach ([$configuration['origin'] ?? '', $configuration['backupOrigin'] ?? ''] as $url) {
                                    if ($local && ($host = $authority($url))) $hosts[$host] = $local;
                                }
                                foreach ($configuration['peers'] ?? [] as $peer) {
                                    if (empty($peer['active']) || !($name = $authority($peer['endpoint'] ?? ''))) continue;
                                    foreach ($peer['routes'] ?? [] as $url) {
                                        if (!is_string($url) || !($host = $authority($url))) continue;
                                        $hosts[$host] = isset($hosts[$host]) && $hosts[$host] !== $name ? '' : $name;
                                    }
                                }
                                $deadline = hrtime(true) + 5_000_000_000;
                                foreach ($keys as $key) {
                                    if (!$hosts || hrtime(true) >= $deadline) break;
                                    try {
                                        $connection = RemoteSyncConnectionV2::credentials(SEC_GetSecret($id, $key));
                                        $host = $authority($connection['url']);
                                        $type = preg_match($wizardIpMagic, parse_url($connection['url'], PHP_URL_HOST)) ? 'IPMagic' : 'Own domain';
                                        unset($connection);
                                        if (!empty($hosts[$host])) {
                                            $servers[$key] = ['name' => $hosts[$host], 'type' => $type];
                                        }
                                    } catch (Throwable $e) {
                                        // The vault also contains entries unrelated to Symcon.
                                    }
                                }
                            }
                            $this->SetBuffer('WizardMeshServers', json_encode([
                                'fingerprint' => $fingerprint, 'until' => time() + ($servers ? 120 : 20), 'servers' => $servers
                            ], JSON_THROW_ON_ERROR));
                        } catch (Throwable $e) {
                            // A mesh directory failure must not hide available Password Manager keys.
                        } finally {
                            IPS_SemaphoreLeave($lock);
                        }
                    }
                    echo json_encode(['servers' => (object) $servers], JSON_THROW_ON_ERROR);
                    return;
                }
                $configured = [];
                $senders = IPS_GetInstanceListByModuleID(IPS_GetInstance($this->InstanceID)['ModuleInfo']['ModuleID']);
                foreach ($senders as $sender) {
                    if ((int) IPS_GetProperty($sender, 'LocalPasswordModuleID') !== $id) continue;
                    foreach (json_decode(IPS_GetProperty($sender, 'Targets'), true) ?? [] as $target) {
                        if (isset($target['RemoteKey'], $target['Name'])) $configured[$target['RemoteKey']][] = $target['Name'];
                    }
                }
                $connections = [];
                if (in_array(RemoteSyncSystemAccess::DIRECTORY, $keys, true)) {
                    try {
                        $connections = RemoteSyncSystemAccess::options($id);
                    } catch (Throwable $e) {
                        // The sender's existing Password Manager keys remain available.
                    }
                    $keys = array_values(array_diff($keys, [RemoteSyncSystemAccess::DIRECTORY]));
                }
                echo json_encode(['keys' => $keys, 'configured' => (object) $configured,
                    'connections' => (object) $connections,
                    'servers' => (object) ($fresh ? $cached['servers'] : []),
                    'lookupMesh' => !$connections && !$fresh && $keys && function_exists('SECB_ExportMeshConfiguration')], JSON_THROW_ON_ERROR);
                return;
            }
            if ($action === 'root-selection') {
                $id = filter_var($_GET['root'] ?? null, FILTER_VALIDATE_INT, ['options'=>['min_range'=>1]]);
                if (!$id || !IPS_ObjectExists($id)) throw new RuntimeException('Choose an existing local root.');
                $variables = $this->connectionVariables($id);
                header('Content-Type: application/json');
                echo json_encode(['variables' => $variables], JSON_THROW_ON_ERROR);
                return;
            }
            if ($action === 'configuration' || $action === 'delivery' || $action === 'diagnostics') {
                if ($action === 'configuration') {
                    $export = $this->ExportConfig();
                    $config = json_decode($export, true, 64, JSON_THROW_ON_ERROR);
                    $result = ['config' => $config, 'revision' => hash('sha256', $export)];
                } elseif ($action === 'delivery') {
                    $result = ['delivery' => json_decode($this->GetDeliveryStatus(), true), 'traffic' => json_decode($this->GetTrafficStatistics(), true)];
                } else {
                    $debug = IPS_GetObjectIDByIdent('Debug', $this->InstanceID);
                    $result = ['debug' => $debug ? GetValue($debug) : '', 'levels' => ['error' => KL_ERROR, 'warning' => KL_WARNING, 'info' => KL_MESSAGE]];
                }
                header('Content-Type: application/json');
                echo json_encode($result, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
                return;
            }
            if($action==='export'){header('Content-Type: application/json');header('Content-Disposition: attachment; filename="RemoteSync-'.$this->InstanceID.'.json"');echo $this->ExportConfig();return;}
            if($action==='status'){
                $config=json_decode($this->ExportConfig(),true);$debug=@IPS_GetObjectIDByIdent('Debug',$this->InstanceID);$rows=json_decode($config['Attributes']['SyncListCache'],true);$known=[];
                foreach($rows as $row)$known[$row['Folder'].'|'.$row['LocalRootID'].'|'.$row['ObjectID']]=true;
                foreach(json_decode($config['Properties']['Roots'],true) as $root){$vars=[];$this->GetRecursiveVariables($root['LocalRootID'],$vars);foreach($vars as $id){$key=$root['TargetFolder'].'|'.$root['LocalRootID'].'|'.$id;if(!isset($known[$key]))$rows[]=['Folder'=>$root['TargetFolder'],'LocalRootID'=>$root['LocalRootID'],'ObjectID'=>$id,'Name'=>IPS_GetName($id),'Active'=>false,'FullHistory'=>false,'Immediate'=>false,'Action'=>false,'Delete'=>false];}}
                header('Content-Type: application/json');echo json_encode(['ok'=>true,'version'=>self::VERSION,'config'=>$config,'selections'=>$rows,'revision'=>hash('sha256',$this->ExportConfig()),'csrf'=>$this->csrf($vault,(int)floor(time()/3600)),
                    'delivery'=>json_decode($this->GetDeliveryStatus(),true),'traffic'=>json_decode($this->GetTrafficStatistics(),true),'debug'=>$debug?GetValue($debug):'',
                    'portal'=>$this->ReadPropertyInteger('PortalInstanceID')?'/hook/alarm_portal_'.$this->ReadPropertyInteger('PortalInstanceID'):'','documentation'=>$this->ReadPropertyInteger('DocumentationInstanceID')?'/hook/alarm_documentation_'.$this->ReadPropertyInteger('DocumentationInstanceID'):''],JSON_THROW_ON_ERROR);return;
            }
            if($action!=='')throw new RuntimeException('Unknown page action.');
            $nonce=bin2hex(random_bytes(16));header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; style-src 'nonce-$nonce'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");header('Content-Type: text/html; charset=utf-8');
            $script = implode("\n", array_map(static fn(string $file): string => file_get_contents(__DIR__ . '/' . $file),
                ['web-dashboard.js', 'web-tree.js', 'web-connections.js']));
            $page = str_replace(['__TREE_SCRIPT__', '__DASHBOARD_STYLE__'], [$script, file_get_contents(__DIR__ . '/web-dashboard.css')],
                file_get_contents(__DIR__ . '/web.html'));
            echo str_replace('__NONCE__', $nonce, $page);
        }catch(Throwable $e){http_response_code(400);header('Content-Type: application/json');echo json_encode(['ok'=>false,'error'=>$e instanceof JsonException?'Invalid JSON.':$e->getMessage()],JSON_INVALID_UTF8_SUBSTITUTE);}
    }
}
