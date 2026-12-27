'use client';
import { useEffect, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { dashboardRequest } from '../utils/dashboardRequest';
import { readCompletePages } from '../utils/completePagination';

function restoreTimestamps(value) {
  if (Array.isArray(value)) return value.map(restoreTimestamps);
  if (!value || typeof value !== 'object') return value;
  if (Object.keys(value).length === 2 && Number.isInteger(value._seconds) && Number.isInteger(value._nanoseconds)) {
    return new Timestamp(value._seconds, value._nanoseconds);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restoreTimestamps(item)]));
}

function snapshotDocument(id, value) {
  return { id, exists: () => true, data: () => value };
}

const initial = { snapshot: null, loading: true, error: null, count: 0, loadedAt: null };

export default function useDashboardData(url, { revision = 0, interval = 0, single = false, enabled = true } = {}) {
  const { user } = useAuth();
  const [state, setState] = useState(initial);

  useEffect(() => {
    setState(initial);
    if (!user || !enabled) return;

    const controller = new AbortController();
    let timer;
    let inFlight = false;
    const stopped = () => controller.signal.aborted;
    async function load() {
      if (stopped() || inFlight || (interval && document.visibilityState === "hidden")) return;
      inFlight = true;
      try {
        const read = path => dashboardRequest(user, path, { signal: controller.signal });
        const snapshot = single
          ? snapshotDocument('', restoreTimestamps(await read(url)))
          : await readCompletePages(async cursor => {
              const path = cursor ? url + '?cursor=' + encodeURIComponent(cursor) : url;
              const { docs, nextCursor } = await read(path);
              return { docs: docs.map(row => snapshotDocument(row.id, restoreTimestamps(row.data))), nextCursor };
            }, count => {
              if (!stopped()) setState(state => ({ ...state, count }));
            }, stopped);
        if (!stopped()) {
          setState({ snapshot, loading: false, error: null, count: snapshot.docs?.length ?? 1, loadedAt: new Date() });
        }
      } catch (error) {
        if (!stopped()) setState({ ...initial, loading: false, error });
      } finally {
        inFlight = false;
        if (!stopped() && interval && document.visibilityState !== "hidden") timer = setTimeout(load, interval);
      }
    }
    const handleVisibility = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") void load();
    };
    if (interval) document.addEventListener("visibilitychange", handleVisibility);
    void load();
    return () => {
      if (interval) document.removeEventListener("visibilitychange", handleVisibility);
      controller.abort();
      clearTimeout(timer);
    };
  }, [user, url, revision, interval, single, enabled]);

  return [state.snapshot, state.loading, state.error, { count: state.count, loadedAt: state.loadedAt }];
}
