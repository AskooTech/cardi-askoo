const assert=require('node:assert/strict');
const fs=require('node:fs');
Object.assign(process.env, { ...require('node:util').parseEnv(fs.readFileSync('backend/.env','utf8')), ...process.env });
const {PrismaClient}=require('@prisma/client');
const {WorkspaceAi}=require('../backend/dist/workspace-ai');
const {ResearchWorker}=require('../backend/dist/research');
const {postUrl}=require('../backend/dist/research-sources');
const db=new PrismaClient();let vendor;
(async()=>{
  vendor=await db.vendor.create({data:{name:'Research check football',description:'Menjual bola futsal dan bola sepak untuk klub dan sekolah. Melayani pembelian di Indonesia.'}});
  const objective=await db.researchObjective.create({data:{vendorId:vendor.id,title:'Calon pelanggan bola futsal',products:'Bola futsal dan bola sepak',keywords:['futsal','sepak bola','latihan'],goal:'Temukan klub amatir atau sekolah yang aktif bermain futsal atau sepak bola dan berpotensi memerlukan bola.',hashtags:[],region:'Indonesia',platforms:['INSTAGRAM','FACEBOOK','THREADS']}});
  let last='';
  const ai=new WorkspaceAi();
  const observedAi={generate:async(...args)=>{try{const value=await ai.generate(...args);if(value.json)console.log('AI structured result',JSON.stringify(value.json));return value;}catch(e){console.log('VERTEX ERROR',e.response?.status,e.response?.data?.error?.message||e.message);throw e;}}};
  const realtime={changed:async()=>{const current=await db.researchObjective.findUnique({where:{id:objective.id},select:{runProgress:true}});if(current?.runProgress!==last){last=current?.runProgress;console.log(last)}}};
  await new ResearchWorker(db,observedAi,realtime).run(objective.id);
  const result=await db.researchObjective.findUnique({where:{id:objective.id},include:{results:true}});
  fs.writeFileSync('/tmp/cardi-research-live-result.json',JSON.stringify(result,null,2));
  assert.ok(result.searchPlan?.expandedKeywords.length);assert.match(result.runProgress,/9 pencarian selesai/);
  for(const row of result.results){assert.ok(postUrl(row.url));assert.ok(row.excerpt.includes(row.assessment.evidence));}
  console.log(JSON.stringify({keywords:result.searchPlan.expandedKeywords,queries:result.searchEvidence.length,count:result.results.length,notes:result.lastError,results:result.results.map(r=>({platform:r.platform,url:r.url,type:r.leadType,score:r.leadScore}))},null,2));
  if (!result.results.length) console.log('No eligible public post was returned. Cardi kept the result list empty and recorded the search note; no synthetic prospects were added.');
})().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(async()=>{if(vendor)await db.vendor.delete({where:{id:vendor.id}});await db.$disconnect()});
