import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { timestampMs, DAY_MS, leadIntent, isOpenLead } from './storeOperations';
const pending = new Set();

// Sales are reconciled from orders, never from browser-supplied purchase counters.
export async function trackEvent(productId, event, meta = {}) {
  if (!productId || productId.includes('/') || !['click', 'view', 'cart'].includes(event)) return;
  const sessionKey = 'product-event:' + event + ':' + productId;
  if (event !== 'cart' && pending.has(sessionKey)) return;
  pending.add(sessionKey);
  try {
    const period = await runTransaction(db, async transaction => {
      const tracking = await transaction.get(doc(db, 'settings', 'tracking'));
      const resetAt = timestampMs(tracking.data()?.productStatsResetAt);
      const dedupKey = sessionKey + ':' + resetAt;
      if (event !== 'cart') { try { if (sessionStorage.getItem(dedupKey)) return resetAt; } catch {} }
      const statsRef = doc(db, 'productStats', resetAt ? productId + '__' + resetAt : productId);
      const stats = await transaction.get(statsRef);
      const email = typeof meta.email === 'string' ? meta.email.trim().toLowerCase() : '';
      const leadRef = email && !email.includes('/') ? doc(db, 'leads', email + '_' + productId) : null;
      const lead = leadRef ? await transaction.get(leadRef) : null;
      const previous = stats.data() || {};
      const samePeriod = !resetAt || previous.periodStartMs === resetAt;
      const counters = { views: 0, clicks: 0, cartAdds: 0 };
      for (const key of Object.keys(counters)) counters[key] = samePeriod ? Math.max(0, Number(previous[key]) || 0) : 0;
      counters[event === 'cart' ? 'cartAdds' : event === 'view' ? 'views' : 'clicks']++;
      transaction.set(statsRef, { ...counters, productId, isArchived: false, periodStartMs: resetAt, updatedAt: serverTimestamp() }, { merge: true });
      if (leadRef) {
        const previousLead = lead?.data() || {};
        const hasRecentCart = isOpenLead(previousLead) && leadIntent(previousLead) === 'cart' && timestampMs(previousLead.lastCartAt || previousLead.updatedAt) >= Math.max(Date.now() - DAY_MS, timestampMs(tracking.data()?.cartsResetAt));
        transaction.set(leadRef, { email, name: meta.name || previousLead.name || '', productId,
          lastActivity: event === 'cart' || hasRecentCart ? 'cart' : 'view', status: 'pending', isArchived: false,
          ...(event === 'cart' ? { lastCartAt: serverTimestamp() } : {}), updatedAt: serverTimestamp() }, { merge: true });
      }
      return resetAt;
    });
    if (event !== 'cart') { try {
      // Commit deduplication only after a successful database transaction.
      sessionStorage.setItem(sessionKey + ':' + period, '1');
    } catch {} }
  } catch (error) { console.error('[trackEvent] Tracking failed:', error.code || error.message); }
  finally { pending.delete(sessionKey); }
}
