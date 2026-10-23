"use client";
import { useEffect, useState } from 'react';
import { emptyTracker, trackerSections, trackerSettings } from '../../utils/ceoTrackerSchema';

export default function CeoTrackerPanel({ user }) {
  const [data,setData]=useState(null),[revision,setRevision]=useState(0),[section,setSection]=useState('content'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false);
  const load=async()=>{
    setBusy(true);setMessage('');
    try{const token=await user.getIdToken(),res=await fetch('/api/business-overview/ceo-tracker',{headers:{Authorization:`Bearer ${token}`},cache:'no-store'}),body=await res.json();if(!res.ok)throw new Error(body.error);setData({...emptyTracker(),...body.tracker});setRevision(body.revision);setDirty(false);}
    catch(error){setMessage(error.message||'Could not load tracker.');}finally{setBusy(false);}
  };
  useEffect(()=>{if(user)load();},[user]);
  useEffect(()=>{const warn=event=>{if(dirty){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
  const change=next=>{setData(next);setDirty(true);setMessage('Unsaved changes. Save before exporting.');};
  const save=async()=>{
    setBusy(true);setMessage('');
    try{const token=await user.getIdToken(),res=await fetch('/api/business-overview/ceo-tracker',{method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({tracker:data,revision})}),body=await res.json();if(!res.ok)throw new Error(body.error);setRevision(body.revision);setDirty(false);setMessage('Saved. The CEO Tracker export will include these entries.');}
    catch(error){setMessage(error.message||'Could not save tracker.');}finally{setBusy(false);}
  };
  return <details className="no-print rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
    <summary className="font-bold cursor-pointer">CEO Tracker — planning & additional inputs</summary>
    <p className="text-sm text-slate-500 my-3">Orders, products, clients, expenses and cash fill automatically. Save the remaining workbook inputs here before choosing the Brand CEO Tracker export. Export includes all rows in the selected report dates; table searches do not apply. Cash, inventory and planning entries are current.</p>
    <p className="text-xs text-slate-500 mb-3">Match order details by order number or document ID, products by SKU or document ID, and expenses by a unique title or document ID. Accounts: Cash, V-Cash, Bank account, Shipping company. Ledger types: Courier payout, Money returned, Owner put in, Transfer in, Money lent, Owner took out, Transfer out. Content platforms: TikTok, IG Reel, IG Story, IG Post. Pillars: Styling, Behind the scenes, Customer proof, New drop, How to order, Trend / hook.</p>
    <p role="status" className="text-sm my-2">{message||(!data?'Loading tracker…':'')}</p>
    {!data?<button type="button" disabled={busy} onClick={load}>Retry loading</button>:<fieldset disabled={busy}>
      <div className="flex flex-wrap gap-3 items-center mb-4">
        <label className="text-sm">Section <select aria-label="CEO Tracker section" value={section} onChange={e=>setSection(e.target.value)} className="border rounded-lg p-2 bg-white dark:bg-slate-900"><option value="settings">Settings</option>{Object.entries(trackerSections).map(([key,value])=><option key={key} value={key}>{value.label}</option>)}</select></label>
        <button type="button" onClick={save} disabled={busy||!dirty} className="px-4 py-2 rounded-lg bg-indigo-600 text-white disabled:opacity-50">{busy?'Saving…':'Save tracker'}</button>
        <button type="button" onClick={()=>{if(!dirty||window.confirm('Discard unsaved tracker changes and reload?'))load();}} className="text-sm underline">Reload saved data</button>
      </div>
      {section==='settings'?<div className="grid md:grid-cols-3 gap-3">{trackerSettings.map(([key,label])=><label key={key} className="text-sm">{label}<input aria-label={label} type="number" min="0" step="any" value={data.settings[key]??''} onChange={e=>change({...data,settings:{...data.settings,[key]:e.target.value===''?'':Number(e.target.value)}})} className="block border rounded-lg p-2 w-full bg-transparent"/></label>)}</div>:<>
        <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{trackerSections[section].columns.map(([key,label])=><th key={key} className="text-left p-2 whitespace-nowrap">{label}</th>)}<th>Remove</th></tr></thead><tbody>{data[section].map((record,index)=><tr key={index}>{trackerSections[section].columns.map(([key,label,type])=><td key={key} className="p-1"><input aria-label={`${label} row ${index+1}`} type={type||'text'} min={type==='number'?'0':undefined} step={type==='number'?'any':undefined} value={record[key]??''} onChange={e=>{const rows=[...data[section]];rows[index]={...record,[key]:type==='number'&&e.target.value!==''?Number(e.target.value):e.target.value};change({...data,[section]:rows});}} className="border rounded p-2 min-w-32 w-full bg-transparent"/></td>)}<td><button type="button" aria-label={`Remove row ${index+1}`} onClick={()=>change({...data,[section]:data[section].filter((_,i)=>i!==index)})} className="text-rose-600 p-2">Remove</button></td></tr>)}</tbody></table></div>
        {!data[section].length&&<p className="text-sm text-slate-500 py-3">No saved entries yet.</p>}
        <button type="button" onClick={()=>change({...data,[section]:[...data[section],{}]})} className="mt-3 border rounded-lg px-3 py-2">Add row</button>
      </>}
    </fieldset>}
  </details>;
}
