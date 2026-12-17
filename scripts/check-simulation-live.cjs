// Integration check: temporary vendors are removed afterward; real Vertex calls incur normal usage.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
const { randomBytes, createHmac } = require('node:crypto');
const { once } = require('node:events');
const config = parseEnv(readFileSync('backend/.env','utf8'));
Object.assign(process.env, { ...config, ...process.env });
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const port = process.env.SIMULATION_CHECK_PORT || '3301';
const base = `http://127.0.0.1:${port}`;
const origin = config.CARDI_SIMULATION_ORIGIN;
const names = [];
const server = spawn(process.execPath, ['backend/dist/main.js'], { env: { ...process.env, PORT: port, NODE_ENV:'development', CARDI_SIMULATION_ENABLED:'true' }, stdio:['ignore','pipe','pipe'] });
let serverOutput = '';
server.stdout.on('data', b => { serverOutput += b; }); server.stderr.on('data', b => { serverOutput += b; });
const wait = ms => new Promise(r => setTimeout(r,ms));
async function call(path, body, cookie='', headers={}) {
  const raw = body === undefined ? undefined : typeof body==='string' ? body : JSON.stringify(body);
  const response = await fetch(base+path,{method:raw===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,...headers},body:raw});
  const data = await response.json().catch(()=>null);
  return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function vendor() {
  const username='sim_check_'+randomBytes(5).toString('hex');names.push(username);
  const result=await call('/auth/register',{username,password:randomBytes(16).toString('hex'),description: 'Toko demo', address: 'Jakarta', email: 'test@example.test', vendorName:'Simulation check vendor'});
  assert.equal(result.status,201,JSON.stringify(result.data));return result.cookie;
}
function signed(body) { const raw=JSON.stringify(body);return { raw, headers:{'X-Hub-Signature-256':'sha256='+createHmac('sha256',config.CARDI_SIMULATION_SECRET).update(raw).digest('hex')} }; }
(async()=>{
  for(let i=0;i<40;i++){if(server.exitCode!==null)throw new Error('API exited: '+serverOutput);try{if((await fetch(base+'/health')).ok)break;}catch{}await wait(250);}
  const owner=await vendor(), other=await vendor();
  const suffix=randomBytes(5).toString('hex');
  const values={business_id:'sim_business_'+suffix,business_phone:'6280000000101',customer_phone:'6280000000202',customer_name:'Dina Demo',whatsapp_account_id:'sim_wa_'+suffix,instagram_account_id:'sim_ig_'+suffix,shopee_account_id:'sim_shop_'+suffix,instagram_customer_id:'sim_ig_customer',shopee_customer_id:'sim_buyer'};
  let waConnection;
  for(const channel of ['whatsapp','instagram','shopee']) {
    const result=await call('/simulation/integrations/'+channel,{externalId:values[channel+'_account_id'],businessName:'Kopi Demo',businessId:values.business_id,phoneNumber:values.business_phone,username:'kopi_demo',knowledge:'Kopi susu Rp25000. Buka 08:00–18:00 WIB. Pengiriman Jakarta Rp10000. Bisnis fiktif.'},owner);
    assert.equal(result.status,201,JSON.stringify(result.data));
    if(channel==='whatsapp')waConnection=result.data.connection.id;
    assert.equal((await call('/simulation/integrations/'+channel,{externalId:values[channel+'_account_id'],businessName:'Other',businessId:values.business_id,phoneNumber:values.business_phone,username:'other',knowledge:'Other'},other)).status,409);
  }
  const callbacks=[];
  function fixture(name) {
    const vars={...values,event_id:randomBytes(12).toString('hex'),timestamp_seconds:String(Math.floor(Date.now()/1000)),timestamp_ms:String(Date.now())};
    let raw=readFileSync(`postman/callbacks/${name}.json`,'utf8').replace('"{{timestamp_ms}}"','{{timestamp_ms}}');
    raw=raw.replace(/\{\{(\w+)\}\}/g,(_,key)=>{assert.ok(key in vars,key);return vars[key];});return JSON.parse(raw);
  }
  for(const channel of ['whatsapp','instagram','shopee']) {
    const body=fixture(channel), sign=signed(body), path='/simulation/webhooks/'+channel;
    assert.equal((await call(path,sign.raw,owner)).status,403);
    assert.equal((await call(path,sign.raw,'',sign.headers)).status,401);
    assert.equal((await call(path,sign.raw,other,sign.headers)).status,404);
    const result=await call(path,sign.raw,owner,sign.headers);
    assert.equal(result.status,202,JSON.stringify(result.data));callbacks.push(result.data.callback.id);
    const retries=await Promise.all([call(path,sign.raw,owner,sign.headers),call(path,sign.raw,owner,sign.headers)]);
    for(const retry of retries){assert.equal(retry.status,202);assert.equal(retry.data.duplicate,true);assert.equal(retry.data.callback.id,result.data.callback.id);}
    assert.equal((await call('/simulation/callbacks/'+result.data.callback.id,undefined,other)).status,404);
  }
  const group=await call('/simulation/groups',{connectionId:waConnection,name:'Sim attendance'},owner);
  assert.equal(group.status,201,JSON.stringify(group.data));
  values.group_external_id=group.data.externalId;
  const attendance=fixture('attendance'), sign=signed(attendance);
  assert.equal((await call('/simulation/webhooks/whatsapp',sign.raw,owner,sign.headers)).status,400);
  const invite='/simulation/invites/'+group.data.inviteToken;
  assert.equal((await call(invite)).status,200);
  assert.equal((await call(invite+'/join',{name:'Dina',phone:values.customer_phone,consent:false})).status,400);
  assert.equal((await call(invite+'/join',{name:'Dina',phone:values.customer_phone,consent:true})).status,201);
  assert.equal((await call(invite+'/join',{name:'Other name',phone:values.customer_phone,consent:true})).status,201);
  assert.equal(await db.attendanceMember.count({where:{groupId:group.data.id}}),1);
  await wait(1100);
  const enrolled=signed(fixture('attendance'));
  const result=await call('/simulation/webhooks/whatsapp',enrolled.raw,owner,enrolled.headers);
  assert.equal(result.status,202,JSON.stringify(result.data));callbacks.push(result.data.callback.id);
  console.log('Passed HTTP flow: onboarding all channels, signature rejection, vendor isolation, duplicate delivery and consent enrollment. Waiting for Vertex replies...');
  for(let i=0;i<60;i++) {
    const jobs=await db.simulationCallback.findMany({where:{id:{in:callbacks}},select:{status:true,error:true}});
    if(jobs.some(j=>j.status==='FAILED'))throw new Error(JSON.stringify(jobs));
    if(jobs.every(j=>j.status==='REPLIED'))break;
    await wait(2000);
  }
  for(const id of callbacks) {
    const result=await call('/simulation/callbacks/'+id,undefined,owner);
    assert.equal(result.data.status,'REPLIED',JSON.stringify({status:result.data.status,error:result.data.error}));assert.ok(result.data.reply);
  }
  const inbox=await call('/inbox',undefined,owner);
  assert.equal(inbox.data.filter(m=>m.direction==='INBOUND').length,4);
  assert.equal(inbox.data.filter(m=>m.direction==='OUTBOUND').length,4);
  const today=await call('/attendance/groups/'+group.data.id+'/today',undefined,owner);
  assert.equal(today.data.members.length,1);assert.equal(today.data.review.length,1);
  assert.equal(today.data.members[0].clockIn,null);
  const rawCount=await db.whatsAppCallback.count({where:{connectionId:waConnection}});assert.equal(rawCount,2);
  console.log('Passed: four actual Vertex replies, exactly one reply per message, WhatsApp callback rows, inbox visibility and attendance review.');
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{
  server.kill('SIGTERM');if(server.exitCode===null)await Promise.race([once(server,'exit'),wait(5000)]);
  if(server.exitCode===null)server.kill('SIGKILL');
  const users=await db.user.findMany({where:{username:{in:names}},select:{vendorId:true}});
  await db.vendor.deleteMany({where:{id:{in:users.map(u=>u.vendorId)}}});await db.$disconnect();
});
