import test from 'node:test';
import assert from 'node:assert/strict';
import { trackerCells as rawCells, buildCeoTrackerWorkbook } from '../src/utils/ceoTrackerExport.js';
import { readPackage } from '../src/utils/xlsxPackage.js';
import { emptyTracker, validateTracker } from '../src/utils/ceoTrackerSchema.js';
const trackerCells = data => rawCells(data).map(sheet => new Map([...sheet].map(([key,value])=>[key,value&&typeof value==='object'?value.value:value])));

const fixture = () => ({
  now: new Date('2026-10-23T10:00:00Z'),
  products: [{id:'p',title:'Shirt',price:100,cost:40,variants:[{stock:7}]}],
  orders: [{id:'order',orderNumber:'O-1',createdAt:'2026-10-21',status:'delivered',delivery:{firstName:'A&B',phone:'01012345678'},items:[{productId:'p',title:'Shirt',qty:3,returnedQty:1,price:100,cost:40},{productId:'p',title:'Shirt',qty:1,price:100,cost:40}],totals:{discount:30,shipping:20},payment:{collectedAmount:390},refund:{status:'paid',amount:100}}],
  expenses:[{id:'e',date:'2026-10-21',cost:15,category:'Packaging'}],balances:{cash:100,vodafoneCash:200,bankAccount:300,shippingCompany:50},
  entries:[{kind:'outside',amount:30,title:'Supplier',createdAt:'2026-10-20'}],tracker:emptyTracker(),
});
test('snapshot reconciles returns, discounts, expenses and cash without double-counting multi-item orders',()=>{
  const cells=trackerCells(fixture());
  assert.equal(cells[1].get('H5'),390);assert.equal(cells[1].get('H6'),0);
  assert.equal(cells[1].get('U5'),100);assert.equal(cells[1].get('U6'),0);
  assert.equal(cells[7].get('C9'),270);assert.equal(cells[7].get('C11'),120);assert.equal(cells[7].get('C14'),135);
  assert.equal(cells[0].get('A5'),135);assert.equal(cells[0].get('C5'),270);
  assert.equal(cells[8].get('E8'),600);assert.equal(cells[8].get('B20'),80);
});
test('missing costs stay unavailable; cancelled orders do not create sales',()=>{
  const data=fixture();data.products=[];delete data.orders[0].items[0].cost;
  const cells=trackerCells(data);assert.equal(cells[7].get('C14'),'n.a.');assert.equal(cells[1].get('Q5'),'n.a.');
  data.orders[0].status='cancelled';const cancelled=trackerCells(data);assert.equal(cancelled[7].get('C9'),0);assert.equal(cancelled[7].get('C14'),-15);
});
test('saved inputs populate planning tabs, preserve percentages and clear examples',()=>{
  const data=fixture();data.tracker.content=[{date:'2026-10-20',platform:'TikTok',pillar:'Styling',topic:'=SUM(A1:A9)',views:100000,orders:1}];
  data.tracker.funnel=[{date:'2026-10-19',tiktok:12,instagram:13,views:100000,dms:3}];
  data.tracker.actions=[{priority:'P1',area:'Stock',task:'Buy shirts',status:'To do'}];
  const cells=trackerCells(data);assert.equal(cells[9].get('G5'),0.1);assert.equal(cells[10].get('H5'),1/3);assert.equal(cells[12].get('D5'),'Buy shirts');assert.equal(cells[12].get('D6'),'');
  const empty=trackerCells({tracker:emptyTracker()});assert.equal(empty[10].get('B5'),'');assert.equal(empty[11].get('A5'),'');
});
test('xlsx package preserves all 15 sheets, styling and cached formulas, and escapes strings',async()=>{
  const data=fixture();data.orders[0].delivery.firstName='=HYPERLINK("bad") <&';
  const file=await buildCeoTrackerWorkbook(data),files=readPackage(file);
  assert.equal([...files.keys()].filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length,15);
  assert.ok(files.has('xl/styles.xml'));assert.ok(!files.has('xl/calcChain.xml'));
  const orders=files.get('xl/worksheets/sheet2.xml').toString();
  assert.match(orders,/t="inlineStr"/);assert.match(orders,/&lt;&amp;/);
  assert.match(files.get('xl/worksheets/sheet8.xml').toString(),/<f>C20-D20-E20<\/f><v>/);
  for(const [name,buffer] of files)if(/^xl\/worksheets\/sheet\d+\.xml$/.test(name))assert.doesNotMatch(buffer.toString(),/<f[^>]*t="shared"/);
});
test('exports beyond original template limits without truncation',async()=>{
  const data=fixture();data.orders=Array.from({length:510},(_,i)=>({...data.orders[0],id:'o'+i,orderNumber:'O-'+i}));
  const files=readPackage(await buildCeoTrackerWorkbook(data));
  const orders=files.get('xl/worksheets/sheet2.xml').toString();assert.match(orders,/r="A1024"/);assert.match(orders,/>O-509</);
});
test('server validation rejects invalid fields and preserves real zeros',()=>{
  const data=emptyTracker();data.settings.commission=0;assert.equal(validateTracker(data).settings.commission,0);
  data.settings.weeks=0;assert.throws(()=>validateTracker(data),/weeks/);
  data.settings.weeks=4;data.content=[{date:'2026-02-30'}];assert.throws(()=>validateTracker(data),/date/);
  data.content=[{views:-1}];assert.throws(()=>validateTracker(data),/views/);
});
test('large pricing and custom pillar lists keep detail rows separate from summaries',()=>{
  const data=fixture();
  data.tracker.pricing=Array.from({length:20},(_,i)=>({item:'Item '+i,cost:100,multiplier:2,leader:1.5}));
  data.tracker.content=Array.from({length:15},(_,i)=>({date:'2026-10-20',platform:'Custom',pillar:'Pillar '+i,views:10,orders:i}));
  const cells=trackerCells(data);
  assert.equal(cells[11].get('A16'),'Item 11');assert.equal(cells[11].get('A18'),'Item 13');assert.equal(cells[11].get('A24'),'Item 19');
  assert.equal(cells[11].get('A27'),'Average profit per piece (standard)');
  assert.equal(cells[9].get('I12'),'Pillar 1');assert.equal(cells[9].get('I27'),'Best pillar for orders');assert.equal(cells[9].get('J27'),'Pillar 14');
});
