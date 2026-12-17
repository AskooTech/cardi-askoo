const assert = require('node:assert/strict');
const { test } = require('node:test');
const { postUrl, groundedSources, searchPlan, assessedSources } = require('../dist/research-sources');
const { researchFields } = require('../dist/research');
const { summaryDates, transactionResult } = require('../dist/summary');

test('research accepts only canonical post permalinks on the requested platforms', () => {
  assert.equal(postUrl('https://instagram.com/p/ABC_12/?utm_source=spam').url, 'https://www.instagram.com/p/ABC_12/');
  assert.equal(postUrl('https://threads.net/@demo/post/Abc').platform, 'THREADS');
  assert.equal(postUrl('https://m.facebook.com/groups/club/posts/123/?ref=x').kind, 'GROUP_POST');
  assert.equal(postUrl('https://www.facebook.com/story.php?story_fbid=123&id=456&tracking=1').url, 'https://www.facebook.com/story.php?story_fbid=123&id=456');
  for (const url of ['https://instagram.com/demo/', 'https://facebook.com/groups/123/', 'https://threads.net/@demo', 'https://instagram.com/explore/tags/ball/', 'https://evil.instagram.com/p/123', 'https://instagram.com.evil.test/p/123', 'http://instagram.com/p/123','https://user@instagram.com/p/123','https://facebook.com/story.php?id=1']) assert.equal(postUrl(url), undefined, url);
});
test('grounded evidence stays attached to one source, excludes feeds and never fetches arbitrary domains', async () => {
  let requests = 0;
  const grounding = {
    groundingChunks: [
      { web: { uri: 'https://instagram.com/p/one/', title: 'One' } },
      { web: { uri: 'https://instagram.com/p/two/', title: 'Two' } },
      { web: { uri: 'https://127.0.0.1/private' } },
      { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/example', title: 'Three' } },
    ],
    groundingSupports: [
      { groundingChunkIndices: [0], segment: { text: 'A club needs footballs.' } },
      { groundingChunkIndices: [0,1], segment: { text: 'Both are definitely buying.' } },
      { groundingChunkIndices: [3], segment: { text: 'A team trains weekly.' } },
    ],
  };
  const rows = await groundedSources(grounding, 'INSTAGRAM', 'football', async (url, options) => {
    requests++; assert.equal(options.redirect,'manual'); assert.equal(new URL(url).hostname,'vertexaisearch.cloud.google.com');
    return new Response(null, {status:302,headers:{location:'https://www.instagram.com/p/three/'}});
  });
  assert.equal(requests,1); assert.equal(rows.length,2); assert.equal(rows[0].excerpt,'A club needs footballs.');
  assert.ok(!rows.some(r=>r.excerpt.includes('Both')));
  assert.equal((await groundedSources(grounding,'THREADS','football',async()=>new Response(null,{status:302,headers:{location:'http://localhost/'}}))).length,0);
});
test('AI plans and prospect scores are bounded, quoted evidence must belong to that source', () => {
  const plan={productSummary:'Footballs',targetCustomers:['Clubs'],expandedKeywords:['futsal','football'],searches:[{angle:'Need',query:'need footballs'},{angle:'Activity',query:'school training'}]};
  assert.equal(searchPlan(plan).searches.length,2);
  assert.equal(searchPlan({...plan,targetCustomers:Array.from({length:12},(_,i)=>'Segment '+i)}).targetCustomers.length,8);
  assert.throws(()=>searchPlan({...plan,searches:[{angle:'x',query:'site:evil.test'},{angle:'y',query:'hi'}]}));
  const sources=[{url:'https://www.instagram.com/p/one/',excerpt:'A club trains weekly.',title:'Club',platform:'INSTAGRAM',kind:'POST',query:'football'}];
  const row={sourceIndex:0,leadType:'POTENTIAL_BUYER',score:99,intent:'RELEVANT_ACTIVITY',evidence:'trains weekly',reason:'Activity fit',approach:'Offer help',uncertainty:'No explicit request.'};
  assert.equal(assessedSources({results:[row]},sources)[0].leadScore,60);
  assert.equal(assessedSources({results:[{...row,intent:'SELLING'}]},sources)[0].leadType,'SELLER');
  assert.throws(()=>assessedSources({results:[{...row,evidence:'Wants to purchase now'}]},sources));
  assert.throws(()=>assessedSources({results:[row,row]},sources));
  assert.throws(()=>researchFields({title:'x',goal:'x',region:'x',platforms:['TIKTOK'],hashtags:[],intervalHours:24,enabled:true}));
});
test('Summary validates WIB dates, transaction direction, quantities and exact decimal amounts', () => {
  assert.equal(summaryDates('2026-12-15','2026-12-15').gte.toISOString(),'2026-12-14T17:00:00.000Z');
  for (const date of ['2026-02-30','not-a-date','2026-13-01']) assert.throws(()=>summaryDates(date,date));
  const result={isTransaction:true,direction:'OUTPUT',items:[{name:'Bola',quantity:5}],amount:'500000.00',currency:'IDR',occurredOn:null,invoiceNumber:null,reason:'Supplier invoice'};
  assert.equal(transactionResult(result).amount,'500000.00');
  assert.equal(transactionResult({...result,direction:'VENDOR_EXPENSE',currency:'Rp'}).direction,'OUTPUT');
  assert.equal(transactionResult({...result,direction:'VENDOR_INCOME',currency:'Rupiah'}).currency,'IDR');
  assert.throws(()=>transactionResult({...result,amount:'500.000,00'}));
  assert.throws(()=>transactionResult({...result,items:[{name:'Bola',quantity:-1}]}));
  assert.equal(transactionResult({...result,isTransaction:false}).status,'IGNORED');
});
