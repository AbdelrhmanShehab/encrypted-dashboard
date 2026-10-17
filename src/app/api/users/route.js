import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { listAllAuthUsers, validateUserInput } from '../../../utils/userAdministration';

async function audit(action, actor, uid) {
  try {
    await getAdminDb().collection('activity_logs').add({ action, user: actor, details: `User ${uid}`, timestamp: new Date() });
  } catch (error) {
    console.error('User audit log failed:', error.code);
  }
}

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const [users, profiles] = await Promise.all([listAllAuthUsers(getAdminAuth()), getAdminDb().collection('users').get()]);
    const byId = new Map(profiles.docs.map(doc => [doc.id, doc.data()]));
    return NextResponse.json(users.map(user => {
      const profile = byId.get(user.uid) || {};
      return { id: user.uid, email: user.email || '', name: profile.name || user.displayName || 'N/A', role: profile.role || 'editor', status: user.disabled ? 'inactive' : profile.status || 'active', createdAt: user.metadata.creationTime, lastSignIn: user.metadata.lastSignInTime };
    }));
  } catch (error) {
    console.error('List users failed:', error.code);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const data = await request.json().catch(() => null);
  const validation = data ? validateUserInput(data, true) : 'Invalid JSON';
  if (validation) return NextResponse.json({ error: validation }, { status: 400 });
  const auth = getAdminAuth();
  let created;
  try {
    created = await auth.createUser({ email: data.email.trim(), password: data.password, displayName: data.name.trim() });
    try {
      await getAdminDb().collection('users').doc(created.uid).create({ name: data.name.trim(), email: created.email, role: data.role, status: 'active', createdAt: new Date(), createdBy: actor.uid });
    } catch (error) {
      await auth.deleteUser(created.uid);
      throw error;
    }
    await audit('Created User', actor, created.uid);
    return NextResponse.json({ id: created.uid, message: 'User created successfully' }, { status: 201 });
  } catch (error) {
    console.error('Create user failed:', error.code);
    return NextResponse.json({ error: error.code === 'auth/email-already-exists' ? 'Email already exists' : 'Failed to create user' }, { status: error.code === 'auth/email-already-exists' ? 409 : 500 });
  }
}

export async function PATCH(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const data = await request.json().catch(() => null);
  const validation = data ? validateUserInput(data) : 'Invalid JSON';
  if (validation || typeof data?.uid !== 'string' || !data.uid || data.uid.includes('/')) return NextResponse.json({ error: validation || 'Invalid user ID' }, { status: 400 });
  if (data.uid === actor.uid && (data.role !== 'admin' || data.status !== 'active')) return NextResponse.json({ error: 'Cannot demote or deactivate your own account' }, { status: 400 });
  try {
    const ref = getAdminDb().collection('users').doc(data.uid);
    if (!(await ref.get()).exists) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    // Commit access revocation first. A subsequent Auth failure stays fail-closed.
    await ref.update({ name: data.name.trim(), role: data.role, status: data.status, updatedAt: new Date(), updatedBy: actor.uid });
    await getAdminAuth().updateUser(data.uid, { displayName: data.name.trim(), disabled: data.status === 'inactive' });
    if (data.status === 'inactive') await getAdminAuth().revokeRefreshTokens(data.uid);
    await audit('Updated User', actor, data.uid);
    return NextResponse.json({ message: 'User updated successfully' });
  } catch (error) {
    console.error('Update user failed:', error.code);
    return NextResponse.json({ error: 'User update did not complete; refresh and retry' }, { status: 500 });
  }
}

export async function DELETE(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const uid = new URL(request.url).searchParams.get('id');
  if (!uid || uid.includes('/') || uid === actor.uid) return NextResponse.json({ error: 'Invalid user ID or self-deletion' }, { status: 400 });
  try {
    await getAdminAuth().deleteUser(uid);
    await getAdminDb().collection('users').doc(uid).delete();
    await audit('Deleted User', actor, uid);
    return NextResponse.json({ message: 'User deleted successfully' });
  } catch (error) {
    console.error('Delete user failed:', error.code);
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
  }
}
