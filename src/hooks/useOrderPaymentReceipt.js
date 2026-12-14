'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

export default function useOrderPaymentReceipt(order) {
  const { user } = useAuth();
  const id = order.id;
  const payment = order.payment;
  const stored = payment?.receiptUploaded === true;
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!stored || !user) return;
    const controller = new AbortController();
    let blobUrl;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const result = await fetch('/api/orders/' + encodeURIComponent(id) + '/receipt', {
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!result.ok) throw new Error('Could not load the payment receipt.');
        const blob = await result.blob();
        if (!controller.signal.aborted) {
          blobUrl = URL.createObjectURL(blob);
          setState({ id, attempt, url: blobUrl });
        }
      } catch (error) {
        if (!controller.signal.aborted) setState({ id, attempt, error: error.message || 'Could not load the payment receipt.' });
      }
    })();
    return () => {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [id, stored, user, attempt]);

  const current = state?.id === id && state?.attempt === attempt ? state : null;
  return {
    url: stored ? current?.url : payment?.paymentPhotoUrl,
    error: stored ? current?.error : null,
    loading: stored && !current,
    retry: () => setAttempt(value => value + 1),
  };
}
