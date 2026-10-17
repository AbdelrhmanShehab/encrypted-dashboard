export async function listAllAuthUsers(auth) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}
export function validateUserInput(data, creating = false) {
  if (typeof data.name !== 'string' || data.name.trim().length < 2 || data.name.length > 150) return 'Name must be 2-150 characters';
  if (!['admin', 'worker', 'editor'].includes(data.role)) return 'Invalid role';
  if (!creating && !['active', 'inactive'].includes(data.status)) return 'Invalid status';
  if (creating && (typeof data.email !== 'string' || data.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))) return 'Invalid email';
  if (creating && (typeof data.password !== 'string' || data.password.length < 8 || data.password.length > 128)) return 'Password must be 8-128 characters';
  return null;
}
