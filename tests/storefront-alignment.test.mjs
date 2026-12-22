import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { generateSlug } from '../src/utils/categorySlug.js';
import { highestDiscount, normalizeOffers, offersError } from '../src/utils/storeOffers.js';
import { categoryForProduct } from '../src/utils/storeOperations.js';

class NextResponse extends Response {
  static json(body, options) { return new NextResponse(JSON.stringify(body), options); }
}
function database(seed) {
  const values = new Map(Object.entries(seed));
  let next = 0;
  const read = ref => ({ exists: values.has(ref.path), data: () => values.get(ref.path) });
  const collection = name => ({
    doc: (id = 'new-' + ++next) => {
      const ref = { id, path: name + '/' + id };
      return Object.assign(ref, { get: async () => read(ref), update: async data => values.set(ref.path, { ...values.get(ref.path), ...data }) });
    },
    add: async data => { const id = 'new-' + ++next; values.set(name + '/' + id, data); return { id }; },
    select: () => collection(name),
    where: (field, _operator, value) => ({ get: async () => {
      const docs = [...values].filter(([path, data]) => path.startsWith(name + '/') && data[field] === value).map(([path]) => ({ id: path.split('/')[1] }));
      return { empty: !docs.length, docs };
    } }),
    get: async () => ({ docs: [...values].filter(([path]) => path.startsWith(name + '/')).map(([path, data]) => ({ id: path.split('/')[1], data: () => data })) }),
  });
  return { values, db: { collection, runTransaction: run => run({
    get: async ref => read(ref),
    update: (ref, data) => values.set(ref.path, { ...values.get(ref.path), ...data }),
    set: (ref, data) => values.set(ref.path, data),
    delete: ref => values.delete(ref.path),
  }) } };
}
async function load(file, db) {
  const module = new SourceTextModule(await readFile(new URL('../src/app/api/' + file + '/route.js', import.meta.url), 'utf8'));
  await module.link(name => {
    const exports = name === 'next/server' ? { NextResponse }
      : name.endsWith('firebaseAdmin') ? { getAdminDb: () => db }
      : name.endsWith('authMiddleware') ? { verifyAuth: async () => ({ uid: 'admin' }) }
      : { generateSlug };
    return new SyntheticModule(Object.keys(exports), function () { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); });
  });
  await module.evaluate();
  return module.namespace;
}
const request = (method, body) => new Request('http://localhost/api', { method, body: JSON.stringify(body) });

test('Arabic category names get their own slugs', async () => {
  assert.equal(generateSlug(' T-Shirts & More '), 't-shirts-more');
  const { db, values } = database({});
  const { POST } = await load('categories', db);
  assert.equal((await POST(request('POST', { name: 'هوديز' }))).status, 201);
  assert.equal((await POST(request('POST', { name: 'تيشيرتات صيفي' }))).status, 201);
  assert.equal((await POST(request('POST', { name: 'هوديز' }))).status, 400);
  assert.deepEqual([...values].filter(([path]) => path.startsWith('categories/')).map(([, data]) => data.slug), ['هوديز', 'تيشيرتات-صيفي']);
});

test('renaming a category keeps its products linked', async () => {
  const { db, values } = database({ 'categories/a': { name: 'Hoodies', slug: 'hoodies' }, 'categories/b': { name: 'قديم', slug: '' } });
  const { PATCH } = await load('categories/[id]', db);
  for (const [id, name] of [['a', 'Jackets'], ['b', 'جديد']]) {
    assert.equal((await PATCH(request('PATCH', { name }), { params: Promise.resolve({ id }) })).status, 200);
  }
  const categories = ['a', 'b'].map(id => ({ id, ...values.get('categories/' + id) }));
  assert.equal(categoryForProduct({ category: 'hoodies' }, categories).name, 'Jackets');
  assert.equal(categoryForProduct({ category: 'قديم' }, categories).name, 'جديد');
  const { POST } = await load('categories', db);
  assert.equal((await POST(request('POST', { name: 'Hoodies' }))).status, 201);
  assert.ok([...values.values()].some(data => data.name === 'Hoodies' && data.slug === 'hoodies-2'));
});

test('deleting a review takes its rating out of the product average', async () => {
  const { db, values } = database({ 'reviews/r': { productId: 'p', rating: 1 }, 'products/p': { title: 'Hoodie', reviewCount: 3, averageRating: 11 / 3 } });
  const { DELETE } = await load('reviews', db);
  assert.equal((await DELETE(request('DELETE', { id: 'r' }))).status, 200);
  assert.equal(values.has('reviews/r'), false);
  const product = values.get('products/p');
  assert.equal(product.title, 'Hoodie');
  assert.equal(product.reviewCount, 2);
  assert.ok(Math.abs(product.averageRating - 5) < 1e-9);
  assert.equal((await DELETE(request('DELETE', { id: 'r' }))).status, 404);
});

test('store offers reject bad input, default safely and report only real, buyable discounts', () => {
  const offers = { freeShipping: { enabled: true, min: 1500 }, reviewReward: { enabled: true, percent: 10, instagramUrl: 'https://www.instagram.com/encrypted' }, saleBanner: { enabled: true, percent: 45 } };
  assert.equal(offersError(offers), '');
  assert.deepEqual(normalizeOffers(offers), offers);
  assert.ok(offersError({ ...offers, freeShipping: { enabled: true, min: 0 } }));
  assert.ok(offersError({ ...offers, reviewReward: { ...offers.reviewReward, instagramUrl: 'javascript:alert(1)' } }));
  assert.ok(offersError({ ...offers, saleBanner: { enabled: true, percent: 101 } }));
  assert.ok(offersError(null));
  assert.equal(normalizeOffers(undefined).freeShipping.enabled, false);
  const stock = [{ stock: 1 }];
  assert.equal(highestDiscount([
    { price: 700, originalPrice: 1000, variants: stock },
    { price: 100, originalPrice: 1000, variants: [{ stock: 0 }] },
    { price: 100, originalPrice: 1000, variants: stock, status: 'inactive' },
    { price: 500, originalPrice: null, variants: stock },
  ]), 30);
});
