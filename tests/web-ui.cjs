'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.argv[2] || 'playwright');
(async () => {
    const browser = await chromium.launch({headless:true, executablePath:process.argv[3] || undefined});
    let checks = 0;
    try {
        for (const width of [390, 1440]) {
            const useDirectory = width === 390;
            const selectedKey = useDirectory ? '@symcon/HER-TEST/domain' : 'fixture';
            const page = await browser.newPage({viewport:{width,height:900}});
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            const row = {ObjectID:20001,Folder:'Fixture',Name:'Hall sensor',LocalRootID:10001,Active:true,FullHistory:false,Immediate:false,Action:false,Delete:false};
            let config = {Properties:{SyncEnabled:true,LocalServerKey:'site',Roots:JSON.stringify([{TargetFolder:'Fixture',LocalRootID:10001,RemoteRootID:10001}]),Targets:JSON.stringify([{Name:'Fixture',RemoteKey:'fixture',RemoteScriptRootID:10002,RemoteSecretsID:10003}])},Attributes:{SyncListCache:JSON.stringify([row])}};
            let revision = 1;
            let newRouteBlocked = true;
            let newRouteApplies = 0;
            let receiverCheck = null;
            let lastDelivery = null;
            let lastSynchronized = null;
            let deliveryRetrying = false;
            let deliveryRetryReason = null;
            let activeSelections = 1;
            const gets = [];
            const folderReads = [];
            let finishMesh;
            const meshReady = new Promise(resolve => {finishMesh = resolve;});
            await page.route('**/*', async route => {
                const request = route.request(), url = new URL(request.url());
                if(url.hostname!=='remote.test') return route.abort();
                if (request.method()==='POST') {
                    const data=request.postDataJSON();assert.equal(data.csrf,'fixture');
                    if (data.action === 'create-local-source-folder') {
                        assert.equal(data.parent,10001);
                        assert.equal(data.name,'New local source');
                        assert.equal(data.key,undefined);
                        return route.fulfill({json:{ok:true,message:{id:12001,parent:data.parent,name:data.name}}});
                    }
                    if (data.action === 'create-target-folder') {
                        assert.ok(data.key === selectedKey || (data.key === 'fixture' && data.name === 'New destination'));
                        assert.equal(data.ticket,'fixture-folder-ticket');
                        const destination = data.name === 'New destination';
                        assert.equal(data.parent,destination ? 10001 : 10002);
                        assert.equal(data.name,destination ? 'New destination' : 'New receivers');
                        return route.fulfill({json:{ok:true,message:{id:destination ? 12002 : 12000,parent:data.parent,name:data.name}}});
                    }
                    if (data.action === 'target-folders') {
                        gets.push('receiver-folders');
                        folderReads.push(data);
                        assert.equal(data.key, selectedKey);
                        assert.equal(data.ticket, 'fixture-folder-ticket');
                        const root = {id:10001,parent:0,name:'Test categories',children:true,selectable:true,type:0};
                        const folder = {id:10002,parent:10001,name:'Receivers',children:false,selectable:true,type:1};
                        const variable = {id:10003,parent:10001,name:'Sensor',children:false,selectable:false};
                        const later = {id:11000,parent:0,name:'Another root',children:false,selectable:true};
                        const newFolder = {id:12000,parent:10002,name:'New receivers',children:false,selectable:true,type:0};
                        const destination = {id:12002,parent:10001,name:'New destination',children:false,selectable:true,type:0};
                        const result = data.object ? {path:data.object===12002 ? [root,destination] :
                            data.object===12000 ? [root,{...folder,children:true},newFolder] :
                            [root,data.object===10003 ? variable : folder],ancestor:0} :
                            data.parent ? {nodes:[folder,variable],next:null} : data.after ? {nodes:[later],next:null} :
                                {nodes:[root],next:10001};
                        return route.fulfill({json:{ok:true,message:result}});
                    }
                    if (data.action === 'discover-target') {
                        gets.push('discover:' + data.key);
                        if (data.key === 'fixture' && !('folder' in data)) return route.fulfill({json:{ok:true,message:{
                            server:'Destination',endpoint:'https://example.test/api/',treeTicket:'fixture-folder-ticket'}}});
                        assert.ok(data.key === selectedKey || (useDirectory && data.key === '@symcon/HER-PROD/domain'));
                        const type = useDirectory ? 'Own domain' : 'IPMagic';
                        const endpoint = useDirectory ? 'https://her-test.example.com:46910/api/' : 'https://fixture.ipmagic.de/api/';
                        return route.fulfill({json:{ok:true,message:{server:'Destination',type,endpoint,folder:data.folder || 0,
                            treeTicket:'fixture-folder-ticket',folderName:'Receivers',secrets:10003,returnKey:!!data.reverse}}});
                    }
                    if (data.action === 'review-new-route') {
                        return route.fulfill({json:{ok:true,message:{capture:config.Properties.SyncEnabled,
                            blockers:newRouteBlocked ? [{problem:'Delivery still has 2 ordinary and 1 Full History items.',
                                action:'Wait for both delivery queues to empty, then check again.'}] : []}}});
                    }
                    if (data.action === 'apply-new-route') {
                        newRouteApplies++;
                        assert.equal(data.revision,String(revision));
                        assert.equal(data.pause,undefined);
                        assert.equal(data.key,selectedKey);
                        assert.equal(data.folder,10002);
                        assert.equal(data.source,12001);
                        assert.equal(data.destination,12002);
                        assert.deepEqual(data.variables,[20001]);
                        config.Properties.Targets = JSON.stringify([...JSON.parse(config.Properties.Targets),
                            {Name:data.name,RemoteKey:data.key,RemoteScriptRootID:data.folder,RemoteSecretsID:0}]);
                        revision++;
                        return route.fulfill({json:{ok:true,message:{name:data.name,receiver:45679,capture:config.Properties.SyncEnabled}}});
                    }
                    if(data.action==='pause'){config.Properties.SyncEnabled=false;revision++;}
                    if(data.action==='save'){assert.equal(data.revision,String(revision));config=data.config;revision++;}
                    return route.fulfill({json:{ok:true,message:data.action}});
                }
                const action = url.searchParams.get('action');
                if (action) gets.push(action);
                const health = {capture:config.Properties.SyncEnabled,idleCheckInterval:60,
                    connections:[{folder:'Fixture',receiver:45678,type:'Own domain',endpoint:'https://example.test/api/',
                        roots:1,activeSelections,lastDelivery,lastReceiverCheck:receiverCheck,lastSynchronized,deliveryRetrying,deliveryRetryReason}]};
                if (action === 'connection-health') return route.fulfill({json:health});
                if (action === 'summary') return route.fulfill({json:{ok:true,version:'1.25.1',...health,
                    csrf:'fixture',portal:'/hook/alarm_portal_10',
                    sender:{name:'Test sender',instance:'Fixture',id:321}}});
                if (action === 'configuration') return route.fulfill({json:{config,revision:String(revision)}});
                if (action === 'connection-options' && url.searchParams.has('mesh')) {
                    await meshReady;
                    return route.fulfill({json:{servers:{
                        Heartbeat:{name:'heartbeat.test:46901',type:'IPMagic'},
                        Hermitage:{name:'hermitage.test:46900',type:'IPMagic'}
                    }}});
                }
                if (action === 'connection-options') {
                    const connections = {};
                    if (useDirectory) {
                        for (const id of ['BER-HB','BER-PROD','HER-PROD','HER-TEST']) {
                            connections['@symcon/' + id + '/ipmagic'] = {name:id,type:'IPMagic',endpoint:'https://' + id.toLowerCase() + '.symcon.link/api/'};
                            connections['@symcon/' + id + '/domain'] = {name:id,type:'Own domain',endpoint:'https://' + id.toLowerCase() + '.example.com:46910/api/'};
                        }
                    }
                    return route.fulfill({json:{
                        keys:['fixture','other-key','Heartbeat','Hermitage'],configured:{fixture:['Fixture']},
                        connections,lookupMesh:!useDirectory
                    }});
                }
                if (action === 'root-selection') return route.fulfill({json:{variables:[{id:20001,name:'Hall sensor'}]}});
                if (action === 'route-source-tree') {
                    const local = {id:10001,parent:0,name:'Local fixture',selectable:true,type:0,children:true};
                    const folder = {id:12001,parent:10001,name:'New local source',selectable:true,type:0,children:false};
                    return route.fulfill({json:url.searchParams.get('object') === '12001' ? {path:[local,folder],ancestor:0} :
                        {nodes:[url.searchParams.get('parent') === '10001' ? folder : local],next:null}});
                }
                if (action === 'delivery') return route.fulfill({json:{delivery:{lanes:[{folder:'Fixture',lane:1,normalPending:0,historyPending:2,historyBytes:812}],retry:{}},traffic:{}}});
                if (action === 'diagnostics') return route.fulfill({json:{debug:'2026-12-30T12:00:00+00:00 [1] Fixture warning\n2026-12-30T12:01:00+00:00 [0] Fixture delivery',levels:{warning:1,info:0,error:2}}});
                if (action === 'tree') {
                    const side = url.searchParams.get('side');
                    gets.push('tree:' + side);
                    const root = {id:10001,parent:0,name:'Hall',type:0,children:true};
                    const variable = {id:20001,parent:10001,name:'Hall sensor',type:2,children:false};
                    if (url.searchParams.get('id') === '14578' && url.searchParams.get('scope') === 'picker') {
                        return route.fulfill({json:{nodes:[{id:14578,parent:0,name:'mirror',type:0,children:true}],next:null}});
                    }
                    if (url.searchParams.get('id') === '12001' || url.searchParams.get('id') === '12002') {
                        const local = url.searchParams.get('id') === '12001';
                        return route.fulfill({json:{nodes:[root,{id:local ? 12001 : 12002,parent:10001,
                            name:local ? 'New local source' : 'New destination',type:0,children:false}],next:null}});
                    }
                    const nodes = url.searchParams.has('id') ? [root, variable] :
                        url.searchParams.get('parent') === '10001' ? [variable] : [root];
                    return route.fulfill({json:{nodes,next:null}});
                }
                const html = fs.readFileSync(path.join(__dirname,'../RemoteSync/web.html'),'utf8');
                const script = ['web-dashboard.js','web-tree.js','web-connections.js'].map(file=>fs.readFileSync(path.join(__dirname,'../RemoteSync',file),'utf8')).join('\n');
                const css = fs.readFileSync(path.join(__dirname,'../RemoteSync/web-dashboard.css'),'utf8');
                return route.fulfill({contentType:'text/html',body:html.replace('__TREE_SCRIPT__',()=>script).replace('__DASHBOARD_STYLE__',()=>css)});
            });
            await page.goto('https://remote.test/hook/remote_sync_321');
            await page.getByText('Version 1.25.1 · Capture enabled').waitFor();checks++;
            assert.deepEqual(gets,['summary']);checks++;
            assert.equal(await page.getByRole('link',{name:'Main Portal'}).getAttribute('href'),'/hook/alarm_portal_10');checks++;
            assert.ok((await page.locator('.inventory thead').innerText()).includes('Last acknowledged delivery'));checks++;
            assert.ok((await page.locator('.inventory thead').innerText()).includes('Last receiver check'));checks++;
            assert.equal(await page.getByRole('button',{name:'Mappings',exact:true}).count(),0);checks++;
            await page.getByRole('button',{name:'Matrix',exact:true}).click();
            assert.equal(await page.locator('#route-matrix table').isVisible(),true);checks++;
            await page.getByRole('button',{name:'Map',exact:true}).click();
            assert.equal(await page.locator('#route-map .map-branch').count(),1);checks++;
            assert.deepEqual(gets,['summary']);checks++;
            await page.getByRole('button',{name:'Open setup',exact:true}).click();
            await page.getByRole('button',{name:'Add target',exact:true}).click();
            await page.locator('#target-key option').filter({hasText:useDirectory ? 'HER-TEST · Own domain' : 'fixture · Fixture'}).waitFor({state:'attached'});
            assert.deepEqual(gets.slice(0,3),['summary','configuration','connection-options']);checks++;
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByText('Enter a target name.').waitFor();checks++;
            await page.getByLabel('Target name',{exact:true}).fill('Wizard target');
            await page.getByRole('combobox',{name:'Symcon server connection',exact:true}).selectOption(selectedKey);
            if (useDirectory) {
                assert.equal(await page.locator('#target-key optgroup[label="Symcon servers"] option').count(),8);checks++;
                assert.ok((await page.locator('#target-key option:checked').textContent()).includes('Own domain'));checks++;
                assert.equal(gets.filter(action=>action==='connection-options').length,1);checks++;
            } else {
                await page.getByText('Matching saved keys to the Password Manager mesh…').waitFor();
                finishMesh();
                await page.locator('#target-key optgroup[label="Symcon servers"] option[value="Heartbeat"]').waitFor({state:'attached'});checks++;
                assert.equal(await page.locator('#target-key optgroup[label="Symcon servers"] option[value="Hermitage"]').count(),1);checks++;
            }
            assert.equal(await page.locator('#target-key optgroup[label="Other Password Manager keys"]').count(),0);checks++;
            assert.equal(await page.locator('#target-key option[value="other-key"]').count(),0);checks++;
            assert.equal(await page.locator('#target-key').inputValue(),selectedKey);checks++;
            assert.equal(gets.some(action=>action.startsWith('discover:')),false);checks++;
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByText('Browse the remote tree or enter the receiver folder ID.').waitFor();checks++;
            assert.equal(gets.includes('receiver-folders'),false);checks++;
            const prefetch = page.waitForResponse(response => response.request().method()==='POST' &&
                response.request().postDataJSON().action==='target-folders' && response.request().postDataJSON().after===10001);
            await page.getByRole('button',{name:'Browse remote object tree'}).click();
            await page.getByRole('button',{name:'Expand Test categories'}).waitFor();
            assert.equal(folderReads.some(r=>r.parent===10001),false);checks++;
            await prefetch;
            await page.getByRole('button',{name:'Another root',exact:true}).waitFor();checks++;
            assert.equal(folderReads.filter(r=>r.after===10001).length,1);checks++;
            await page.getByRole('button',{name:'Expand Test categories'}).click();
            await page.getByRole('button',{name:'Receivers',exact:true}).waitFor();checks++;
            assert.equal(await page.locator('[data-folder-id="10003"]').count(),0);checks++;
            assert.equal(await page.locator('[data-folder-id="10002"] .receiver-folder-icon.instance').count(),1);checks++;
            const receiverId = page.locator('[data-folder-id="10002"] .receiver-object-id');
            assert.equal(await receiverId.isVisible(),false);checks++;
            await page.getByRole('checkbox',{name:'Show object IDs'}).check();
            assert.equal(await receiverId.isVisible(),true);checks++;
            await page.getByRole('checkbox',{name:'Show object IDs'}).uncheck();
            assert.equal(await receiverId.isVisible(),false);checks++;
            await page.getByRole('button',{name:'Collapse Test categories'}).click();
            await page.getByRole('button',{name:'Expand Test categories'}).click();
            await page.getByRole('button',{name:'Receivers',exact:true}).waitFor();
            assert.equal(folderReads.filter(r=>r.parent===10001).length,1);checks++;
            await page.getByRole('button',{name:'Refresh Test categories',exact:true}).click();
            await page.getByRole('button',{name:'Receivers',exact:true}).waitFor();
            assert.equal(folderReads.filter(r=>r.parent===10001).length,2);checks++;
            assert.equal(await page.getByRole('button',{name:'Another root',exact:true}).count(),1);checks++;
            await page.getByRole('button',{name:'Collapse Test categories'}).click();
            await page.locator('#wizard-folder-id').fill('#10003');
            await page.getByRole('button',{name:'Find folder',exact:true}).click();
            await page.getByText('That object is not an eligible receiver folder.',{exact:true}).waitFor();checks++;
            await page.locator('#wizard-folder-id').fill('#10002');
            await page.getByRole('button',{name:'Find folder',exact:true}).click();
            await page.locator('[data-folder-id="10002"] .match').waitFor();checks++;
            assert.equal(await page.getByRole('button',{name:'Collapse Test categories'}).getAttribute('aria-expanded'),'true');checks++;
            await page.getByRole('button',{name:'Receivers',exact:true}).click();
            assert.equal(await page.locator('#target-script').inputValue(),'10002');checks++;
            assert.equal(await page.getByRole('button',{name:'Receivers',exact:true}).getAttribute('aria-pressed'),'true');checks++;
            assert.equal(await page.getByText('Use this folder',{exact:true}).count(),0);checks++;
            await page.getByText('Selected receiver folder: Test categories / Receivers.',{exact:true}).waitFor();checks++;
            await page.getByRole('button',{name:'New folder',exact:true}).click();
            assert.equal(await page.getByRole('combobox',{name:'Create under',exact:true}).inputValue(),'10002');checks++;
            await page.getByRole('textbox',{name:'New folder name',exact:true}).fill('New receivers');
            await page.getByRole('button',{name:'Create on remote server',exact:true}).click();
            await page.getByText('Created and selected receiver folder: New receivers.',{exact:true}).waitFor();checks++;
            assert.equal(await page.locator('#target-script').inputValue(),'12000');checks++;
            await page.getByRole('button',{name:'New receivers',exact:true}).waitFor();checks++;
            assert.ok((await page.locator('#wizard-server').textContent()).includes(useDirectory ? 'Own domain' : 'IPMagic'));checks++;
            await page.getByLabel('Configure Password Manager for reverse actions').check();
            assert.equal(await page.getByLabel('Remote Secrets ID',{exact:true}).inputValue(),'10003');checks++;
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByText('#10003 · return key found').waitFor();checks++;
            await page.getByRole('button',{name:'Save target to draft',exact:true}).click();
            await page.getByText('Unsaved configuration changes').waitFor();checks++;
            assert.equal(JSON.parse(config.Properties.Targets).length,1);checks++;
            await page.getByRole('button',{name:'Review changes'}).click();
            await page.getByText('Add target Wizard target',{exact:true}).waitFor();checks++;
            await page.getByRole('button',{name:'Back to setup'}).click();
            await page.locator('#setup-targets button').filter({hasText:'Fixture'}).click();
            await page.getByText('Target actions',{exact:true}).click();
            await page.getByRole('button',{name:'Edit target',exact:true}).click();
            await page.locator('#target-key option[value="other-key"]').waitFor({state:'attached'});checks++;
            assert.equal(await page.getByRole('combobox',{name:'Symcon server or saved key',exact:true}).inputValue(),'fixture');checks++;
            await page.getByRole('button',{name:'Close wizard',exact:true}).click();
            await page.getByRole('button',{name:'Folder pairs',exact:true}).click();
            await page.getByRole('button',{name:'Expand Hall',exact:true}).waitFor();checks++;
            const localExplorer = page.locator('#local-tree');
            const localId = localExplorer.locator('li[data-id="10001"] > .receiver-folder-row > .receiver-object-id');
            assert.equal(await localId.isVisible(),false);checks++;
            await localExplorer.getByRole('checkbox',{name:'Show object IDs',exact:true}).check();
            await localId.waitFor({state:'visible'});checks++;
            await localExplorer.getByRole('button',{name:'Hall',exact:true}).click();
            await localExplorer.getByRole('button',{name:'New folder',exact:true}).click();
            await localExplorer.getByRole('textbox',{name:'New folder name',exact:true}).fill('New local source');
            await localExplorer.getByRole('button',{name:'Create on this server',exact:true}).click();
            await localExplorer.getByRole('button',{name:'New local source',exact:true}).waitFor();checks++;
            assert.equal(await page.locator('#draft-source').inputValue(),'12001');checks++;
            assert.equal(gets.includes('tree:remote'),false);checks++;
            await page.locator('#local-tree input[type=search]').fill('#20001');
            await page.locator('#local-tree [data-find]').click();
            await page.locator('#local-tree .match[data-id="20001"]').waitFor();checks++;
            await page.getByRole('button',{name:'Browse remote folders'}).click();
            await page.locator('#remote-tree li[data-id="10001"]').waitFor();checks++;
            const remoteExplorer = page.locator('#remote-tree');
            await remoteExplorer.getByRole('button',{name:'Hall',exact:true}).click();
            await remoteExplorer.getByRole('button',{name:'New folder',exact:true}).click();
            await remoteExplorer.getByRole('textbox',{name:'New folder name',exact:true}).fill('New destination');
            await remoteExplorer.getByRole('button',{name:'Create on remote server',exact:true}).click();
            await remoteExplorer.getByRole('button',{name:'New destination',exact:true}).waitFor();checks++;
            assert.equal(await page.locator('#draft-destination').inputValue(),'12002');checks++;
            await page.locator('#local-tree input[type=search]').fill('#14578');
            await page.locator('#local-tree [data-find]').click();
            await page.locator('#local-tree .match[data-id="14578"]').getByRole('button',{name:'mirror',exact:true}).click();checks++;
            assert.equal(await page.locator('#draft-source').inputValue(),'14578');checks++;
            await page.getByRole('button',{name:'Variables',exact:true}).click();
            await page.locator('#variable-root').selectOption('10001');
            await page.getByLabel('Immediate #20001',{exact:true}).check();
            await page.getByRole('button',{name:'Full History all',exact:true}).click();
            assert.equal(await page.getByLabel('Full History #20001',{exact:true}).isChecked(),true);checks++;
            await page.getByRole('button',{name:'Delivery',exact:true}).click();
            await page.locator('#lanes td').last().waitFor();
            assert.equal(await page.locator('#lanes td').last().textContent(),'812');checks++;
            await page.getByRole('button',{name:'Diagnostics',exact:true}).click();
            await page.locator('#events li').filter({hasText:'Fixture warning'}).waitFor();
            await page.locator('#event-level').selectOption('warning');
            assert.equal(await page.locator('#events li').count(),1);checks++;
            await page.getByRole('button',{name:'Administration',exact:true}).click();
            await page.getByRole('button',{name:'Pause capture'}).click();
            await page.getByText('Version 1.25.1 · Capture paused').waitFor();checks++;
            await page.getByRole('button',{name:'Connections',exact:true}).click();
            await page.getByRole('button',{name:'Review changes'}).click();
            await page.getByRole('button',{name:'Apply changes'}).click();
            await page.waitForFunction(()=>document.getElementById('feedback').textContent==='save');
            assert.equal(JSON.parse(config.Attributes.SyncListCache)[0].FullHistory,true);checks++;
            assert.equal(JSON.parse(config.Attributes.SyncListCache)[0].Immediate,true);checks++;
            assert.equal(JSON.parse(config.Properties.Targets)[1].RemoteSecretsID,10003);checks++;
            assert.equal(JSON.parse(config.Properties.Targets)[1].RemoteKey,selectedKey);checks++;
            await page.getByRole('button',{name:'Variables',exact:true}).click();
            await page.locator('#variable-root').selectOption('10001');
            await page.getByLabel('Sync #20001',{exact:true}).waitFor();
            await page.locator('#route-variable-filter').fill('unknown');
            assert.equal(await page.locator('#route-variables tr').count(),0);checks++;
            config.Properties.SyncEnabled = true;
            revision++;
            await page.reload();
            await page.getByRole('button',{name:'Open setup',exact:true}).click();
            await page.getByRole('button',{name:'Add route',exact:true}).click();
            await page.locator('#target-key option').filter({hasText:useDirectory ? 'HER-TEST · Own domain' : 'fixture · Fixture'}).waitFor({state:'attached'});
            await page.getByLabel('Target name',{exact:true}).fill('One-step route');
            await page.getByRole('combobox',{name:'Symcon server connection',exact:true}).selectOption(selectedKey);
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByLabel('Receiver folder ID',{exact:true}).fill('10002');
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByRole('button',{name:'Browse local source',exact:true}).click();
            await page.getByRole('button',{name:'Local fixture',exact:true}).click();
            await page.getByRole('button',{name:'New folder',exact:true}).click();
            await page.getByRole('textbox',{name:'New folder name',exact:true}).fill('New local source');
            await page.getByRole('button',{name:'Create on this server',exact:true}).click();
            await page.getByRole('button',{name:'New local source',exact:true}).waitFor();checks++;
            assert.equal(await page.getByLabel('Local source folder ID',{exact:true}).inputValue(),'12001');checks++;
            await page.getByRole('button',{name:'Browse remote destination',exact:true}).click();
            await page.getByRole('button',{name:'Test categories',exact:true}).click();
            await page.getByRole('button',{name:'New folder',exact:true}).click();
            await page.getByRole('textbox',{name:'New folder name',exact:true}).fill('New destination');
            await page.getByRole('button',{name:'Create on remote server',exact:true}).click();
            await page.getByRole('button',{name:'New destination',exact:true}).waitFor();checks++;
            assert.equal(await page.getByLabel('Remote destination folder ID',{exact:true}).inputValue(),'12002');checks++;
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            await page.getByRole('searchbox',{name:'Filter variables',exact:true}).fill('20001');
            await page.getByRole('checkbox',{name:'Hall sensor',exact:true}).waitFor();checks++;
            const showIds = page.getByRole('dialog',{name:'Add route'}).getByRole('checkbox',{name:'Show object IDs',exact:true});
            await showIds.check();
            await page.getByRole('checkbox',{name:'Hall sensor #20001',exact:true}).check();
            await showIds.uncheck();
            assert.equal(await page.getByRole('checkbox',{name:'Hall sensor',exact:true}).isChecked(),true);checks++;
            if (useDirectory) {
                const back = page.getByRole('button',{name:'Back',exact:true});
                const next = page.getByRole('button',{name:'Continue',exact:true});
                const server = page.getByRole('combobox',{name:'Symcon server connection',exact:true});
                const receiver = page.getByLabel('Receiver folder ID',{exact:true});
                const destination = page.getByLabel('Remote destination folder ID',{exact:true});
                for (let step=0; step<3; step++) await back.click();
                await server.selectOption('@symcon/HER-PROD/domain');
                await next.click();
                await receiver.fill('10002');
                await next.click();
                assert.equal(await destination.inputValue(),'');checks++;
                await page.getByText('Choose a destination folder on the selected server.',{exact:true}).waitFor();checks++;
                assert.equal(await page.getByLabel('Local source folder ID',{exact:true}).inputValue(),'12001');checks++;
                await next.click();
                await page.getByText('Choose a local source folder and a remote destination folder.',{exact:true}).waitFor();checks++;
                await back.click();
                await back.click();
                await server.selectOption(selectedKey);
                await next.click();
                await receiver.fill('10002');
                await next.click();
                await destination.fill('12002');
                await next.click();
                assert.equal(await page.getByRole('checkbox',{name:'Hall sensor',exact:true}).isChecked(),true);checks++;
            }
            await page.getByRole('button',{name:'Continue',exact:true}).click();
            const blockers = page.getByRole('table',{name:'Route save blockers'});
            await blockers.getByRole('cell',{name:'Delivery still has 2 ordinary and 1 Full History items.',exact:true}).waitFor();checks++;
            await blockers.getByRole('cell',{name:'Wait for both delivery queues to empty, then check again.',exact:true}).waitFor();checks++;
            assert.equal(await page.getByRole('button',{name:'Apply route',exact:true}).isEnabled(),false);checks++;
            assert.equal(newRouteApplies,0);checks++;
            newRouteBlocked = false;
            await page.getByRole('button',{name:'Check again',exact:true}).click();
            await page.getByRole('button',{name:'Apply route',exact:true}).click();
            await page.getByText('Route One-step route saved with receiver #45679. Synchronization is enabled.',{exact:true}).waitFor();checks++;
            assert.equal(newRouteApplies,1);checks++;
            await page.clock.install({time:new Date()});
            await page.reload();
            const routeDetail = page.locator('#route-detail');
            await routeDetail.getByText('Checking connection',{exact:true}).waitFor();checks++;
            const beforePoll = gets.length;
            receiverCheck = {at:Math.floor(Date.now()/1000),status:'reachable'};
            await page.clock.fastForward(10000);
            await routeDetail.getByText('Receiver reachable · No delivery acknowledged yet',{exact:true}).waitFor();checks++;
            await routeDetail.getByText('No variable details recorded',{exact:true}).waitFor();checks++;
            assert.deepEqual(gets.slice(beforePoll), ['connection-health']);checks++;
            activeSelections = 0;
            await page.clock.fastForward(10000);
            const noVariablesLabel = 'Receiver reachable · No variables selected';
            await page.locator('#route-map').getByText('Own domain · ' + noVariablesLabel,{exact:true}).waitFor();checks++;
            await page.getByRole('button',{name:'Matrix',exact:true}).click();
            await page.locator('#route-matrix').getByRole('button',{name:'Fixture · ' + noVariablesLabel,exact:true}).waitFor();checks++;
            await page.getByRole('button',{name:'Map',exact:true}).click();
            activeSelections = 1;
            lastDelivery = receiverCheck.at + 10;
            receiverCheck = {at:lastDelivery+1,status:'reachable'};
            lastSynchronized = {at:lastDelivery,count:1,sample:[{id:20001,name:'Hall sensor'}]};
            await page.clock.fastForward(10000);
            await routeDetail.getByText('Reachable · delivery acknowledged',{exact:true}).waitFor();checks++;
            await routeDetail.getByText('1 variable acknowledged in last batch',{exact:true}).waitFor();checks++;
            await routeDetail.getByText(/Hall sensor #20001/).waitFor();checks++;
            deliveryRetrying = true;
            deliveryRetryReason = 'authentication_error';
            await page.clock.fastForward(10000);
            await routeDetail.getByText('Delivery retrying · Server rejected the connection credentials',{exact:true}).waitFor();checks++;
            await routeDetail.getByText('Check the saved credentials and API permissions in Password Manager.',{exact:true}).waitFor();checks++;
            deliveryRetrying = false;
            for (const [status, label] of [
                ['timeout','Receiver check timed out'],
                ['dns_error','Server address could not be resolved'],
                ['connect_error','Could not connect to the server'],
                ['tls_error','HTTPS certificate verification failed'],
                ['unsupported','Receiver API does not support this request'],
                ['api_not_found','Symcon API was not found'],
                ['server_busy','Server is limiting requests'],
                ['server_error','Server returned an error'],
                ['identity_mismatch','The reply did not match the expected receiver'],
                ['unexpected_response','Server did not send a valid RemoteSync reply'],
                ['connection_settings','Saved connection settings could not be read'],
                ['api_rejected','Receiver rejected the request'],
                ['new_unknown_error','Receiver request did not complete']
            ]) {
                receiverCheck = {at:lastDelivery+1,status};
                await page.clock.fastForward(10000);
                await routeDetail.getByText(label,{exact:true}).waitFor();checks++;
            }
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);checks++;
            assert.deepEqual(errors,[]);checks++;
            await page.close();
        }
    } finally { await browser.close(); }
    console.log('PASS browser: '+checks+' checks across mobile and desktop widths');
})().catch(error=>{console.error(error);process.exitCode=1;});
