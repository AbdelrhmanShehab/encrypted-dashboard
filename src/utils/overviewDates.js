export function overviewTimestamp(value) {
  if (value == null || value === '') return null;
  const raw = typeof value?.toMillis === 'function' ? value.toMillis() : typeof value?.toDate === 'function' ? value.toDate().getTime() : typeof value?.seconds === 'number' ? value.seconds * 1000 : typeof value?._seconds === 'number' ? value._seconds * 1000 : value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(raw) ? raw : null;
}
export function overviewDay(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = overviewTimestamp(value);
  if (ms === null) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms);
  const part = type => parts.find(p => p.type === type)?.value;
  return part('year') + '-' + part('month') + '-' + part('day');
}
export function matchesOverviewDate(value, filter = 'all', range = {}, now = Date.now()) {
  if (filter === 'all') return true;
  const day = overviewDay(value), today = overviewDay(now);
  if (!day || day > today) return false;
  if (filter === 'today') return day === today;
  if (filter === 'month') return day.slice(0, 7) === today.slice(0, 7);
  if (filter === 'year') return day.slice(0, 4) === today.slice(0, 4);
  if (filter === 'custom') return (!range.start || day >= range.start) && (!range.end || day <= range.end);
  const days = filter === '7days' ? 7 : filter === '30days' ? 30 : null;
  if (!days) return false;
  const start = new Date(today + 'T12:00:00Z');
  start.setUTCDate(start.getUTCDate() - days + 1);
  return day >= start.toISOString().slice(0, 10);
}
export function formatOverviewDate(value) {
  const ms = overviewTimestamp(value);
  return ms === null ? 'Date unavailable' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
}
