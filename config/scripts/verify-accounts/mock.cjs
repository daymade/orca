const fs=require('node:fs'),path=require('node:path')
const [,,agent,...args]=process.argv
const root=__dirname
const event=args.includes('login')?'login':args.includes('--version')?'version':args.includes('app-server')?'app-server':'other'
fs.appendFileSync(path.join(root,'events'),agent+' '+event+'\n')
if(event==='version'){console.log(agent==='codex'?'codex-cli 0.180.0':agent==='claude'?'2.1.358 (Claude Code)':'1.0.0');process.exit()}
function signIn(){
 const home=process.env.CODEX_HOME
 if(!home||!path.resolve(home).startsWith(path.resolve(root,'..')+path.sep))process.exit(3)
 fs.mkdirSync(home,{recursive:true})
 const account=fs.readFileSync(path.join(root,'account'),'utf8').trim()
 const b=v=>Buffer.from(JSON.stringify(v)).toString('base64url')
 const n=Math.floor(Date.now()/1000),email=account+'@example.test'
 const jwt=b({alg:'none'})+'.'+b({email,sub:account,iat:n,exp:n+86400,'https://api.openai.com/auth':{chatgpt_account_id:account,chatgpt_plan_type:'plus',chatgpt_user_id:account,user_id:account},'https://api.openai.com/profile':{email}})+'.fixture'
 fs.writeFileSync(path.join(home,'auth.json'),JSON.stringify({auth_mode:'chatgpt',OPENAI_API_KEY:null,tokens:{id_token:jwt,access_token:jwt,refresh_token:'invented',account_id:account},last_refresh:new Date().toISOString()}))

}
if(agent==='codex'&&event==='login'){
 signIn();console.log('Successfully logged in')
}else if(agent==='codex'&&event==='app-server'){
 const send=x=>process.stdout.write(JSON.stringify(x)+'\n')
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method}=JSON.parse(line)
 if(id==null)return
 if(method==='initialize')return send({id,result:{userAgent:'fixture/0.180.0',platformFamily:'unix',platformOs:process.platform}})
 if(method==='account/login/start'){
 fs.appendFileSync(path.join(root,'events'),'codex login\n')
 const loginId='fixture-login'
 send({id,result:{type:'chatgpt',loginId,authUrl:'https://auth.openai.com/fixture-only'}})
 setTimeout(()=>{signIn();send({method:'account/login/completed',params:{loginId,success:true,error:null}})},650)
 return
 }
 send({id,error:{code:-32601,message:'unsupported fixture operation'}})
 })
}else process.exitCode=1
