// Comprehensive Stock Integrity Verification Suite for Phase 2A
// Tests T1 through T13 simulating the Firestore transactions and exact logic implemented

class MockFirestore {
  constructor() {
    this.products = {};
    this.orders = {};
    this._lock = Promise.resolve();
  }

  setProduct(id, data) {
    this.products[id] = JSON.parse(JSON.stringify(data));
  }

  setOrder(id, data) {
    this.orders[id] = JSON.parse(JSON.stringify(data));
  }

  async runTransaction(callback) {
    // Firestore serializes conflicting document transactions via retry & locking
    return new Promise((resolve, reject) => {
      this._lock = this._lock.then(async () => {
        try {
          const transaction = {
            get: async (ref) => {
              const doc = ref.type === 'products' ? this.products[ref.id] : this.orders[ref.id];
              return {
                exists: !!doc,
                data: () => doc ? JSON.parse(JSON.stringify(doc)) : undefined
              };
            },
            update: (ref, updates) => {
              const target = ref.type === 'products' ? this.products : this.orders;
              if (target[ref.id]) {
                target[ref.id] = { ...target[ref.id], ...JSON.parse(JSON.stringify(updates)) };
              }
            },
            set: (ref, data) => {
              const target = ref.type === 'products' ? this.products : this.orders;
              target[ref.id] = JSON.parse(JSON.stringify(data));
            }
          };
          const result = await callback(transaction);
          resolve(result);
        } catch (err) {
          reject(err);
        }
      });
    });
  }
}

// Emulate POST /api/orders (Storefront checkout)
async function checkoutOrder(db, orderData) {
  let orderId = `ord_${Date.now()}_${Math.random()}`;
  await db.runTransaction(async (transaction) => {
    const items = orderData.items || [];
    const productDocs = {};

    for (const item of items) {
      if (!item.productId) continue;
      if (!productDocs[item.productId]) {
        const pSnap = await transaction.get({ type: 'products', id: item.productId });
        if (pSnap.exists) {
          productDocs[item.productId] = { ref: { type: 'products', id: item.productId }, data: pSnap.data() };
        }
      }
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.productId || !item.variantId) continue;
      const product = productDocs[item.productId];
      if (!product) throw new Error(`Product ${item.productId} not found`);

      let variantFound = false;
      const variants = product.data.variants || [];
      for (let v of variants) {
        if (v.id === item.variantId) {
          variantFound = true;
          if ((v.stock || 0) < item.qty) {
            throw new Error(`Insufficient stock for ${item.title}`);
          }
          v.stock -= item.qty;
          break;
        }
      }
      if (!variantFound) throw new Error(`Variant ${item.variantId} not found`);
    }

    for (const pId in productDocs) {
      const { ref, data } = productDocs[pId];
      const calculatedTotalStock = (data.variants || []).reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
      transaction.update(ref, {
        variants: data.variants,
        totalStock: calculatedTotalStock,
      });
    }

    transaction.set({ type: 'orders', id: orderId }, {
      id: orderId,
      ...orderData,
      status: 'pending',
      createdAt: new Date()
    });
  });
  return orderId;
}

// Emulate PATCH /api/orders (our newly implemented logic)
async function patchOrder(db, { orderId, status, paymentPaid }) {
  let targetStatus = status;
  if (paymentPaid === false && !targetStatus) {
    targetStatus = 'cancelled';
  }

  let finalStatus = targetStatus;

  await db.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get({ type: 'orders', id: orderId });
    if (!orderSnap.exists) throw new Error('Order not found');
    const orderData = orderSnap.data();

    const updates = {};

    if (targetStatus && targetStatus !== orderData.status) {
      if (orderData.status === 'delivered' && targetStatus !== 'delivered') {
        throw new Error('Cannot change status of a delivered order.');
      }

      // RESTORE STOCK: NON-CANCELLED -> CANCELLED
      if (targetStatus === 'cancelled' && orderData.status !== 'cancelled') {
        const items = orderData.items || [];
        const restoreMap = {};
        for (const item of items) {
          if (!item.productId || !item.variantId) continue;
          const qty = Number(item.qty) || 0;
          const effectiveQty = Math.max(0, qty - (Number(item.returnedQty) || 0));
          if (effectiveQty <= 0) continue;

          if (!restoreMap[item.productId]) {
            restoreMap[item.productId] = {};
          }
          restoreMap[item.productId][item.variantId] =
            (restoreMap[item.productId][item.variantId] || 0) + effectiveQty;
        }

        const productSnaps = {};
        for (const pId of Object.keys(restoreMap)) {
          const pSnap = await transaction.get({ type: 'products', id: pId });
          if (pSnap.exists) {
            productSnaps[pId] = { ref: { type: 'products', id: pId }, data: pSnap.data() };
          }
        }

        for (const [pId, variantQtyMap] of Object.entries(restoreMap)) {
          const entry = productSnaps[pId];
          if (!entry) continue;

          const existingVariants = Array.isArray(entry.data.variants) ? entry.data.variants : [];
          const updatedVariants = existingVariants.map((v) => {
            const addQty = variantQtyMap[v.id];
            if (addQty && addQty > 0) {
              return {
                ...v,
                stock: (Number(v.stock) || 0) + addQty,
              };
            }
            return v;
          });

          const totalStock = updatedVariants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
          transaction.update(entry.ref, {
            variants: updatedVariants,
            totalStock,
          });
        }
      }

      updates.status = targetStatus;
      finalStatus = targetStatus;
    }

    if (paymentPaid !== undefined) {
      updates['payment.paid'] = paymentPaid;
      if (paymentPaid === false) {
        updates.status = 'cancelled';
        finalStatus = 'cancelled';
      }
    }

    transaction.update({ type: 'orders', id: orderId }, updates);
  });

  return { success: true, finalStatus };
}

// Emulate DELETE /api/orders
async function deleteOrder(db, orderId) {
  const order = db.orders[orderId];
  if (!order) throw new Error('Order not found');

  if (order.status === 'delivered') {
    throw new Error('Cannot delete a delivered order.');
  }

  if (['pending', 'confirmed', 'shipped'].includes(order.status)) {
    throw new Error(`Cannot delete active order with status '${order.status}'. Please cancel the order first so inventory is safely restored.`);
  }

  delete db.orders[orderId];
  return { success: true };
}

// Emulate POST /api/orders/manual (our newly implemented logic)
async function createManualOrder(db, data) {
  const { items } = data;
  let orderId = `man_${Date.now()}`;

  await db.runTransaction(async (transaction) => {
    const productIdsToFetch = [...new Set(items.map(it => it.productId).filter(id => !id.startsWith('manual_')))];
    const productDocs = {};
    for (const pId of productIdsToFetch) {
      const pSnap = await transaction.get({ type: 'products', id: pId });
      if (pSnap.exists) {
        productDocs[pId] = { ref: { type: 'products', id: pId }, data: pSnap.data() };
      }
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.productId || it.productId.startsWith('manual_')) continue;
      const productEntry = productDocs[it.productId];
      if (!productEntry) continue;

      const pData = productEntry.data;
      const variants = pData.variants || [];

      let variantFound = false;
      for (const v of variants) {
        if (v.id === it.variantId || (!it.variantId && variants.length === 1)) {
          variantFound = true;
          if ((v.stock || 0) < it.qty) {
            throw new Error(`Insufficient stock for "${it.title}"`);
          }
          v.stock -= it.qty;
          items[i].variantId = v.id;
          break;
        }
      }

      if (!variantFound && variants.length > 0) {
        throw new Error(`Variant "${it.variantId || 'unspecified'}" not found for catalog product "${it.title}". A valid variant must be explicitly selected.`);
      }
    }

    for (const pId in productDocs) {
      const { ref, data } = productDocs[pId];
      const calculatedTotal = (data.variants || []).reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
      transaction.update(ref, {
        variants: data.variants || [],
        totalStock: calculatedTotal,
      });
    }

    transaction.set({ type: 'orders', id: orderId }, {
      id: orderId,
      items,
      status: 'pending',
      isManual: true,
      createdAt: new Date()
    });
  });

  return orderId;
}

// Emulate PATCH /api/products/[id] (our newly implemented metadata vs variant separation)
async function patchProduct(db, productId, updates) {
  const finalUpdates = { ...updates };
  if (updates.variants !== undefined) {
    const cleaned = updates.variants.map(v => ({
      ...v,
      stock: Math.max(0, parseInt(v.stock) || 0)
    }));
    finalUpdates.variants = cleaned;
    finalUpdates.totalStock = cleaned.reduce((sum, v) => sum + v.stock, 0);

    await db.runTransaction(async (transaction) => {
      const pSnap = await transaction.get({ type: 'products', id: productId });
      if (!pSnap.exists) throw new Error('Product not found');
      transaction.update({ type: 'products', id: productId }, finalUpdates);
    });
  } else {
    // Metadata only: variants and totalStock are untouched!
    delete finalUpdates.variants;
    delete finalUpdates.totalStock;
    const current = db.products[productId];
    if (!current) throw new Error('Product not found');
    db.products[productId] = { ...current, ...finalUpdates };
  }
  return { success: true };
}

// Run Test Suite
async function runTests() {
  const results = [];
  const db = new MockFirestore();

  console.log('--- STARTING STOCK INTEGRITY TEST SUITE ---');

  // T1: Normal Order
  try {
    db.setProduct('p1', {
      title: 'T-Shirt',
      variants: [{ id: 'black-m', color: 'Black', size: 'M', stock: 10 }],
      totalStock: 10
    });
    const ordId = await checkoutOrder(db, {
      items: [{ productId: 'p1', variantId: 'black-m', title: 'T-Shirt', qty: 3 }]
    });
    const p = db.products['p1'];
    const pass = p.variants[0].stock === 7 && p.totalStock === 7;
    results.push({ id: 'T1', name: 'Normal Order', pass, details: `Stock: 10 -> ${p.variants[0].stock}, totalStock: ${p.totalStock}` });
  } catch (e) {
    results.push({ id: 'T1', name: 'Normal Order', pass: false, error: e.message });
  }

  // T2: Cancel Order
  try {
    const ordId = Object.keys(db.orders)[0];
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    const p = db.products['p1'];
    const pass = p.variants[0].stock === 10 && p.totalStock === 10;
    results.push({ id: 'T2', name: 'Cancel Order', pass, details: `Stock: 7 -> ${p.variants[0].stock}, totalStock: ${p.totalStock}` });
  } catch (e) {
    results.push({ id: 'T2', name: 'Cancel Order', pass: false, error: e.message });
  }

  // T3: Double Cancel
  try {
    const ordId = Object.keys(db.orders)[0];
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    const p = db.products['p1'];
    const pass = p.variants[0].stock === 10 && p.totalStock === 10;
    results.push({ id: 'T3', name: 'Double Cancel Idempotency', pass, details: `Stock after re-cancel: ${p.variants[0].stock} (never 13)` });
  } catch (e) {
    results.push({ id: 'T3', name: 'Double Cancel Idempotency', pass: false, error: e.message });
  }

  // T4: Multiple Variants Same Product
  try {
    db.setProduct('p2', {
      title: 'Polo',
      variants: [
        { id: 'red-m', color: 'Red', size: 'M', stock: 10 },
        { id: 'blue-l', color: 'Blue', size: 'L', stock: 10 }
      ],
      totalStock: 20
    });
    const ordId = await checkoutOrder(db, {
      items: [
        { productId: 'p2', variantId: 'red-m', title: 'Polo Red M', qty: 2 },
        { productId: 'p2', variantId: 'blue-l', title: 'Polo Blue L', qty: 3 }
      ]
    });
    let p = db.products['p2'];
    const orderDeducted = p.variants[0].stock === 8 && p.variants[1].stock === 7 && p.totalStock === 15;
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    p = db.products['p2'];
    const pass = orderDeducted && p.variants[0].stock === 10 && p.variants[1].stock === 10 && p.totalStock === 20;
    results.push({ id: 'T4', name: 'Multiple Variants Same Product', pass, details: `Red M: 8 -> ${p.variants[0].stock}, Blue L: 7 -> ${p.variants[1].stock}, totalStock: ${p.totalStock}` });
  } catch (e) {
    results.push({ id: 'T4', name: 'Multiple Variants Same Product', pass: false, error: e.message });
  }

  // T5: Multiple Products
  try {
    db.setProduct('pA', { title: 'Prod A', variants: [{ id: 'a1', color: 'A', size: '1', stock: 10 }], totalStock: 10 });
    db.setProduct('pB', { title: 'Prod B', variants: [{ id: 'b1', color: 'B', size: '1', stock: 10 }], totalStock: 10 });
    const ordId = await checkoutOrder(db, {
      items: [
        { productId: 'pA', variantId: 'a1', title: 'Prod A', qty: 4 },
        { productId: 'pB', variantId: 'b1', title: 'Prod B', qty: 2 }
      ]
    });
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    const pass = db.products['pA'].variants[0].stock === 10 && db.products['pB'].variants[0].stock === 10;
    results.push({ id: 'T5', name: 'Multiple Products', pass, details: `pA restored to 10, pB restored to 10` });
  } catch (e) {
    results.push({ id: 'T5', name: 'Multiple Products', pass: false, error: e.message });
  }

  // T6: Payment Rejection
  try {
    db.setProduct('p3', { title: 'Cap', variants: [{ id: 'c1', color: 'Black', size: 'One', stock: 5 }], totalStock: 5 });
    const ordId = await checkoutOrder(db, {
      items: [{ productId: 'p3', variantId: 'c1', title: 'Cap', qty: 2 }]
    });
    // Reject payment without explicitly specifying status: cancelled
    await patchOrder(db, { orderId: ordId, paymentPaid: false });
    const p = db.products['p3'];
    const ord = db.orders[ordId];
    const pass = ord.status === 'cancelled' && p.variants[0].stock === 5 && p.totalStock === 5;
    results.push({ id: 'T6', name: 'Payment Rejection Auto-Cancellation', pass, details: `Status: ${ord.status}, Stock: ${p.variants[0].stock}, totalStock: ${p.totalStock}` });
  } catch (e) {
    results.push({ id: 'T6', name: 'Payment Rejection Auto-Cancellation', pass: false, error: e.message });
  }

  // T7: Delete Pending
  try {
    db.setProduct('p4', { title: 'Socks', variants: [{ id: 's1', color: 'White', size: 'M', stock: 8 }], totalStock: 8 });
    const ordId = await checkoutOrder(db, {
      items: [{ productId: 'p4', variantId: 's1', title: 'Socks', qty: 2 }]
    });
    let rejected = false;
    try {
      await deleteOrder(db, ordId);
    } catch (err) {
      rejected = true;
    }
    const p = db.products['p4'];
    const pass = rejected && p.variants[0].stock === 6;
    results.push({ id: 'T7', name: 'Delete Pending Blocked', pass, details: `Blocked: ${rejected}, Stock safe at ${p.variants[0].stock}` });
  } catch (e) {
    results.push({ id: 'T7', name: 'Delete Pending Blocked', pass: false, error: e.message });
  }

  // T8: Delete Confirmed
  try {
    const ordId = Object.keys(db.orders).find(id => db.orders[id].items?.[0]?.productId === 'p4');
    db.orders[ordId].status = 'confirmed';
    let rejected = false;
    try {
      await deleteOrder(db, ordId);
    } catch (err) {
      rejected = true;
    }
    const pass = rejected;
    results.push({ id: 'T8', name: 'Delete Confirmed Blocked', pass, details: `Blocked: ${rejected}` });
  } catch (e) {
    results.push({ id: 'T8', name: 'Delete Confirmed Blocked', pass: false, error: e.message });
  }

  // T9: Delete Cancelled
  try {
    const ordId = Object.keys(db.orders).find(id => db.orders[id].items?.[0]?.productId === 'p4');
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    const stockAfterCancel = db.products['p4'].variants[0].stock; // 8
    await deleteOrder(db, ordId);
    const pass = !db.orders[ordId] && db.products['p4'].variants[0].stock === stockAfterCancel;
    results.push({ id: 'T9', name: 'Delete Cancelled Allowed', pass, details: `Order deleted, Stock unchanged at ${stockAfterCancel}` });
  } catch (e) {
    results.push({ id: 'T9', name: 'Delete Cancelled Allowed', pass: false, error: e.message });
  }

  // T10: Concurrent Product Edit
  try {
    db.setProduct('p5', { title: 'Hoodie', description: 'Old desc', variants: [{ id: 'h1', color: 'Grey', size: 'L', stock: 10 }], totalStock: 10 });
    // Customer purchases 3 units: stock becomes 7
    await checkoutOrder(db, { items: [{ productId: 'p5', variantId: 'h1', title: 'Hoodie', qty: 3 }] });
    // Admin saves ONLY metadata (variants undefined in payload)
    await patchProduct(db, 'p5', { description: 'New updated desc' });
    const p = db.products['p5'];
    const pass = p.description === 'New updated desc' && p.variants[0].stock === 7 && p.totalStock === 7;
    results.push({ id: 'T10', name: 'Concurrent Product Metadata Edit', pass, details: `Description: '${p.description}', Stock preserved at: ${p.variants[0].stock}` });
  } catch (e) {
    results.push({ id: 'T10', name: 'Concurrent Product Metadata Edit', pass: false, error: e.message });
  }

  // T11: Manual Order Valid Variant
  try {
    db.setProduct('p6', {
      title: 'Sneakers',
      variants: [
        { id: 'red-42', color: 'Red', size: '42', stock: 5 },
        { id: 'blue-42', color: 'Blue', size: '42', stock: 5 }
      ],
      totalStock: 10
    });
    const ordId = await createManualOrder(db, {
      items: [{ productId: 'p6', variantId: 'blue-42', title: 'Sneakers Blue', qty: 2 }]
    });
    let p = db.products['p6'];
    const deducted = p.variants[0].stock === 5 && p.variants[1].stock === 3 && p.totalStock === 8;
    await patchOrder(db, { orderId: ordId, status: 'cancelled' });
    p = db.products['p6'];
    const pass = deducted && p.variants[0].stock === 5 && p.variants[1].stock === 5 && p.totalStock === 10;
    results.push({ id: 'T11', name: 'Manual Order Valid Variant & Cancel', pass, details: `Blue: 5 -> 3 -> ${p.variants[1].stock}, Red: ${p.variants[0].stock}, totalStock: ${p.totalStock}` });
  } catch (e) {
    results.push({ id: 'T11', name: 'Manual Order Valid Variant & Cancel', pass: false, error: e.message });
  }

  // T12: Manual Order Invalid Variant
  try {
    let rejected = false;
    try {
      await createManualOrder(db, {
        items: [{ productId: 'p6', variantId: 'green-99', title: 'Sneakers Invalid', qty: 1 }]
      });
    } catch (err) {
      rejected = true;
    }
    const p = db.products['p6'];
    const pass = rejected && p.variants[0].stock === 5 && p.variants[1].stock === 5 && p.totalStock === 10;
    results.push({ id: 'T12', name: 'Manual Order Invalid Variant Rejected', pass, details: `Rejected: ${rejected}, Stock unaffected at Red: ${p.variants[0].stock}, Blue: ${p.variants[1].stock}` });
  } catch (e) {
    results.push({ id: 'T12', name: 'Manual Order Invalid Variant Rejected', pass: false, error: e.message });
  }

  // T13: Concurrent Checkout (Atomic stock deduction protection)
  try {
    db.setProduct('p7', { title: 'Limited Watch', variants: [{ id: 'w1', color: 'Gold', size: 'Std', stock: 1 }], totalStock: 1 });
    let successes = 0;
    let failures = 0;
    const req1 = checkoutOrder(db, { items: [{ productId: 'p7', variantId: 'w1', title: 'Watch', qty: 1 }] });
    const req2 = checkoutOrder(db, { items: [{ productId: 'p7', variantId: 'w1', title: 'Watch', qty: 1 }] });
    const settled = await Promise.allSettled([req1, req2]);
    settled.forEach(s => {
      if (s.status === 'fulfilled') successes++;
      else failures++;
    });
    const p = db.products['p7'];
    const pass = successes === 1 && failures === 1 && p.variants[0].stock === 0 && p.totalStock === 0;
    results.push({ id: 'T13', name: 'Concurrent Checkout Protection', pass, details: `Successes: ${successes}, Failures: ${failures}, Final Stock: ${p.variants[0].stock}` });
  } catch (e) {
    results.push({ id: 'T13', name: 'Concurrent Checkout Protection', pass: false, error: e.message });
  }

  console.log('\n--- RESULTS SUMMARY ---');
  results.forEach(r => {
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.id}: ${r.name} - ${r.details || r.error}`);
  });

  return results;
}

runTests();
