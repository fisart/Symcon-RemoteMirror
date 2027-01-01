let selectedRoute = '';
let routeView = 'map';
let deliverySnapshot;
let diagnosticSnapshot;
let healthRefreshPending = false;
let healthViewKey;

async function refreshRecordedRouteHealth() {
    const current = status;
    if (!current || document.hidden || currentTab !== 'connections' || document.querySelector('dialog[open]') || healthRefreshPending) return;
    healthRefreshPending = true;
    try {
        const snapshot = await read('connection-health', {}, AbortSignal.timeout(8000));
        if (status !== current || document.hidden || currentTab !== 'connections' || document.querySelector('dialog[open]')) return;
        const unchanged = snapshot.capture === current.capture && snapshot.idleCheckInterval === current.idleCheckInterval &&
            JSON.stringify(snapshot.connections) === JSON.stringify(current.connections);
        Object.assign(status, snapshot);
        const key = JSON.stringify([snapshot, snapshot.connections.map(route => routeHealth(route).label)]);
        if (unchanged && key === healthViewKey) return;
        healthViewKey = key;
        byId('state').textContent = 'Version ' + status.version + ' · Capture ' + (status.capture ? 'enabled' : 'paused');
        renderConnections();
    } catch {
        // Keep the last recorded status during a temporary refresh failure.
    } finally {
        healthRefreshPending = false;
    }
}

setInterval(refreshRecordedRouteHealth, 10000);

function element(tag, text, className) {
    const child = document.createElement(tag);
    if (text != null) child.textContent = text;
    if (className) child.className = className;
    return child;
}

function formatTime(timestamp) {
    return timestamp ? new Date(timestamp * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : 'Unknown';
}

function statCards(target, cards) {
    byId(target).replaceChildren(...cards.map(([mark, value, label]) => {
        const card = element('div', null, 'stat');
        const icon = element('span', mark, 'stat-icon');
        icon.setAttribute('aria-hidden', 'true');
        const caption = element('div');
        caption.append(element('strong', Number(value).toLocaleString()), element('small', label));
        card.append(icon, caption);
        return card;
    }));
}

function metricRows(target, rows) {
    target.replaceChildren(...rows.map(([label, value]) => {
        const line = element('div', null, 'metric');
        line.append(element('dt', label), element('dd', String(value)));
        return line;
    }));
}

const receiverStatusMessages = {
    reachable:{label:'Reachable'},
    dns_error:{label:'Server address could not be resolved', detail:'Check the hostname in Password Manager and DNS on the sender.'},
    connect_error:{label:'Could not connect to the server', detail:'Check that Symcon is running and its HTTPS port is reachable from the sender.'},
    timeout:{label:'Receiver check timed out', detail:'The server did not answer in time. Check the network path and server load.'},
    tls_error:{label:'HTTPS certificate verification failed', detail:'Check that the certificate matches the hostname and that the sender trusts its certificate chain.'},
    authentication_error:{label:'Server rejected the connection credentials', detail:'Check the saved credentials and API permissions in Password Manager.'},
    api_not_found:{label:'Symcon API was not found', detail:'Check that the saved HTTPS address points to this installation’s Symcon API.'},
    server_busy:{label:'Server is limiting requests', detail:'The sender will try again. Check the destination if it keeps limiting requests.'},
    server_error:{label:'Server returned an error', detail:'Check the destination’s Symcon and HTTPS proxy logs.'},
    unsupported:{label:'Receiver API does not support this request', detail:'Verify the RemoteSync version and the connection account’s API permissions on the destination.'},
    api_rejected:{label:'Receiver rejected the request', detail:'Check Diagnostics and the destination’s receiver log for the rejection reason.'},
    unexpected_response:{label:'Server did not send a valid RemoteSync reply', detail:'Verify that the address points to the Symcon API and check the receiver logs.'},
    identity_mismatch:{label:'The reply did not match the expected receiver', detail:'Verify the saved server and receiver folder before retrying.'},
    connection_settings:{label:'Saved connection settings could not be read', detail:'Check that the Password Manager entry exists and contains the address and credentials.'},
    worker_unavailable:{label:'The sender could not start a delivery worker', detail:'Check the sender’s Symcon log for the scheduling failure.'},
    unavailable:{label:'Receiver request did not complete', detail:'Check Diagnostics for the request failure and verify the saved connection.'}
};

function routeHealth(route) {
    const check = route.lastReceiverCheck;
    if (!status.capture) return {label:'Sender paused', tone:''};
    if (route.deliveryRetrying) {
        const issue = receiverStatusMessages[route.deliveryRetryReason] ?? receiverStatusMessages.unavailable;
        const cause = route.deliveryRetryReason === 'timeout' ? 'Server did not answer in time' : issue.label;
        return {label:'Delivery retrying · ' + cause, detail:issue.detail, tone:'bad'};
    }
    if (route.receiverSetupIssue) {
        const issue = receiverStatusMessages[route.receiverSetupIssue] ?? receiverStatusMessages.unavailable;
        return {label:'Receiver setup failed · ' + issue.label, detail:issue.detail, tone:'bad'};
    }
    const freshness = 2 * (status.idleCheckInterval || 60);
    const now = Date.now() / 1000;
    const noVariables = route.activeSelections === 0;
    const noVariablesLabel = 'Receiver reachable · No variables selected';
    if (route.lastDelivery && (!check || check.status === 'reachable' || route.lastDelivery > check.at) && now - route.lastDelivery <= freshness) {
        return {label:noVariables ? noVariablesLabel : 'Reachable · delivery acknowledged', tone:'good'};
    }
    if (!status.idleCheckInterval) return {label:'Idle checks disabled', tone:''};
    if (!route.receiver) {
        return {label:'Receiver not verified yet', detail:'Check the server and receiver folder in route setup.', tone:'warn'};
    }
    if (!check) return {label:'Checking connection', tone:''};
    if (check.status !== 'reachable') {
        return {...(receiverStatusMessages[check.status] ?? receiverStatusMessages.unavailable), tone:'bad'};
    }
    if (now - check.at > freshness) {
        return {label:'Receiver status is out of date', detail:'The sender has no recent receiver check or delivery acknowledgement.', tone:'warn'};
    }
    if (noVariables) return {label:noVariablesLabel, tone:'good'};
    return {label:route.lastDelivery ? 'Receiver reachable · No recent delivery acknowledgement' :
        'Receiver reachable · No delivery acknowledged yet', tone:'good'};
}

function checkLabel(route) {
    const check = route.lastReceiverCheck;
    return check ? formatTime(check.at) + ' · ' + (receiverStatusMessages[check.status] ?? receiverStatusMessages.unavailable).label : 'No check recorded';
}

function synchronizationLabel(route) {
    if (!status.capture) return 'Capture paused';
    if (route.deliveryRetrying) return 'Delivery retrying';
    if (route.lastDeliveryRejected) {
        const count = route.lastDeliveryRejected;
        return count + (count === 1 ? ' update was' : ' updates were') + ' not acknowledged in the last batch';
    }
    if (!route.activeSelections) return 'No variables selected';
    if (route.lastSynchronized) {
        const count = route.lastSynchronized.count;
        return count + (count === 1 ? ' variable' : ' variables') + ' acknowledged in last batch';
    }
    return route.lastDelivery ? 'Delivery acknowledged' : 'No variable delivery recorded';
}

function synchronizedVariablesLabel(receipt) {
    if (!receipt) return 'No variable details recorded';
    const names = receipt.sample.map(variable => (variable.name ? variable.name + ' ' : '') + '#' + variable.id);
    if (receipt.count > names.length) names.push('and ' + (receipt.count - names.length) + ' more');
    return formatTime(receipt.at) + ' · ' + names.join(', ');
}

function chooseRoute(folder) {
    selectedRoute = folder;
    renderConnections();
}

function routeChoice(route) {
    const button = treeButton(route.folder, () => chooseRoute(route.folder));
    button.classList.add('branch-button');
    button.setAttribute('aria-pressed', String(selectedRoute === route.folder));
    return button;
}

function renderRouteMap(routes) {
    const node = element('div', null, 'map-node');
    node.append(element('strong', status.sender?.name || 'This installation'),
        element('small', (status.sender?.instance || 'RemoteSync sender') + (status.sender?.id ? ' · #' + status.sender.id : '')));
    const branches = element('div', null, 'map-branches');
    for (const route of routes) {
        const row = element('div', null, 'map-branch');
        const button = routeChoice(route);
        const health = routeHealth(route);
        button.append(element('small', [route.type, health.label].filter(Boolean).join(' · ')));
        const line = element('span', null, 'map-line');
        line.setAttribute('aria-hidden','true');
        row.append(line, button);
        branches.append(row);
    }
    if (!routes.length) branches.append(element('p', 'No remote targets configured.', 'hint'));
    byId('route-map').replaceChildren(node, branches);
}

function renderRouteMatrix(routes) {
    const table = element('table');
    const headings = table.createTHead().insertRow();
    for (const label of ['From → To', ...routes.map(route => route.folder)]) {
        const header = element('th', label);
        header.scope = 'col';
        headings.append(header);
    }
    const row = table.createTBody().insertRow();
    const sender = element('th', status.sender?.name || 'This installation');
    sender.scope = 'row';
    row.append(sender);
    for (const route of routes) {
        const target = row.insertCell();
        const button = routeChoice(route);
        const health = routeHealth(route);
        button.replaceChildren(element('span', health.label, 'badge ' + health.tone));
        button.setAttribute('aria-label', route.folder + ' · ' + health.label);
        target.append(button);
    }
    byId('route-matrix').replaceChildren(table);
}

function renderRouteDetails(route) {
    const panel = byId('route-detail');
    panel.replaceChildren(element('p', 'Selected route', 'eyebrow'));
    if (!route) {
        panel.append(element('h2', 'Set up a remote target'), treeButton('Open setup', () => run(() => manageRoute(''))));
        return;
    }
    const health = routeHealth(route);
    panel.append(element('h2', route.folder), element('span', health.label, 'badge ' + health.tone));
    if (health.detail) panel.append(element('p', health.detail, 'hint'));
    panel.append(element('p', [route.type, route.endpoint].filter(Boolean).join(' · ') || 'HTTPS endpoint not yet observed.', 'route-type'));
    if (route.endpoint) panel.append(element('p', 'TLS certificate and hostname verification enabled', 'hint'));
    const metrics = element('dl', null, 'metrics');
    metricRows(metrics, [
        ['Receiver', route.receiver ? '#' + route.receiver : 'Unknown'],
        ['Root pairs', route.roots ?? 'Unknown'],
        ['Active selections', route.activeSelections ?? 'Unknown'],
        ['Synchronization', synchronizationLabel(route)],
        ['Last synchronized variables', synchronizedVariablesLabel(route.lastSynchronized)],
        ['Last acknowledged delivery', formatTime(route.lastDelivery)],
        ['Last receiver check', checkLabel(route)]
    ]);
    const manage = treeButton('Open setup', () => run(() => manageRoute(route.folder)));
    manage.classList.add('primary');
    const delivery = treeButton('View delivery', async () => {
        byId('delivery-route').dataset.requested = route.folder;
        await openDashboardTab('delivery');
    });
    const actions = element('div', null, 'actions');
    actions.append(manage, delivery);
    panel.append(metrics, actions);
}

function renderDelivery() {
    const {delivery, traffic} = deliverySnapshot;
    const lanes = delivery.lanes;
    const picker = byId('delivery-route');
    const preferred = picker.dataset.requested || picker.value;
    const names = [...new Set([...status.connections.map(route => route.folder), ...lanes.map(lane => lane.folder)])];
    picker.replaceChildren(new Option('All routes', ''), ...names.map(name => new Option(name, name)));
    picker.value = names.includes(preferred) ? preferred : '';
    delete picker.dataset.requested;
    const visible = lanes.filter(lane => !picker.value || lane.folder === picker.value);
    const sum = field => visible.reduce((total, lane) => total + Number(lane[field] || 0), 0);
    const retryCount = Object.keys(delivery.retry).length;
    statCards('delivery-stats', [
        ['↦', sum('normalPending'), 'Ordinary pending'],
        ['↶', sum('historyPending'), 'Full History pending'],
        ['▤', sum('historyBytes'), 'History bytes'],
        ['↻', retryCount, 'Retrying lanes · sender']
    ]);
    byId('lanes').replaceChildren();
    const balances = byId('lane-balances');
    balances.replaceChildren();
    const max = Math.max(1, ...visible.map(lane => Number(lane.normalPending) + Number(lane.historyPending)));
    for (const lane of visible) {
        const row = byId('lanes').insertRow();
        for (const field of ['folder','lane','normalPending','historyPending','historyBytes']) cell(row, lane[field]);
        const total = Number(lane.normalPending) + Number(lane.historyPending);
        const line = element('div', null, 'lane-balance');
        line.append(element('small', lane.folder + ' · lane ' + lane.lane + ' · ' + total + ' queued'));
        const bar = element('progress');
        bar.max = max;
        bar.value = total;
        bar.setAttribute('aria-label', lane.folder + ' lane ' + lane.lane + ', queued items');
        line.append(bar);
        balances.append(line);
    }
    if (!visible.length) balances.append(element('p', 'No delivery lanes recorded for this view.', 'hint'));
    byId('retry').textContent = retryCount + ' lanes in transport retry across this sender.';
    byId('traffic').textContent = JSON.stringify(traffic, null, 2);
    byId('traffic-since').textContent = 'Since ' + formatTime(traffic.Since);
    metricRows(byId('traffic-summary'), [
        ['Accepted updates', traffic.AcceptedUpdates ?? 0], ['Successful batches', traffic.SuccessfulBatches ?? 0],
        ['Failed batches', traffic.FailedBatches ?? 0], ['RPC requests', traffic.RPCRequests ?? 0]
    ]);
}

function renderDiagnostics() {
    const {debug, levels = {}} = diagnosticSnapshot;
    const query = byId('event-search').value.trim().toLowerCase();
    const level = byId('event-level').value;
    const entries = (debug || '').split(/\r?\n/).filter(Boolean).reverse().map(line => {
        const parts = line.match(/^(\S+)\s+\[(\d+)\]\s+(.*)$/);
        const severity = parts ? Object.keys(levels).find(key => Number(levels[key]) === Number(parts[2])) || 'info' : 'info';
        return {line, severity, date:parts?.[1], message:parts?.[3] ?? line};
    });
    const matching = entries.filter(event => (level === 'all' || event.severity === level) && event.line.toLowerCase().includes(query));
    byId('event-count').textContent = matching.length + ' matching messages' + (matching.length > 100 ? ' · latest 100 shown' : '');
    byId('debug').textContent = debug || 'No entries';
    byId('events').replaceChildren(...matching.slice(0,100).map(event => {
        const item = element('li');
        const time = element('time', event.date ? event.date.replace('T',' ') : '—');
        if (event.date) time.dateTime = event.date;
        item.append(time, element('span', event.severity, 'badge ' + (event.severity === 'error' ? 'bad' : event.severity === 'warning' ? 'warn' : '')),
            element('p', event.message));
        return item;
    }));
}

function openDashboardTab(tab) {
    return run(async () => {
        currentTab = tab;
        for (const button of document.querySelectorAll('[data-tab]')) {
            const active = button.dataset.tab === currentTab;
            byId(button.dataset.tab).hidden = !active;
            if (active) button.setAttribute('aria-current','page');
            else button.removeAttribute('aria-current');
        }
        await refresh();
        if (currentTab === 'connections' && byId('manage-connections').open) await openConnectionControls();
    });
}

byId('delivery-route').onchange = () => {if (deliverySnapshot) renderDelivery();};
byId('event-search').oninput = byId('event-level').onchange = () => {if (diagnosticSnapshot) renderDiagnostics();};
byId('route-filter').onchange = () => {if (status) renderConnections();};
for (const view of ['map','matrix']) byId('view-' + view).onclick = () => {routeView = view; if (status) renderConnections();};
