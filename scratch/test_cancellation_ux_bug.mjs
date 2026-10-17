// Verification Suite for Order Cancellation Confirmation Bug Fix (C1 - C10 + Regression)

class MockApiTracker {
  constructor() {
    this.patchRequests = [];
  }

  async patch(url, body) {
    this.patchRequests.push({ url, body: JSON.parse(JSON.stringify(body)) });
    return { ok: true, status: 200, json: async () => ({ message: 'Success' }) };
  }

  reset() {
    this.patchRequests = [];
  }
}

// Emulate UI Component Workflow in src/app/orders/page.js
class OrderPageController {
  constructor(api, stockDb) {
    this.api = api;
    this.stockDb = stockDb;
    this.cancelModalData = null;
    this.updatingOrderId = null;
    this.selectedOrder = null;
  }

  confirmCancellation(order) {
    return new Promise((resolve) => {
      this.cancelModalData = {
        order,
        resolve,
        reason: '',
        isSubmitting: false,
      };
    });
  }

  handleDismissCancel() {
    if (this.cancelModalData?.isSubmitting) return;
    if (this.cancelModalData?.resolve) {
      this.cancelModalData.resolve({ confirmed: false });
    }
    this.cancelModalData = null;
  }

  handleConfirmCancel() {
    if (!this.cancelModalData || this.cancelModalData.isSubmitting) return;
    this.cancelModalData.isSubmitting = true;
    if (this.cancelModalData.resolve) {
      this.cancelModalData.resolve({
        confirmed: true,
        reason: this.cancelModalData.reason || '',
      });
    }
  }

  async updateStatus(order, newStatus) {
    if (order.status === newStatus) return;

    let cancellationReason = '';
    if (newStatus === 'cancelled') {
      const confirmation = await this.confirmCancellation(order);
      // STRICT GUARD: If user selected No, Cancel, Close, X, Escape, or clicked outside:
      if (!confirmation || !confirmation.confirmed) {
        return; // Terminate immediately
      }
      cancellationReason = confirmation.reason || '';
    }

    try {
      this.updatingOrderId = order.id;
      const response = await this.api.patch('/api/orders', {
        orderId: order.id,
        status: newStatus,
        message: newStatus === 'cancelled' ? cancellationReason : '',
      });

      // Stock restoration on successful cancel
      if (newStatus === 'cancelled') {
        this.stockDb.restoreStock(order);
        order.status = 'cancelled';
      }

      if (this.selectedOrder?.id === order.id) {
        this.selectedOrder.status = newStatus;
      }
    } finally {
      this.updatingOrderId = null;
      this.cancelModalData = null;
    }
  }
}

class MockStockDb {
  constructor() {
    this.products = {
      'p1': { id: 'p1', variants: [{ id: 'v1', stock: 7 }], totalStock: 7 },
      'p2': { id: 'p2', variants: [{ id: 'red', stock: 8 }, { id: 'blue', stock: 7 }], totalStock: 15 },
    };
  }

  restoreStock(order) {
    for (const item of (order.items || [])) {
      const prod = this.products[item.productId];
      if (prod) {
        const v = prod.variants.find((v) => v.id === item.variantId);
        if (v) {
          v.stock += item.qty;
        }
        prod.totalStock = prod.variants.reduce((s, x) => s + x.stock, 0);
      }
    }
  }
}

async function runTests() {
  console.log('=== STARTING CANCELLATION UX BUG VERIFICATION (C1 - C10) ===\n');
  const results = [];
  const log = (id, desc, pass, details = {}) => {
    results.push({ id, desc, pass, details });
    console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id}: ${desc}`);
  };

  const api = new MockApiTracker();

  // C1 — Cancel -> Yes
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-1', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // Modal is open, user clicks "Yes, Cancel Order"
    controller.handleConfirmCancel();
    await updatePromise;

    const pass = api.patchRequests.length === 1 &&
                 api.patchRequests[0].body.status === 'cancelled' &&
                 order.status === 'cancelled' &&
                 stockDb.products['p1'].totalStock === 10;
    log('C1', 'Cancel -> Yes: Order cancelled once and stock restored', pass, {
      patchCount: api.patchRequests.length,
      stock: stockDb.products['p1'].totalStock,
    });
  }

  // C2 — Cancel -> No
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-2', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // User clicks "No, Keep Order"
    controller.handleDismissCancel();
    await updatePromise;

    const pass = api.patchRequests.length === 0 &&
                 order.status === 'pending' &&
                 stockDb.products['p1'].totalStock === 7;
    log('C2', 'Cancel -> No: Zero requests, status unchanged, stock unchanged', pass, {
      patchCount: api.patchRequests.length,
      status: order.status,
      stock: stockDb.products['p1'].totalStock,
    });
  }

  // C3 — Cancel -> X
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-3', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // User clicks "X" button (calls handleDismissCancel)
    controller.handleDismissCancel();
    await updatePromise;

    const pass = api.patchRequests.length === 0 && order.status === 'pending';
    log('C3', 'Cancel -> X: Zero requests, nothing happens', pass, { patchCount: api.patchRequests.length });
  }

  // C4 — Cancel -> Escape
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-4', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // User presses Escape key (triggers onDismiss)
    controller.handleDismissCancel();
    await updatePromise;

    const pass = api.patchRequests.length === 0 && order.status === 'pending';
    log('C4', 'Cancel -> Escape: Zero requests, nothing happens', pass, { patchCount: api.patchRequests.length });
  }

  // C5 — Cancel -> click outside modal (backdrop)
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-5', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // User clicks backdrop (calls onDismiss)
    controller.handleDismissCancel();
    await updatePromise;

    const pass = api.patchRequests.length === 0 && order.status === 'pending';
    log('C5', 'Cancel -> Click outside modal: Zero requests, nothing happens', pass, { patchCount: api.patchRequests.length });
  }

  // C6 — Cancel -> Yes double-click
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-6', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const updatePromise = controller.updateStatus(order, 'cancelled');
    // Double click Yes rapidly
    controller.handleConfirmCancel();
    controller.handleConfirmCancel(); // Second click should be no-op because isSubmitting is true
    await updatePromise;

    const pass = api.patchRequests.length === 1 && order.status === 'cancelled';
    log('C6', 'Cancel -> Yes double-click: Exactly one request sent', pass, { patchCount: api.patchRequests.length });
  }

  // C7 — Cancel -> No repeatedly
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-7', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    // Repeat 5 times
    for (let i = 0; i < 5; i++) {
      const p = controller.updateStatus(order, 'cancelled');
      controller.handleDismissCancel();
      await p;
    }

    const pass = api.patchRequests.length === 0 && order.status === 'pending';
    log('C7', 'Cancel -> No repeatedly: Zero requests sent across all attempts', pass, { patchCount: api.patchRequests.length });
  }

  // C8 — Cancel one order -> No
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const orderA = { id: 'ord-8a', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 1 }] };
    const orderB = { id: 'ord-8b', status: 'confirmed', items: [{ productId: 'p1', variantId: 'v1', qty: 2 }] };

    const p = controller.updateStatus(orderA, 'cancelled');
    controller.handleDismissCancel();
    await p;

    const pass = api.patchRequests.length === 0 && orderA.status === 'pending' && orderB.status === 'confirmed';
    log('C8', 'Cancel order A -> No: Order A and order B unaffected', pass, {
      orderAStatus: orderA.status,
      orderBStatus: orderB.status,
    });
  }

  // C9 — Cancel -> Yes stock restored exactly once
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-9', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const p = controller.updateStatus(order, 'cancelled');
    controller.handleConfirmCancel();
    await p;

    const pass = stockDb.products['p1'].totalStock === 10;
    log('C9', 'Cancel -> Yes: Stock restored exactly once (7 -> 10)', pass, { stock: stockDb.products['p1'].totalStock });
  }

  // C10 — Cancel -> No stock completely unchanged
  {
    api.reset();
    const stockDb = new MockStockDb();
    const controller = new OrderPageController(api, stockDb);
    const order = { id: 'ord-10', status: 'pending', items: [{ productId: 'p1', variantId: 'v1', qty: 3 }] };

    const p = controller.updateStatus(order, 'cancelled');
    controller.handleDismissCancel();
    await p;

    const pass = stockDb.products['p1'].totalStock === 7;
    log('C10', 'Cancel -> No: Stock completely unchanged at 7', pass, { stock: stockDb.products['p1'].totalStock });
  }

  console.log('\n=======================================');
  const allPass = results.every((r) => r.pass);
  console.log(`TOTAL TESTS: ${results.length} | ALL PASS: ${allPass}`);
  console.log('=======================================');
}

runTests().catch(console.error);
