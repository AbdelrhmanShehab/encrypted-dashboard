import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { firebaseCredentialOptions } from '../src/utils/firebaseCredentials.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serverCredentials = {
  FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@example.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
};

test('uses the dashboard Firebase project when the optional server ID is absent', () => {
  assert.equal(firebaseCredentialOptions(serverCredentials, 'dashboard-project').projectId, 'dashboard-project');
  assert.equal(firebaseCredentialOptions({ ...serverCredentials, FIREBASE_PROJECT_ID: 'dashboard-project' }, 'dashboard-project').projectId, 'dashboard-project');
});

test('rejects project mismatches, missing project IDs and missing private credentials', () => {
  assert.throws(() => firebaseCredentialOptions({ ...serverCredentials, FIREBASE_PROJECT_ID: 'other-project' }, 'dashboard-project'), { configurationIssue: 'project_mismatch' });
  assert.throws(() => firebaseCredentialOptions(serverCredentials), { configurationIssue: 'missing_project_id' });
  assert.throws(() => firebaseCredentialOptions({ FIREBASE_CLIENT_EMAIL: serverCredentials.FIREBASE_CLIENT_EMAIL }, 'dashboard-project'), { configurationIssue: 'missing_private_key' });
});
