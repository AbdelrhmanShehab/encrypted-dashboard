import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { emptyTracker, validateTracker } from '../../../../utils/ceoTrackerSchema';
import { buildCeoTrackerWorkbook } from '../../../../utils/ceoTrackerExport';
import { matchesOverviewDate } from '../../../../utils/overviewDates';

export const runtime = 'nodejs';
export async function GET(request) {
  const actor = await verifyAuth(request,['admin']);
  if(actor instanceof NextResponse)return actor;
  try {
    const db=getAdminDb(),params=new URL(request.url).searchParams;
    const saved=await db.collection('settings').doc('ceoTracker').get();
    const tracker=saved.data()?.tracker||emptyTracker();
    if(params.get('export')!=='xlsx')return NextResponse.json({tracker,revision:saved.data()?.revision||0},{headers:{'Cache-Control':'no-store'}});
    const filter=params.get('dates')||'all',range={start:params.get('start')||'',end:params.get('end')||''};
    if(!['all','today','30days','month','year','custom'].includes(filter)||Object.values(range).some(v=>v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))||(range.start&&range.end&&range.start>range.end))return NextResponse.json({error:'Invalid report dates.'},{status:400});
    const [ordersSnap,productsSnap,expensesSnap,balancesSnap,entriesSnap]=await Promise.all([
      db.collection('orders').get(),db.collection('products').get(),db.collection('expenses').get(),db.collection('settings').doc('cashflowBalances').get(),db.collection('cashflow_entries').get(),
    ]);
    const extract=snap=>snap.docs.map(d=>({...d.data(),id:d.id}));
    const now=new Date();
    const data={orders:extract(ordersSnap).filter(o=>matchesOverviewDate(o.createdAt,filter,range,now.getTime())),products:extract(productsSnap),expenses:extract(expensesSnap).filter(e=>matchesOverviewDate(e.date,filter,range,now.getTime())),balances:balancesSnap.data()||{},entries:extract(entriesSnap),tracker,now,period:filter==='custom'?`${range.start||'Beginning'} to ${range.end||'Today'}`:filter};
    const workbook=await buildCeoTrackerWorkbook(data);
    return new NextResponse(workbook,{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="Brand_CEO_Tracker.xlsx"','Cache-Control':'private, no-store'}});
  }catch(error){console.error('CEO tracker read/export failed:',error);return NextResponse.json({error:'Could not load the CEO Tracker. Please try again.'},{status:500});}
}
export async function PUT(request) {
  const actor=await verifyAuth(request,['admin']);if(actor instanceof NextResponse)return actor;
  let body,tracker;
  try{body=await request.json();tracker=validateTracker(body.tracker);if(!Number.isInteger(body.revision)||body.revision<0)throw new Error('Invalid revision.');}
  catch(error){return NextResponse.json({error:error.message||'Invalid tracker.'},{status:400});}
  try{
    const db=getAdminDb(),ref=db.collection('settings').doc('ceoTracker');
    const revision=await db.runTransaction(async tx=>{
      const current=await tx.get(ref),revision=current.data()?.revision||0;
      if(revision!==body.revision)return null;
      tx.set(ref,{tracker,revision:revision+1,updatedAt:new Date(),updatedBy:actor.uid});return revision+1;
    });
    if(revision===null)return NextResponse.json({error:'The tracker changed in another session. Reload before saving.'},{status:409});
    return NextResponse.json({revision});
  }catch(error){console.error('CEO tracker save failed:',error);return NextResponse.json({error:'Could not save the tracker.'},{status:500});}
}
