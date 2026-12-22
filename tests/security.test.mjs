import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AwsClient } from 'aws4fetch';

class NextResponse extends Response {
  static json(body, options) { return new NextResponse(JSON.stringify(body), options); }
}
async function harness({ role = 'admin', status = 'active', missing = false, revoked = false, verificationError, receipts = {}, order = { items: [{ title: 'Shirt', qty: 2, returnedQty: 1, price: 100 }] } } = {}) {
  const calls = { writes: 0, emails: 0, pages: [], deleted: [], authCreates: 0 };
  const states = new Map();
  const auth = {
    async verifyIdToken(token, checkRevoked) { assert.equal(checkRevoked, true); if (verificationError) throw verificationError; if (revoked) throw { code: 'auth/id-token-revoked' }; return { uid: 'actor', email: 'admin@example.com', role: 'admin' }; },
    async listUsers(size, token) { calls.pages.push(token); return token ? { users: [{ uid: 'valid-second-page' }] } : { users: [{ uid: 'actor' }], pageToken: 'second' }; },
    async getUser(uid) { if (uid === 'orphan') throw { code: 'auth/user-not-found' }; return { uid }; },
    async createUser() { calls.authCreates++; return { uid: 'new-user', email: 'new@example.com' }; },
    async deleteUser(uid) { calls.deleted.push(uid); },
    async updateUser() {}, async revokeRefreshTokens() {},
  };
  const profile = { exists: !missing, data: () => ({ role, status }) };
  const doc = (collection, id = 'generated-offer') => ({
    id,
    async get() {
      if (collection === 'users') return id === 'actor' ? profile : { exists: true, data: () => ({}), updateTime: 'version' };
      if (collection === 'paymentReceipts') return { data: () => receipts[id] };
      if (collection === 'orders') return { id, exists: true, data: () => order };
      if (collection === 'products') return { exists: true, data: () => ({ price: 100, title: '<b>Product</b>' }) };
      if (collection === 'leads') return { exists: true, data: () => ({ email: 'buyer@example.com', productId: 'product' }) };
      return { exists: states.has(id), data: () => states.get(id) };
    },
    async create() { calls.writes++; }, async update() { calls.writes++; }, async delete() { calls.writes++; },
  });
  const users = ['actor', 'valid-second-page', 'orphan'].map(id => ({ id, data: () => ({ role: 'editor' }) }));
  const db = {
    collection(name) {
      return {
        doc: id => doc(name, id),
        async add() { calls.writes++; },
        async get() { return { docs: users }; },
        orderBy() { return { limit() { return { async get() { return { docs: users, size: users.length }; } }; } }; },
      };
    },
    async getAll(...refs) { return Promise.all(refs.map(ref => ref.get())); },
    batch() { return { delete(ref, precondition) { assert.equal(precondition.lastUpdateTime, 'version'); calls.deleted.push(ref.id); }, async commit() { calls.writes++; } }; },
    async runTransaction(callback) {
      return callback({ get: ref => ref.get(), update(ref, value) { calls.writes++; calls.lastUpdate = value; }, set(ref, value) { states.set(ref.id, value); calls.writes++; } });
    },
  };
  const modules = new Map();
  async function synthetic(key, exports) {
    if (!modules.has(key)) { const module = new SyntheticModule(Object.keys(exports), function() { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); }); modules.set(key, module); }
    return modules.get(key);
  }
  const linker = async (specifier, parent) => {
      if (specifier === 'next/server') return synthetic('next', { NextResponse });
      if (specifier === 'firebase-admin/firestore') return synthetic('admin-firestore', { FieldPath: { documentId: () => '__name__' } });
      if (specifier === 'aws4fetch') return synthetic('aws4fetch', { AwsClient });
      if (specifier === 'node:crypto') return synthetic('crypto', { createHash, randomUUID });
      if (specifier.endsWith('ceoTrackerExport')) return synthetic('tracker-export', { buildCeoTrackerWorkbook: async () => { throw new Error('Unauthorized export reached workbook generation'); } });
      if (specifier.endsWith('firebaseAdmin')) return synthetic('admin', { getAdminAuth: () => auth, getAdminDb: () => db });
      if (specifier.endsWith('emailService')) return synthetic('email', { sendSpecialOfferEmail: async payload => { calls.emails++; calls.emailPayload = payload; }, sendOrderConfirmationEmail() {}, sendOrderStatusUpdateEmail() {}, sendPaymentConfirmationEmail() {} });
      return load(path.resolve(path.dirname(parent.identifier), specifier + (path.extname(specifier) ? '' : '.js')));
  };
  async function load(file) {
    if (modules.has(file)) return modules.get(file);
    const pending = readFile(file, 'utf8').then(source => new SourceTextModule(source, { identifier: file }));
    modules.set(file, pending);
    return pending;
  }
  return {
    calls,
    async route(relative) { const module = await load(path.resolve('src/app/api', relative, 'route.js')); if (module.status === "unlinked") await module.link(linker); await module.evaluate(); return module.namespace; },
    async guard() { const module = await load(path.resolve('src/utils/authMiddleware.js')); if (module.status === "unlinked") await module.link(linker); await module.evaluate(); return module.namespace.verifyAuth; },
  };
}
const request = (method = 'POST', body = {}, authenticated = true) => new Request('http://localhost/api/test?id=target', { method, headers: { ...(authenticated ? { Authorization: 'Bearer token' } : {}), 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) });
const policies = [
  ['orders/[id]/receipt', 'GET', false],
  ['store-offers', 'GET', true], ['store-offers', 'PUT', true],
  ['visitor-analytics', 'GET', true], ['reviews', 'DELETE', true],
  ['catalog-images', 'POST', false],
  ['shipping', 'GET', false], ['shipping', 'PUT', true], ['shipping', 'DELETE', true],
  ['website-status', 'GET', true], ['website-status', 'PATCH', true],
  ['catalogue-offers', 'GET', false], ['catalogue-offers', 'POST', true], ['catalogue-offers', 'DELETE', true],
  ['users', 'GET', true], ['users', 'POST', true], ['users', 'PATCH', true], ['users', 'DELETE', true],
  ['users/cleanup', 'POST', true], ['refunds', 'PATCH', true], ['maintenance/archives', 'GET', true], ['maintenance/archive', 'POST', true], ['finance/expenses', 'POST', true], ['finance/expenses', 'DELETE', true],
  ['finance/cash-entries', 'GET', true], ['finance/cash-entries', 'POST', true], ['finance/cash-entries', 'DELETE', true],
  ['finance/balances', 'GET', true], ['finance/balances', 'POST', true],
  ['business-overview/ceo-tracker', 'GET', true], ['business-overview/ceo-tracker', 'PUT', true],
  ['products', 'POST', false], ['products/[id]', 'PATCH', false], ['products/[id]', 'DELETE', false],
  ['categories', 'GET', false], ['categories', 'POST', false], ['categories/[id]', 'PATCH', false], ['categories/[id]', 'DELETE', false],
  ['orders', 'PATCH', false], ['orders', 'DELETE', false], ['orders/manual', 'POST', false], ['leads/send-offer', 'POST', false],
];
test('CEO tracker persists inputs and rejects stale saves and invalid settings', async () => {
  const h=await harness(),route=await h.route('business-overview/ceo-tracker');
  const initial=await (await route.GET(request('GET'))).json();
  assert.equal(initial.revision,0);assert.deepEqual(initial.tracker.content,[]);
  const body={revision:0,tracker:{settings:{commission:0},actions:[{task:'Review stock',priority:'P1',area:'Stock',status:'To do'}]}};
  const saved=await route.PUT(request('PUT',body));assert.equal(saved.status,200);
  const read=await (await route.GET(request('GET'))).json();assert.equal(read.revision,1);assert.equal(read.tracker.actions[0].task,'Review stock');assert.equal(read.tracker.settings.commission,0);
  assert.equal((await route.PUT(request('PUT',body))).status,409);
  assert.equal((await route.PUT(request('PUT',{revision:1,tracker:{settings:{weeks:0}}}))).status,400);
  assert.equal(h.calls.writes,1);
});
for (const [route, method, adminOnly] of policies) {
  test(`${method} ${route}: rejects anonymous and customers before side effects`, async () => {
    for (const [role, authenticated, expected] of [['admin', false, 401], ['editor', true, 403], ...(adminOnly ? [['worker', true, 403]] : [])]) {
      const h = await harness({ role });
      const handler = (await h.route(route))[method];
      const response = await handler(request(method, {}, authenticated), { params: Promise.resolve({ id: 'target' }) });
      assert.equal(response.status, expected);
      assert.equal(h.calls.writes, 0); assert.equal(h.calls.emails, 0); assert.equal(h.calls.authCreates, 0);
    }
  });
}
test('guard rejects missing profiles, inactive users and revoked tokens, ignores stale admin claims', async () => {
  for (const options of [{ missing: true }, { status: 'inactive' }, { revoked: true }, { role: 'editor' }]) {
    const h = await harness(options);
    const result = await (await h.guard())(request());
    assert.ok([401, 403].includes(result.status));
  }
  for (const role of ['admin', 'worker']) {
    const h = await harness({ role });
    assert.equal((await (await h.guard())(request())).role, role);
  }
});
test('inspection is retired without database access', async () => {
  const h = await harness();
  assert.equal((await (await h.route('inspect')).GET()).status, 404);
  assert.equal(h.calls.writes, 0);
});
test('cleanup preview fully paginates Auth and never deletes valid later-page users', async () => {
  const h = await harness();
  const response = await (await h.route('users/cleanup')).POST(request());
  const body = await response.json();
  assert.deepEqual(body.uids, ['orphan']); assert.equal(body.preview, true);
  assert.deepEqual(h.calls.pages, [undefined, 'second']); assert.equal(h.calls.writes, 0);
});
test('cleanup deletes only explicitly reviewed orphan IDs with preconditions', async () => {
  const h = await harness();
  const response = await (await h.route('users/cleanup')).POST(request('POST', { preview: false, uids: ['orphan', 'valid-second-page'] }));
  assert.equal(response.status, 200); assert.deepEqual(h.calls.deleted, ['orphan']);
  const tooMany = await (await h.route('users/cleanup')).POST(request('POST', { preview: false, uids: Array(201).fill('orphan') }));
  assert.equal(tooMany.status, 400);
});
test('user creation is admin server operation and validates roles', async () => {
  const h = await harness(); const route = await h.route('users');
  const invalid = await route.POST(request('POST', { name: 'New User', email: 'new@example.com', password: 'password123', role: 'superadmin' }));
  assert.equal(invalid.status, 400); assert.equal(h.calls.authCreates, 0);
  const valid = await route.POST(request('POST', { name: 'New User', email: 'new@example.com', password: 'password123', role: 'worker' }));
  assert.equal(valid.status, 201); assert.equal(h.calls.authCreates, 1);
  assert.equal((await route.PATCH(request('PATCH', { uid: 'actor', name: 'Admin', role: 'worker', status: 'active' }))).status, 400);
});
test('offer validation and shared recipient limiter prevent repeated email', async () => {
  const h = await harness({ role: 'worker' }); const route = await h.route('leads/send-offer');
  assert.equal((await route.POST(request('POST', { email: 'buyer@example.com', productId: 'product', discount: 101 }))).status, 400);
  const body = { email: 'buyer@example.com', productId: 'product', discount: 10, newPrice: 0, productName: 'untrusted' };
  assert.equal((await route.POST(request('POST', body))).status, 200);
  assert.equal((await route.POST(request('POST', body))).status, 429);
  assert.equal(h.calls.emails, 1);
  assert.equal(h.calls.emailPayload.originalPrice, 100);
  assert.equal(h.calls.emailPayload.newPrice, 90);
  assert.equal(h.calls.emailPayload.productName, '&lt;b&gt;Product&lt;/b&gt;');
});

test('admin refund payments are recorded atomically without sending email or money', async () => {
  const h = await harness();
  const route = await h.route('refunds');
  const response = await route.PATCH(request('PATCH', { orderId: 'order', status: 'paid', amount: 90, method: 'cash', note: 'Paid in store' }));
  assert.equal(response.status, 200);
  assert.equal(h.calls.lastUpdate.refund.amount, 90);
  assert.equal(h.calls.lastUpdate.refund.updatedBy, 'actor');
  assert.equal(h.calls.emails, 0);
});
test('recording a lower refund total requires an explanation', async () => {
  const h = await harness({ order: { items: [{ title: 'Shirt', qty: 2, returnedQty: 1, price: 100 }], refund: { amount: 100 } } });
  const response = await (await h.route('refunds')).PATCH(request('PATCH', { orderId: 'order', status: 'partial', amount: 50, method: 'cash', note: '' }));
  assert.equal(response.status, 400);
  assert.equal(h.calls.writes, 0);
});

 test('cash APIs reject malformed entries and unknown accounts without writes', async () => {
  for (const [route, body] of [
    ['finance/cash-entries', { kind: 'income', source: 'cash', amount: -10, requestId: 'request-123456789' }],
    ['finance/cash-entries', { kind: 'outside', title: '', amount: 20, requestId: 'request-123456789' }],
    ['finance/balances', { account: 'instaPay', amount: 10, expectedAmount: 0 }],
  ]) {
    const h = await harness();
    const response = await (await h.route(route)).POST(request('POST', body));
    assert.equal(response.status, 400); assert.equal(h.calls.writes, 0);
  }
});

test('dashboard views reject unknown paths and enforce the active staff and admin roles', async () => {
  for (const [options, view, authenticated, expected] of [
    [{}, 'users', true, 404], [{}, 'constructor', true, 404],
    [{}, 'activity', false, 401], [{ role: 'worker' }, 'activity', true, 403],
    [{ role: 'worker' }, 'analytics-users', true, 403], [{ role: 'worker' }, 'leads', true, 403],
    [{ role: 'worker' }, 'reviews', true, 403], [{ role: 'worker' }, 'newsletter', true, 403],
    [{ role: 'worker' }, 'product-stats', true, 403], [{ role: 'worker' }, 'expenses', true, 403],
    [{ role: 'editor' }, 'recent-carts', true, 403], [{ status: 'pending' }, 'tracking', true, 403],
  ]) {
    const h = await harness(options);
    const route = await h.route('dashboard-data/[view]');
    const response = await route.GET(request('GET', {}, authenticated), { params: Promise.resolve({ view }) });
    assert.equal(response.status, expected, view);
    assert.equal(h.calls.writes, 0);
  }
});

test('category creation distinguishes rejected sessions from Firebase service failures', async () => {
  for (const [code, status, responseCode] of [
    ['auth/id-token-expired', 401, 'auth/id-token-expired'],
    ['auth/id-token-revoked', 401, 'auth/id-token-revoked'],
    ['auth/insufficient-permission', 503, 'auth/service-unavailable'],
    ['STORE_FIREBASE_CONFIGURATION', 503, 'auth/service-unavailable'],
  ]) {
    const h = await harness({ verificationError: { code } });
    const categories = await h.route('categories');
    const response = await categories.POST(request('POST', { name: 'Shoes' }));
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, responseCode);
    assert.equal(h.calls.writes, 0);
  }
});

test('category requests refresh an expired token once without retrying service failures', async t => {
  const { dashboardRequest } = await import('../src/utils/dashboardRequest.js');
  const refreshes = [];
  const user = { async getIdToken(refresh) { refreshes.push(refresh); return refresh ? 'fresh' : 'old'; } };
  const options = { method: 'POST', body: JSON.stringify({ name: 'Shoes' }) };
  const calls = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    calls.push([request.headers.get('Authorization'), request.body]);
    return request.headers.get('Authorization') === 'Bearer old'
      ? Response.json({ code: 'auth/id-token-expired' }, { status: 401 })
      : Response.json({ id: 'shoes' }, { status: 201 });
  });
  assert.deepEqual(await dashboardRequest(user, '/api/categories', options), { id: 'shoes' });
  assert.deepEqual(refreshes, [false, true]);
  assert.deepEqual(calls, [['Bearer old', options.body], ['Bearer fresh', options.body]]);
  fetch.mock.mockImplementation(async () => Response.json({ error: 'Service unavailable' }, { status: 503 }));
  await assert.rejects(dashboardRequest(user, '/api/categories', options), /Service unavailable/);
  assert.deepEqual(refreshes, [false, true, false]);
});

test('Cloudflare image uploads validate data and send staff uploads to the fixed R2 bucket', async t => {
  const settings = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET_NAME: 'catalog-media', R2_ACCESS_KEY_ID: 'test-access-key', R2_SECRET_ACCESS_KEY: 'test-private-key', R2_PUBLIC_URL: 'https://media.example.com' };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => new Response(null, {
    status: options.headers.get('Content-Length') === String(options.body.byteLength) ? 200 : 411,
  }));
  const route = await (await harness({ role: 'worker' })).route('catalog-images');
  const upload = (kind, body = png, headers = {}) => new Request('http://localhost/api/catalog-images?kind=' + encodeURIComponent(kind), {
    method: 'POST', headers: { Authorization: 'Bearer staff', 'Content-Type': 'image/png', ...headers }, body,
  });
  assert.equal((await route.POST(upload('../private'))).status, 400);
  assert.equal((await route.POST(upload('mockup'))).status, 400);
  assert.equal((await route.POST(upload('product', '<svg/>'))).status, 415);
  assert.equal((await route.POST(upload('product', png, { 'Content-Type': 'image/svg+xml' }))).status, 415);
  assert.equal((await route.POST(upload('product', Buffer.alloc(4 * 1024 * 1024 + 1)))).status, 413);
  assert.equal(fetch.mock.callCount(), 0);

  for (const [kind, prefix] of [['category', 'categories'], ['product', 'products']]) {
    const response = await route.POST(upload(kind));
    assert.equal(response.status, 201);
    const { url } = await response.json();
    const image = new URL(url);
    assert.equal(image.origin, settings.R2_PUBLIC_URL);
    assert.ok(image.pathname.startsWith('/' + prefix + '/'));
    assert.match(image.pathname.split('/').at(-1), /^[a-f0-9-]{36}\.png$/);
    const [urlSent, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(urlSent, 'https://' + settings.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com/catalog-media' + image.pathname);
    assert.equal(options.method, 'PUT');
    assert.match(options.headers.get('Authorization'), /^AWS4-HMAC-SHA256 Credential=test-access-key\/[0-9]+\/auto\/s3\/aws4_request,/);
    assert.equal(options.headers.get('Content-Type'), 'image/png');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.get('Content-Length'), String(png.length));
    assert.deepEqual(options.body, png);
  }

  fetch.mock.mockImplementation(async () => Response.json({ success: false }, { status: 403 }));
  assert.equal((await route.POST(upload('category'))).status, 502);
  delete process.env.R2_SECRET_ACCESS_KEY;
  assert.equal((await route.POST(upload('product'))).status, 503);
});

test('authorized staff can read private receipt bytes for their order', async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const h = await harness({ role: 'worker', order: { payment: { receiptUploaded: true } }, receipts: {
    'order-1': { chunks: 1, length: png.length, contentType: 'image/png' },
    'order-1_0': { bytes: png },
  } });
  const route = await h.route('orders/[id]/receipt');
  const response = await route.GET(request('GET'), { params: Promise.resolve({ id: 'order-1' }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
});
