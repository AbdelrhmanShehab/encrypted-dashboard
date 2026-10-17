import { initializeApp, cert } from 'firebase-admin/app';
import { getSecurityRules } from 'firebase-admin/security-rules';
import { writeFile } from 'node:fs/promises';
if (!process.env.FIREBASE_PRIVATE_KEY || !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PROJECT_ID) {
  console.error('Missing Firebase Admin credentials; live rules audit unavailable.');
  process.exit(1);
}
const app = initializeApp({ credential: cert({
  projectId: process.env.FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
}) });
const rules = getSecurityRules(app);
for (const [name, load] of [['firestore', () => rules.getFirestoreRuleset()], ['storage', () => rules.getStorageRuleset('hedoomyy.firebasestorage.app')]]) {
  try {
    const deployed = await load();
    await writeFile(`security/deployed-${name}.rules`, deployed.source.map(file => file.content).join('\n'));
    console.log(`${name}: saved current deployed rules for audit`);
  } catch (error) {
    console.error(`${name}: ${error.code || 'error'} ${error.message}`);
    process.exitCode = 1;
  }
}
