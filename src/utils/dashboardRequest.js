export async function dashboardRequest(user, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    headers: {
      ...options.headers,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: 'Bearer ' + await user.getIdToken(),
    },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed (' + response.status + ')');
  return result;
}
