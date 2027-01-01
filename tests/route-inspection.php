<?php
declare(strict_types=1);
require __DIR__ . '/bootstrap.php';

$sender = fresh();
connectPeer(static function (string $method, array $args) {
    if (in_array($method, ['RSR_InspectRoute', 'RSR_SearchRoute'], true)) {
        $function = substr($method, 4);
        $receiver = $GLOBALS['modules'][$args[0]];
        if ((new ReflectionMethod($receiver, $function))->getNumberOfParameters() !== count($args) - 1) {
            throw new RuntimeException('Wrong number of JSON-RPC parameters.');
        }
        return $receiver->{$function}(...array_slice($args, 1));
    }
    return null;
});
$sender->ProvisionTargets();
$target = invoke($sender, 'GetTargetConfig', 'Berlin');
$peer = invoke($sender, 'inspectionPeer', $target);
$receiver = $GLOBALS['modules'][$peer['receiver']];
$source = $sender->attributes['SourceIdentity'];
$key = hash('sha256', 'Berlin');
$healthKey = 'RS_Health_' . $key;
$ackKey = 'RS_Ack_' . $key;
$identity = invoke($sender, 'inspectionKey', $peer);

obj(20002, 2, 10002, 'Remote example');
obj(20003, 2, 10003, 'Outside scope');
$tree = json_decode($receiver->InspectRoute($source, 'tree', 0, 0, 20002), true);
check(array_column($tree['nodes'], 'id') === [10002, 20002], 'Exact receiver lookup includes its permitted ancestor.');
check(json_decode($receiver->InspectRoute($source, 'tree', 0, 0, 20003), true)['nodes'] === [], 'Receiver excludes other roots.');
obj(14578, 0, 0, 'mirror');
$outside = invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'local','id'=>'14578']);
check($outside['nodes'] === [], 'The mapped tree remains limited to assigned roots.');
$picker = invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'local','id'=>'14578','scope'=>'picker']);
check(($picker['nodes'][0]['id'] ?? 0) === 14578, 'The source picker resolves a top-level unmapped folder by ID.');
$search = invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'local','scope'=>'picker','query'=>'mirror']);
check(($search['paths'][0][0]['id'] ?? 0) === 14578, 'The source picker can also find the unmapped folder by name.');
$receiverPicker = json_decode($receiver->InspectRoute($source, 'picker', 0, 0, 14578), true);
check(($receiverPicker['nodes'][0]['id'] ?? 0) === 14578, 'The receiver picker exposes an unmapped folder through an explicit request.');
$remoteSearch = invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'remote','scope'=>'picker','query'=>'mirror']);
check(($remoteSearch['paths'][0][0]['id'] ?? 0) === 14578, 'Remote name search uses its own compatible RPC method.');
throws(fn() => $receiver->InspectRoute(str_repeat('a', 32), 'health', 0, 0, 0), 'Receiver rejects the wrong sender identity.');
throws(fn() => $receiver->ValidateMappingPaths($source, json_encode([['root'=>10002,'id'=>20001,'path'=>['Remote example']]])), 'Destination path occupied by an unrelated variable is rejected.');

$GLOBALS['requests'] = [];
$vault = new IPSModule(); $vault->InstanceID = 42; $vault->Create();
$vault->properties = ['PortalEnabled' => true, 'PortalOrigin' => 'https://fixture.invalid'];
$GLOBALS['moduleIDs'][42] = RemoteSyncSecrets::OLD;
$sender->properties['WebEnabled'] = true;
$_SERVER['HTTP_HOST'] = 'fixture.invalid';
$_SERVER['REQUEST_METHOD'] = 'GET';
$_GET = ['action' => 'summary'];
$_COOKIE['SEC_PORTAL_V2_42'] = 'fixture-session';
$GLOBALS['signedIn'] = false;
ob_start(); $sender->ProcessHookData(); $html = ob_get_clean();
check(http_response_code() === 401 && str_contains($html, 'passkey'), 'Summary is guarded by passkey session.');
$GLOBALS['signedIn'] = true;
ob_start(); $sender->ProcessHookData(); $summary = json_decode(ob_get_clean(), true);
check(isset($summary['connections'][0]) && $summary['connections'][0]['lastDelivery'] === null &&
    $summary['connections'][0]['lastReceiverCheck'] === null && $GLOBALS['requests'] === [], 'Summary performs zero RPC and keeps evidence unknown.');
$result = invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'remote','id'=>'20002']);
check(count($result['nodes']) === 2 && count($GLOBALS['requests']) === 1, 'Remote exact lookup costs one request.');
invoke($sender, 'administrationTree', ['folder'=>'Berlin','side'=>'remote','id'=>'20002']);
check(count($GLOBALS['requests']) === 1, 'Receiver cache hit makes no request.');
check($GLOBALS['curlOptions'][CURLOPT_TIMEOUT_MS] === 2000 && $GLOBALS['curlOptions'][CURLOPT_SSL_VERIFYHOST] === 2, 'Metadata uses bounded, verified TLS transport.');

event($sender, 19);
$sender->buffers[$healthKey] = json_encode(['identity'=>$identity,'idleSince'=>time()-125]);
$sender->CheckIdleReceivers();
check(count($GLOBALS['requests']) === 1, 'Pending delivery suppresses idle probe.');
forceDue($sender);
flushLane($sender);
$ack = json_decode($sender->buffers[$ackKey], true);
check($ack['at'] > 0 && !isset(json_decode($sender->buffers[$healthKey], true)['check']), 'Acknowledgement updates only the delivery time.');
$receipt = invoke($sender, 'connectionSummary')[0]['lastSynchronized'];
check($receipt['count'] === 1 && $receipt['sample'][0]['id'] === 20001 && $receipt['at'] === $ack['at'],
    'Acknowledged value delivery records the actual source variable without copying its value.');
invoke($sender, 'recordDeliveryEvidence', 'Berlin', $target, $peer['receiver'],
    [['EventID'=>'rejected','LocalID'=>20003,'Name'=>'Not mirrored']], []);
$rejected = invoke($sender, 'connectionSummary')[0];
check($rejected['lastDeliveryRejected'] === 1 && $rejected['lastSynchronized'] === $receipt,
    'An unacknowledged batch reports the failure without claiming a new synchronized variable.');
$laneKey = invoke($sender, 'laneKey', 'Berlin', 1);
invoke($sender, 'updateRetry', $laneKey, true, 'authentication_error');
$retry = invoke($sender, 'connectionSummary')[0];
check($retry['deliveryRetrying'] && $retry['deliveryRetryReason'] === 'authentication_error',
    'Connection status exposes an active delivery retry and its safe reason.');
invoke($sender, 'updateRetry', $laneKey, false);
$before = count($GLOBALS['requests']);
$sender->CheckIdleReceivers();
check(count($GLOBALS['requests']) === $before, 'A recent acknowledgement defers probe.');
$ack['at'] = time() - 125;
$sender->buffers[$ackKey] = json_encode($ack);
$sender->buffers[$healthKey] = json_encode(['identity'=>$identity,'idleSince'=>time()-125]);
$sender->CheckIdleReceivers();
$summary = invoke($sender, 'connectionSummary');
check(count($GLOBALS['requests']) === $before + 1 && end($GLOBALS['requests'])['method'] === 'RSR_InspectRoute', 'An idle route runs one read-only probe without a page request.');
check($summary[0]['lastReceiverCheck']['status'] === 'reachable' && $summary[0]['lastDelivery'] === $ack['at'], 'Probe updates only receiver check time.');
$sender->properties['SyncEnabled'] = false;
$sender->CheckIdleReceivers();
check(count($GLOBALS['requests']) === $before + 1, 'Paused sender makes no health request.');
$sender->properties['SyncEnabled'] = true;
$sender->properties['Roots'] = '[]';
$sender->attributes['SyncListCache'] = '[]';
$sender->attributes['_DeliveryLanes'] = '{}';
unset($sender->buffers[$ackKey], $sender->buffers[$healthKey]);
$sender->ProvisionTargets();
$peer = invoke($sender, 'inspectionPeer', $target);
$sender->buffers[$healthKey] = json_encode(['identity'=>invoke($sender, 'inspectionKey', $peer),'idleSince'=>time()-125]);
$before = count($GLOBALS['requests']);
$sender->CheckIdleReceivers();
$unmapped = invoke($sender, 'connectionSummary')[0];
check($unmapped['roots'] === 0 && $unmapped['lastReceiverCheck']['status'] === 'reachable' && $unmapped['lastSynchronized'] === null &&
    count($GLOBALS['requests']) === $before + 1, 'An unmapped verified receiver gets an idle check without implying synchronization.');
foreach ([
    ['Remote transport failed (cURL 6).',0,'dns_error'],
    ['Remote transport failed (cURL 7).',0,'connect_error'],
    ['Remote transport failed (cURL 28).',0,'timeout'],
    ['Remote transport failed (cURL 60).',0,'tls_error'],
    ['Remote endpoint returned HTTP 403.',0,'authentication_error'],
    ['Remote endpoint returned HTTP 404.',0,'api_not_found'],
    ['Remote endpoint returned HTTP 429.',0,'server_busy'],
    ['Remote endpoint returned HTTP 502.',0,'server_error'],
    ['Remote API rejected RSR_InspectRoute (code -44001).',-44001,'unsupported'],
    ['Remote API rejected RSR_InspectRoute (code -32603).',-32603,'api_rejected'],
    ['Target Secrets instance is unavailable.',0,'connection_settings'],
    ['Receiver identity mismatch.',0,'identity_mismatch'],
    ['Invalid JSON-RPC response envelope.',0,'unexpected_response'],
    ['Unclassified error.',0,'unavailable']
] as [$message,$code,$expected]) {
    check(invoke($sender, 'receiverFailureCode', new RuntimeException($message, $code)) === $expected,
        'Connection failure uses a stable human-readable category: ' . $expected);
}
$sender = fresh();
connectPeer();
$GLOBALS['secretFail'] = true;
$sender->ProvisionTargets();
$setup = invoke($sender, 'connectionSummary')[0];
check($setup['receiver'] === null && $setup['receiverSetupIssue'] === 'connection_settings',
    'A receiver not yet verified reports why setup failed.');
$GLOBALS['secretFail'] = false;
$sender->ProvisionTargets();
$setup = invoke($sender, 'connectionSummary')[0];
check($setup['receiver'] > 0 && $setup['receiverSetupIssue'] === null, 'A verified receiver clears its setup failure.');
echo 'PASS route inspection: ' . $GLOBALS['testCount'] . " assertions\n";
