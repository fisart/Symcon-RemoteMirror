let editableTarget = '';
let connectionVariables = [];
let variablePage = 0;
let variablesRequest = 0;
let targetKeysLoaded = false;

function connectionRoots() {
    return config ? JSON.parse(byId('roots').value).filter(pair => pair.TargetFolder === byId('tree-route').value) : [];
}

function connectionTargets() {
    return config ? JSON.parse(byId('targets').value) : [];
}

async function openConnectionControls(folder = '') {
    await loadConfiguration();
    if (!targetKeysLoaded) {
        try {
            const result = await read('connection-options');
            for (const name of result.keys) byId('target-keys').append(new Option(name, name));
            targetKeysLoaded = true;
        } catch {
            byId('target-key').placeholder = 'Enter the existing Secrets reference';
        }
    }
    if (!byId('tree-route').options.length) await resetTargetOptions(folder || selectedRoute);
    else if (folder && byId('tree-route').value !== folder && connectionTargets().some(route => route.Name === folder)) {
        byId('tree-route').value = folder;
        await selectTreeRoute();
    }
}

async function resetTargetOptions(selected = '') {
    const routes = byId('tree-route');
    const targets = connectionTargets();
    routes.replaceChildren(...targets.map(target => new Option(target.Name, target.Name)));
    if (selected && targets.some(target => target.Name === selected)) routes.value = selected;
    await selectTreeRoute();
}

function loadTargetEditor() {
    editableTarget = byId('tree-route').value;
    const target = connectionTargets().find(value => value.Name === editableTarget);
    byId('target-name').value = target?.Name ?? '';
    byId('target-key').value = target?.RemoteKey ?? '';
    byId('target-script').value = target?.RemoteScriptRootID ?? '';
    byId('target-secrets').value = target?.RemoteSecretsID ?? '';
}

async function stageTarget() {
    const name = byId('target-name').value.trim();
    const remoteKey = byId('target-key').value.trim();
    const script = Number(byId('target-script').value);
    const secrets = Number(byId('target-secrets').value);
    if (!name || !remoteKey || ![script, secrets].every(id => Number.isInteger(id) && id >= 10000 && id <= 99999)) {
        throw Error('Enter the folder name, server key, remote script root ID and remote Secrets ID.');
    }
    const targets = connectionTargets();
    if (name !== editableTarget && targets.some(target => target.Name === name)) throw Error('A target with that name already exists.');
    if (editableTarget && editableTarget !== name && JSON.parse(byId('roots').value).some(pair => pair.TargetFolder === editableTarget)) {
        throw Error('Rename a target after removing its root assignments. The target name is part of mirror identity.');
    }
    const entry = {Name:name, RemoteKey:remoteKey, RemoteScriptRootID:script, RemoteSecretsID:secrets};
    const index = targets.findIndex(target => target.Name === editableTarget);
    if (index < 0) targets.push(entry);
    else targets[index] = {...targets[index], ...entry};
    byId('targets').value = JSON.stringify(targets, null, 2);
    await resetTargetOptions(name);
    return 'Target staged. Save before verifying the companion or browsing its remote tree.';
}

async function removeTarget() {
    const name = byId('tree-route').value;
    if (!name) return;
    if (connectionRoots().length) throw Error('Remove that target’s root assignments first.');
    if (!confirm('Remove unused target ' + name + ' from this configuration draft?')) return;
    byId('targets').value = JSON.stringify(connectionTargets().filter(target => target.Name !== name), null, 2);
    await resetTargetOptions();
    return 'Target removal staged.';
}

function refreshRootPicker(selected = '') {
    const roots = connectionRoots();
    const picker = byId('selected-root');
    picker.replaceChildren(new Option('Choose a source root', ''), ...roots.map(pair =>
        new Option('#' + pair.LocalRootID + ' → #' + pair.RemoteRootID, String(pair.LocalRootID))));
    if (selected) picker.value = String(selected);
    connectionVariables = [];
    variablePage = 0;
    variablesRequest++;
    renderSelectionPage();
    if (!selected) {
        byId('draft-source').value = '';
        byId('draft-destination').value = '';
    }
}

function setDraftSource(id) {
    byId('draft-source').value = id;
    const root = connectionRoots().find(pair => pair.LocalRootID === id);
    if (root) {
        byId('selected-root').value = id;
        run(loadRootSelection);
    }
}

function stageFolderPair() {
    const folder = byId('tree-route').value;
    const source = Number(byId('draft-source').value);
    const destination = Number(byId('draft-destination').value);
    if (!folder || ![source, destination].every(id => Number.isInteger(id) && id > 0)) throw Error('Choose a route, source and destination.');
    const pairs = JSON.parse(byId('roots').value);
    const index = pairs.findIndex(pair => pair.TargetFolder === folder && pair.LocalRootID === source);
    if (index >= 0 && pairs[index].RemoteRootID !== destination &&
        !confirm('Move the whole source root to destination #' + destination + '?')) return;
    const pair = {TargetFolder:folder, LocalRootID:source, RemoteRootID:destination};
    if (index >= 0) pairs[index] = pair;
    else pairs.push(pair);
    byId('roots').value = JSON.stringify(pairs, null, 2);
    refreshRootPicker(source);
    return loadRootSelection();
}

function removeFolderPair() {
    const folder = byId('tree-route').value;
    const source = Number(byId('selected-root').value);
    if (!source || !confirm('Remove this root pair and its selections from the draft? Remote objects will remain in place.')) return;
    const pairs = JSON.parse(byId('roots').value).filter(pair => pair.LocalRootID !== source || pair.TargetFolder !== folder);
    for (const [id, row] of selections) if (row.LocalRootID === source && row.Folder === folder) selections.delete(id);
    byId('roots').value = JSON.stringify(pairs, null, 2);
    refreshRootPicker();
    return 'Root removal staged.';
}

async function loadRootSelection() {
    const request = ++variablesRequest;
    const root = Number(byId('selected-root').value);
    const pair = connectionRoots().find(entry => entry.LocalRootID === root);
    connectionVariables = [];
    variablePage = 0;
    renderSelectionPage();
    if (!pair) {
        return;
    }
    byId('draft-source').value = root;
    byId('draft-destination').value = pair.RemoteRootID;
    byId('route-variables-status').textContent = 'Loading variables for source #' + root + '…';
    const result = await read('root-selection', {root});
    if (variablesRequest !== request) return;
    connectionVariables = result.variables;
    variablePage = 0;
    renderSelectionPage();
}

function selectionFor(variable) {
    const row = {Folder:byId('tree-route').value, LocalRootID:Number(byId('selected-root').value), ObjectID:variable.id, Name:variable.name};
    return selections.get(key(row)) || row;
}

function setSelectionFlag(variable, field, enabled) {
    const row = {...selectionFor(variable), edited:true};
    row[field] = enabled;
    if (field === 'Delete' && enabled) {
        row.Active = row.Action = row.FullHistory = false;
    }
    if (field === 'Active' && enabled) row.Delete = false;
    selections.set(key(row), row);
}

const selectionLabels = {Active:'Sync', FullHistory:'Full History', Immediate:'Immediate', Action:'Reverse Action', Delete:'Delete Remote'};
function renderSelectionPage() {
    const term = byId('route-variable-filter').value.trim().replace(/^#/, '').toLowerCase();
    const flag = byId('route-selection-filter').value;
    const rows = connectionVariables.filter(variable =>
        (!term || String(variable.id).includes(term) || variable.name.toLowerCase().includes(term)) && (!flag || selectionFor(variable)[flag]));
    const maxPage = Math.max(0, Math.ceil(rows.length / 50) - 1);
    variablePage = Math.min(variablePage, maxPage);
    const body = byId('route-variables');
    body.replaceChildren();
    for (const variable of rows.slice(variablePage * 50, variablePage * 50 + 50)) {
        const tr = body.insertRow();
        cell(tr, '#' + variable.id + ' · ' + variable.name);
        const selection = selectionFor(variable);
        for (const field of flags) {
            const option = document.createElement('input');
            option.type = 'checkbox';
            option.checked = !!selection[field];
            option.setAttribute('aria-label', selectionLabels[field] + ' #' + variable.id);
            option.onchange = () => {
                if (field === 'Delete' && option.checked && !confirm('Stage deletion of this remote mirror?')) {
                    option.checked = false;
                    return;
                }
                setSelectionFlag(variable, field, option.checked);
                renderSelectionPage();
            };
            tr.insertCell().append(option);
        }
    }
    byId('route-variables-status').textContent = rows.length + ' matching · ' + connectionVariables.length + ' variables in source root';
    byId('route-prev').disabled = variablePage === 0;
    byId('route-next').disabled = variablePage === maxPage;
    const batch = byId('route-batch');
    batch.replaceChildren();
    if (!connectionVariables.length) return;
    for (const field of ['Active','FullHistory','Action','Delete']) {
        for (const state of [true,false]) {
            const button = treeButton(selectionLabels[field] + (state ? ' all' : ' none'), () => {
                if (field === 'Delete' && state && !confirm('Stage deletion of remote mirrors for all variables in this source root?')) return;
                for (const variable of connectionVariables) setSelectionFlag(variable, field, state);
                renderSelectionPage();
            });
            batch.append(button, ' ');
        }
    }
}

async function searchConnectionObjects(side, query, after = 0) {
    const pane = byId(side + '-tree');
    const generation = treeGeneration;
    const result = await fetchTree(side, {scope:'picker', query, after});
    if (generation !== treeGeneration || pane.querySelector('input[type=search]').value.trim() !== query) return;
    const list = pane.querySelector('ul');
    list.replaceChildren();
    for (const path of result.paths ?? []) {
        const item = document.createElement('li');
        item.append(treeButton(path.map(node => node.name).join(' / ') + ' #' + path.at(-1).id, () => {
            list.replaceChildren();
            renderObjectPath(side, path);
        }));
        list.append(item);
    }
    if (result.next) {
        const item = document.createElement('li');
        item.append(treeButton('Search more', () => run(() => searchConnectionObjects(side, query, result.next))));
        list.append(item);
    }
    updateTreeStatus(side, result, (result.paths?.length ?? 0) + ' matches in this page.');
}

let managingRoute = false;
async function manageRoute(folder) {
    managingRoute = true;
    const details = byId('manage-connections');
    try {
        details.open = true;
        await openConnectionControls(folder);
        details.scrollIntoView({block:'start'});
    } finally {
        managingRoute = false;
    }
}

byId('manage-connections').ontoggle = () => {
    if (byId('manage-connections').open && !managingRoute) run(openConnectionControls);
};
byId('new-target').onclick = () => {
    editableTarget = '';
    for (const id of ['target-name','target-key','target-script','target-secrets']) byId(id).value = '';
    byId('target-name').focus();
};
byId('stage-target').onclick = () => run(stageTarget);
byId('remove-target').onclick = () => run(removeTarget);
byId('verify-companion').onclick = () => run(async () => {
    const name = byId('tree-route').value;
    const saved = JSON.parse(savedConfiguration.Properties.Targets).find(target => target.Name === name);
    const draft = connectionTargets().find(target => target.Name === name);
    if (!saved || JSON.stringify(draft) !== JSON.stringify(saved)) throw Error('Save this target before verifying its companion.');
    if (!confirm('Verify or install the companion on the saved target ' + name + '?')) return;
    const message = await api('install', {folder:name});
    treeCache.clear();
    await refresh();
    return message;
});
byId('selected-root').onchange = () => run(loadRootSelection);
byId('stage-root').onclick = () => run(stageFolderPair);
byId('remove-root').onclick = () => run(removeFolderPair);
byId('connection-save').onclick = () => run(saveWebConfiguration);
byId('route-variable-filter').oninput = byId('route-selection-filter').onchange = () => {
    variablePage = 0;
    renderSelectionPage();
};
byId('route-prev').onclick = () => {variablePage = Math.max(0, variablePage - 1);renderSelectionPage();};
byId('route-next').onclick = () => {variablePage++;renderSelectionPage();};
