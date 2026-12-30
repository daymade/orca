const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync:exec,spawn}=require('node:child_process'),{createHash}=require('node:crypto')
const {join}=path,repo=process.cwd(),{chromium}=require(join(repo,'node_modules/playwright-core'))
const mac=process.platform==='darwin',win=process.platform==='win32'
const root=fs.realpathSync(process.argv[2]),bin=join(root,'bin'),home=mac?os.homedir():join(root,'home'),data=join(root,'data'),claude=join(home,'.claude'),codex=join(home,'.codex')
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),write=(p,v)=>fs.writeFileSync(p,typeof v==='string'?v:JSON.stringify(v)),exists=fs.existsSync
const receipt=(name,value)=>console.log('RESULT '+JSON.stringify({name,value}))
const check=(v,s)=>{if(!v)throw Error(s)}
if(mac)check(process.env.RUNNER_ENVIRONMENT_KIND==='github-hosted'&&process.env.RUNNER_OS==='macOS','hosted only')
const setup=()=>{for(const d of [bin,home,data,claude,codex,join(root,'tmp'),join(home,'.config'),join(home,'.local/share'),join(home,'.cache')])fs.mkdirSync(d,{recursive:true})
fs.copyFileSync(join(__dirname,'mock.cjs'),join(bin,'mock.cjs'))
for(const a of 'claude codex agy antigravity antigravity-cli gemini opencode opencode2 cursor cursor-agent agent grok copilot gh pi amp droid qwen mistral vibe kimi goose aider zcode cline codebuddy kilo hermes openclaw'.split(' ')){
const f=join(bin,a+(win?'.cmd':''))
write(f,win?'@echo off\r\n"'+process.execPath+'" "'+join(bin,'mock.cjs')+'" '+a+' %*\r\n':'#!/bin/sh\nexec "'+process.execPath+'" "'+join(bin,'mock.cjs')+'" '+a+' "$@"\n');if(!win)fs.chmodSync(f,0o755)}
write(join(bin,'account'),'alice')
if(!exists(join(data,'orca-data.json'))){
const settings={workspaceDir:join(home,'projects'),theme:'dark',automaticAccountSwitching:true,automaticAccountSwitchingByProvider:{codex:false},claudeOAuthUsageEnabled:true,botsEnabled:false,agentStatusHooksEnabled:true,telemetry:{optedIn:false,installId:'00000000-0000-4000-8000-000000000000',existedBeforeTelemetryRelease:false}}
write(join(data,'settings.json'),settings);write(join(data,'orca-data.json'),{settings,onboarding:{flowVersion:4,closedAt:1,outcome:'completed',lastCompletedStep:5},ui:{contextualToursAutoEligible:false,usagePercentageDisplayChangeNoticeDismissed:true}})}
write(join(codex,'config.toml'),'cli_auth_credentials_store = "file"\n')
}
const phase=process.argv[3]
if(phase==='setup'){setup();process.exit(0)}
if(phase==='seed'){
 setup()
 const id='fixture-a',managedHomePath=join(data,'codex-accounts',id,'home')
 fs.mkdirSync(managedHomePath,{recursive:true})
 exec(join(bin,'codex'),['login'],{env:{...process.env,CODEX_HOME:managedHomePath}})
 write(join(managedHomePath,'config.toml'),'cli_auth_credentials_store = "file"\n')
 const now=Date.now()
 for(const fname of ['settings.json','orca-data.json']){
 const file=join(data,fname),raw=JSON.parse(fs.readFileSync(file)),s=raw.settings??raw
 delete s.automaticAccountSwitchingByProvider
 Object.assign(s,{codexManagedAccounts:[{id,email:'alice@example.test',displayName:'Primary',managedHomePath,managedHomeRuntime:'host',providerAccountId:'alice',workspaceAccountId:'alice',createdAt:now,updatedAt:now,lastAuthenticatedAt:now}],activeCodexManagedAccountId:id,activeCodexManagedAccountIdsByRuntime:{host:id,wsl:{}},providerAccountOrder:{codex:[id]}})
 write(file,raw)
 }
 process.exit(0)
}
let browser,app,watcher,port=Number(process.argv[4]),failed=0,passed=0
const attempt=async(name,fn)=>{try{await fn();passed++;receipt(name,'pass')}catch(e){failed++;receipt(name,{failure:e.name,step:String(e.message).split('\n')[0].replace(/[^ ]*\/[^ ]*/g,'path').slice(0,115)})}}
const security=(...args)=>exec('/usr/bin/security',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
const key=join(root,'temporary.keychain-db'),pw='fixture-only',service='Claude Code-credentials'
const setupMac=()=>{
 setup()
 security('create-keychain','-p',pw,key);security('set-keychain-settings','-lut','3000',key)
 security('list-keychains','-d','user','-s',key);security('default-keychain','-d','user','-s',key);security('unlock-keychain','-p',pw,key)
 const json=JSON.stringify({claudeAiOauth:{accessToken:'sk-ant-oat01-invented',refreshToken:'invented',expiresAt:Date.now()+86400000,scopes:['user:inference','user:profile'],subscriptionType:'pro'}})
 for(const s of [service,service+'-'+createHash('sha256').update(claude).digest('hex').slice(0,8)]){
 security('add-generic-password','-a',os.userInfo().username,'-s',s,'-w',json,'-T','/usr/bin/security',key)
 check(security('find-generic-password','-a',os.userInfo().username,'-s',s,'-w')===json,'pathless lookup')}
 for(const f of [join(home,'.claude.json'),join(claude,'.claude.json')])write(f,{hasCompletedOnboarding:true,oauthAccount:{accountUuid:'00000000-0000-4000-8000-000000000001',organizationUuid:'00000000-0000-4000-9000-000000000001',emailAddress:'sam@example.test'}})
 receipt('temporary-keychain',true)
 watcher=spawn(join(__dirname,'windows'),[],{stdio:['ignore',fs.openSync(join(root,'samples'),'w'),'ignore']})
}
const launch=async(mode)=>{
 if(mac){
 const env={HOME:home,USER:os.userInfo().username,PATH:[bin,path.dirname(process.execPath),'/usr/bin','/bin','/usr/sbin','/sbin'].join(':'),TMPDIR:join(root,'tmp'),LANG:'en_US.UTF-8',ORCA_BACKGROUND_LAUNCH:'1',ORCA_DISABLE_MACOS_LOGIN_SHELL:'1',ORCA_E2E_HOME_DIR:home,ORCA_E2E_USER_DATA_DIR:data,CLAUDE_CONFIG_DIR:claude,CODEX_HOME:codex,XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local/share'),XDG_STATE_HOME:join(home,'.local/state'),XDG_CACHE_HOME:join(home,'.cache'),DO_NOT_TRACK:'1',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'}
 app=spawn(require(join(repo,'node_modules/electron')),[repo,'--user-data-dir='+data,'--remote-debugging-port='+port,'--password-store=basic','--use-mock-keychain','--disable-gpu','--proxy-server=http://127.0.0.1:1'],{cwd:repo,env,stdio:'ignore'})
 }
 for(let i=0;i<60&&!browser;i++){if(app?.exitCode!=null)throw Error('desktop exited '+app.exitCode);try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:2000})}catch{await sleep(500)}}
 check(browser,'CDP')
 const ctx=browser.contexts()[0]
 for(let i=0;i<60&&!ctx.pages().length;i++)await sleep(500)
 const p=ctx.pages()[0];p.setDefaultTimeout(10000);await p.setViewportSize({width:1280,height:1000})
 await p.waitForFunction(()=>window.api?.runtime?.call,null,{timeout:45000})
 await p.evaluate(()=>{window.observed=[];const read=()=>{const t=document.querySelector('#accounts-claude')?.innerText;if(!t)return;const state={login:/Claude CLI login/.test(t),email:t.includes('sam@example.test'),api:/API key/i.test(t),sign:/Sign in/.test(t),locked:/locked|unlock|keychain/i.test(t)};if(JSON.stringify(window.observed.at(-1))!==JSON.stringify(state))window.observed.push(state)};new MutationObserver(read).observe(document.body,{subtree:true,childList:true,characterData:true})})
 const open=async()=>{for(let i=0;i<18;i++){
 const step=await p.evaluate(()=>{
 const dialog=document.querySelector('[role=dialog][data-state=open],[role=alertdialog][data-state=open]')
 if(dialog){
 const buttons=[...dialog.querySelectorAll('button')]
 const target=buttons.find(x=>/^(Got it|Dismiss|Not now|Maybe later|Skip|No thanks)$/.test(x.textContent.trim()))??buttons.find(x=>x.textContent.trim()==='Close')
 if(target){target.click();return 'dismissed'}
 return 'escape'
 }
 if(document.querySelector('#accounts-claude'))return 'open'
 const nav=[...document.querySelectorAll('button,[role=tab]')].find(x=>/^AI Accounts$|^AI Provider Accounts$/i.test(x.textContent.trim())&&x.getBoundingClientRect().width)
 if(nav){nav.click();return 'accounts'}
 document.querySelector('button[aria-label="Settings"]')?.click()
 return 'settings'
 })
 if(step==='escape')await p.keyboard.press('Escape')
 if(step==='open')break
 await sleep(950)}
 await p.waitForSelector('#accounts-claude',{state:'attached'});await sleep(700)}
 if(mode==='baseline'){
 const snap=await p.evaluate(async()=>{const s=await window.api.settings.get();return {on:s.automaticAccountSwitching,account:s.codexManagedAccounts?.[0]?.email,theme:s.theme}})
 receipt('baseline',snap);check(snap.account==='alice@example.test'&&snap.on===true&&snap.theme==='dark','baseline');return}
 await open()
 const expand=async id=>{const t=p.locator('button[aria-controls="accounts-'+id+'-details"]');if(await t.getAttribute('aria-expanded')!=='true')await t.click();await sleep(450)}
 if(mode==='server'){
 const line=fs.readFileSync(join(root,'peer-server.log'),'utf8').split('\n').find(l=>l.startsWith('{')&&l.includes('orca_server_ready'))
 const code=new URL(JSON.parse(line).pairing.url).searchParams.get('code')
 check(code,'pairing token absent')
 await p.evaluate(c=>window.api.runtimeEnvironments.verifyAndAddFromPairingCode({pairingCode:c,name:'Synthetic peer',allowLoopback:true}),code)
 await sleep(2200);await p.reload();await p.waitForFunction(()=>window.api?.runtime?.call,null,{timeout:20000});await sleep(1600);await open()
 await p.locator('button[aria-label="Host"],[role=combobox][aria-label="Host"]').first().click()
 await p.locator('[role=option],[cmdk-item]').filter({hasText:/Synthetic peer/}).first().click();await sleep(2800)
 }
 await expand('claude');await sleep(2600);receipt(mode+'-claude',await p.evaluate(()=>(window.observed??[]).slice(0,10)))
 if(mac){
 const states=await p.evaluate(()=>window.observed.filter(s=>s.login))
 if(['fresh','api','locked'].includes(mode))await attempt(mode+'-login-state',async()=>{
 check(states.length&&!states.some(s=>s.sign),'unexpected sign in')
 if(mode==='fresh')check(states.some(s=>s.email),'account email')
 if(mode==='api')check(!states.at(-1).email,'stale email')
 })
 const samples=fs.readFileSync(join(root,'samples'),'utf8').trim().split('\n').map(Number);receipt(mode+'-prompts',{samples:samples.length,max:Math.max(...samples)})
 check(samples.length>1&&Math.max(...samples)===0,'keychain prompt sampling')
 }
 if(mode==='locked'||mode==='api')return
 await expand('codex')
 const group=p.locator('#accounts-codex'),rows=group.locator('[data-saved-account]'),cli=group.locator('[data-account-card]:not([data-saved-account])')
 const menu=async(row,item)=>{await sleep(1000);if(await p.getByRole('menu').isVisible())await p.keyboard.press('Escape');await row.hover();const opener=row.locator('button[aria-label^="More actions"]');await opener.focus();await opener.press('Enter');await sleep(600);const action=p.getByRole('menuitem',{name:item}).first();await action.focus();await action.press('Enter');await sleep(1200)}
 const alice=rows.filter({hasText:/alice|Primary/i}),bob=rows.filter({hasText:/bob/i})
 if(mode==='server'){await attempt('paired server',async()=>{await cli.getByText('Sign in',{exact:true}).waitFor();check(await rows.count()===0,'server data isolated');await cli.getByText('Sign in',{exact:true}).click();await alice.first().waitFor({timeout:25000});check(exists(join(root,'peer/bin/events'))&&fs.readFileSync(join(root,'peer/bin/events'),'utf8').includes('codex login'),'server received login')});return}
 if(mode==='upgrade'){await attempt('upgrade',async()=>{await alice.first().waitFor();const ok=await p.evaluate(async()=>{const s=await window.api.settings.get();return s.theme==='dark'&&s.automaticAccountSwitching===true&&s.codexManagedAccounts?.[0]?.email==='alice@example.test'});check(ok,'upgrade settings')});return}
 await attempt(mode+'-provider',async()=>{const v=await p.evaluate(async()=>{const s=await window.api.settings.get();return [s.automaticAccountSwitching,s.automaticAccountSwitchingByProvider?.codex,s.automaticAccountSwitchingByProvider?.claude!==false]});check(v[0]&&v[1]===false&&v[2],'provider preference')})
 if(mode==='restart'){await attempt('restart-account',async()=>{await alice.first().waitFor();check((await alice.first().innerText()).includes('Primary'),'rename persisted')});return}
 if(mode==='unreadable'){await attempt('unreadable',async()=>{check(await cli.count()===1&&await cli.getByText('Sign in').count()===0&&await cli.getByText('Add to Orca').count()===0,'unreadable state')});receipt('unreadable-row',{count:await cli.count(),add:await cli.getByText('Add to Orca').count(),sign:await cli.getByText('Sign in').count()});return}
 if(mode==='add'){await attempt('computer-login',async()=>{await cli.getByText('Add to Orca').waitFor();check((await cli.innerText()).includes('bob@example.test'),'CLI email')})
 await attempt('add-to-orca',async()=>{await cli.getByText('Add to Orca').click();await bob.first().waitFor({timeout:25000})})
 await attempt('provider control',async()=>{check(/Off for Codex/.test(await p.locator('#accounts-automatic-switch').innerText()),'provider hint');await sleep(1200);const control=group.locator('[aria-label="Codex settings"]');await control.focus();await control.press('Enter');await sleep(900);const sw=p.locator('[role=dialog] [role=switch]').last();check(await sw.getAttribute('aria-checked')==='false','switch off');await sw.press('Space');await sleep(1800);check(await sw.getAttribute('aria-checked')==='true','switch on');await p.keyboard.press('Escape');await sleep(1800)})
 if(await p.locator('[role=dialog]').first().isVisible())await p.keyboard.press('Escape')
 await attempt('pause',async()=>{await menu(alice.first(),/Pause from/);await group.locator('[data-paused]').waitFor();await menu(alice.first(),/Resume automatic/);await group.locator('[data-paused]').waitFor({state:'detached'})})
 await attempt('restore opt-out',async()=>{await sleep(1200);const control=group.locator('[aria-label="Codex settings"]');await control.focus();await control.press('Enter');await sleep(900);const sw=p.locator('[role=dialog] [role=switch]').last();await sw.press('Space');await sleep(1600);check(await sw.getAttribute('aria-checked')==='false','switch off again');await p.keyboard.press('Escape');await sleep(1800)})
 await attempt('switch',async()=>{const target=group.locator('[data-saved-account]:not([data-current])').first();const id=await target.getAttribute('data-saved-account');await target.hover();await target.locator('[data-account-switch]').click();await sleep(3000);check(await group.locator('[data-current][data-saved-account]').getAttribute('data-saved-account')===id,'account change')})
 await attempt('remove',async()=>{await menu(group.locator('[data-saved-account]:not([data-current])').first(),/Remove/);await p.getByRole('button',{name:'Remove account',exact:true}).click();await sleep(3000);check(await rows.count()===1,'remaining account')});return}
 for(const width of [1280,500])await attempt('width-'+width,async()=>{await p.setViewportSize({width,height:1000});await sleep(700);const rect=await cli.first().boundingBox();check(rect&&rect.x>=0&&rect.x+rect.width<=width+1,'row bounds');await cli.getByText('Sign in',{exact:true}).waitFor()})
 await p.setViewportSize({width:1280,height:1000});await sleep(1100)
 await attempt('first-login',async()=>{check(await rows.count()===0,'no saved accounts');await cli.getByText('Sign in',{exact:true}).click();await alice.first().waitFor({timeout:60000})})
 await attempt('rename',async()=>{await menu(alice.first(),/^Rename$/);const input=group.locator('input:visible').first();await input.fill('Primary');await input.press('Enter');await group.getByText('Primary',{exact:true}).first().waitFor()})
 await attempt('sign-in-again',async()=>{const count=()=>fs.readFileSync(join(bin,'events'),'utf8').split('codex login').length;const n=count();await menu(alice.first(),/Sign in again/);await sleep(5000);check(count()>n&&await rows.count()===1,'reauth result')})
}
async function stop(){
 if(browser){try{const session=await browser.newBrowserCDPSession();await session.send('Browser.close').catch(()=>{})}catch{}browser=null}
 if(app){for(let i=0;i<60&&app.exitCode===null&&app.signalCode===null;i++)await sleep(250);if(app.exitCode===null&&app.signalCode===null){app.kill('SIGTERM');throw Error('graceful shutdown failed')}app=null}
}
async function run(){
 if(!mac){await launch(phase);return}
 setupMac()
 for(const mode of ['fresh','restart','add','unreadable','locked','api']){
 if(mode==='add'){write(join(bin,'account'),'bob');exec(join(bin,'codex'),['login'],{env:{...process.env,CODEX_HOME:join(root,'computer')}});fs.copyFileSync(join(root,'computer','auth.json'),join(codex,'auth.json'))}
 if(mode==='unreadable')write(join(codex,'auth.json'),'{"token":')
 if(mode==='api'){
 security('unlock-keychain','-p',pw,key)
 for(const s of [service,service+'-'+createHash('sha256').update(claude).digest('hex').slice(0,8)])security('delete-generic-password','-a',os.userInfo().username,'-s',s,key)
 for(const f of [join(home,'.claude.json'),join(claude,'.claude.json')])write(f,{hasCompletedOnboarding:true})
 write(join(claude,'settings.json'),{apiKeyHelper:'echo invented'})
 }
 if(mode==='locked'){write(join(claude,'settings.json'),{});security('lock-keychain',key)}
 try{await attempt(mode+'-desktop',()=>launch(mode))}finally{await stop()}
 }
}
run().catch(e=>{receipt('driver',e.name+' '+e.message.split('\n')[0].slice(0,90));failed++}).finally(async()=>{
 if(watcher)watcher.kill('SIGTERM')
 if(mac&&exists(key)){try{security('unlock-keychain','-p',pw,key);security('delete-keychain',key)}catch{}}
 receipt('counts',{passed,failed});process.exit(failed?1:0)
})
