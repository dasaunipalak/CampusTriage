const {test}=require('node:test'); const assert=require('node:assert/strict'); const {once}=require('node:events');
const {openDatabase}=require('../src/database'); const {createApp}=require('../src/app'); const {deploymentConfig}=require('../src/deployment');
const {createQuotaGuard}=require('../src/quota'); const {hashPassword}=require('../src/auth/routes');
const {fixtureAnalyzeComplaint}=require('./fixtures/analyzer'); const {mkdtempSync,rmSync}=require('node:fs'); const {tmpdir}=require('node:os');const path=require('node:path');
const hash=hashPassword('production-test-password');
const prodEnv={NODE_ENV:'production',APP_ORIGIN:'https://campus.example',DB_PATH:'/data/complaints.sqlite',ADMIN_USERNAME:'admin',ADMIN_PASSWORD_HASH:hash,TRUST_PROXY:'1'};
async function serve(t,options={}){const db=openDatabase(':memory:');const server=createApp({db,analyzer:fixtureAnalyzeComplaint,adminUsername:'admin',adminPasswordHash:hash,...options}).listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});return{db,base:`http://127.0.0.1:${server.address().port}`};}
test('production refuses insecure origins, ephemeral/relative DB configuration and missing admin credentials',()=>{
 for(const patch of [{APP_ORIGIN:''},{APP_ORIGIN:'http://campus.example'},{APP_ORIGIN:'https://user:pass@campus.example'},{DB_PATH:'./temporary.sqlite'},{ADMIN_PASSWORD_HASH:''},{TRUST_PROXY:'true'}])assert.throws(()=>deploymentConfig({...prodEnv,...patch}));
 assert.equal(deploymentConfig(prodEnv).host,'0.0.0.0');assert.equal(deploymentConfig({}).host,'127.0.0.1');
});
test('trusted TLS proxy enables Secure cookies and production headers, pins admin Origin, and keeps health checks independent of Gemini',async t=>{
 const {base}=await serve(t,{deployment:deploymentConfig(prodEnv)});
 const headers={'Content-Type':'application/json','X-Forwarded-Proto':'https',Origin:'https://campus.example'};
 assert.equal((await fetch(base+'/api/status')).status,426); assert.equal((await fetch(base+'/healthz')).status,200);
 const login=await fetch(base+'/api/auth/admin/login',{method:'POST',headers,body:JSON.stringify({username:'admin',password:'production-test-password'})});assert.equal(login.status,200);assert.match(login.headers.get('set-cookie'),/Secure/);assert.match(login.headers.get('set-cookie'),/HttpOnly/);assert.match(login.headers.get('set-cookie'),/SameSite=Strict/);
 assert.match(login.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(login.headers.get('strict-transport-security'),/max-age=/);assert.equal(login.headers.get('x-content-type-options'),'nosniff');
 const cookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(base+'/api/admin/dashboard',{headers:{...headers,Cookie:cookie}})).status,200);
 assert.equal((await fetch(base+'/api/auth/admin/logout',{method:'POST',headers:{...headers,Cookie:cookie,Origin:'https://attacker.invalid'}})).status,403);
});
test('untrusted forwarding headers cannot turn plain HTTP into trusted HTTPS',async t=>{
 const {base}=await serve(t,{deployment:deploymentConfig({...prodEnv,TRUST_PROXY:'0'})});
 assert.equal((await fetch(base+'/api/status',{headers:{'X-Forwarded-Proto':'https'}})).status,426);
});
test('budget exhaustion saves the actual complaint with non-AI fallback instead of making another Gemini request',async t=>{
 let calls=0;const analyzer=async description=>{calls++;return fixtureAnalyzeComplaint(description);};analyzer.mode='gemini';
 const {db,base}=await serve(t,{analyzer,quotaLimits:{perMinute:1,perDay:10,perIp:10}});
 const submit=async description=>{const response=await fetch(base+'/complaints',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({description,location:'Isolated test location',category:'electrical'})});assert.equal(response.status,201);return response.json();};
 assert.equal((await submit('Broken lamp')).analysisStatus,'succeeded');const second=await submit('exposed wire near water');assert.equal(second.analysisStatus,'failed');assert.equal(second.analysisFailure.code,'quota_budget');assert.equal(second.fallbackAnalysis.source,'conservative-fallback');assert.equal(second.ranking.tier,'safety');assert.equal(calls,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n,2);
});
test('daily Gemini budgets survive database reopen and do not store raw client IP addresses',t=>{
 const directory=mkdtempSync(path.join(tmpdir(),'campustriage-budget-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const file=path.join(directory,'isolated.sqlite');let time=Date.parse('2026-11-30T12:00:00Z');
 let db=openDatabase(file);let guard=createQuotaGuard(db,{now:()=>new Date(time),limits:{perMinute:10,perDay:1,perIp:10}});guard.acquire('203.0.113.19')();assert.equal(JSON.stringify(db.prepare('SELECT * FROM ai_rate_limits').all()).includes('203.0.113.19'),false);db.close();
 db=openDatabase(file);guard=createQuotaGuard(db,{now:()=>new Date(time),limits:{perMinute:10,perDay:1,perIp:10}});assert.throws(()=>guard.acquire('different-client'),e=>e.detail.code==='quota_budget');time+=86400000;guard.acquire('different-client')();db.close();
});
test('per-client and concurrent Gemini limits protect quota independently of global budgets',()=>{
 const db=openDatabase(':memory:');try{const guard=createQuotaGuard(db,{limits:{perMinute:10,perDay:10,perIp:1,maxConcurrent:1}});const release=guard.acquire('client-a');assert.throws(()=>guard.acquire('client-b'));release();assert.throws(()=>guard.acquire('client-a'));guard.acquire('client-b')();}finally{db.close();}
});
