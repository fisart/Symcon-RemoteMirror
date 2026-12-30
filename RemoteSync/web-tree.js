const treeCache = new Map();
let treeGeneration = 0;
let treeRequests = new AbortController();
let chosenSource = 0;
let chosenDestination = 0;
const chosenVariables = new Map();
let savedConfiguration;

async function read(action, parameters = {}, signal) {
    const query = new URLSearchParams({action, ...parameters});
    const response = await fetch('?' + query, {signal});
    if (response.status === 401) throw Error('Your Portal session expired. Sign in again before continuing.');
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Request failed');
    return result;
}

async function loadConfiguration() {
    if (config) return;
    const data = await read('configuration');
    config = data.config;
    savedConfiguration = structuredClone(data.config);
    revision = data.revision;
    renderConfig([]);
}

function renderConnections() {
    const body = byId('routes');
    body.replaceChildren();
    const time = value => value ? new Date(value * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'Unknown';
    for (const route of status.connections) {
        const row = body.insertRow();
        cell(row, route.folder + (route.receiver ? ' · #' + route.receiver : ''));
        cell(row, route.type ? route.type + ' · ' + route.endpoint : 'Endpoint not observed');
        cell(row, time(route.lastDelivery));
        let result = 'Idle health unknown';
        if (route.lastReceiverCheck) {
            const check = route.lastReceiverCheck;
            result = time(check.at) + ' · ' + check.status.replaceAll('_', ' ');
            if (Date.now() / 1000 - check.at > 2 * status.idleCheckInterval) result += ' · stale';
        }
        if (!status.capture) result += ' · sender paused';
        if (!status.idleCheckInterval) result += ' · idle checks disabled';
        cell(row, result);
    }
}

async function selectTreeRoute() {
    const picker = byId('tree-route');
    if (!picker.options.length) {
        for (const route of status.connections) picker.add(new Option(route.folder, route.folder));
    }
    treeRequests.abort();
    treeRequests = new AbortController();
    treeGeneration++;
    chosenVariables.clear();
    chosenSource = chosenDestination = 0;
    for (const side of ['local', 'remote']) byId(side + '-tree').querySelector('ul').replaceChildren();
    byId('remote-tree').querySelector('[role=status]').textContent = 'Browse or search when you need the remote tree.';
    describeMapping();
    loadTargetEditor();
    refreshRootPicker();
    if (picker.value) await showTreePage('local', byId('local-tree').querySelector('ul'));
}

async function fetchTree(side, parameters = {}) {
    const query = {side, folder: byId('tree-route').value, ...parameters};
    const key = JSON.stringify(query);
    const cached = treeCache.get(key);
    if (cached && Date.now() - cached.at < 30000) return cached.value;
    const result = await read('tree', query, treeRequests.signal);
    if (!result.unavailable && !result.staleSince) {
        if (treeCache.size >= 100) treeCache.delete(treeCache.keys().next().value);
        treeCache.set(key, {at: Date.now(), value: result});
    }
    return result;
}

function updateTreeStatus(side, result, fallback = '') {
    byId(side + '-tree').querySelector('[role=status]').textContent = result.unavailable ||
        (result.staleSince ? 'Cached snapshot from ' + new Date(result.staleSince * 1000).toISOString() : fallback);
}

async function showTreePage(side, list, parent = 0, after = 0, sourceRoot = 0, scope = '') {
    const generation = treeGeneration;
    updateTreeStatus(side, {}, 'Loading…');
    try {
        const result = await fetchTree(side, {parent, after, scope});
        if (generation !== treeGeneration || !list.isConnected) return;
        list.replaceChildren(...result.nodes.map(node => makeTreeNode(side, node, sourceRoot, scope)));
        updateTreeStatus(side, result, result.nodes.length ? '' : 'No objects in this branch.');
        if (result.next) {
            const next = document.createElement('li');
            next.append(treeButton('Next page', () => showTreePage(side, list, parent, result.next, sourceRoot, scope)));
            list.append(next);
        }
        if (after) {
            const first = document.createElement('li');
            first.append(treeButton('First page', () => showTreePage(side, list, parent, 0, sourceRoot, scope)));
            list.prepend(first);
        }
    } catch (error) {
        if (generation === treeGeneration) updateTreeStatus(side, {}, error.message);
    }
}

function treeButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = action;
    return button;
}

function makeTreeNode(side, node, sourceRoot, scope = '') {
    const item = document.createElement('li');
    item.dataset.id = node.id;
    const title = document.createElement('span');
    title.textContent = node.name + ' #' + node.id;
    item.append(title);
    const configured = connectionRoots().some(pair => pair.LocalRootID === node.id);
    const root = configured ? node.id : sourceRoot;
    if (node.children) {
        const branch = document.createElement('ul');
        branch.hidden = true;
        const expand = treeButton('Expand ' + node.name, async () => {
            branch.hidden = !branch.hidden;
            expand.setAttribute('aria-expanded', String(!branch.hidden));
            expand.textContent = (branch.hidden ? 'Expand ' : 'Collapse ') + node.name;
            if (branch.hidden) branch.replaceChildren();
            else await showTreePage(side, branch, node.id, 0, root, scope);
        });
        expand.setAttribute('aria-expanded', 'false');
        item.prepend(expand, ' ');
        item.append(branch);
    }
    if (side === 'local' && node.type === 2 && sourceRoot) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = chosenVariables.has(node.id);
        box.setAttribute('aria-label', 'Select ' + node.name + ' #' + node.id);
        box.onchange = () => {
            if (box.checked && chosenSource && chosenSource !== root) {
                box.checked = false;
                updateTreeStatus('local', {}, 'Stage or clear the current selection before choosing another root.');
                return;
            }
            if (box.checked) chosenVariables.set(node.id, node);
            else chosenVariables.delete(node.id);
            chosenSource = chosenVariables.size ? root : 0;
            describeMapping();
        };
        item.prepend(box);
    }
    if (side === 'local' && (node.children || node.type === 0 || node.type === 1)) {
        const use = treeButton('Use as source', () => setDraftSource(node.id));
        item.insertBefore(use, item.querySelector('ul'));
    }
    if (side === 'remote' && (node.type === 0 || node.type === 1)) {
        const use = treeButton('Use as target', () => {
            chosenDestination = node.id;
            byId('draft-destination').value = node.id;
            describeMapping();
        });
        item.insertBefore(use, item.querySelector('ul'));
    }
    return item;
}

async function findTreeObject(side) {
    const pane = byId(side + '-tree');
    const query = pane.querySelector('input[type=search]').value.trim().replace(/^#\s*/, '');
    if (!query) return;
    if (!/^\d{1,9}$/.test(query)) return searchConnectionObjects(side, query);
    const generation = treeGeneration;
    const result = await fetchTree(side, {id: query, scope: 'picker'});
    if (generation !== treeGeneration || pane.querySelector('input[type=search]').value.trim().replace(/^#\s*/, '') !== query) return;
    pane.querySelector('ul').replaceChildren();
    renderObjectPath(side, result.nodes);
    updateTreeStatus(side, result, result.nodes.length ? 'Object found.' : 'Object not found on the selected installation.');
}

function renderObjectPath(side, nodes) {
    let list = byId(side + '-tree').querySelector('ul');
    let root = 0;
    for (const node of nodes) {
        const item = makeTreeNode(side, node, root, 'picker');
        list.append(item);
        const branch = item.querySelector('ul');
        if (branch) {
            branch.hidden = false;
            const expand = item.querySelector('[aria-expanded]');
            expand.setAttribute('aria-expanded', 'true');
            expand.textContent = 'Collapse ' + node.name;
            list = branch;
        }
        if (connectionRoots().some(pair => pair.LocalRootID === node.id)) root = node.id;
        if (node === nodes.at(-1)) item.classList.add('match');
    }
}

function describeMapping() {
    const root = config && JSON.parse(byId('roots').value).find(item =>
        item.TargetFolder === byId('tree-route').value && item.LocalRootID === chosenSource);
    const destination = chosenDestination || root?.RemoteRootID;
    const move = root && destination !== root.RemoteRootID;
    byId('mapping-preview').textContent = chosenVariables.size
        ? chosenVariables.size + ' selected · Local #' + chosenSource + ' → Remote #' + destination + (move ? ' · This moves the entire root pair.' : '')
        : 'Select variables from a local branch.';
    byId('stage-mapping').disabled = !root || !chosenVariables.size;
}

function stageTreeMapping() {
    const folder = byId('tree-route').value;
    const roots = JSON.parse(byId('roots').value);
    const mapping = roots.find(root => root.TargetFolder === folder && root.LocalRootID === chosenSource);
    if (!mapping || !chosenVariables.size) return;
    if (chosenDestination && chosenDestination !== mapping.RemoteRootID) {
        if (!confirm('Move the entire root pair to remote folder #' + chosenDestination + '?')) return;
        mapping.RemoteRootID = chosenDestination;
        byId('roots').value = JSON.stringify(roots, null, 2);
    }
    for (const node of chosenVariables.values()) {
        const row = {Folder: folder, LocalRootID: chosenSource, ObjectID: node.id, Name: node.name};
        const prior = selections.get(key(row));
        selections.set(key(row), {...row, ...prior, Active: true, Delete: false, edited: true});
    }
    renderRows();
    byId('feedback').textContent = 'Mapping staged. Review and save in Administration.';
}

for (const section of document.querySelectorAll('[data-tab]')) {
    section.onclick = () => run(async () => {
        currentTab = section.dataset.tab;
        for (const button of document.querySelectorAll('[data-tab]')) {
            byId(button.dataset.tab).hidden = button !== section;
            if (button === section) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        if (currentTab === 'mapping') byId('mapping').append(byId('connection-controls'));
        if (currentTab === 'connections') byId('manage-connections').append(byId('connection-controls'));
        await refresh();
    });
}
byId('tree-route').onchange = () => run(selectTreeRoute);
byId('browse-remote').onclick = () => run(() => showTreePage('remote', byId('remote-tree').querySelector('ul'), 0, 0, 0, 'picker'));
byId('browse-local').onclick = () => run(() => showTreePage('local', byId('local-tree').querySelector('ul'), 0, 0, 0, 'picker'));
byId('stage-mapping').onclick = stageTreeMapping;
for (const button of document.querySelectorAll('[data-find]')) {
    const side = button.dataset.find;
    button.onclick = () => run(() => findTreeObject(side));
    byId(side + '-tree').querySelector('input[type=search]').onkeydown = event => {
        if (event.key === 'Enter') button.click();
    };
}
