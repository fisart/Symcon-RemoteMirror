let editableTarget = '';
let connectionVariables = [];
let variablePage = 0;
let variablesRequest = 0;
let setupView = 'status';
let wizardStep = 1;
let wizardServer;
let wizardPending = false;
let wizardOpening = 0;
let routeWizard;
let folderExplorer;
let folderReadQueue = Promise.resolve();
const receiverBranchPreviewSize = 36;
const systemConnectionLabels = new Map();

function connectionRoots() {
    return config ? JSON.parse(byId('roots').value).filter(pair => pair.TargetFolder === byId('tree-route').value) : [];
}

function connectionTargets() {
    return config ? JSON.parse(byId('targets').value) : [];
}

async function openConnectionControls(folder = '') {
    await loadConfiguration();
    const selected = folder || byId('tree-route').value || selectedRoute;
    if (!byId('tree-route').options.length || selected !== byId('tree-route').value) await resetTargetOptions(selected);
    else renderSetup();
}

async function resetTargetOptions(selected = '') {
    const routes = byId('tree-route');
    const targets = connectionTargets();
    routes.replaceChildren(...targets.map(target => new Option(target.Name, target.Name)));
    if (selected && targets.some(target => target.Name === selected)) routes.value = selected;
    await selectTreeRoute();
}

function renderSetup() {
    const name = byId('tree-route').value;
    const target = connectionTargets().find(value => value.Name === name);
    const saved = JSON.parse(savedConfiguration.Properties.Targets).find(value => value.Name === name);
    const routes = byId('setup-targets');
    routes.replaceChildren(...connectionTargets().map(entry => {
        const button = treeButton(entry.Name, () => run(() => manageRoute(entry.Name)));
        button.setAttribute('aria-pressed', String(name === entry.Name));
        const current = status.connections.find(route => route.folder === entry.Name);
        button.append(element('small', current ? routeHealth(current).label : 'Draft target'));
        return button;
    }));
    byId('setup-route').textContent = name || 'No target selected';
    byId('target-actions').hidden = !target;
    byId('verify-companion').disabled = !saved || JSON.stringify(saved) !== JSON.stringify(target);
    byId('remove-target').disabled = connectionRoots().length > 0;
    for (const button of document.querySelectorAll('[data-setup]')) {
        button.disabled = !target || (button.dataset.setup !== 'status' && !saved);
        button.setAttribute('aria-pressed', String(button.dataset.setup === setupView));
        byId('setup-' + button.dataset.setup).hidden = button.dataset.setup !== setupView;
    }
    const panel = byId('setup-status');
    if (!target) panel.replaceChildren(element('p', 'Add a target to start configuring a connection.', 'hint'));
    else {
        const route = status.connections.find(item => item.folder === name);
        const details = element('dl', null, 'metrics');
        metricRows(details, [
            ['Password Manager connection', systemConnectionLabels.get(target.RemoteKey) ?? target.RemoteKey],
            ['Receiver folder', '#' + target.RemoteScriptRootID],
            ['Remote Secrets', target.RemoteSecretsID ? '#' + target.RemoteSecretsID : 'Forward-only setup'],
            ['Last acknowledged delivery', formatTime(route?.lastDelivery)],
            ['Last receiver check', route ? checkLabel(route) : 'No check recorded']
        ]);
        panel.replaceChildren(details);
        if (!saved) panel.append(element('p', 'Apply this draft target before verifying its companion or browsing remote folders.', 'hint'));
    }
    renderDraft();
}

async function openTargetWizard(edit = false, addRoute = false) {
    if (wizardPending) return;
    routeWizard = addRoute ? {revision, source:0, variables:[], selected:new Set(), page:0, readiness:null} : undefined;
    for (const field of ['source','destination']) {
        byId('wizard-route-' + field).value = '';
        byId('wizard-route-' + field + '-hint').textContent = '';
    }
    byId('wizard-target-only-review').hidden = addRoute;
    byId('wizard-route-pair').hidden = !addRoute;
    byId('wizard-step-3-label').textContent = addRoute ? 'Folder pair' : 'Review';
    byId('wizard-step-4-label').hidden = byId('wizard-step-5-label').hidden = !addRoute;
    editableTarget = edit ? byId('tree-route').value : '';
    const target = connectionTargets().find(value => value.Name === editableTarget);
    byId('target-name').value = target?.Name ?? '';
    byId('target-script').value = target?.RemoteScriptRootID ?? '';
    byId('target-secrets').value = target?.RemoteSecretsID || '';
    byId('target-reverse').checked = !!target?.RemoteSecretsID;
    byId('wizard-reverse').hidden = !byId('target-reverse').checked;
    byId('wizard-title').textContent = addRoute ? 'Add route' : edit ? 'Edit target' : 'Add target';
    byId('target-key-label').textContent = edit ? 'Symcon server or saved key' : 'Symcon server connection';
    byId('wizard-key-hint').textContent = edit
        ? 'Choose a Symcon connection or a saved key. The sender verifies the selected server when you continue.'
        : 'Choose an IPMagic or own-domain Symcon connection. The sender verifies the selected server when you continue.';
    const placeholder = edit ? 'Choose a Password Manager key' : 'Choose a Symcon connection';
    byId('target-key').replaceChildren(new Option(placeholder, ''));
    wizardServer = undefined;
    resetWizardFolderTree();
    wizardPending = true;
    const opening = ++wizardOpening;
    byId('wizard-directory').textContent = '';
    byId('target-wizard').showModal();
    showWizardStep(1, 'Loading key names…');
    try {
        const result = await read('connection-options');
        const names = result.keys.slice().sort((a, b) => a.localeCompare(b, undefined, {sensitivity:'base'}));
        const connections = Object.entries(result.connections ?? {}).sort(([,a], [,b]) =>
            a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
        const renderKeys = (servers, selected) => {
            const groups = ['Symcon servers', 'Other Password Manager keys'].map(label => {
                const group = document.createElement('optgroup');
                group.label = label;
                return group;
            });
            for (const [reference, connection] of connections) {
                const label = [connection.name, connection.type, new URL(connection.endpoint).host].join(' · ');
                systemConnectionLabels.set(reference, label);
                groups[0].append(new Option(label, reference));
            }
            for (const name of names) {
                const configured = Object.hasOwn(result.configured ?? {}, name) ? result.configured[name] : [];
                const server = Object.hasOwn(servers, name) ? servers[name] : null;
                const symcon = !connections.length && (server || configured.length);
                if (!edit && !symcon) continue;
                const detail = server ? server.name + ' · ' + server.type : [...new Set(configured)].join(', ');
                groups[symcon ? 0 : 1].append(new Option(detail ? name + ' · ' + detail : name, name));
            }
            const picker = byId('target-key');
            picker.replaceChildren(new Option(placeholder, ''), ...groups.filter(group => group.children.length));
            if (edit && selected && ![...picker.options].some(option => option.value === selected)) {
                picker.append(new Option(selected + ' · Currently unavailable', selected));
            }
            picker.value = selected ?? '';
        };
        renderKeys(result.servers ?? {}, target?.RemoteKey);
        byId('wizard-feedback').textContent = '';
        if (result.lookupMesh) {
            byId('wizard-directory').textContent = 'Matching saved keys to the Password Manager mesh…';
            read('connection-options', {mesh:1}).then(({servers}) => {
                if (opening !== wizardOpening || !byId('target-wizard').open) return;
                renderKeys(servers ?? {}, byId('target-key').value);
            }).catch(() => {
                // Keys remain selectable if the directory is unavailable.
            }).finally(() => {
                if (opening === wizardOpening) byId('wizard-directory').textContent = byId('target-key').options.length > 1
                    ? '' : 'No Symcon server connections are available.';
            });
        } else if (byId('target-key').options.length === 1) {
            byId('wizard-directory').textContent = edit ? 'No saved connections or keys are available.' : 'No Symcon server connections are available.';
        }
    } catch (error) {
        byId('wizard-feedback').textContent = error.message;
    } finally {
        wizardPending = false;
        byId('stage-target').disabled = false;
    }
}

function showWizardStep(step, feedback = '') {
    if (wizardStep !== step && folderExplorer) resetWizardFolderTree();
    wizardStep = step;
    for (const [index, label] of [...document.querySelectorAll('.wizard-steps li')].entries()) {
        byId('wizard-step-' + (index + 1)).hidden = index + 1 !== step;
        if (index + 1 === step) label.setAttribute('aria-current', 'step');
        else label.removeAttribute('aria-current');
    }
    byId('wizard-back').hidden = step === 1;
    updateWizardSubmit();
    byId('wizard-feedback').textContent = feedback;
}

function updateWizardSubmit() {
    const review = routeWizard && wizardStep === 5;
    byId('stage-target').textContent = review ? routeWizard.readiness?.capture ? 'Pause and apply route' : 'Apply route' :
        !routeWizard && wizardStep === 3 ? 'Save target to draft' : 'Continue';
    byId('stage-target').disabled = wizardPending || !!(review && routeWizard.readiness?.blockers?.length !== 0);
}

function resetWizardFolderTree() {
    if (folderExplorer) clearTimeout(folderExplorer.timer);
    folderExplorer = undefined;
    byId('wizard-folder-tree').hidden = true;
    for (const id of ['wizard-browse-folder','wizard-browse-source','wizard-browse-destination']) {
        byId(id).setAttribute('aria-expanded', 'false');
    }
    byId('wizard-folder-id').value = '';
    byId('wizard-find-folder').disabled = false;
    byId('wizard-folder-list').replaceChildren();
    byId('wizard-folder-status').textContent = '';
    byId('wizard-create-folder').hidden = true;
    byId('wizard-new-folder').setAttribute('aria-expanded', 'false');
}

function folderExplorerOpen(tree) {
    return folderExplorer === tree && wizardStep === tree.step && byId('target-wizard').open;
}

function readWizardFolderObjects(tree, parameters) {
    if (tree.field === 'wizard-route-source') return read('route-source-tree', parameters);
    return api('target-folders', {key:tree.connection.key, ticket:tree.connection.treeTicket, ...parameters});
}

function folderBranch(tree, id) {
    if (!tree.branches.has(id)) {
        tree.branches.set(id, {nodes: [], shown: 0, next: 0, loaded: false, expanded: id === 0,
            buffered: false, waiting: false, showOnLoad: false, prefetchFailed: false});
    }
    return tree.branches.get(id);
}

function scheduleFolderPrefetch(tree) {
    clearTimeout(tree.timer);
    if (!folderExplorerOpen(tree) || tree.pending || wizardPending) return;
    const id = tree.visible.find(parent => {
        const branch = folderBranch(tree, parent);
        return branch.loaded && branch.next && !branch.buffered && !branch.waiting && !branch.prefetchFailed;
    });
    if (id !== undefined) tree.timer = setTimeout(() => loadFolderPage(tree, id, true), 650);
}

function queueFolderRead(tree, task) {
    clearTimeout(tree.timer);
    tree.pending++;
    folderReadQueue = folderReadQueue.then(async () => {
        if (folderExplorerOpen(tree)) await task();
    }).catch(error => {
        if (folderExplorerOpen(tree)) byId('wizard-folder-status').textContent = error.message;
    }).finally(() => {
        tree.pending--;
        scheduleFolderPrefetch(tree);
    });
    return folderReadQueue;
}

function loadFolderPage(tree, parent, background = false) {
    if (!folderExplorerOpen(tree) || wizardPending) return;
    const branch = folderBranch(tree, parent);
    if (branch.waiting) {
        if (!background) branch.showOnLoad = true;
        return;
    }
    if (branch.buffered) {
        branch.shown = branch.nodes.length;
        branch.buffered = false;
        renderFolderExplorer(tree);
        scheduleFolderPrefetch(tree);
        return;
    }
    if (branch.loaded && !branch.next) return;
    branch.waiting = true;
    branch.showOnLoad = !background || branch.shown < receiverBranchPreviewSize;
    if (!background) {
        byId('wizard-folder-status').textContent = '';
        renderFolderExplorer(tree);
    }
    return queueFolderRead(tree, async () => {
        try {
            const page = await readWizardFolderObjects(tree, {parent, after:branch.next});
            if (!folderExplorerOpen(tree) || tree.branches.get(parent) !== branch) return;
            branch.nodes.push(...page.nodes.filter(node => node.selectable));
            branch.next = page.next;
            branch.loaded = true;
            branch.prefetchFailed = false;
            branch.buffered = !branch.showOnLoad;
            if (branch.showOnLoad) branch.shown = branch.nodes.length;
        } catch (error) {
            branch.prefetchFailed = true;
            if (branch.showOnLoad) throw error;
        } finally {
            branch.waiting = false;
            if (branch.showOnLoad && folderExplorerOpen(tree) && tree.branches.get(parent) === branch) {
                renderFolderExplorer(tree);
            }
        }
    });
}

function renderFolderExplorer(tree) {
    const root = byId('wizard-folder-list');
    const focus = root.contains(document.activeElement) ? document.activeElement.id : '';
    tree.visible = [];
    const fill = (list, parent, path) => {
        tree.visible.push(parent);
        const branch = folderBranch(tree, parent);
        const nodes = branch.nodes.slice(0, branch.shown);
        for (const created of tree.created.values()) {
            if (created.parent === parent && !nodes.some(node => node.id === created.id)) nodes.push(created);
        }
        const revealed = tree.revealed.find(node => node.parent === parent);
        if (revealed) {
            const existing = nodes.findIndex(node => node.id === revealed.id);
            if (existing < 0) nodes.push(revealed);
            else nodes[existing] = revealed;
        }
        nodes.sort((a, b) => a.id - b.id);
        for (const node of nodes) {
            const row = element('li');
            row.dataset.folderId = node.id;
            const title = element('span', node.name);
            if (tree.match === node.id) title.classList.add('match');
            const line = element('div', null, 'receiver-folder-row');
            const selected = Number(byId(tree.field).value) === node.id;
            line.classList.toggle('selected', selected);
            row.append(line);
            const branchPath = [...path, node.name];
            if (node.children || [...tree.created.values()].some(created => created.parent === node.id)) {
                const child = folderBranch(tree, node.id);
                const toggle = treeButton(child.expanded ? '▾' : '▸', () => {
                    child.expanded = !child.expanded;
                    if (child.expanded && !child.loaded && !child.waiting) loadFolderPage(tree, node.id);
                    else renderFolderExplorer(tree);
                    scheduleFolderPrefetch(tree);
                });
                toggle.id = 'receiver-expand-' + node.id;
                toggle.className = 'receiver-folder-toggle';
                toggle.setAttribute('aria-label', (child.expanded ? 'Collapse ' : 'Expand ') + node.name);
                toggle.setAttribute('aria-expanded', String(child.expanded));
                line.append(toggle);
                if (child.expanded) {
                    const children = element('ul');
                    fill(children, node.id, branchPath);
                    row.append(children);
                }
            } else {
                line.append(element('span'));
            }
            const choose = treeButton('', () => {
                byId(tree.field).value = node.id;
                tree.selectedPath = {id:node.id, label:branchPath.join(' / ')};
                byId(tree.hint).textContent = tree.field === 'target-script'
                    ? 'Selected receiver folder: ' + tree.selectedPath.label + '.' : tree.selectedPath.label;
                renderFolderExplorer(tree);
            });
            choose.id = 'receiver-select-' + node.id;
            choose.className = 'receiver-folder-choice';
            choose.setAttribute('aria-pressed', String(selected));
            const icon = element('span', null, 'receiver-folder-icon' + (node.type === 1 ? ' instance' : ''));
            icon.setAttribute('aria-hidden', 'true');
            choose.append(icon, title);
            line.append(choose, element('span', '#' + node.id, 'receiver-object-id'));
            list.append(row);
        }
        if (!nodes.length && branch.loaded && !branch.next && !branch.buffered) {
            list.append(element('li', 'No eligible receiver folders.', 'hint receiver-branch-controls'));
        }
        const controls = element('li', null, 'receiver-branch-controls');
        if (branch.waiting && branch.showOnLoad) list.append(element('li', 'Loading remote objects…', 'hint'));
        else if (!branch.loaded || branch.next || branch.buffered) {
            const more = treeButton(branch.loaded ? 'Show more folders' : 'Load children', () => loadFolderPage(tree, parent));
            more.id = 'receiver-more-' + parent;
            controls.append(more);
        }
        if (branch.loaded && !branch.waiting) {
            const refresh = treeButton('↻', () => {
                if (wizardPending) return;
                for (const [id, created] of tree.created) if (created.parent === parent) tree.created.delete(id);
                tree.branches.delete(parent);
                folderBranch(tree, parent).expanded = true;
                tree.revealed = [];
                tree.match = 0;
                loadFolderPage(tree, parent);
            });
            refresh.id = 'receiver-refresh-' + parent;
            const refreshLabel = 'Refresh ' + (path.at(-1) || 'top level');
            refresh.setAttribute('aria-label', refreshLabel);
            refresh.title = refreshLabel;
            controls.append(refresh);
        }
        if (controls.children.length) list.append(controls);
    };
    root.replaceChildren();
    fill(root, 0, []);
    if (focus) byId(focus)?.focus({preventScroll:true});
}

function revealFolderObject(tree, object) {
    if (wizardPending) return;
    const status = byId('wizard-folder-status');
    const find = byId('wizard-find-folder');
    find.disabled = true;
    status.textContent = 'Finding remote object…';
    return queueFolderRead(tree, async () => {
        const path = [];
        let ancestor = object;
        while (ancestor && path.length < 64 && folderExplorerOpen(tree)) {
            const part = await readWizardFolderObjects(tree, {object:ancestor});
            if (!part.path?.length) throw Error('Object not found on the selected server.');
            path.unshift(...part.path);
            ancestor = part.ancestor;
        }
        if (!folderExplorerOpen(tree)) return;
        if (ancestor) throw Error('The object path could not be resolved.');
        if (!path.at(-1).selectable) throw Error('That object is not an eligible receiver folder.');
        tree.revealed = [];
        for (const node of path.filter(candidate => candidate.selectable)) {
            tree.revealed.push({...node, parent:tree.revealed.at(-1)?.id ?? 0});
        }
        tree.match = object;
        for (const node of tree.revealed.slice(0,-1)) folderBranch(tree, node.id).expanded = true;
        renderFolderExplorer(tree);
        byId('wizard-folder-list').querySelector('[data-folder-id="' + object + '"] .match')?.scrollIntoView({block:'nearest'});
        status.textContent = tree.revealed.map(node => node.name).join(' / ');
    }).finally(() => {
        if (folderExplorerOpen(tree)) find.disabled = false;
    });
}

function openWizardFolderCreation(tree) {
    if (!folderExplorerOpen(tree) || wizardPending) return;
    const panel = byId('wizard-create-folder');
    panel.hidden = !panel.hidden;
    byId('wizard-new-folder').setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) return;
    const selected = Number(byId(tree.field).value);
    const parent = byId('wizard-new-folder-parent');
    parent.replaceChildren(new Option('Top level', '0'));
    if (Number.isInteger(selected) && selected >= 10000 && selected <= 99999) {
        const label = tree.selectedPath?.id === selected ? tree.selectedPath.label : 'Folder #' + selected;
        parent.append(new Option(label, String(selected)));
        parent.value = String(selected);
    }
    byId('wizard-new-folder-name').value = '';
    byId('wizard-create-folder-status').textContent = '';
    byId('wizard-new-folder-name').focus();
}

async function createWizardFolder(tree) {
    if (!folderExplorerOpen(tree) || wizardPending) return;
    const local = tree.field === 'wizard-route-source';
    const parent = Number(byId('wizard-new-folder-parent').value);
    const name = byId('wizard-new-folder-name').value.trim();
    const feedback = byId('wizard-create-folder-status');
    if (!name) {
        feedback.textContent = 'Enter a folder name.';
        return;
    }
    const create = byId('wizard-create-folder-btn');
    create.disabled = true;
    byId('stage-target').disabled = true;
    wizardPending = true;
    feedback.textContent = local ? 'Creating the folder on this server…' : 'Creating the folder on the destination…';
    let folder;
    try {
        await queueFolderRead(tree, async () => {
            try {
                folder = local ? await api('create-local-source-folder', {parent, name}) :
                    await api('create-target-folder', {key:tree.connection.key, ticket:tree.connection.treeTicket, parent, name});
            } catch (error) {
                feedback.textContent = error.message;
            }
        });
    } finally {
        wizardPending = false;
        create.disabled = false;
        byId('stage-target').disabled = false;
    }
    if (!folderExplorerOpen(tree) || !folder) {
        scheduleFolderPrefetch(tree);
        return;
    }
    byId(tree.field).value = folder.id;
    tree.created.set(folder.id, {...folder, type:0, children:false, selectable:true});
    tree.selectedPath = undefined;
    byId(tree.hint).textContent = tree.field === 'target-script'
        ? 'Created and selected receiver folder: ' + folder.name + '.' : folder.name;
    byId('wizard-create-folder').hidden = true;
    byId('wizard-new-folder').setAttribute('aria-expanded', 'false');
    await revealFolderObject(tree, folder.id);
}

function validateTargetName(name) {
    const targets = connectionTargets();
    if (!name) throw Error('Enter a target name.');
    if (name !== editableTarget && targets.some(target => target.Name === name)) throw Error('A target with that name already exists.');
    if (editableTarget && editableTarget !== name && JSON.parse(byId('roots').value).some(pair => pair.TargetFolder === editableTarget)) {
        throw Error('Rename a target after removing its root assignments. The target name is part of mirror identity.');
    }
}

function renderRouteWizardVariables() {
    const query = byId('wizard-route-variable-search').value.toLowerCase().trim().replace(/^#/, '');
    const rows = routeWizard.variables.filter(variable =>
        !query || String(variable.id).includes(query) || variable.name.toLowerCase().includes(query));
    const last = Math.max(0, Math.ceil(rows.length / 50) - 1);
    routeWizard.page = Math.min(routeWizard.page, last);
    const list = byId('wizard-route-variables');
    list.replaceChildren(...rows.slice(routeWizard.page * 50, routeWizard.page * 50 + 50).map(variable => {
        const label = element('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = routeWizard.selected.has(variable.id);
        input.onchange = () => {
            if (input.checked) routeWizard.selected.add(variable.id);
            else routeWizard.selected.delete(variable.id);
            byId('wizard-route-variable-count').textContent = routeWizard.selected.size + ' selected · ' + rows.length + ' matching';
        };
        label.append(input, element('span', variable.name), element('span', ' #' + variable.id, 'wizard-variable-object-id'));
        return label;
    }));
    byId('wizard-route-variable-count').textContent = routeWizard.selected.size + ' selected · ' + rows.length + ' matching';
    byId('wizard-route-previous').disabled = routeWizard.page === 0;
    byId('wizard-route-next').disabled = routeWizard.page === last;
}

function routeWizardPayload() {
    return {name:byId('target-name').value.trim(), key:wizardServer.key, ticket:wizardServer.treeTicket,
        revision:routeWizard.revision, folder:Number(byId('target-script').value), source:Number(byId('wizard-route-source').value),
        destination:Number(byId('wizard-route-destination').value),
        secrets:byId('target-reverse').checked ? Number(byId('target-secrets').value) : 0, variables:[...routeWizard.selected]};
}

function showRouteWizardReview(result) {
    routeWizard.readiness = result;
    byId('wizard-route-issues').hidden = !result.blockers.length;
    byId('wizard-route-blockers').replaceChildren(...result.blockers.map(({problem, action}) => {
        const row = element('tr');
        row.append(element('td', problem), element('td', action));
        return row;
    }));
    byId('wizard-route-readiness').textContent = result.blockers.length ? 'Save is blocked.' :
        result.capture ? 'Delivery is empty. Applying will pause this sender and leave it paused.' :
            'Delivery is empty and capture is paused. Ready to apply.';
}

function routeWizardError(error) {
    if (/^(Remote API rejected|Remote transport failed|Remote endpoint returned|Invalid JSON-RPC)/.test(error.message)) {
        return {problem:'The destination server did not complete the request.',
            action:'Verify that the selected server is reachable and that the connection has access, then check again.'};
    }
    return {problem:error.message, action:'Address the issue above, then check again.'};
}

async function checkRouteWizard() {
    const current = routeWizard;
    const button = byId('wizard-route-recheck');
    current.readiness = null;
    button.disabled = true;
    updateWizardSubmit();
    byId('wizard-route-issues').hidden = true;
    byId('wizard-route-blockers').replaceChildren();
    byId('wizard-route-readiness').textContent = 'Checking the sender and destination…';
    try {
        if (draftChanges().length) throw Error('This page has a separate unsaved draft. Save or discard it before applying a new route.');
        const result = await api('review-new-route', routeWizardPayload());
        if (routeWizard !== current || wizardStep !== 5 || !byId('target-wizard').open) return;
        showRouteWizardReview(result);
    } catch (error) {
        if (routeWizard === current && wizardStep === 5) {
            showRouteWizardReview({blockers:[routeWizardError(error)]});
        }
    } finally {
        if (routeWizard === current) {
            button.disabled = false;
            updateWizardSubmit();
        }
    }
}

async function advanceRouteWizard() {
    if (wizardStep === 3) {
        const source = Number(byId('wizard-route-source').value);
        const destination = Number(byId('wizard-route-destination').value);
        if (![source,destination].every(id => Number.isInteger(id) && id >= 10000 && id <= 99999)) {
            throw Error('Choose a local source folder and a remote destination folder.');
        }
        if (routeWizard.source !== source) {
            const result = await read('root-selection', {root:source});
            routeWizard.source = source;
            routeWizard.variables = result.variables;
            routeWizard.selected.clear();
            routeWizard.page = 0;
            byId('wizard-route-variable-search').value = '';
        }
        renderRouteWizardVariables();
        showWizardStep(4);
        return;
    }
    if (wizardStep === 4) {
        if (!routeWizard.selected.size || routeWizard.selected.size > 999) throw Error('Select between 1 and 999 variables.');
        const draft = routeWizardPayload();
        metricRows(byId('wizard-route-summary'), [
            ['Route', draft.name], ['Server', wizardServer.server + ' · ' + wizardServer.type],
            ['Source folder', byId('wizard-route-source-hint').textContent || '#' + draft.source],
            ['Destination folder', byId('wizard-route-destination-hint').textContent || '#' + draft.destination],
            ['Receiver folder', wizardServer.folderName + ' · #' + draft.folder], ['Variables', draft.variables.length]
        ]);
        showWizardStep(5);
        await checkRouteWizard();
        return;
    }
    if (routeWizard.readiness?.blockers?.length !== 0) return;
    const result = await api('apply-new-route', {...routeWizardPayload(), pause:routeWizard.readiness.capture});
    if (result.blockers?.length) {
        showRouteWizardReview(result);
        byId('wizard-feedback').textContent = '';
        return;
    }
    byId('target-wizard').close();
    config = undefined;
    treeCache.clear();
    await loadConfiguration();
    await resetTargetOptions(result.name);
    await refresh();
    byId('feedback').textContent = 'Route ' + result.name + ' saved with receiver #' + result.receiver + '. Capture is paused.';
}

async function advanceTargetWizard() {
    const name = byId('target-name').value.trim();
    const remoteKey = byId('target-key').value;
    validateTargetName(name);
    if (!remoteKey) throw Error(editableTarget ? 'Choose a Symcon server or saved key.' : 'Choose a Symcon server connection.');
    const existing = connectionTargets().find(target => target.Name === editableTarget && target.RemoteKey === remoteKey);
    if (wizardStep === 1) {
        if (wizardServer?.key !== remoteKey) {
            await folderReadQueue;
            const result = await api('discover-target', {key:remoteKey, folder:existing?.RemoteScriptRootID ?? 0, secrets:existing?.RemoteSecretsID ?? 0});
            if (routeWizard && wizardServer) {
                byId('wizard-route-destination').value = '';
                byId('wizard-route-destination-hint').textContent = 'Choose a destination folder on the selected server.';
                routeWizard.readiness = null;
            }
            wizardServer = {...result, key:remoteKey};
            resetWizardFolderTree();
            byId('target-script').value = result.folder || existing?.RemoteScriptRootID || '';
            byId('target-secrets').value = result.secrets || existing?.RemoteSecretsID || '';
            byId('target-reverse').checked = !!existing?.RemoteSecretsID;
            byId('wizard-reverse').hidden = !byId('target-reverse').checked;
            byId('wizard-server').textContent = [result.server, result.type, result.endpoint].join(' · ');
            byId('wizard-folder-hint').textContent = result.folder
                ? 'Verified receiver folder: ' + result.folderName + ' (#' + result.folder + ').'
                : 'Browse the remote tree or enter the receiver folder ID.';
        }
        showWizardStep(2);
        byId('target-script').focus();
        return;
    }
    const script = Number(byId('target-script').value);
    const reverse = byId('target-reverse').checked;
    let secrets = reverse ? Number(byId('target-secrets').value) : 0;
    if (!Number.isInteger(script) || script < 10000 || script > 99999) throw Error('Enter a valid receiver folder ID.');
    if (secrets && (!Number.isInteger(secrets) || secrets < 10000 || secrets > 99999)) throw Error('Enter a valid remote Secrets ID.');
    if (routeWizard && wizardStep >= 3) return advanceRouteWizard();
    if (wizardStep === 2) {
        if (script !== wizardServer.folder || reverse) {
            await folderReadQueue;
            const result = await api('discover-target', {key:remoteKey, folder:script, secrets, reverse});
            if (result.endpoint !== wizardServer.endpoint) {
                wizardServer = undefined;
                showWizardStep(1);
                throw Error('The saved endpoint changed. Verify the server again.');
            }
            if (result.folder !== script) throw Error('That receiver folder could not be verified on the selected server.');
            if (reverse && (!result.secrets || !result.returnKey)) {
                throw Error('Could not verify the compatible Secrets instance and the sender’s return key. Check its ID and Password Manager access, or continue with forward-only setup.');
            }
            wizardServer = {...result, key:remoteKey};
            if (reverse) {
                secrets = result.secrets;
                byId('target-secrets').value = secrets;
            }
        }
        if (routeWizard) {
            showWizardStep(3);
            return;
        }
        metricRows(byId('wizard-summary'), [
            ['Target name', name], ['Symcon server', wizardServer.server],
            ['HTTPS', wizardServer.type + ' · ' + wizardServer.endpoint],
            ['Password Manager connection', systemConnectionLabels.get(remoteKey) ?? remoteKey],
            ['Receiver folder', wizardServer.folderName + ' · #' + script],
            ['Remote Secrets', secrets ? '#' + secrets + ' · return key found' : 'Forward-only setup']
        ]);
        showWizardStep(3);
        byId('stage-target').focus();
        return;
    }
    const targets = connectionTargets();
    const entry = {Name:name, RemoteKey:remoteKey, RemoteScriptRootID:script, RemoteSecretsID:secrets};
    const index = targets.findIndex(target => target.Name === editableTarget);
    if (index < 0) targets.push(entry);
    else targets[index] = {...targets[index], ...entry};
    byId('targets').value = JSON.stringify(targets, null, 2);
    byId('target-wizard').close();
    setupView = 'status';
    await resetTargetOptions(name);
    byId('connection-save').focus();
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
    const variables = byId('variable-root');
    variables.replaceChildren(...[...picker.options].map(option => option.cloneNode(true)));
    if (selected) picker.value = String(selected);
    variables.value = picker.value;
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
    byId('variable-root').value = byId('selected-root').value;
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
                renderDraft();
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
                renderDraft();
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

function draftChanges() {
    if (!config) return [];
    const changes = [];
    const saved = savedConfiguration.Properties;
    const after = connectionTargets();
    const before = JSON.parse(saved.Targets);
    for (const target of after) {
        const prior = before.find(entry => entry.Name === target.Name);
        if (!prior) changes.push('Add target ' + target.Name);
        else if (JSON.stringify(prior) !== JSON.stringify(target)) changes.push('Edit target ' + target.Name);
    }
    for (const target of before) {
        if (!after.some(entry => entry.Name === target.Name)) changes.push('Remove target ' + target.Name);
    }
    if (JSON.stringify(JSON.parse(byId('roots').value)) !== JSON.stringify(JSON.parse(saved.Roots))) changes.push('Update source and destination folder pairs');
    const values = [...selections.values()].filter(row => row.saved || row.edited).map(({saved, edited, ...row}) => row);
    if (JSON.stringify(values) !== JSON.stringify(JSON.parse(savedConfiguration.Attributes.SyncListCache))) changes.push('Update variable selections');
    if (Object.keys(saved).some(field => !['Targets','Roots'].includes(field) && saved[field] !== config.Properties[field])) changes.push('Update sender settings');
    return changes;
}

function renderDraft() {
    try {
        byId('connection-draft').hidden = !draftChanges().length;
    } catch {
        byId('connection-draft').hidden = false;
    }
}

async function openSetupView(view) {
    setupView = view;
    renderSetup();
    if (view === 'folders') {
        const list = byId('local-tree').querySelector('ul');
        if (!list.children.length) await showTreePage('local', list, 0, 0, 0, 'picker');
    }
}

async function manageRoute(folder) {
    const setup = byId('manage-connections');
    await openConnectionControls(folder);
    setup.hidden = false;
    renderConnections();
    setup.scrollIntoView({block:'start'});
}

for (const button of document.querySelectorAll('[data-setup]')) button.onclick = () => run(() => openSetupView(button.dataset.setup));
byId('new-target').onclick = () => run(() => openTargetWizard());
byId('add-route').onclick = () => run(() => openTargetWizard(false, true));
byId('edit-target').onclick = () => run(() => {
    byId('target-actions').open = false;
    return openTargetWizard(true);
});
byId('wizard-close').onclick = () => { if (!wizardPending) byId('target-wizard').close(); };
byId('target-wizard').onclose = resetWizardFolderTree;
byId('target-wizard').oncancel = event => { if (wizardPending) event.preventDefault(); };
byId('wizard-back').onclick = () => { if (!wizardPending) showWizardStep(wizardStep - 1); };
byId('target-reverse').onchange = () => { byId('wizard-reverse').hidden = !byId('target-reverse').checked; };
function openWizardFolderPicker(field, hint, button, host) {
    if (wizardPending) return;
    if (folderExplorer?.field === field) {
        resetWizardFolderTree();
        return;
    }
    resetWizardFolderTree();
    const tree = {connection:wizardServer, field, hint, step:wizardStep, branches:new Map(), created:new Map(),
        visible:[], revealed:[], match:0, pending:0};
    folderExplorer = tree;
    byId(host).append(byId('wizard-folder-tree'));
    byId('wizard-folder-tree').hidden = false;
    byId('wizard-create-folder-btn').textContent = field === 'wizard-route-source'
        ? 'Create on this server' : 'Create on remote server';
    byId('wizard-folder-list').setAttribute('aria-label', field === 'wizard-route-source' ? 'Local object tree' : 'Remote object tree');
    byId(button).setAttribute('aria-expanded', 'true');
    loadFolderPage(tree, 0);
}
byId('wizard-browse-folder').onclick = () =>
    openWizardFolderPicker('target-script','wizard-folder-hint','wizard-browse-folder','wizard-receiver-tree-host');
for (const side of ['source','destination']) {
    byId('wizard-browse-' + side).onclick = () =>
        openWizardFolderPicker('wizard-route-' + side,'wizard-route-' + side + '-hint','wizard-browse-' + side,'wizard-mapping-tree-host');
    byId('wizard-route-' + side).oninput = () => { byId('wizard-route-' + side + '-hint').textContent = ''; };
}
byId('wizard-route-variable-search').oninput = () => {routeWizard.page = 0;renderRouteWizardVariables();};
byId('wizard-variable-object-ids').onchange = event => {
    byId('wizard-route-variables').classList.toggle('show-object-ids', event.target.checked);
};
byId('wizard-route-previous').onclick = () => {routeWizard.page--;renderRouteWizardVariables();};
byId('wizard-route-next').onclick = () => {routeWizard.page++;renderRouteWizardVariables();};
byId('wizard-route-recheck').onclick = () => { if (!wizardPending) checkRouteWizard(); };
byId('wizard-find-folder').onclick = () => {
    const query = byId('wizard-folder-id').value.trim().replace(/^#\s*/, '');
    if (!/^\d{1,5}$/.test(query) || Number(query) < 10000) {
        byId('wizard-folder-status').textContent = 'Enter a folder ID.';
        return;
    }
    if (folderExplorer) revealFolderObject(folderExplorer, Number(query));
};
byId('wizard-show-object-ids').onchange = event => {
    byId('wizard-folder-list').classList.toggle('show-object-ids', event.target.checked);
};
byId('wizard-new-folder').onclick = () => { if (folderExplorer) openWizardFolderCreation(folderExplorer); };
byId('wizard-create-folder-btn').onclick = () => { if (folderExplorer) createWizardFolder(folderExplorer); };
byId('wizard-new-folder-name').onkeydown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    byId('wizard-create-folder-btn').click();
};
byId('wizard-folder-id').onkeydown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    byId('wizard-find-folder').click();
};
byId('wizard-form').onsubmit = async event => {
    event.preventDefault();
    if (wizardPending) return;
    wizardPending = true;
    byId('stage-target').disabled = true;
    byId('wizard-feedback').textContent = wizardStep < 3 ? 'Verifying setup…' : wizardStep === 5 ? 'Preparing and saving the route…' : '';
    try {
        await advanceTargetWizard();
    } catch (error) {
        if (routeWizard && wizardStep === 5) {
            showRouteWizardReview({blockers:[routeWizardError(error)]});
            byId('wizard-feedback').textContent = '';
        } else byId('wizard-feedback').textContent = error.message;
    } finally {
        wizardPending = false;
        updateWizardSubmit();
        if (folderExplorer) scheduleFolderPrefetch(folderExplorer);
    }
};
byId('remove-target').onclick = () => run(() => {
    byId('target-actions').open = false;
    return removeTarget();
});
document.addEventListener('click', event => {
    const actions = byId('target-actions');
    if (actions.open && !actions.contains(event.target)) actions.open = false;
});
byId('target-actions').onkeydown = event => {
    if (event.key !== 'Escape') return;
    byId('target-actions').open = false;
    byId('target-actions').querySelector('summary').focus();
};
byId('verify-companion').onclick = () => run(async () => {
    byId('target-actions').open = false;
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
byId('variable-root').onchange = () => run(() => {
    byId('selected-root').value = byId('variable-root').value;
    return loadRootSelection();
});
byId('stage-root').onclick = () => run(async () => { await stageFolderPair();renderSetup(); });
byId('remove-root').onclick = () => run(() => { const result = removeFolderPair();renderSetup();return result; });
byId('connection-save').onclick = () => run(() => {
    byId('review-changes').replaceChildren(...draftChanges().map(change => element('li', change)));
    byId('review-feedback').textContent = '';
    byId('connection-review').showModal();
});
byId('close-review').onclick = () => byId('connection-review').close();
byId('apply-connection').onclick = async () => {
    byId('apply-connection').disabled = true;
    byId('review-feedback').textContent = 'Applying configuration…';
    try {
        const message = await saveWebConfiguration();
        byId('connection-review').close();
        byId('feedback').textContent = message;
    } catch (error) {
        byId('review-feedback').textContent = error.message;
    } finally {
        byId('apply-connection').disabled = false;
    }
};
byId('discard-connection').onclick = () => run(async () => {
    if (!confirm('Discard all staged configuration changes on this page?')) return;
    config = await read('configuration').then(fresh => {
        savedConfiguration = structuredClone(fresh.config);
        revision = fresh.revision;
        return fresh.config;
    });
    renderConfig([]);
    await resetTargetOptions(byId('tree-route').value);
    return 'Configuration draft discarded.';
});
for (const id of ['roots','targets','properties']) byId(id).addEventListener('change', renderDraft);
byId('route-variable-filter').oninput = byId('route-selection-filter').onchange = () => {
    variablePage = 0;
    renderSelectionPage();
};
byId('route-prev').onclick = () => {variablePage = Math.max(0, variablePage - 1);renderSelectionPage();};
byId('route-next').onclick = () => {variablePage++;renderSelectionPage();};
