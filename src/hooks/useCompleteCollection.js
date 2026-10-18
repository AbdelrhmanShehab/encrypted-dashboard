"use client";
import { useEffect, useState } from 'react';
import { collection, documentId, getDocsFromServer, limit, orderBy, query, startAfter } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { readCompletePages } from '../utils/completePagination';

export default function useCompleteCollection(name, revision = 0) {
  const [state, setState] = useState({ snapshot: null, loading: true, error: null, count: 0, loadedAt: null });
  useEffect(() => {
    let cancelled = false;
    setState({ snapshot: null, loading: true, error: null, count: 0, loadedAt: null });
    const run = async () => {
      try {
        const result = await readCompletePages(async cursor => {
          const constraints = [orderBy(documentId()), limit(500)];
          if (cursor) constraints.push(startAfter(cursor));
          const page = await getDocsFromServer(query(collection(db, name), ...constraints));
          return { docs: page.docs, nextCursor: page.size === 500 ? page.docs.at(-1).id : null };
        }, count => { if (!cancelled) setState(state => ({ ...state, count })); }, () => cancelled);
        if (!cancelled && result) setState({ snapshot: result, loading: false, error: null, count: result.docs.length, loadedAt: new Date() });
      } catch (error) { if (!cancelled) setState({ snapshot: null, loading: false, error, count: 0, loadedAt: null }); }
    };
    run();
    return () => { cancelled = true; };
  }, [name, revision]);
  return [state.snapshot, state.loading, state.error, { count: state.count, loadedAt: state.loadedAt }];
}
