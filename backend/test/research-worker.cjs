const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ResearchWorker } = require('../dist/research');

test('research expands vendor products, searches each platform, deduplicates posts and keeps vendor Blast status', async () => {
  const objective={id:'objective',vendorId:'vendor',vendor:{name:'Bola',description:'Football equipment',address:'Jakarta'},products:'Futsal balls',goal:'Clubs',keywords:['bola'],hashtags:[],region:'Jakarta',platforms:['INSTAGRAM','FACEBOOK','THREADS'],intervalHours:24};
  const records=new Map(), updates=[];let notices=0,searches=0,assessments=0;
  const db={researchObjective:{updateMany:async({data})=>{updates.push(data);return{count:1}},findUniqueOrThrow:async()=>objective},researchResult:{upsert:async({where,create,update})=>{const key=where.objectiveId_url.url;records.set(key,records.has(key)?{...records.get(key),...update}:{...create,status:'DONE',vendorFeedback:'Preserve me'});}},$transaction:async fn=>fn(db)};
  const ai={generate:async(instructions,input,schema)=>{
    if(schema?.properties?.productSummary){assert.equal(input.products,'Futsal balls');assert.deepEqual(input.keywords,['bola']);return{json:{productSummary:'Futsal balls',targetCustomers:['Clubs'],expandedKeywords:['futsal','football'],searches:[{angle:'need',query:'need balls'},{angle:'activity',query:'club practice'},{angle:'teams',query:'school teams'}]}};}
    if(schema?.properties?.results){assessments++;return{json:{results:input.sources.map((source,i)=>({sourceIndex:i,leadType:'POTENTIAL_BUYER',score:85,intent:'EXPLICIT_NEED',evidence:source.excerpt,reason:'Needs balls',approach:'Ask about size',uncertainty:'Availability needs confirmation.'}))}};}
    searches++;const uri={INSTAGRAM:'https://www.instagram.com/p/abc/',FACEBOOK:'https://www.facebook.com/club/posts/123/',THREADS:'https://www.threads.net/@club/post/abc/'}[input.platform];
    return{text:'A school needs footballs.',grounding:{groundingChunks:[{web:{uri,title:'School'}}],groundingSupports:[{groundingChunkIndices:[0],segment:{text:'A school needs footballs.'}}],webSearchQueries:[input.query],searchEntryPoint:{renderedContent:'<div>Search</div>'}}};
  }};
  const worker=new ResearchWorker(db,ai,{changed:async()=>notices++});await worker.run('objective');
  assert.equal(searches,9);assert.equal(assessments,3);assert.equal(records.size,3);assert.ok(notices>3);
  assert.equal(updates.at(-1).searchEvidence.length,9);assert.equal(updates.at(-1).lastError,null);assert.equal(updates.at(-1).leaseUntil,null);
  await worker.run('objective');assert.equal(records.size,3);assert.ok([...records.values()].every(row=>row.status==='DONE'&&row.vendorFeedback==='Preserve me'));
});
test('empty research reports no evidence and does not invent prospects',async()=>{
  const objective={id:'o',vendorId:'v',vendor:{},products:'Balls',goal:'Clubs',keywords:[],hashtags:[],region:'Indonesia',platforms:['FACEBOOK'],intervalHours:24};let saved=0,finished;
  const db={researchObjective:{updateMany:async({data})=>{if(data.lastRunAt)finished=data;return{count:1}},findUniqueOrThrow:async()=>objective},researchResult:{upsert:async()=>saved++},$transaction:async fn=>fn(db)};
  const ai={generate:async(_instruction,_input,schema)=>schema?{json:{productSummary:'Balls',targetCustomers:['Clubs'],expandedKeywords:['bola'],searches:[{angle:'need',query:'need balls'},{angle:'activity',query:'training'}]}}:{text:'No posts found',grounding:{webSearchQueries:['balls']}}};
  await new ResearchWorker(db,ai,{changed:async()=>{}}).run('o');assert.equal(saved,0);assert.match(finished.lastError,/tidak ada posting/);assert.equal(finished.searchEvidence.length,2);
});
