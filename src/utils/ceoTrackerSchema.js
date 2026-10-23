// Fields that cannot be inferred from ecommerce transactions are entered once here.
export const trackerSections = {
  content: { label: 'Content', columns: [['date','Date','date'],['platform','Platform'],['pillar','Pillar'],['topic','Topic / hook'],['views','Views','number'],['orders','Attributed orders','number']] },
  funnel: { label: 'Weekly funnel', columns: [['date','Week starting','date'],['tiktok','TikTok followers','number'],['instagram','Instagram followers','number'],['views','Views','number'],['dms','DMs','number']] },
  weekly: { label: 'Pickup runs', columns: [['date','Week starting','date'],['method','Pickup by'],['waiting','Pieces waiting','number']] },
  ledger: { label: 'Other money movements', columns: [['date','Date','date'],['type','Type'],['account','Account'],['amount','Amount','number'],['note','Who / note']] },
  pricing: { label: 'Pricing', columns: [['item','Item / group'],['cost','Factory cost','number'],['multiplier','Standard multiplier','number'],['leader','Price-leader multiplier','number']] },
  actions: { label: 'Actions', columns: [['priority','Priority'],['area','Area'],['task','Task'],['status','Status']] },
  orderDetails: { label: 'Order details', columns: [['id','Order ID or number'],['pickup','Pickup date','date'],['paidVia','Deposit account'],['balanceTo','Balance account']] },
  itemDetails: { label: 'Supplier availability', columns: [['id','Product ID or SKU'],['weeksOut','Weeks out of stock','number']] },
  clientNotes: { label: 'Client notes', columns: [['key','Client key (phone, email or order ID)'],['notes','Notes']] },
  expenseDetails: { label: 'Expense accounts', columns: [['id','Expense ID or title'],['account','Paid from']] },
};
export const trackerSettings = [
  ['commission','Commission per piece',20], ['moderator','Monthly moderator salary',3000],
  ['shipping','Planned weekly pickup shipping',200], ['weeks','Weeks per month',4.33],
  ['salary','Monthly owner salary target',2000], ['minProfit','Minimum profit per piece',150],
  ['pieces','Typical pieces per pickup',15], ['vip','VIP spend threshold',3000],
  ['fillRate','Expected fill rate (0–1)',0.9],
];
export function emptyTracker() {
  return { settings: Object.fromEntries(trackerSettings.map(([key,,value]) => [key,value])), ...Object.fromEntries(Object.keys(trackerSections).map(key => [key,[]])) };
}
export function validateTracker(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid tracker.');
  const output = emptyTracker();
  for (const [key,,fallback] of trackerSettings) {
    const value = input.settings?.[key] ?? fallback;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9 || (['weeks','pieces'].includes(key) && value === 0) || (key === 'fillRate' && value > 1)) throw new Error(`Invalid setting: ${key}.`);
    output.settings[key] = value;
  }
  for (const [key,section] of Object.entries(trackerSections)) {
    const rows = input[key] ?? [];
    if (!Array.isArray(rows) || rows.length > 1000) throw new Error(`${section.label}: maximum 1,000 rows.`);
    output[key] = rows.map(row => Object.fromEntries(section.columns.map(([field,,type]) => {
      const value = row?.[field] ?? '';
      if (type === 'number' && value !== '' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9)) throw new Error(`${section.label}: invalid ${field}.`);
      if (type !== 'number' && (typeof value !== 'string' || value.length > 2000)) throw new Error(`${section.label}: invalid ${field}.`);
      if (type === 'date' && value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0,10) !== value)) throw new Error(`${section.label}: invalid date.`);
      return [field,value];
    })));
  }
  if (JSON.stringify(output).length > 650000) throw new Error('Tracker is too large.');
  return output;
}
