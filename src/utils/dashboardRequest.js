export async function dashboardRequest(user, url, options = {}) {
  if (!user) throw new Error('Please sign in again.');

  async function send(forceRefresh) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', 'Bearer ' + await user.getIdToken(forceRefresh));
    if (typeof options.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const response = await fetch(url, { ...options, headers, cache: 'no-store' });
    const result = await response.json().catch(() => null);
    return { response, result };
  }

  let { response, result } = await send(false);
  // A verified expiry is returned before the route performs any operation.
  if (response.status === 401 && result?.code === 'auth/id-token-expired') {
    ({ response, result } = await send(true));
  }
  if (!response.ok) throw new Error(result?.error || 'Request failed (' + response.status + ')');
  if (result === null) throw new Error('The server returned an invalid response.');
  return result;
}
