const treeCache = new Map();
const treeReads = new Map();
let treeGeneration = 0;
let treeRequests = new AbortController();
let chosenSource = 0;
let chosenDestination = 0;
const chosenVariables = new Map();
let savedConfiguration;
let treePrefetch;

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
    const routes = status.connections;
    if (!routes.some(route => route.folder === selectedRoute)) selectedRoute = routes[0]?.folder || '';
    statCards('connection-stats', [
        ['↔', routes.length, 'Remote targets'],
        ['▤', routes.filter(route => route.roots > 0).length, 'Mapped routes'],
        ['⇄', routes.reduce((total, route) => total + (route.activeSelections || 0), 0), 'Active selections'],
        ['✓', routes.filter(route => routeHealth(route).tone === 'good').length, 'Reachable receivers']
    ]);
    byId('route-map').hidden = routeView !== 'map';
    byId('route-matrix').hidden = routeView !== 'matrix';
    for (const view of ['map','matrix']) byId('view-' + view).setAttribute('aria-pressed', String(view === routeView));
    if (routeView === 'map') renderRouteMap(routes);
    else renderRouteMatrix(routes);
    renderRouteDetails(routes.find(route => route.folder === selectedRoute));
    const body = byId('routes');
    body.replaceChildren();
    const filter = byId('route-filter').value;
    for (const route of routes) {
        if ((filter === 'mapped' && !route.roots) || (filter === 'unmapped' && route.roots)) continue;
        const row = body.insertRow();
        row.insertCell().append(routeChoice(route));
        cell(row, route.type ? route.type + ' · ' + route.endpoint : 'Endpoint not observed');
        cell(row, route.roots ?? '—');
        cell(row, synchronizationLabel(route));
        cell(row, formatTime(route.lastDelivery));
        cell(row, checkLabel(route));
    }
}

async function selectTreeRoute() {
    const picker = byId('tree-route');
    treeRequests.abort();
    treeRequests = new AbortController();
    treeGeneration++;
    chosenVariables.clear();
    chosenSource = chosenDestination = 0;
    for (const side of ['local', 'remote']) byId(side + '-tree').querySelector('ul').replaceChildren();
    byId('remote-tree').querySelector('[role=status]').textContent = 'Browse or search when you need the remote tree.';
    byId('local-tree').querySelector('[role=status]').textContent = 'Browse or search the local tree.';
    describeMapping();
    refreshRootPicker();
    setupView = 'status';
    if (picker.value && status.connections.some(route => route.folder === picker.value)) selectedRoute = picker.value;
    renderSetup();
}

async function fetchTree(side, parameters = {}) {
    const query = {side, folder: byId('tree-route').value, ...parameters};
    const key = JSON.stringify(query);
    const cached = treeCache.get(key);
    if (cached && Date.now() - cached.at < 30000) return cached.value;
    const signal = treeRequests.signal;
    const pending = treeReads.get(key);
    if (pending?.signal === signal) return pending.result;
    const result = read('tree', query, signal).then(data => {
        if (!signal.aborted && !data.unavailable && !data.staleSince) {
            if (treeCache.size >= 100) treeCache.delete(treeCache.keys().next().value);
            treeCache.set(key, {at: Date.now(), value: data});
        }
        return data;
    }).finally(() => {
        if (treeReads.get(key)?.result === result) treeReads.delete(key);
    });
    treeReads.set(key, {signal, result});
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
        const nodes = result.nodes.filter(node => node.type === 0 || node.type === 1 ||
            (side === 'local' && sourceRoot && node.type === 2)).map(node => makeTreeNode(side, node, sourceRoot, scope));
        if (after) {
            list.querySelector(':scope > .receiver-branch-controls')?.remove();
            list.append(...nodes);
        } else list.replaceChildren(...nodes);
        list.dataset.loaded = 'true';
        updateTreeStatus(side, result, nodes.length ? '' : 'No eligible objects in this page.');
        if (result.next) {
            const next = element('li', null, 'receiver-branch-controls');
            const more = treeButton('Show more folders', async () => {
                more.disabled = true;
                try { await showTreePage(side, list, parent, result.next, sourceRoot, scope); }
                finally { more.disabled = false; }
            });
            next.append(more);
            list.append(next);
            clearTimeout(treePrefetch);
            treePrefetch = setTimeout(() => {
                if (generation === treeGeneration && next.getClientRects().length && !document.hidden) {
                    fetchTree(side, {parent, after:result.next, scope}).catch(() => {});
                }
            }, 650);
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

function explorerFolderLabel(node, label) {
    const icon = element('span', null, 'receiver-folder-icon' + (node.type === 1 ? ' instance' : ''));
    icon.setAttribute('aria-hidden', 'true');
    label.classList.add('receiver-folder-choice');
    label.prepend(icon);
    return label;
}

function makeTreeNode(side, node, sourceRoot, scope = '') {
    const item = document.createElement('li');
    item.dataset.id = node.id;
    const line = element('div', null, 'receiver-folder-row');
    const field = byId(side === 'local' ? 'draft-source' : 'draft-destination');
    line.classList.toggle('selected', Number(field.value) === node.id);
    item.append(line);
    const configured = connectionRoots().some(pair => pair.LocalRootID === node.id);
    const root = configured ? node.id : sourceRoot;
    if (node.children) {
        const branch = document.createElement('ul');
        branch.hidden = true;
        const expand = treeButton('▸', async () => {
            branch.hidden = !branch.hidden;
            expand.setAttribute('aria-expanded', String(!branch.hidden));
            expand.textContent = branch.hidden ? '▸' : '▾';
            expand.setAttribute('aria-label', (branch.hidden ? 'Expand ' : 'Collapse ') + node.name);
            if (!branch.hidden && !branch.dataset.loaded) await showTreePage(side, branch, node.id, 0, root, scope);
        });
        expand.className = 'receiver-folder-toggle';
        expand.setAttribute('aria-label', 'Expand ' + node.name);
        expand.setAttribute('aria-expanded', 'false');
        line.append(expand);
        item.append(branch);
    } else line.append(element('span'));
    const title = element('span', node.name);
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
        const variable = element('label');
        variable.append(box, title);
        line.append(variable);
    } else if (node.type === 0 || node.type === 1) {
        const select = treeButton(node.name, () => selectExplorerFolder(side, node.id));
        line.append(explorerFolderLabel(node, select));
    } else {
        line.append(title);
    }
    line.append(element('span', '#' + node.id, 'receiver-object-id'));
    return item;
}

function selectExplorerFolder(side, id) {
    if (side === 'local') setDraftSource(id);
    else {
        chosenDestination = id;
        byId('draft-destination').value = id;
        describeMapping();
    }
    const pane = byId(side + '-tree');
    pane.querySelectorAll('li[data-id] > .receiver-folder-row').forEach(row => {
        row.classList.toggle('selected', Number(row.parentElement.dataset.id) === id);
    });
}

function writeExplorerFolder(parent, name, connection) {
    return connection ? api('create-target-folder', {parent, name, key:connection.key, ticket:connection.treeTicket}) :
        api('create-local-source-folder', {parent, name});
}

function mountSavedRouteFolderForm(side) {
    const pane = byId(side + '-tree');
    const field = byId(side === 'local' ? 'draft-source' : 'draft-destination');
    const list = pane.querySelector('ul');
    const fields = byId('saved-folder-create-template').content.cloneNode(true);
    const toggle = fields.querySelector('button');
    const form = fields.querySelector('form');
    const input = form.querySelector('input');
    const parent = form.querySelector('select');
    const submit = form.querySelector('button');
    const local = side === 'local';
    submit.textContent = local ? 'Create on this server' : 'Create on remote server';
    toggle.onclick = () => {
        form.hidden = !form.hidden;
        toggle.setAttribute('aria-expanded', String(!form.hidden));
        if (form.hidden) return;
        parent.replaceChildren(new Option('Top level', '0'));
        if (Number(field.value) > 0) {
            const label = list.querySelector('li[data-id="' + Number(field.value) + '"] .receiver-folder-choice')?.textContent;
            parent.append(new Option(label || 'Folder #' + field.value, field.value));
            parent.value = field.value;
        }
        input.value = '';
        input.focus();
    };
    form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const generation = treeGeneration;
        const name = input.value.trim();
        if (!name) return updateTreeStatus(side, {}, 'Enter a folder name.');
        const parentID = Number(parent.value);
        submit.disabled = true;
        try {
            let connection;
            if (!local) {
                const folder = byId('tree-route').value;
                const saved = JSON.parse(savedConfiguration.Properties.Targets).find(target => target.Name === folder);
                const target = connectionTargets().find(target => target.Name === folder);
                if (!saved || JSON.stringify(saved) !== JSON.stringify(target)) {
                    throw Error('Save this connection before creating a folder on the remote server.');
                }
                const verified = await api('discover-target', {key:saved.RemoteKey});
                const endpoint = status.connections.find(route => route.folder === folder)?.endpoint;
                if (endpoint && verified.endpoint !== endpoint) throw Error('The remote server address changed. Verify the saved connection first.');
                connection = {...verified,key:saved.RemoteKey};
            }
            if (generation !== treeGeneration) return;
            const created = await writeExplorerFolder(parentID, name, connection);
            if (generation !== treeGeneration) return;
            selectExplorerFolder(side, created.id);
            form.hidden = true;
            toggle.setAttribute('aria-expanded', 'false');
            treeCache.clear();
            const result = await fetchTree(side, {id:created.id, scope:'picker'});
            if (generation !== treeGeneration) return;
            list.replaceChildren();
            renderObjectPath(side, result.nodes);
            updateTreeStatus(side, result, 'Created and selected ' + created.name + '.');
        } catch (error) {
            if (generation === treeGeneration) updateTreeStatus(side, {}, error.message);
        } finally {
            submit.disabled = false;
        }
    };
    pane.insertBefore(fields, pane.querySelector('[role=status]'));
    pane.querySelector('[data-folder-ids]').onchange = event => list.classList.toggle('show-object-ids', event.target.checked);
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
            expand.textContent = '▾';
            expand.setAttribute('aria-label', 'Collapse ' + node.name);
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
    byId('feedback').textContent = 'Mapping staged. Review it here before saving.';
    renderDraft();
}

for (const section of document.querySelectorAll('[data-tab]')) section.onclick = () => openDashboardTab(section.dataset.tab);
byId('tree-route').onchange = () => run(selectTreeRoute);
byId('browse-remote').onclick = () => run(() => showTreePage('remote', byId('remote-tree').querySelector('ul'), 0, 0, 0, 'picker'));
byId('browse-local').onclick = () => run(() => showTreePage('local', byId('local-tree').querySelector('ul'), 0, 0, 0, 'picker'));
byId('stage-mapping').onclick = stageTreeMapping;
for (const button of document.querySelectorAll('[data-find]')) {
    const side = button.dataset.find;
    mountSavedRouteFolderForm(side);
    button.onclick = () => run(() => findTreeObject(side));
    byId(side + '-tree').querySelector('input[type=search]').onkeydown = event => {
        if (event.key === 'Enter') button.click();
    };
}
