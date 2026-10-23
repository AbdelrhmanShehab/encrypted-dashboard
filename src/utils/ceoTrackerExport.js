import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readPackage, writePackage } from './xlsxPackage.js';
import { calculateItemMetrics, calculateClientMetrics, normalizeOrderForOverview, calculateRevenueMetrics } from './businessOverviewUtils.js';
import { orderFinancials, financialLine, money } from './orderFinancials.js';
import { overviewDay } from './overviewDates.js';
import { emptyTracker } from './ceoTrackerSchema.js';

const esc = value => String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const sum = (rows, fn) => money(rows.reduce((total,row) => total + num(fn(row)),0));
const date = value => { const day = overviewDay(value); return day ? Date.parse(day + 'T00:00:00Z') / 86400000 + 25569 : ''; };
const month = value => overviewDay(value).slice(0,7);
const account = value => ({ cash:'Cash', vodafoneCash:'V-Cash', bankAccount:'Bank account', shippingCompany:'Shipping company' }[value] || value || '');
const col = index => { let result=''; for (let i=index+1;i;i=Math.floor((i-1)/26)) result=String.fromCharCode(65+(i-1)%26)+result; return result; };

// Export is a dated snapshot. Calculations use the same accounting functions as
// the dashboard, rather than the template's different deposit-only sales model.
export function trackerCells({ orders=[], products=[], expenses=[], balances={}, entries=[], tracker=emptyTracker(), now=new Date(), period='All dates' }) {
  const sheets = Array.from({length:15},()=>new Map());
  const put = (sheet,cell,value) => sheets[sheet-1].set(cell,typeof value === 'number' && !Number.isFinite(value) ? 'n.a.' : value ?? '');
  const formula = (sheet,cell,expression) => {const value=sheets[sheet-1].get(cell);if(typeof value==='number')sheets[sheet-1].set(cell,{formula:expression,value});};
  const row = (sheet,r,values) => values.forEach((value,i)=>put(sheet,col(i)+r,value));
  const s = {...emptyTracker().settings,...tracker.settings};
  for(let r=5;r<=14;r++)row(12,r,Array(10).fill(''));
  row(11,5,Array(5).fill(''));
  for(let r=4;r<=12;r++){put(14,'E'+r,'');put(14,'G'+r,'');}
  const costMap = Object.fromEntries(products.filter(p=>p.cost!=null).map(p=>[p.id,num(p.cost)]));
  const items = calculateItemMetrics(products,orders), clients = calculateClientMetrics(orders,costMap);
  const today = overviewDay(now), currentMonth = today.slice(0,7);
  const details = (key,id) => {
    const source=key==='orderDetails'?orders.find(o=>o.id===id):key==='itemDetails'?products.find(p=>p.id===id):expenses.find(e=>e.id===id);
    const alias=key==='orderDetails'?source?.orderNumber:key==='itemDetails'?(source?.sku||source?.itemCode):source?.title;
    return (tracker[key]||[]).find(r=>r.id===id)||(alias&&(tracker[key]||[]).find(r=>r.id===alias))||{};
  };
  const metrics = list => {
    const revenue = calculateRevenueMetrics(list,[]);
    const costs = sum(list,o=>orderFinancials(o,costMap).productCosts);
    const profit = sum(list,o=>orderFinancials(o,costMap).profit);
    const missing = sum(list,o=>orderFinancials(o,costMap).valid ? orderFinancials(o,costMap).missingCostQty : 0);
    return {...revenue,costs,profit,missing};
  };
  const expenseTotal = sum(expenses,e=>e.cost);
  const status = o => ['cancelled','payment_rejected'].includes(o.status) ? 'Cancelled' : o.status === 'delivered' ? 'Delivered' : o.status === 'shipped' ? 'Picked up' : 'Pending / confirmed';
  const sources = [...new Set(orders.map(o=>normalizeOrderForOverview(o,costMap).source))];
  const orderRows=[];
  for (const order of orders) {
    const n=normalizeOrderForOverview(order,costMap), f=orderFinancials(order,costMap), extra=details('orderDetails',order.id);
    const lines = order.items?.length ? order.items : [{qty:0}];
    lines.forEach((item,index)=> {
      const l=financialLine(item,{cost:costMap[item.productId]}), active=f.valid;
      const keptGross=sum(f.lines,line=>line.netQty*line.price);
      const discount=keptGross ? f.discounts*l.netQty*l.price/keptGross : 0;
      const profit=active && l.costKnown ? money(l.netQty*l.price-discount-l.netQty*l.cost) : l.costKnown ? 0 : 'n.a.';
      const value=[n.orderNo,date(order.createdAt),n.source,n.clientPhone,item.title||item.name||item.productId||'No items',l.qty,status(order),index===0?f.receivedCash:0,account(extra.paidVia||order.payment?.method),date(extra.pickup),l.netQty*l.price?discount/(l.netQty*l.price):0,account(extra.balanceTo),active?l.returned*l.price:0,n.clientName,l.price,active?l.qty*l.price:0,l.costKnown&&active?l.netQty*l.cost:l.costKnown?0:'n.a.',profit,index===0?f.expectedTotal:0,index===0?f.outstandingCash:0,index===0?f.refundsPaid:0,f.issues.join(', ')||'OK',index===0?1:0,account(extra.paidVia||order.payment?.method)];
      row(2,orderRows.length+5,value);orderRows.push(value);
    });
  }
  row(2,2,['Snapshot: one row per item. Collected cash, totals, outstanding cash and paid refunds appear once per order. Revenue includes all active orders, as on the dashboard.']);
  const orderHeaders={H4:'Cash received (first row)',J4:'Pickup date',K4:'Allocated discount %',M4:'Returned item value',P4:'Gross item sales (active)',Q4:'Net item cost',R4:'Net item profit',S4:'Order total (first row)',T4:'Outstanding cash',U4:'Refunds paid',V4:'Data notes'};
  Object.entries(orderHeaders).forEach(([cell,value])=>put(2,cell,value));
  for (const c of [5,7,12,15,16,17,19,20]) put(2,col(c)+'3',sum(orderRows,r=>r[c]));
  items.forEach((it,index)=>{
    const stock=it.currentStock,extra=details('itemDetails',it.id);
    row(3,index+5,[it.itemName,it.category,it.cost,it.price,'',extra.weeksOut??'',it.price-it.cost,it.price?(it.price-it.cost)/it.price:'',sum(orders.filter(o=>['pending','confirmed'].includes(o.status)),o=>sum(o.items||[],l=>l.productId===it.id?financialLine(l).netQty:0)),it.received,it.dispatched,stock,it.refunds,it.total,it.missingCostQty?'n.a.':it.profit,'',stock*it.cost,num(extra.weeksOut)>=3?'REMOVE: supplier unavailable':num(extra.weeksOut)>=2?'WARN waiting customers':num(extra.weeksOut)>=1?'WATCH restock':'OK']);
  });
  const ranked=[...items].filter(i=>!i.missingCostQty&&i.profit>0).sort((a,b)=>b.profit-a.profit);
  items.forEach((it,i)=>put(3,'P'+(i+5),ranked.findIndex(x=>x.id===it.id)>=0?ranked.findIndex(x=>x.id===it.id)+1:''));
  for(const [cell,key] of [['I3','waiting'],['J3','received'],['K3','dispatched'],['L3','currentStock'],['M3','refunds'],['N3','total'],['O3','profit']]) {
    put(3,cell,key==='waiting'?sum(orders.filter(o=>['pending','confirmed'].includes(o.status)),o=>sum(o.items||[],l=>financialLine(l).netQty)):sum(items,it=>it[key]));
  }
  const inventoryKnown=items.every(it=>it.currentStock===0||it.productRaw?.cost!=null);
  const inventory=sum(items,it=>it.currentStock*it.cost);put(3,'Q3',inventoryKnown?inventory:'n.a.');
  items.forEach((it,i)=>{if(it.productRaw?.cost==null)for(const c of ['C','G','H','Q'])put(3,c+(i+5),'n.a.');});
  if(items.some(it=>it.missingCostQty))put(3,'O3','n.a.');
  clients.forEach((c,i)=>row(4,i+5,[c.name,c.number,c.city,c.totalOrders,c.totalDelivered,c.orderList.filter(o=>(o.items||[]).some(l=>num(l.returnedQty)>0)).length,c.totalCancelled,c.totalSpend,metrics(c.orderList).missing?'n.a.':c.totalProfit,date(c.lastOrderDate),c.totalSpend>=s.vip?'VIP':c.totalDelivered>=2?'Repeat':c.totalDelivered?'Customer':'Waiting',(tracker.clientNotes||[]).find(n=>n.key===c.number||n.key===c.clientKey||n.key===c.email)?.notes||'']));
  ['totalOrders','totalDelivered',null,'totalCancelled','totalSpend','totalProfit'].forEach((key,i)=>put(4,col(i+3)+'3',key?sum(clients,c=>c[key]):clients.filter(c=>c.totalRefunds>0).length));
  if(metrics(orders).missing)put(4,'I3','n.a.');
  expenses.forEach((e,i)=>row(5,i+5,[date(e.date),e.category,num(e.cost),account(details('expenseDetails',e.id).account||e.paidFrom)]));
  const categories=[...new Set(expenses.map(e=>e.category||'Other'))];
  categories.forEach((category,i)=>{ const list=expenses.filter(e=>(e.category||'Other')===category); ['F','G','H','I'].forEach((c,j)=>put(5,c+(i+5),[category,sum(list,e=>e.cost),expenseTotal?sum(list,e=>e.cost)/expenseTotal:0,sum(list.filter(e=>month(e.date)===currentMonth),e=>e.cost)][j])); });
  // Keep the side summary independent from the detail table, including >9 categories.
  for(let i=categories.length+5;i<=14;i++) for(const c of ['F','G','H','I']) put(5,c+i,'');
  const ledger=[...(tracker.ledger||[]),...entries.filter(e=>!e.isArchived).map(e=>({date:e.createdAt,type:e.kind==='income'?'Owner put in':'Money outside',account:account(e.source),amount:e.amount,note:e.title||''}))];
  const inflows=['Courier payout','Money returned','Owner put in','Transfer in'];
  ledger.forEach((l,i)=>row(6,i+5,[date(l.date),l.type,account(l.account),num(l.amount),l.note,inflows.includes(l.type)?num(l.amount):0,['Money lent','Owner took out','Transfer out'].includes(l.type)?num(l.amount):0]));
  const pricing=(tracker.pricing||[]).length?tracker.pricing:products.map(p=>({item:p.title,cost:p.cost,multiplier:p.cost?num(p.price)/num(p.cost):'',leader:''}));
  const pricingResults=pricing.map(p=>{const cost=p.cost===''||p.cost==null?null:num(p.cost),landed=cost===null?null:cost+s.commission+s.shipping/s.pieces,standard=landed===null||p.multiplier===''?null:Math.round(landed*num(p.multiplier)/50)*50-1,leader=landed===null||p.leader===''?null:Math.round(landed*num(p.leader)/50)*50-1;return {p,cost,landed,standard,leader,profit:standard===null?null:standard-landed};});
  // Move the template footer when there are more than ten pricing records.
  const pricingFooter=Math.max(16,pricing.length+7);
  if(pricingFooter!==16) {put(12,'A16','');put(12,'F16','');put(12,'A18','');}
  pricingResults.forEach((x,i)=>row(12,i+5,[x.p.item,x.cost??'n.a.',x.landed??'n.a.',x.p.multiplier,x.standard??'n.a.',x.profit??'n.a.',x.p.leader,x.leader??'n.a.',x.leader===null?'n.a.':x.leader-x.landed,x.standard>0?Math.max(0,(x.profit-s.minProfit)/x.standard):'n.a.']));
  const validPrices=pricingResults.filter(p=>p.profit!==null),avgProfit=validPrices.length?sum(validPrices,p=>p.profit)/validPrices.length:null;
  put(12,'A'+pricingFooter,'Average profit per piece (standard)');put(12,'F'+pricingFooter,avgProfit??'n.a.');
  const waiting=orders.filter(o=>['pending','confirmed'].includes(o.status)),waitingQty=sum(waiting,o=>sum(o.items||[],l=>financialLine(l).netQty));
  put(7,'D5',waitingQty);put(7,'D6',s.fillRate);put(7,'D7','Courier');put(7,'D8',s.shipping);put(7,'D9',avgProfit===null?'n.a.':money(avgProfit+s.commission+s.shipping/s.pieces));put(7,'D10',s.commission);
  const runProfit=avgProfit===null?null:waitingQty*s.fillRate*(avgProfit+s.shipping/s.pieces)-s.shipping;
  put(7,'D11',runProfit??'n.a.');put(7,'D12',avgProfit!==null&&avgProfit+s.shipping/s.pieces>0?Math.ceil(s.shipping/(avgProfit+s.shipping/s.pieces)):'n.a.');put(7,'D13',runProfit===null?'Add pricing inputs':runProfit>=0?'GO: send someone':'PASS: wait for more orders');
  const inWeek=(value,start)=>{const d=date(value),a=date(start);return d!==''&&a!==''&&d>=a&&d<a+7;};
  (tracker.weekly||[]).forEach((w,i)=>{
    const picked=orders.filter(o=>inWeek(details('orderDetails',o.id).pickup,w.date)&&!['cancelled','payment_rejected'].includes(o.status)),weekExpenses=expenses.filter(e=>inWeek(e.date,w.date));
    const shipping=sum(weekExpenses.filter(e=>['Pickup shipping','Shipping Costs'].includes(e.category)),e=>e.cost),commission=sum(weekExpenses.filter(e=>e.category==='Commission'),e=>e.cost),gross=metrics(picked).profit,profit=gross-shipping-commission,moderator=s.moderator/s.weeks;
    row(7,i+17,[date(w.date),w.method,w.waiting,sum(picked,o=>sum(o.items||[],l=>financialLine(l).netQty)),gross,shipping,commission,profit,picked.length||shipping?(profit>=0?'BROKE EVEN':'LOSS'):'SKIPPED',moderator,profit-moderator,profit>=moderator?'COVERED':'NOT COVERED']);
  });
  put(8,'B3',date(currentMonth+'-01'));
  const revenueValues=(list,expenseList)=>{const m=metrics(list),e=sum(expenseList,x=>x.cost);return [m.websiteRevenue,m.manualRevenue,m.revenueBeforeRefunds,m.refunds,m.revenueAfterRefunds,'n.a.',m.missing?'n.a.':m.costs,m.missing?'n.a.':m.profit,e,m.missing?'n.a.':m.profit-e,m.missing||!m.revenueAfterRefunds?'n.a.':(m.profit-e)/m.revenueAfterRefunds];};
  revenueValues(orders,expenses).forEach((v,i)=>put(8,'C'+(i+5),v));
  revenueValues(orders.filter(o=>month(o.createdAt)===currentMonth),expenses.filter(e=>month(e.date)===currentMonth)).forEach((v,i)=>put(8,'B'+(i+5),v));
  put(8,'A8','Less: item returns');put(8,'A9','Revenue after returns and discounts');put(8,'A10','Deposits kept (not tracked)');put(8,'A11','Less: net item cost');put(8,'A13','Less: all dashboard expenses');put(8,'A2',`Export snapshot: ${period}. Sales use dashboard accounting: all active orders. Discounts are included in net sales; paid cash refunds are in Orders. Missing costs are n.a.`);
  const sourceColumns=sources.length>12?['J','K','L','M']:['E','F','G','H'];
  if(sources.length>12){['E4','F4','G4','H4'].forEach(c=>put(8,c,''));['Source','Revenue after refunds','Orders','Profit'].forEach((v,i)=>put(8,sourceColumns[i]+'4',v));}
  sources.forEach((source,i)=>{const list=orders.filter(o=>normalizeOrderForOverview(o,costMap).source===source),m=metrics(list);sourceColumns.forEach((c,j)=>put(8,c+(i+5),[source,m.revenueAfterRefunds,list.length,m.missing?'n.a.':m.profit][j]));});
  // Twelve months ending in the export month; no stale template year.
  const months=Array.from({length:12},(_,i)=>{const d=new Date(currentMonth+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()-11+i);return d.toISOString().slice(0,7);});
  const monthly=months.map(m=>{const list=orders.filter(o=>month(o.createdAt)===m),r=metrics(list),e=sum(expenses.filter(x=>month(x.date)===m),x=>x.cost);return [date(m+'-01'),list.filter(o=>o.status==='delivered').length,r.revenueAfterRefunds,r.missing?'n.a.':r.costs,e,r.missing?'n.a.':r.profit-e];});
  monthly.forEach((r,i)=>row(8,i+20,r));row(8,32,['TOTAL',...Array.from({length:5},(_,i)=>monthly.some(r=>r[i+1]==='n.a.')?'n.a.':sum(monthly,r=>r[i+1]))]);
  const liquid=num(balances.cash)+num(balances.vodafoneCash)+num(balances.bankAccount);
  ['cash','vodafoneCash','bankAccount'].forEach((key,i)=>row(9,i+5,[account(key),'n.a.','n.a.','n.a.',num(balances[key])]));
  put(9,'A2','Current cash balances from Business Overview. Opening balances and historical cash movements cannot be inferred. Ledger is informational and is not added to these balances.');
  put(9,'E8',liquid);put(9,'B11',num(balances.shippingCompany));
  const outside=entries.filter(e=>e.kind==='outside'&&!e.isArchived);
  // Template has eight named slots; aggregate overflow without dropping amounts.
  outside.slice(0,7).forEach((e,i)=>{put(9,'A'+(i+12),e.title);put(9,'B'+(i+12),num(e.amount));});
  if(outside.length>7){put(9,'A19','Other money outside (see Ledger)');put(9,'B19',sum(outside.slice(7),e=>e.amount));}
  const outsideTotal=num(balances.shippingCompany)+sum(outside,e=>e.amount),held=sum(orders.filter(o=>!['cancelled','payment_rejected','delivered'].includes(o.status)),o=>orderFinancials(o,costMap).collectedCash),cashNeeded=sum(waiting,o=>orderFinancials(o,costMap).productCosts);
  for(const [cell,value] of Object.entries({B20:outsideTotal,B23:liquid,B24:outsideTotal,B25:held,B26:inventory,B27:liquid+outsideTotal-held+inventory,B30:cashNeeded,B31:liquid,B32:liquid-cashNeeded,B33:liquid>=cashNeeded?'COVERED':'CASH GAP'}))put(9,cell,value);
  if(!inventoryKnown){put(9,'B26','n.a.');put(9,'B27','n.a.');}
  const waitingCostsKnown=!metrics(waiting).missing;
  if(!waitingCostsKnown)for(const cell of ['B30','B32','B33'])put(9,cell,'n.a.');
  const content=tracker.content||[];
  for(const cell of ['I12','I14','J14','K14','L14','M14','I15','I16','I17','I18'])put(10,cell,'');
  content.forEach((c,i)=>row(10,i+5,[date(c.date),c.platform,c.pillar,c.topic,c.views,c.orders,num(c.views)?num(c.orders)/num(c.views)*10000:'n.a.']));
  const contentSummary=(key,label,start)=>{[...new Set([...label,...content.map(c=>c[key])])].filter(Boolean).forEach((value,i)=>{const list=content.filter(c=>c[key]===value),views=sum(list,c=>c.views),count=sum(list,c=>c.orders);['I','J','K','L','M'].forEach((c,j)=>put(10,c+(start+i),[value,list.length,views,count,views?count/views*10000:'n.a.'][j]));});};
  contentSummary('pillar',['Styling','Behind the scenes','Customer proof','New drop','How to order','Trend / hook'],5);
  // Platform summary starts below all pillars to avoid overlapping custom labels.
  const bestRow=Math.max(12,new Set(content.map(c=>c.pillar).concat(['Styling','Behind the scenes','Customer proof','New drop','How to order','Trend / hook'])).size+6);
  const platformStart=bestRow+3;
  ['Platform','Posts','Views','Orders','Orders / 10k views'].forEach((v,i)=>put(10,col(i+8)+(platformStart-1),v));
  contentSummary('platform',['TikTok','IG Reel','IG Story','IG Post'],platformStart);
  const pillars=[...new Set(content.map(c=>c.pillar))];
  const bestPillar=pillars.sort((a,b)=>sum(content.filter(c=>c.pillar===b),c=>c.orders)-sum(content.filter(c=>c.pillar===a),c=>c.orders))[0];
  put(10,'I'+bestRow,'Best pillar for orders');put(10,'J'+bestRow,bestPillar||'n.a.');
  const funnel=[...(tracker.funnel||[])].sort((a,b)=>a.date.localeCompare(b.date));
  funnel.forEach((f,i)=>{const count=orders.filter(o=>inWeek(o.createdAt,f.date)).length,previous=funnel[i-1];row(11,i+5,[date(f.date),f.tiktok,f.instagram,f.views,f.dms,previous?num(f.tiktok)+num(f.instagram)-num(previous.tiktok)-num(previous.instagram):'',count,num(f.dms)?count/num(f.dms):'n.a.',num(f.views)?count/num(f.views)*10000:'n.a.']);});
  // Replace the template's example actions and follower counts with saved data.
  for(let r=5;r<=17;r++)row(13,r,['','','','','']);
  (tracker.actions||[]).forEach((a,i)=>row(13,i+5,[i+1,a.priority,a.area,a.task,a.status]));
  const settings=[s.commission,s.moderator,s.shipping,s.weeks,s.salary,s.minProfit,s.pieces,s.vip,'n.a.','n.a.','n.a.'];settings.forEach((v,i)=>put(14,'B'+(i+4),v));put(14,'A14','Opening bank balance');put(14,'I6','Bank account');put(14,'C12','Current balances are shown in Cashflow. Opening balances are unavailable.');
  sources.forEach((v,i)=>put(14,'E'+(i+4),v));categories.forEach((v,i)=>put(14,'G'+(i+4),v));
  const current=metrics(orders.filter(o=>month(o.createdAt)===currentMonth)),monthExpenses=sum(expenses.filter(e=>month(e.date)===currentMonth),e=>e.cost);
  const repeat=clients.filter(c=>c.totalDelivered>=2).length;
  const dashboard={A5:current.missing?'n.a.':current.profit-monthExpenses,C5:current.revenueAfterRefunds,E5:orders.filter(o=>['pending','confirmed','shipped'].includes(o.status)).length,G5:held,A9:liquid,C9:outsideTotal,E9:inventory,G9:liquid+outsideTotal-held+inventory,A13:cashNeeded,C13:avgProfit>0?(s.moderator+s.shipping*s.weeks)/avgProfit:'n.a.',E13:clients.length?repeat/clients.length:0,G13:sum(orders,o=>orderFinancials(o,costMap).issues.length?1:0)+items.filter(it=>num(details('itemDetails',it.id).weeksOut)>0).length,A16:`Top item: ${ranked[0]?.itemName||'No sales yet'}`};
  Object.entries(dashboard).forEach(([cell,value])=>put(1,cell,value));
  if(avgProfit>0)put(1,'C13',Math.ceil((s.moderator+s.shipping*s.weeks)/avgProfit));
  if(!inventoryKnown){put(1,'E9','n.a.');put(1,'G9','n.a.');}
  if(!waitingCostsKnown)put(1,'A13','n.a.');
  put(1,'A2',`Snapshot ${today}. Period: ${period}. Cash and inventory are current. Planning assumptions come from the saved CEO Tracker.`);put(1,'A10','Cash + V-Cash + bank account');
  ['Pending / confirmed','Picked up','Delivered','Cancelled'].forEach((v,i)=>{put(1,'J'+(i+5),v);put(1,'K'+(i+5),orders.filter(o=>status(o)===v).length);});for(const cell of ['J9','K9','J10','K10'])put(1,cell,'');
  put(15,'A1','CEO Tracker export');put(15,'A2',`Dashboard snapshot generated ${today}.`);
  const guide=[['Data entry','Edit orders, products, clients, expenses and cash in the dashboard. Add planning data in Business Overview → CEO Tracker.'],['Export scope',period],['Calculations','This is a values-only snapshot using dashboard accounting. Re-export after changing data.'],['Missing data','n.a. means unavailable. Missing product costs make dependent profit totals unavailable. Blank planning rows mean no saved entries.'],['Cash','Balances are current snapshots. Ledger movements are informational and are not added again.'],['Revenue','All active orders count, including pending orders. Cancelled and payment-rejected orders are excluded. Returns and discounts reduce sales. All dashboard expenses are deducted.'],['Dates','Order and expense dates use Africa/Cairo. Monthly history covers the twelve months ending in the export month.'],['Order details','Optional pickup dates and payment accounts are saved against the order document ID in CEO Tracker.'],['Template','The original workbook layout is retained. Its sample actions, assumptions and follower counts are not business records.']];
  for(let r=4;r<=17;r++)row(15,r,['','']);guide.forEach((g,i)=>row(15,i+4,g));
  put(15,'B6','Operational data is a dashboard snapshot. Pricing and selected summary calculations retain formulas. Re-export to refresh source data.');
  // Preserve useful spreadsheet calculations with current cached values, so the
  // download opens populated even in viewers that do not recalculate formulas.
  for(const c of ['B','C']) {
    formula(8,c+'12',`${c}9-${c}11`);formula(8,c+'14',`${c}12-${c}13`);formula(8,c+'15',`${c}14/${c}9`);
  }
  monthly.forEach((_,i)=>formula(8,'F'+(i+20),`C${i+20}-D${i+20}-E${i+20}`));
  for(const [cell,f] of Object.entries({E8:'SUM(E5:E7)',B20:'SUM(B11:B19)',B23:'E8',B24:'B20',B26:'Items!Q3',B27:'B23+B24-B25+B26',B31:'B23',B32:'B31-B30'}))formula(9,cell,f);
  for(const [cell,f] of Object.entries({A5:'Revenue!B14',C5:'Revenue!B9',G5:'Cashflow!B25',A9:'Cashflow!E8',C9:'Cashflow!B20',E9:'Items!Q3',G9:'Cashflow!B27',A13:'Cashflow!B30'}))formula(1,cell,f);
  pricingResults.forEach((_,i)=>{const r=i+5;for(const [c,f] of Object.entries({C:`B${r}+Settings!$B$4+Settings!$B$6/Settings!$B$10`,E:`ROUND(C${r}*D${r}/50,0)*50-1`,F:`E${r}-C${r}`,H:`ROUND(C${r}*G${r}/50,0)*50-1`,I:`H${r}-C${r}`,J:`MAX(0,(F${r}-Settings!$B$9)/E${r})`}))formula(12,c+r,f);});
  if(validPrices.length)formula(12,'F'+pricingFooter,`AVERAGE(F5:F${pricing.length+4})`);
  content.forEach((_,i)=>formula(10,'G'+(i+5),`F${i+5}/E${i+5}*10000`));
  funnel.forEach((_,i)=>{const r=i+5;formula(11,'H'+r,`G${r}/E${r}`);formula(11,'I'+r,`G${r}/D${r}*10000`);if(i)formula(11,'F'+r,`B${r}+C${r}-B${r-1}-C${r-1}`);});
  return sheets;
}

function patchSheet(xml,values) {
  const originalRows=new Map([...xml.matchAll(/<row\b[^>]*r="(\d+)"[^>]*>[\s\S]*?<\/row>/g)].map(m=>[Number(m[1]),m[0]]));
  const rows=new Map();
  for(const [r,text] of originalRows) {
    const cells=new Map();
    for(const match of text.matchAll(/<c\b[^>]*\br="([A-Z]+\d+)"[^>]*(?:\/>|>[\s\S]*?<\/c>)/g)) {
      let cell=match[0];
      // All formulas are replaced by computed snapshots, including shared formulas.
      if(/<f\b/.test(cell))cell=cell.replace(/<f\b[^>]*(?:\/>|>[\s\S]*?<\/f>)/g,'').replace(/<v\b[^>]*>[\s\S]*?<\/v>/g,'');
      cells.set(match[1],cell);
    }
    rows.set(r,cells);
  }
  for(const [ref,value] of values) {
    const r=Number(ref.match(/\d+/)[0]);if(!rows.has(r))rows.set(r,new Map());
    const cells=rows.get(r),old=cells.get(ref)||rows.get(r>5?5:r)?.get(ref.replace(/\d+$/,String(r>5?5:r)))||'';
    const style=old.match(/\bs="(\d+)"/)?.[1];
    const calculated=value&&typeof value==='object'&&'formula' in value;
    const body=calculated?`<f>${esc(value.formula)}</f><v>${value.value}</v>`:typeof value==='number'?`<v>${value}</v>`:`<is><t xml:space="preserve">${esc(value)}</t></is>`;
    cells.set(ref,`<c r="${ref}"${style?` s="${style}"`:''}${typeof value==='number'||calculated?'':' t="inlineStr"'}>${body}</c>`);
  }
  const index=ref=>[...ref.match(/^[A-Z]+/)[0]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
  const data=[...rows].sort((a,b)=>a[0]-b[0]).map(([r,cells])=>{
    const attrs=originalRows.get(r)?.match(/^<row\b([^>]*)>/)?.[1]||` r="${r}"`;
    return `<row${attrs}>${[...cells].sort((a,b)=>index(a[0])-index(b[0])).map(([,v])=>v).join('')}</row>`;
  }).join('');
  const last=Math.max(...rows.keys());
  return xml.replace(/<sheetData>[\s\S]*?<\/sheetData>/,`<sheetData>${data}</sheetData>`).replace(/<dimension ref="[^"]*"\/>/,`<dimension ref="A1:X${last}"/>`);
}
export async function buildCeoTrackerWorkbook(data) {
  const template=await readFile(path.join(process.cwd(),'assets','Brand_CEO_Tracker_v3.xlsx'));
  const files=readPackage(template),sheets=trackerCells(data);
  sheets.forEach((cells,i)=>{const name=`xl/worksheets/sheet${i+1}.xml`;files.set(name,Buffer.from(patchSheet(files.get(name).toString(),cells)));});
  // No stale calculation chain is valid in a snapshot.
  files.delete('xl/calcChain.xml');
  files.set('xl/workbook.xml',Buffer.from(files.get('xl/workbook.xml').toString().replace(/<calcPr\b[^>]*\/>/,'<calcPr calcId="0" fullCalcOnLoad="1" forceFullCalc="1" calcMode="auto"/>')));
  for(const name of ['xl/_rels/workbook.xml.rels','[Content_Types].xml']) {
    const xml=files.get(name)?.toString();if(xml)files.set(name,Buffer.from(xml.replace(/<(?:Relationship|Override)\b[^>]*(?:calcChain)[^>]*\/>/g,'')));
  }
  return writePackage(files);
}
