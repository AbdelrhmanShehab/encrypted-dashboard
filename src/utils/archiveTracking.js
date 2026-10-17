import { timestampMs, leadIntent } from './storeOperations.js';

// Archive in place and preserve a snapshot. Never delete tracking or sales data.
export async function archiveTracking(db, scope, actor) {
  if (!['carts', 'statistics'].includes(scope)) throw new Error('Invalid reset scope');
  const startedAt = new Date();
  const run = db.collection('tracking_archives').doc();
  await run.set({ scope, startedAt, actor, status: 'running' });
  const field = scope === 'carts' ? 'cartsResetAt' : 'productStatsResetAt';
  await db.collection('settings').doc('tracking').set({ [field]: startedAt }, { merge: true });
  let archived = 0;
  let cursor;
  const collection = db.collection(scope === 'carts' ? 'leads' : 'productStats');
  try {
    do {
      let query = collection.orderBy('__name__').limit(100);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      // Read a bounded page first, then archive it atomically (at most 200 writes).
      archived += await db.runTransaction(async transaction => {
        const currentRows = await Promise.all(page.docs.map(snapshot => transaction.get(snapshot.ref)));
        let changed = 0;
        for (const current of currentRows) {
          if (!current.exists) continue;
          const data = current.data();
          if (data.isArchived || (scope === 'carts' && leadIntent(data) !== 'cart')) continue;
          if (timestampMs(data.updatedAt) > startedAt.getTime()) continue;
          transaction.set(run.collection('documents').doc(current.id), { collection: collection.id, data, backedUpAt: startedAt });
          transaction.update(current.ref, { isArchived: true, archivedAt: startedAt, archiveRunId: run.id });
          changed++;
        }
        return changed;
      });
      cursor = page.size === 100 ? page.docs[page.docs.length - 1] : null;
    } while (cursor);
    await run.update({ status: 'completed', archived, completedAt: new Date() });
    await db.collection('activity_logs').add({ action: 'Archived tracking', user: actor, scope, archived, archiveId: run.id, timestamp: new Date() });
    return { archived, archiveId: run.id, resetAt: startedAt.toISOString() };
  } catch (error) {
    await run.update({ status: 'failed', archived, failedAt: new Date() });
    throw error;
  }
}
