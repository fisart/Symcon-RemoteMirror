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
            const page = await browser.newPage({viewport:{width,height:900}});
            const errors = []; page.on('pageerror', error => errors.push(error.message));
            const row = {ObjectID:20001,Folder:'Fixture',Name:'Hall sensor',LocalRootID:10001,Active:true,FullHistory:false,Immediate:false,Action:false,Delete:false};
            let config = {Properties:{SyncEnabled:true,LocalServerKey:'site',Roots:JSON.stringify([{TargetFolder:'Fixture',LocalRootID:10001,RemoteRootID:10001}]),Targets:JSON.stringify([{Name:'Fixture',RemoteKey:'fixture',RemoteScriptRootID:10002,RemoteSecretsID:10003}])},Attributes:{SyncListCache:JSON.stringify([row])}};
            let revision = 1;
            const gets = [];
            await page.route('**/*', async route => {
                const request = route.request(), url = new URL(request.url());
                if(url.hostname!=='remote.test') return route.abort();
                if (request.method()==='POST') {
                    const data=request.postDataJSON();assert.equal(data.csrf,'fixture');
                    if(data.action==='pause'){config.Properties.SyncEnabled=false;revision++;}
                    if(data.action==='save'){assert.equal(data.revision,String(revision));config=data.config;revision++;}
                    return route.fulfill({json:{ok:true,message:data.action}});
                }
                const action = url.searchParams.get('action');
                if (action) gets.push(action);
                if (action === 'summary') return route.fulfill({json:{ok:true,version:'1.15.0',capture:config.Properties.SyncEnabled,
                    csrf:'fixture',portal:'/hook/alarm_portal_10',connections:[{folder:'Fixture',receiver:45678,type:'Own domain',
                        endpoint:'https://example.test/api/',lastDelivery:1798588800,lastReceiverCheck:{at:1798588860,status:'reachable'}}],idleCheckInterval:60}});
                if (action === 'configuration') return route.fulfill({json:{config,revision:String(revision)}});
                if (action === 'connection-options') return route.fulfill({json:{keys:['fixture']}});
                if (action === 'root-selection') return route.fulfill({json:{variables:[{id:20001,name:'Hall sensor'}]}});
                if (action === 'delivery') return route.fulfill({json:{delivery:{lanes:[{folder:'Fixture',lane:1,normalPending:0,historyPending:2,historyBytes:812}],retry:{}},traffic:{}}});
                if (action === 'tree') {
                    const side = url.searchParams.get('side');
                    gets.push('tree:' + side);
                    const root = {id:10001,parent:0,name:'Hall',type:0,children:true};
                    const variable = {id:20001,parent:10001,name:'Hall sensor',type:2,children:false};
                    if (url.searchParams.get('id') === '14578' && url.searchParams.get('scope') === 'picker') {
                        return route.fulfill({json:{nodes:[{id:14578,parent:0,name:'mirror',type:0,children:true}],next:null}});
                    }
                    const nodes = url.searchParams.has('id') ? [root, variable] :
                        url.searchParams.get('parent') === '10001' ? [variable] : [root];
                    return route.fulfill({json:{nodes,next:null}});
                }
                const html = fs.readFileSync(path.join(__dirname,'../RemoteSync/web.html'),'utf8');
                const script = ['web-tree.js','web-connections.js'].map(file=>fs.readFileSync(path.join(__dirname,'../RemoteSync',file),'utf8')).join('\n');
                return route.fulfill({contentType:'text/html',body:html.replace('__TREE_SCRIPT__',()=>script)});
            });
            await page.goto('https://remote.test/hook/remote_sync_321');
            await page.getByText('Version 1.15.0 · Capture enabled').waitFor();checks++;
            assert.deepEqual(gets,['summary']);checks++;
            assert.equal(await page.getByRole('link',{name:'Main Portal'}).getAttribute('href'),'/hook/alarm_portal_10');checks++;
            assert.ok((await page.locator('#connections thead').innerText()).includes('Last acknowledged delivery'));checks++;
            assert.ok((await page.locator('#connections thead').innerText()).includes('Last receiver check'));checks++;
            await page.getByRole('button',{name:'Mappings',exact:true}).click();
            await page.getByRole('button',{name:'Expand Hall',exact:true}).waitFor();checks++;
            assert.equal(gets.includes('tree:remote'),false);checks++;
            await page.locator('#local-tree input[type=search]').fill('#20001');
            await page.locator('#local-tree [data-find]').click();
            await page.locator('#local-tree .match[data-id="20001"]').waitFor();checks++;
            await page.getByRole('button',{name:'Browse remote folders'}).click();
            await page.locator('#remote-tree li[data-id="10001"]').waitFor();checks++;
            await page.getByRole('button',{name:'Connections',exact:true}).click();
            await page.getByText('Manage targets, folders and selections',{exact:true}).click();
            await page.locator('#local-tree input[type=search]').fill('#14578');
            await page.locator('#local-tree [data-find]').click();
            await page.locator('#local-tree .match[data-id="14578"]').getByRole('button',{name:'Use as source'}).click();checks++;
            assert.equal(await page.locator('#draft-source').inputValue(),'14578');checks++;
            await page.locator('#selected-root').selectOption('10001');
            await page.getByLabel('Immediate #20001',{exact:true}).check();
            await page.getByRole('button',{name:'Full History all',exact:true}).click();
            assert.equal(await page.getByLabel('Full History #20001',{exact:true}).isChecked(),true);checks++;
            await page.getByRole('button',{name:'Delivery',exact:true}).click();
            await page.locator('#lanes td').last().waitFor();
            assert.equal(await page.locator('#lanes td').last().textContent(),'812');checks++;
            await page.getByRole('button',{name:'Administration',exact:true}).click();
            await page.getByRole('button',{name:'Pause capture'}).click();
            await page.getByText('Version 1.15.0 · Capture paused').waitFor();checks++;
            await page.getByLabel('FullHistory Hall sensor (20001)').check();
            await page.getByRole('button',{name:'Save configuration'}).click();
            await page.waitForFunction(()=>document.getElementById('feedback').textContent==='save');
            assert.equal(JSON.parse(config.Attributes.SyncListCache)[0].FullHistory,true);checks++;
            await page.getByLabel('Filter',{exact:true}).fill('unknown');
            assert.equal(await page.locator('#rows tr').count(),0);checks++;
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);checks++;
            assert.deepEqual(errors,[]);checks++;
            await page.close();
        }
    } finally { await browser.close(); }
    console.log('PASS browser: '+checks+' checks across mobile and desktop widths');
})().catch(error=>{console.error(error);process.exitCode=1;});
