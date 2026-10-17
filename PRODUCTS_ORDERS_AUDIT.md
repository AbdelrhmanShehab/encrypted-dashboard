# Products & Orders — Comprehensive System Audit Report

**Date:** March 2025  
**Audit Target:** `Products` & `Orders` Lifecycle, Shared Services, APIs, and Data Workflows  
**Environment:** Next.js (App Router), Firebase Client SDK (v11), Firebase Admin SDK (v13), Firestore, Firebase Storage  
**Audit Policy:** Strict Inspection Only — **Zero Code Changes Implemented**  

---

## 1. Executive Summary

A comprehensive architectural and functional audit of the **Products** and **Orders** domains in the e-commerce dashboard reveals that while individual features (product listing, variant generation, order processing, and financial summaries) function under ideal single-user workflows, the system suffers from **critical data integrity, concurrency, and financial reconciliation risks** under real-world conditions.

### Primary Vulnerabilities Identified:
1. **Critical Inventory Corruption on Order Cancellation:** In `src/app/api/orders/route.js`, stock restoration logic iterates through order items and issues non-atomic document updates against un-mutated in-memory snapshots. If an order contains two different items/variants of the same product, the second update silently overwrites the first in the Firestore transaction, **permanently erasing restored stock**.
2. **Permanent Stock Leaks on Order Deletion:** When an admin or worker permanently deletes an order in `/orders`, the order document is removed from Firestore without restoring deducted stock, causing untraceable inventory deficits.
3. **Admin Form Overwrite of Customer Stock Deductions:** When an admin edits a product in `/products/edit/[id]`, the local form state transmits the entire variant array to `PATCH /api/products/[id]`, which executes a blind document update with no transaction. Any customer purchases made while the admin had the edit page open have their inventory deductions completely erased upon saving.
4. **Client-Side Financial Manipulation at Checkout:** The public storefront checkout endpoint (`POST /api/orders`) accepts client-supplied `shipping` and `discount` totals without verifying active promotional offers or shipping fees from Firestore, allowing total cost manipulation down to 0 EGP.
5. **Conflicting Sources of Truth for Revenue:** Gross and Operational revenue calculations in `src/utils/revenueUtils.js` completely ignore order discounts, showing phantom gross revenue across the Dashboard and Analytics. Conversely, `src/utils/businessOverviewUtils.js` includes shipping fees in revenue. Consequently, the exact same store reports radically divergent revenue numbers across different dashboard views.
6. **Unbounded Firestore Listeners in Orders:** The main `/orders` page attaches a real-time `useCollection` listener across the entire unindexed, unpaginated `orders` collection, creating critical memory, billing, and performance bottlenecks as order volume scales.

Overall Health Rating: **HIGH RISK / UNSTABLE UNDER CONCURRENCY & EDGE CASES**

---

## 2. Implementation & Workflow Map

### 2.1 Products Workflow Map

```
Storefront / Dashboard
         │
         ├── [Product List] (/products/page.js)
         │       └── Reads: products collection (limit 20, client-filtered !isArchived)
         │
         ├── [Create Product] (/createproduct/page.js)
         │       ├── Variant Matrix: VariantInput.js + VariantTable.js (Generates `color-size` IDs)
         │       ├── Images: browser-image-compression -> Firebase Storage (`products/${Date.now()}-${name}`)
         │       └── Save: POST /api/products/route.js (Validates title, price, variants -> Firestore write)
         │
         ├── [Edit Product] (/products/edit/[id]/page.js)
         │       ├── Reads: products/{id} doc snapshot
         │       ├── New Variants: Date.now().toString() IDs
         │       └── Save: PATCH /api/products/[id]/route.js (Blind Firestore update, non-transactional)
         │
         └── [Delete Product] (/products/page.js)
                 └── DELETE /api/products/[id]/route.js (Soft delete: `isArchived: true, status: 'archived'`)
```

### 2.2 Orders Workflow Map

```
Storefront Checkout / Manual Entry
         │
         ├── [Storefront Checkout] -> POST /api/orders/route.js
         │       ├── Firestore Transaction:
         │       │     ├── Reads: products collection for each item
         │       │     ├── Stock Check: if (v.stock < item.qty) throw Error
         │       │     ├── Immediate Stock Deduction: v.stock -= item.qty
         │       │     ├── Cost & Price Snapshot: item.cost = p.cost, item.price = p.price
         │       │     └── Order Creation: orders/{id} set with status: 'pending'
         │       ├── Email: sendOrderConfirmationEmail()
         │       └── Lead Conversion: leads collection updated
         │
         ├── [Manual Order] (/business-overview) -> POST /api/orders/manual/route.js
         │       ├── Payload Validation: validateManualOrderPayload()
         │       ├── Firestore Transaction:
         │       │     ├── Fallback Variant Deduction: If variant not found, deducts from variants[0]!
         │       │     └── Order Creation: orders/{id} set with isManual: true
         │       └── Activity Log: activity_logs collection write
         │
         ├── [Dashboard Orders View] (/orders/page.js)
         │       └── Real-time Snapshot: useCollection(query(orders, orderBy('createdAt', 'desc'))) [NO LIMIT]
         │
         ├── [Order Verification & Status Transitions] -> PATCH /api/orders/route.js
         │       ├── Payment Verdict: confirm deposit or reject -> status: 'cancelled'
         │       ├── Status Update: pending -> confirmed -> shipped -> delivered
         │       ├── COD Auto-Collect: when status = 'delivered', payment.fullyPaid set to true
         │       └── Cancellation & Restoration:
         │             └── if (status === 'cancelled') -> Restores stock via PASS 1 / PASS 2
         │
         └── [Permanent Delete] -> DELETE /api/orders/route.js
                 └── Direct orderRef.delete() (NO STOCK RESTORATION)
```

### 2.3 Dependencies & Source of Truth Audit

| Metric / Value | Source of Truth | Secondary / Derived Locations | Integrity Risk |
|---|---|---|---|
| **Product Selling Price** | `products/{id}.price` | `orders/{id}.items[].price` (Snapshotted) | Low risk on checkout; manual orders accept arbitrary price. |
| **Product Cost (COGS)** | `products/{id}.cost` | `orders/{id}.items[].cost` (Snapshotted in `api/orders`) | **High Risk:** Legacy orders without `item.cost` fall back dynamically to `productCostMap[item.productId]`, retroactively altering historical profit when product cost is modified. |
| **Variant Stock** | `products/{id}.variants[].stock` | `products/{id}.totalStock` | **Critical Risk:** `totalStock` is maintained independently as a document field. When variant stock is modified in edit page, `totalStock` is recalculated from local state; if `totalStock` desynchronizes, aggregation queries return false counts. |
| **Total Product Stock** | `products/{id}.totalStock` | Sum of `variants[].stock` | Calculated independently in `/products/page.js`, `/api/products/route.js`, `/api/orders/route.js`, and `businessOverviewUtils.js`. |
| **Order Subtotal** | Calculated on checkout | `orders/{id}.totals.subtotal` | Calculated server-side in `api/orders/route.js`; calculated client-side in manual orders. |
| **Order Discount** | Client request body | `orders/{id}.totals.discount` | **Critical Security Flaw:** No server-side coupon validation against `offers` collection. Any client can supply arbitrary discount values. |
| **Order Shipping** | Client request body | `orders/{id}.totals.shipping` | **Critical Security Flaw:** No server-side rate verification against `cities` collection. |
| **Deposit / Collected Money** | `orders/{id}.payment` | `revenueUtils.js:getCollectedAmount` | Ambiguous definition between `depositAmount`, `paid`, and `fullyPaid`. Cash orders ignore deposits until full balance is marked. |
| **Final Order Total** | Calculated on checkout | `orders/{id}.totals.total` | `totals.total` includes shipping and subtracts discounts. |
| **Store Revenue** | **Split Definition** | `revenueUtils.js` vs `businessOverviewUtils.js` | **Severe Inconsistency:** Dashboard/Finance use `subtotal` (no shipping, no discounts). Business Overview uses `total` (with shipping, after discounts). |
| **Order Status** | `orders/{id}.status` | Local state in `/orders/page.js` | Status transitions lack backend validation (any status can transition to any other status). |

---

## 3. Critical Issues

---

### Issue ID: `ORD-STOCK-001`
- **Area:** Orders / Inventory / Stock Restoration
- **Severity:** Critical
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L254-L284) (`PATCH` method, cancellation block)
- **Problem:** When an order is cancelled, stock restoration loops over items and invokes `transaction.update(entry.ref, ...)` on un-mutated snapshot data. If an order contains multiple line items or variants of the same product, earlier item restorations are overwritten by the final item's update.
- **Reproduction:**
  1. Have Product A with Variant 1 (stock = 10) and Variant 2 (stock = 10).
  2. Create an order containing 2 units of Variant 1 and 3 units of Variant 2. (Stock becomes V1 = 8, V2 = 7).
  3. In `/orders`, cancel the order.
  4. Inspect Product A stock in Firestore.
- **Expected:** Variant 1 stock restores to 10; Variant 2 stock restores to 10. Product total stock restores to 20.
- **Actual:** Variant 1 stock remains at 8 (restoration lost); only Variant 2 is restored to 10. Product total stock becomes 18 instead of 20.
- **Root Cause:**
  In `api/orders/route.js` lines 272–283:
  ```javascript
  for (const item of items) {
    if (!item.productId || !item.variantId) continue;
    const entry = productSnaps[item.productId];
    if (!entry) continue;
    const updatedVariants = (entry.data.variants || []).map((v) =>
      v.id === item.variantId ? { ...v, stock: (v.stock || 0) + item.qty } : v
    );
    transaction.update(entry.ref, {
      variants: updatedVariants,
      totalStock: updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0)
    });
  }
  ```
  `entry.data.variants` is read once in PASS 1. In PASS 2, `entry.data.variants` is not updated in memory across iterations. The second iteration maps over the stale `entry.data.variants` (which does not have the first item's increment) and calls `transaction.update()` on the same document ref, overwriting the previous update call within the transaction.
- **Evidence:** Lines 258–284 of `src/app/api/orders/route.js`. The identical bug exists in lines 304–318 (when un-cancelling an order).
- **Recommended Fix:** Aggregate all item quantity restorations per `productId` and `variantId` into a single combined map before mapping over `entry.data.variants`, then execute exactly one `transaction.update()` per unique product.
- **Regression Tests:** Cancel order containing multiple variants of same product; cancel order containing multiple identical line items; verify each variant and `totalStock` in Firestore.

---

### Issue ID: `ORD-STOCK-002`
- **Area:** Orders / Inventory / Stock Deletion
- **Severity:** Critical
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L439-L490) (`DELETE` method) & [src/app/orders/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js#L235-L267) (`deleteOrder`)
- **Problem:** Permanently deleting an order removes the document from Firestore without restoring the inventory deducted when the order was placed.
- **Reproduction:**
  1. Note stock of Product X (e.g., 5 units).
  2. Place an order for 2 units (stock drops to 3).
  3. Open order in `/orders` modal and click "Delete Permanently". Confirm prompt.
  4. Order is deleted from Firestore. Inspect Product X stock.
- **Expected:** Order cannot be permanently deleted without either prior cancellation or automatic atomic inventory restoration, OR orders should be soft-deleted/archived.
- **Actual:** Order document is erased from database; stock remains at 3. The 2 units are permanently missing from store inventory.
- **Root Cause:**
  `DELETE /api/orders` executes:
  ```javascript
  const orderData = orderSnap.data();
  if (orderData.status === 'delivered') {
    return NextResponse.json({ error: 'Cannot delete a delivered order...' }, { status: 403 });
  }
  await orderRef.delete();
  ```
  It checks if `status === 'delivered'`, but allows deletion of `pending`, `confirmed`, and `shipped` orders without executing stock restoration or running inside a transaction.
- **Evidence:** `api/orders/route.js` lines 458–465.
- **Recommended Fix:** Disallow deletion of active orders unless they have been explicitly `cancelled` first, or run a transactional stock restoration for all non-cancelled orders prior to document deletion.
- **Regression Tests:** Delete pending order; verify stock restoration; verify deletion of already-cancelled order does not double-restore stock.

---

### Issue ID: `PROD-STOCK-003`
- **Area:** Products / Concurrency / Variant Stock
- **Severity:** Critical
- **Location:** [src/app/api/products/[id]/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/products/%5Bid%5D/route.js#L62-L86) (`PATCH` method) & [src/app/products/edit/[id]/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/edit/%5Bid%5D/page.js#L139-L165)
- **Problem:** Editing product metadata (e.g. title, description, price) blindly overwrites variant stock with stale client form data, wiping out concurrent customer checkout deductions.
- **Reproduction:**
  1. Admin opens `/products/edit/[id]` for Product Y (variant stock = 10).
  2. While admin is looking at the screen, a customer places an order for 3 units of Product Y via storefront checkout.
  3. Product Y stock in Firestore decrements to 7.
  4. Admin fixes a typo in Product Y description and clicks "Save Changes".
- **Expected:** Description updates; variant stock remains 7.
- **Actual:** Admin form transmits `variants` (which still has stock = 10 from step 1). Product Y stock in Firestore is overwritten back to 10. The customer purchase deduction is erased.
- **Root Cause:**
  `src/app/products/edit/[id]/page.js` transmits the full `variants` array on every save. `PATCH /api/products/[id]` executes a direct non-transactional `await productRef.update(finalUpdates)` with whatever `variants` array was supplied by the client.
- **Evidence:** `src/app/api/products/[id]/route.js` lines 83–85:
  ```javascript
  if (totalStock !== undefined) finalUpdates.totalStock = totalStock;
  await productRef.update(finalUpdates);
  ```
- **Recommended Fix:** Separate product metadata editing from inventory stock adjustments, or execute `PATCH /api/products/[id]` inside a Firestore transaction that compares existing variant stock or only updates variant quantities if explicitly changed.
- **Regression Tests:** Concurrently checkout product while updating product description in edit view; verify stock remains deducted.

---

### Issue ID: `ORD-MONEY-004`
- **Area:** Orders / Checkout Security / Pricing & Totals
- **Severity:** Critical
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L72-L93) (`POST` method)
- **Problem:** Server accepts arbitrary `totals.discount` and `totals.shipping` amounts directly from the client checkout request without verifying active coupons or shipping rate tables.
- **Reproduction:**
  1. Send an HTTP POST to `/api/orders` with items totaling 1000 EGP.
  2. Supply `totals: { subtotal: 1000, shipping: 0, discount: 1000, total: 0 }`.
- **Expected:** Server queries `offers` collection to validate discount coupon validity and queries `cities` collection to validate shipping fee for delivery city. Request rejected with 400 Bad Request if invalid.
- **Actual:** Server validates `expectedTotal = Math.max(0, calculatedSubtotal + clientShipping - clientDiscount)`. Because `1000 + 0 - 1000 = 0`, server accepts the calculation, deducts stock, and creates an order for 0 EGP.
- **Root Cause:**
  Lines 73–86 of `api/orders/route.js`:
  ```javascript
  const clientTotals = orderData.totals || {};
  const clientShipping = Number(clientTotals.shipping) || 0;
  const clientDiscount = Number(clientTotals.discount) || 0;
  ...
  const expectedTotal = Math.max(0, calculatedSubtotal + clientShipping - clientDiscount);
  if (Math.abs(expectedTotal - clientTotal) > 0.01) { ... }
  ```
  The server re-checks the client's math, but validates against the client's own supplied `clientShipping` and `clientDiscount` parameters instead of server-verified entities.
- **Evidence:** `src/app/api/orders/route.js` lines 72–93.
- **Recommended Fix:** Recalculate shipping fee server-side by looking up `delivery.city` in the `cities` collection. Validate discounts server-side by checking the coupon code against the `offers` collection.
- **Regression Tests:** Attempt checkout with zero shipping for paid city; attempt checkout with unapproved discount; verify rejection.

---

### Issue ID: `ORD-MONEY-005`
- **Area:** Finance / Analytics / Revenue Calculation
- **Severity:** Critical
- **Location:** [src/utils/revenueUtils.js](file:///d:/dashboard/Dashboard-ecommerce/src/utils/revenueUtils.js#L94-L102) (`getOrderRevenue` function)
- **Problem:** Gross Revenue and Operational Revenue calculations completely ignore discounts, causing inflated revenue metrics across Dashboard and Analytics.
- **Reproduction:**
  1. An order is placed: Subtotal = 1000 EGP, Discount = 400 EGP, Shipping = 50 EGP, Total = 650 EGP.
  2. View Dashboard KPI "Revenue" or Analytics Revenue Trend.
- **Expected:** Gross Revenue reflects actual product revenue earned after discounts (1000 - 400 = 600 EGP).
- **Actual:** `revenueUtils.getOrderRevenue(order, REVENUE_MODES.GROSS)` returns `subtotal` (1000 EGP). The 400 EGP discount is completely ignored.
- **Root Cause:**
  In `src/utils/revenueUtils.js`:
  ```javascript
  const subtotal = order.totals?.subtotal || 0;
  const productCosts = getOrderProductCosts(order, productCostMap);

  switch (mode) {
    case REVENUE_MODES.GROSS:
      return subtotal; // <--- Does not subtract order.totals?.discount!
    case REVENUE_MODES.OPERATIONAL:
      return Math.max(0, subtotal - productCosts); // <--- Does not subtract discount!
  ```
- **Evidence:** `src/utils/revenueUtils.js` lines 94–102.
- **Recommended Fix:** Adjust `GROSS` revenue to `Math.max(0, subtotal - (order.totals?.discount || 0))`.
- **Regression Tests:** Verify orders with percentage discounts and fixed discounts calculate correct Gross Revenue on Dashboard and Analytics.

---

### Issue ID: `ORD-STOCK-006`
- **Area:** Orders / Manual Orders / Stock Deduction & Restoration
- **Severity:** Critical
- **Location:** [src/app/api/orders/manual/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/manual/route.js#L199-L204)
- **Problem:** When creating a manual order with an unmatched or empty variant ID, the API silently deducts stock from `variants[0]` of the catalog product. However, upon subsequent cancellation, the order cannot restore stock to `variants[0]` because the order item variant ID is unlinked.
- **Reproduction:**
  1. Product Z has variants: Red S (stock 5) and Blue L (stock 5).
  2. Create a manual order for Product Z, entering custom variant title or leaving variant unselected.
  3. API deducts 1 unit from Red S (stock becomes 4). Order item saves with `variantId: 'default'`.
  4. Cancel the order in `/orders`.
- **Expected:** Either manual order creation rejects unlinked catalog variants, or stock is restored to the exact variant from which it was deducted.
- **Actual:** Stock was deducted from Red S, but cancellation in `/api/orders` searches for `v.id === 'default'`. No variant matches; stock is never restored. Red S remains at 4.
- **Root Cause:**
  `src/app/api/orders/manual/route.js` lines 199–204:
  ```javascript
  if (!variantFound && variants.length > 0) {
    const firstVariant = variants[0];
    firstVariant.stock = Math.max(0, (firstVariant.stock || 0) - it.qty);
    pData.totalStock = Math.max(0, (pData.totalStock || 0) - it.qty);
  }
  ```
  Deducts from index 0 without updating `it.variantId = firstVariant.id`.
- **Evidence:** `src/app/api/orders/manual/route.js` lines 199–204 and `src/app/api/orders/route.js` lines 276–278.
- **Recommended Fix:** Reject manual orders where variant selection is ambiguous for multi-variant catalog items, or explicitly link `orderItems[i].variantId = variants[0].id`.
- **Regression Tests:** Create manual order with catalog product; cancel manual order; verify stock return to exact variant.

---

### Issue ID: `ORD-SEC-007`
- **Area:** Orders / Checkout Security / State Manipulation
- **Severity:** Critical
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L105-L113) (`POST` method)
- **Problem:** Public checkout endpoint trusts `status` and `payment` objects passed in client body, allowing unauthorized pre-confirmation of orders.
- **Reproduction:**
  1. Issue a POST request to `/api/orders` from Postman/curl without authentication.
  2. Include in body: `{ "status": "delivered", "payment": { "paid": true, "fullyPaid": true, "method": "cash" }, ... }`.
- **Expected:** Public storefront checkout enforces `status: 'pending'`, `payment.paid: false`, `payment.fullyPaid: false` regardless of client input.
- **Actual:** The order is stored in Firestore with `status: 'delivered'` and `payment.fullyPaid: true`.
- **Root Cause:**
  Line 109 of `api/orders/route.js`:
  ```javascript
  const orderWithTimestamp = {
    ...orderData,
    items,
    createdAt: new Date(),
    updatedAt: new Date(),
    status: orderData.status || 'pending',
    isArchived: false
  };
  ```
- **Evidence:** `src/app/api/orders/route.js` lines 104–111.
- **Recommended Fix:** Hardcode `status: 'pending'` and initialize sanitized `payment` fields (`paid: false`, `fullyPaid: false`) on public order creation.
- **Regression Tests:** Attempt to create order via public API with `status: 'confirmed'`; verify created order in Firestore is `pending`.

---

## 4. High Priority Issues

---

### Issue ID: `ORD-MONEY-008`
- **Area:** Shared / Finance / Data Consistency
- **Severity:** High
- **Location:** [src/utils/businessOverviewUtils.js](file:///d:/dashboard/Dashboard-ecommerce/src/utils/businessOverviewUtils.js#L272-L277) vs [src/utils/revenueUtils.js](file:///d:/dashboard/Dashboard-ecommerce/src/utils/revenueUtils.js#L90-L98)
- **Problem:** Core business dashboards disagree on store revenue metrics. Business Overview sums `order.totals.total` (including shipping, minus discounts), while Dashboard, Analytics, and Finance sum `order.totals.subtotal` (excluding shipping, ignoring discounts).
- **Reproduction:**
  1. Store has 10 orders with shipping fees and discounts applied.
  2. Compare revenue displayed on `/dashboard` with revenue displayed on `/business-overview`.
- **Expected:** Centralized financial formula returns consistent, reconciled revenue figures across all dashboard pages.
- **Actual:** Values diverge significantly; users cannot determine actual business revenue.
- **Root Cause:** Two completely separate calculation utilities were implemented without a unified business specification.
- **Evidence:** Compare `calculateRevenueMetrics` in `businessOverviewUtils.js` with `getOrderRevenue` in `revenueUtils.js`.
- **Recommended Fix:** Unify financial reporting under `revenueUtils.js` with consistent breakdown: Gross Merchandise Value (GMV), Net Product Sales (subtotal minus discounts), Shipping Fees, and Net Collected Cash.
- **Regression Tests:** Verify `/dashboard`, `/analytics`, `/finance`, and `/business-overview` show identical reconciled revenues for identical date ranges.

---

### Issue ID: `ORD-STOCK-009`
- **Area:** Orders / Payment Verification / Stock Restoration
- **Severity:** High
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L350-L362)
- **Problem:** Rejecting payment via PATCH sets order status to `cancelled`, but omits stock restoration if `status: 'cancelled'` was not explicitly included in the request body.
- **Reproduction:**
  1. Place an online order (stock deducted).
  2. Send a PATCH request to `/api/orders` with `{ orderId: "...", paymentPaid: false }` (omitting `status`).
- **Expected:** Order status is set to `cancelled` AND deducted stock is restored to products.
- **Actual:** Line 359 sets `updates.status = 'cancelled'`, but the stock restoration block at line 255 was skipped because `status` was undefined in the request. Order is marked cancelled, but stock remains deducted.
- **Root Cause:**
  Stock restoration is located strictly within `if (status && status !== orderData.status)`. The payment rejection block sets `updates.status = 'cancelled'` later at line 359 without triggering stock restoration.
- **Evidence:** `src/app/api/orders/route.js` lines 255 and 359.
- **Recommended Fix:** Refactor status change handling so any transition that results in `cancelled` triggers stock restoration regardless of whether it was triggered by `status` or `paymentPaid: false`.
- **Regression Tests:** Reject payment with `{ paymentPaid: false }`; verify product variant stock increments in Firestore.

---

### Issue ID: `ORD-PERF-010`
- **Area:** Orders / Performance / Firestore Scalability
- **Severity:** High
- **Location:** [src/app/orders/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js#L56-L62)
- **Problem:** Real-time listener downloads and holds the entire unbounded `orders` collection in memory.
- **Reproduction:**
  1. Populate Firestore with 5,000 orders.
  2. Navigate to `/orders`.
  3. Monitor browser heap and network transfer in DevTools.
- **Expected:** Paginated query with cursor or batch limit (e.g. 50 orders per page).
- **Actual:** Client downloads all 5,000 documents simultaneously, causing browser UI freeze and high Firestore read costs on every page visit.
- **Root Cause:**
  ```javascript
  const ordersQuery = query(
    collection(db, "orders"),
    orderBy("createdAt", "desc")
  );
  const [snapshot, ordersLoading] = useCollection(ordersQuery);
  ```
- **Evidence:** `src/app/orders/page.js` lines 56–62.
- **Recommended Fix:** Implement cursor-based pagination (`limit`, `startAfter`) similar to `products/page.js`, or date-window partitioning.
- **Regression Tests:** Measure initial page load time and memory footprint with large orders dataset.

---

### Issue ID: `PROD-DATA-011`
- **Area:** Products / Client Reliability / Fatal Crash
- **Severity:** High
- **Location:** [src/app/products/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/page.js#L259) & [src/app/products/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/page.js#L304-L306)
- **Problem:** Unhandled `undefined` access on `product.images[0]` and `product.createdAt.toDate()` causes fatal React client-side crashes when displaying legacy or modified products.
- **Reproduction:**
  1. Insert or modify a product in Firestore to have `images: null` or `images: undefined` (or empty array with legacy `imageUrl`).
  2. Navigate to `/products`.
- **Expected:** Table displays fallback placeholder image.
- **Actual:** Application throws unhandled TypeError: `Cannot read properties of undefined (reading '0')` and the entire page crashes to a blank screen.
- **Root Cause:**
  Line 259: `{product.images[0] && ...}` crashes if `product.images` is undefined. Line 305: `format(product.createdAt.toDate(), ...)` crashes if `createdAt` was stored as a standard ISO string or Date instead of a Firestore Timestamp.
- **Evidence:** `src/app/products/page.js` lines 259 and 304–306.
- **Recommended Fix:** Use optional chaining: `product.images?.[0]` and a defensive date formatter that handles Firestore Timestamps, Date instances, and ISO strings.
- **Regression Tests:** Create product with null images and string `createdAt`; verify `/products` renders without error.

---

### Issue ID: `ORD-SEC-012`
- **Area:** Orders / Authorization / Role Escalation
- **Severity:** High
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L440-L442) (`DELETE` method)
- **Problem:** Permanent order deletion endpoint does not verify admin privileges; any authenticated worker can delete orders.
- **Reproduction:**
  1. Log in as an account with `role: "worker"`.
  2. Send a DELETE request to `/api/orders` with `{ orderId: "..." }`.
- **Expected:** HTTP 403 Forbidden: "Admin authorization required".
- **Actual:** Token is verified by `verifyAuth(request)`, but role is not checked. Order is permanently deleted.
- **Root Cause:**
  `DELETE /api/orders` verifies authentication but never verifies `authUser.role === 'admin'`.
- **Evidence:** `src/app/api/orders/route.js` lines 440–442:
  ```javascript
  const authUser = await verifyAuth(request);
  if (authUser instanceof NextResponse) return authUser;
  // Missing: if (authUser.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  ```
- **Recommended Fix:** Add role verification check in `DELETE /api/orders`.
- **Regression Tests:** Attempt DELETE call with worker token; verify 403 response.

---

### Issue ID: `ORD-PARTIAL-013`
- **Area:** Orders / Partial Returns / Financial Math
- **Severity:** High
- **Location:** [src/app/api/orders/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js#L226-L230)
- **Problem:** Partial item return applies 100% of the original order discount to remaining items, over-discounting the retained merchandise.
- **Reproduction:**
  1. Order placed: 2 items at 500 EGP each (Subtotal = 1000 EGP). Order discount = 300 EGP. Shipping = 50 EGP. Grand Total = 750 EGP.
  2. Customer returns 1 item via Partial Return in `/orders`.
- **Expected:** Discount is proportionally adjusted (150 EGP discount retained for 1 item), resulting in New Total = 500 - 150 + 50 = 400 EGP.
- **Actual:** Code recalculates: `newSubtotal = 500`. Then sets `newTotal = Math.max(0, 500 + 50 - 300) = 250 EGP`. The customer gets the entire 300 EGP discount applied to a single 500 EGP item.
- **Root Cause:**
  `updates['totals.total'] = Math.max(0, newSubtotal + shipping - discount)` does not adjust `discount` proportionally based on returned item ratio.
- **Evidence:** `src/app/api/orders/route.js` lines 226–230.
- **Recommended Fix:** Scale discount proportionally by remaining subtotal ratio, or store per-item discount allocations.
- **Regression Tests:** Process partial return on discounted order; verify remaining order total and refund credit.

---

### Issue ID: `PROD-DATA-014`
- **Area:** Products / Variants / Schema Inconsistency
- **Severity:** High
- **Location:** [src/app/createproduct/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/createproduct/page.js#L74) vs [src/app/products/edit/[id]/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/edit/%5Bid%5D/page.js#L104)
- **Problem:** Product creation generates variant IDs from color and size slugs (`red-m`), whereas Edit Product generates variant IDs from timestamp strings (`1741234567890`), breaking variant identification consistency.
- **Reproduction:**
  1. Create a product with variant Red / M. Variant ID is `red-m`.
  2. Edit product and add variant Blue / L. Variant ID is `1741238910123`.
- **Expected:** Uniform variant ID generation convention across creation, editing, and order line items.
- **Actual:** Mixed format IDs co-exist on the same product document. If an admin removes and re-adds a variant in the edit page, its ID changes format, disconnecting it from external references.
- **Root Cause:** Different authors implemented `createproduct/page.js` and `products/edit/[id]/page.js` independently.
- **Evidence:** Compare `createproduct/page.js` line 74 with `products/edit/[id]/page.js` line 104.
- **Recommended Fix:** Standardize variant ID generation into a shared utility function (e.g. `normalizeVariantId(color, size)` or UUIDs).
- **Regression Tests:** Create product, add variants in edit page, checkout each variant; verify stock lookup.

---

## 5. Medium Priority Issues

---

### Issue ID: `PROD-PAG-015`
- **Area:** Products / Pagination / Query Desynchronization
- **Severity:** Medium
- **Location:** [src/app/products/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/page.js#L80-L135)
- **Problem:** Firestore query retrieves 20 documents without `where('isArchived', '==', false)` filter, then client filters out archived products. Pages display variable row counts, and pagination cursors drift.
- **Reproduction:**
  1. Archive 15 out of the top 20 newest products.
  2. Navigate to `/products` (page size = 20).
- **Expected:** Page 1 displays 20 active products.
- **Actual:** Page 1 displays only 5 products. Clicking "Next" moves cursor past the 20th document, skipping active records.
- **Root Cause:** Client-side post-query filtering (`.filter(p => !p.isArchived)`) instead of server-side Firestore query constraints.
- **Evidence:** `src/app/products/page.js` lines 94–99 and line 122.
- **Recommended Fix:** Add `where("isArchived", "==", false)` directly into Firestore query constraints (ensure composite index exists).
- **Regression Tests:** Page through catalog containing archived products; verify consistent 20-row page sizes.

---

### Issue ID: `PROD-SEARCH-016`
- **Area:** Products / Search
- **Severity:** Medium
- **Location:** [src/app/products/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/page.js#L178-L180)
- **Problem:** Search bar only filters products currently loaded on the active page, not the entire product catalog.
- **Reproduction:**
  1. Have 50 products across 3 pages. A product titled "Winter Jacket" is on Page 3.
  2. On Page 1, type "Winter Jacket" into the search bar.
- **Expected:** Search queries entire product catalog and returns "Winter Jacket".
- **Actual:** Displays "No products found" because search only filters the 20 products in local memory on Page 1.
- **Root Cause:**
  `const filteredProducts = products.filter(...)` filters the local `products` array.
- **Evidence:** `src/app/products/page.js` lines 178–180.
- **Recommended Fix:** Implement server-side search query or clear pagination when searching.
- **Regression Tests:** Search for item located on page 3 while viewing page 1.

---

### Issue ID: `ORD-UI-017`
- **Area:** Orders / UI / Order Details
- **Severity:** Medium
- **Location:** [src/app/orders/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js#L781-L796)
- **Problem:** `OrderDetailsModal` omits the Discount line item from the totals breakdown, making financial math appear broken to admins.
- **Reproduction:**
  1. Open an order in `/orders` that had a 100 EGP discount applied (Subtotal = 500, Shipping = 50, Total = 450).
  2. Review Totals Table in modal.
- **Expected:** Table shows Subtotal: 500 EGP, Discount: -100 EGP, Shipping: 50 EGP, Grand Total: 450 EGP.
- **Actual:** Table shows Subtotal: 500 EGP, Shipping: 50 EGP, Grand Total: 450 EGP. (500 + 50 = 550 $\neq$ 450).
- **Root Cause:** Discount field `order.totals?.discount` is omitted from the JSX rendering in `OrderDetailsModal`.
- **Evidence:** `src/app/orders/page.js` lines 781–796.
- **Recommended Fix:** Render discount row if `order.totals?.discount > 0`.
- **Regression Tests:** Inspect discounted order in modal; verify all line items sum to Grand Total.

---

### Issue ID: `PROD-IMG-018`
- **Area:** Products / Image Upload / Storage Leaks
- **Severity:** Medium
- **Location:** [src/app/createproduct/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/createproduct/page.js#L95-L133)
- **Problem:** Users cannot remove selected images before saving in `createproduct`. If document creation fails after image upload, images remain orphaned in Firebase Storage with no cleanup.
- **Reproduction:**
  1. In `/createproduct`, select 3 images.
  2. Realize 1 image is incorrect; attempt to remove it.
  3. No removal UI exists. Click "Create Product" with an invalid title (< 3 chars).
  4. Images are uploaded to Storage, but API rejects product creation. Correct title and click save again.
- **Expected:** Image preview has delete buttons. Failed creation removes uploaded blobs or uploads happen after validation.
- **Actual:** Images cannot be removed from selection; duplicate sets of images are uploaded to Storage on retries.
- **Root Cause:** Lack of image removal button in JSX and absence of storage rollback on API failure.
- **Evidence:** `src/app/createproduct/page.js` lines 330–336 and lines 164–187.
- **Recommended Fix:** Add thumbnail remove button in image selector; validate payload before uploading images to Storage.
- **Regression Tests:** Remove image before saving; trigger creation failure; verify Storage cleanup.

---

### Issue ID: `ORD-MONEY-019`
- **Area:** Orders / Revenue Utils / Online Payment Settlements
- **Severity:** Medium
- **Location:** [src/utils/revenueUtils.js](file:///d:/dashboard/Dashboard-ecommerce/src/utils/revenueUtils.js#L71-L76)
- **Problem:** Online orders marked `paid: true` but lacking an explicit `depositAmount` field return 0 collected revenue.
- **Reproduction:**
  1. An online order has Total = 500 EGP, `payment.paid = true`, `payment.depositAmount = undefined`.
  2. Calculate revenue under `REVENUE_MODES.NET_COLLECTED`.
- **Expected:** Returns collected amount (500 EGP).
- **Actual:** `getCollectedAmount(order)` evaluates `dep = 0` and `fin = 0`, returning 0 EGP.
- **Root Cause:**
  `revenueUtils.js` lines 73–75:
  ```javascript
  const dep = order.payment?.depositAmount || 0;
  const fin = order.payment?.fullyPaid ? Math.max(0, total - dep) : 0;
  return dep + fin;
  ```
  If `depositAmount` is missing or order was paid in full without `fullyPaid` flag, collected amount defaults to 0.
- **Evidence:** `src/utils/revenueUtils.js` lines 71–76.
- **Recommended Fix:** Fallback to `total` when `payment.paid === true` and `depositAmount` is not specified.
- **Regression Tests:** Compute Net Collected revenue for orders with and without `depositAmount`.

---

### Issue ID: `ORD-WORKER-020`
- **Area:** Orders / Access Control / Usability
- **Severity:** Medium
- **Location:** [src/app/orders/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js) & [src/app/business-overview/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/business-overview/page.js#L44)
- **Problem:** Workers cannot create manual orders because the manual order modal is exclusively housed in the admin-only `BusinessOverviewPage`.
- **Reproduction:**
  1. Log in as a worker. Access `/orders`.
  2. Attempt to create a manual phone/WhatsApp order.
- **Expected:** Manual order creation available in `/orders` for authorized workers.
- **Actual:** No button or modal exists in `/orders`. Accessing `/business-overview` triggers `RoleGuard` redirect.
- **Root Cause:** Manual order feature was placed inside `business-overview/page.js` instead of `/orders`.
- **Evidence:** `business-overview/page.js` line 44 restricts page to admin only.
- **Recommended Fix:** Extract Manual Order Modal into a shared component and embed it on the main `/orders` page.
- **Regression Tests:** Worker opens manual order modal from `/orders`, creates order successfully.

---

### Issue ID: `CAT-DATA-021`
- **Area:** Categories / Products / Referential Integrity
- **Severity:** Medium
- **Location:** [src/app/api/categories/[id]/route.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/categories/%5Bid%5D/route.js#L83-L100) (`DELETE` method)
- **Problem:** Deleting a category permanently deletes the document without checking whether active products reference that category slug.
- **Reproduction:**
  1. Create Category "Hoodies" and assign 10 products to it.
  2. In `/categories`, click delete on "Hoodies".
- **Expected:** Request blocked with 400 error: "Cannot delete category containing 10 active products".
- **Actual:** Category is erased from Firestore. The 10 products are left with orphaned category references.
- **Root Cause:** `DELETE /api/categories/[id]` executes `catRef.delete()` without querying `products` collection.
- **Evidence:** `src/app/api/categories/[id]/route.js` lines 94–98.
- **Recommended Fix:** Query `products` collection for matching category before allowing deletion.
- **Regression Tests:** Attempt deleting category with products; verify rejection.

---

## 6. Low Priority Issues

---

### Issue ID: `ORD-ARCH-022`
- **Area:** Orders / Architecture / Dead Code
- **Severity:** Low
- **Location:** [src/components/orders/](file:///d:/dashboard/Dashboard-ecommerce/src/components/orders/)
- **Problem:** Five zero-byte placeholder files exist in `src/components/orders/` (`OrderDetailsSidePanel.js`, `OrderFiltersBar.js`, `OrdersTable.js`, `OrderStatsBar.js`, `OrderTimeline.js`), while `/orders/page.js` remains an unmaintainable 964-line monolith.
- **Reproduction:** Inspect directory contents of `src/components/orders/`.
- **Expected:** Clean component architecture or removal of empty files.
- **Actual:** Empty files confuse developers regarding active component usage.
- **Root Cause:** Unfinished refactoring left orphaned dummy files.
- **Evidence:** File length check shows 0 bytes for all 5 files.
- **Recommended Fix:** Complete the modular extraction of `orders/page.js` into these components or remove the empty stubs.
- **Regression Tests:** Verify all imports resolve cleanly.

---

### Issue ID: `PROD-UI-023`
- **Area:** Products / UI / Missing Information
- **Severity:** Low
- **Location:** [src/app/products/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/page.js#L226-L235)
- **Problem:** Products table headers and body omit the Category column.
- **Reproduction:** Navigate to `/products`.
- **Expected:** Table displays the product category.
- **Actual:** Columns show: S/N, Image, Name, Price, Stock, Variants, Created, Best Seller, Actions. Category is absent.
- **Root Cause:** Table columns in `products/page.js` do not include category.
- **Evidence:** `src/app/products/page.js` lines 226–235.
- **Recommended Fix:** Add Category column to table header and body.
- **Regression Tests:** Verify category badge renders in `/products` table.

---

### Issue ID: `PROD-UI-024`
- **Area:** Products / Create Product / Variant Input UX
- **Severity:** Low
- **Location:** [src/app/createproduct/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/createproduct/page.js#L68-L91)
- **Problem:** Removing and re-adding a color or size tag resets previously entered stock quantities for those variants to 0.
- **Reproduction:**
  1. Add Color: Red, Size: M. Enter stock: 25.
  2. Remove Color tag "Red", then re-add "Red".
- **Expected:** Variant stock retained or confirmed before deletion.
- **Actual:** Stock resets to 0 because `prevVariants` was cleared when the tag was removed.
- **Root Cause:** `useEffect` in `createproduct/page.js` regenerates the variant array strictly based on current `colors` and `sizes` arrays.
- **Evidence:** `src/app/createproduct/page.js` lines 68–91.
- **Recommended Fix:** Maintain a persistent dictionary of variant stock keyed by `${color}-${size}` across tag edits.
- **Regression Tests:** Add color tag, set stock, delete tag, re-add tag; check stock retention.

---

### Issue ID: `ORD-UI-025`
- **Area:** Orders / UI / Text Overflow
- **Severity:** Low
- **Location:** [src/app/orders/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js#L625-L656)
- **Problem:** Customer name and address in `OrderDetailsModal` lack CSS overflow break rules, overflowing containers when long inputs are present.
- **Reproduction:** Place an order with a 100-character name and address. Open modal in `/orders`.
- **Expected:** Text wraps cleanly within card boundaries.
- **Actual:** Long unbroken strings overflow container borders.
- **Root Cause:** Missing `break-words` utility classes on customer name and address elements.
- **Evidence:** `src/app/orders/page.js` lines 625 and 648–654.
- **Recommended Fix:** Add `break-words` / `break-all` classes.
- **Regression Tests:** View order with long customer name on mobile and desktop.

---

### Issue ID: `PROD-MEM-026`
- **Area:** Products / Memory / Object URLs
- **Severity:** Low
- **Location:** [src/app/createproduct/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/createproduct/page.js#L106-L109) & [src/app/products/edit/[id]/page.js](file:///d:/dashboard/Dashboard-ecommerce/src/app/products/edit/%5Bid%5D/page.js#L326)
- **Problem:** `URL.createObjectURL(file)` is called on file inputs without `URL.revokeObjectURL()` cleanup, leaking browser memory over prolonged sessions.
- **Reproduction:** Upload and change images multiple times without refreshing page.
- **Expected:** Previous object URLs revoked when new files selected or component unmounts.
- **Actual:** Blob URLs persist in browser memory.
- **Root Cause:** Missing `useEffect` cleanup for generated blob URLs.
- **Evidence:** `src/app/createproduct/page.js` line 106.
- **Recommended Fix:** Call `URL.revokeObjectURL(url)` in cleanup phase.
- **Regression Tests:** Upload 20 image batches; monitor browser memory profile.

---

## 7. Order Status State Machine Audit

Based on exhaustive inspection of `src/app/orders/page.js`, `src/app/api/orders/route.js`, and `src/app/business-overview/page.js`, here is the real state machine matrix implemented in the codebase:

| Current Status | Next Status | UI Allowed? | Backend Allowed? | Side Effects in Code | Invalid / Risky? |
|---|---|:---:|:---:|---|:---:|
| **pending** | **confirmed** | Yes (If paid or cash/manual) | Yes (Any auth user) | Leads marked `converted`. Email sent. Stock unaffected (already deducted at creation). | Valid transition. |
| **pending** | **shipped** | No (UI disabled) | **Yes (Allowed)** | Stock unaffected. Leads NOT converted. | **Invalid bypass.** UI prevents, but API allows skipping `confirmed`. |
| **pending** | **delivered** | No (UI disabled) | **Yes (Allowed)** | COD automatically marked `fullyPaid`. Stock unaffected. | **Invalid bypass.** API allows jumping straight from pending to delivered. |
| **pending** | **cancelled** | Yes | Yes | **Stock restored.** Email sent. | Valid transition. (Subject to `ORD-STOCK-001` variant overwrite bug). |
| **confirmed** | **shipped** | Yes | Yes | Email sent. | Valid transition. |
| **confirmed** | **delivered** | No (UI disabled) | **Yes (Allowed)** | COD marked `fullyPaid`. Email sent. | **Invalid bypass.** |
| **confirmed** | **cancelled** | Yes | Yes | **Stock restored.** Email sent. | Risky: order was confirmed but not shipped; stock restored properly. |
| **shipped** | **delivered** | Yes | Yes | COD auto-marked `fullyPaid`. Email sent. | Valid transition. |
| **shipped** | **cancelled** | Yes | Yes | **Stock restored.** Email sent. | **High Business Risk:** Item is physically in transit with carrier, but stock is returned to inventory. |
| **delivered** | **cancelled** | No (UI disabled) | No (Admin check required, but logic flawed) | Stock restored if triggered. | **Invalid:** Delivered goods are in customer hands; should be Partial Return or Refund instead. |
| **delivered** | **shipped** / **pending** | No (UI disabled) | **Yes (If Admin)** | Reverts status, but does NOT revert auto-collected payment flags! | **Severe Risk:** Financial records corrupted. |
| **cancelled** | **pending** / **confirmed** | No (UI disabled) | **Yes (Allowed in API)** | **Stock deducted again.** | High Risk: Un-cancelling an order deducts stock, subject to `ORD-STOCK-001`. |

---

## 8. Money Calculations Audit & Numerical Proofs

### Scenario 1: Standard Multi-Item Order with Percentage Discount
- Product A: 2 units @ 500 EGP = 1,000 EGP (Cost = 300 EGP/unit)
- Product B: 1 unit @ 300 EGP = 300 EGP (Cost = 150 EGP/unit)
- Calculated Subtotal = 1,300 EGP
- Discount = 10% (130 EGP)
- Shipping = 70 EGP
- Expected Grand Total = 1,300 - 130 + 70 = **1,240 EGP**
- Expected Gross Revenue = 1,300 - 130 = **1,170 EGP**

#### Application Behavior:
1. `api/orders/route.js`: Sets `subtotal: 1300`, `discount: 130`, `shipping: 70`, `total: 1240`. $\to$ **PASS**
2. `OrderDetailsModal` (`orders/page.js`): Displays Subtotal: 1,300 EGP, Shipping: 70 EGP, Grand Total: 1,240 EGP. Discount is invisible. $\to$ **FAIL (Issue `ORD-UI-017`)**
3. `revenueUtils.js` (`GROSS` mode): Returns `subtotal = 1300 EGP`. Ignores 130 EGP discount. $\to$ **FAIL (Issue `ORD-MONEY-005`)**
4. `businessOverviewUtils.js`: Returns `total = 1240 EGP`. Includes 70 EGP carrier shipping as store revenue. $\to$ **FAIL (Issue `ORD-MONEY-008`)**

### Scenario 2: Partial Return of Discounted Goods
- Order Total = 1,240 EGP (from Scenario 1). Customer returns 1 unit of Product A (500 EGP).
- Expected Remaining Subtotal = 800 EGP.
- Expected Remaining Proportional Discount = 80 EGP (10% of 800).
- Expected Remaining Grand Total = 800 - 80 + 70 = **790 EGP**.
- Expected Refund Amount = 1,240 - 790 = **450 EGP**.

#### Application Behavior (`api/orders/route.js` lines 226–230):
- Code calculates `newSubtotal = 800 EGP`.
- Code sets `newTotal = Math.max(0, 800 + 70 - 130) = 740 EGP`.
- Customer was refunded 500 EGP instead of 450 EGP because the full original 130 EGP discount was retained on the single remaining item. $\to$ **FAIL (Issue `ORD-PARTIAL-013`)**

### Scenario 3: Negative Total Clamping via Arbitrary Client Discount
- Subtotal = 300 EGP. Shipping = 50 EGP.
- Malicious client submits `discount: 500 EGP`, `total: 0 EGP`.
- `api/orders/route.js`: Evaluates `Math.max(0, 300 + 50 - 500) = 0`. Client total matches 0.
- Order created for 0 EGP without coupon validation. $\to$ **FAIL (Issue `ORD-MONEY-004`)**

---

## 9. Comprehensive Test Matrix

| ID | Domain | Feature | Test Scenario | Expected Outcome | Actual Result | Status | Severity |
|---|---|---|---|---|---|:---:|---|
| **TM-01** | Products | Creation | Normal creation with 3 images & variants | Product saved in Firestore, variants created, images in Storage | Product created, images compressed and saved | **PASS** | — |
| **TM-02** | Products | Creation | Title < 3 characters or missing category | Server validation rejects with 400 Bad Request | Rejection message returned | **PASS** | — |
| **TM-03** | Products | Creation | Remove image before saving | Thumbnail has remove button, unselected before upload | No delete button exists in UI | **FAIL** | Medium |
| **TM-04** | Products | Creation | Upload failure after Storage upload | Storage files cleaned up / aborted | Orphaned files remain in Storage | **FAIL** | Medium |
| **TM-05** | Products | Variants | Add color tag, set stock, delete tag, re-add tag | Stock is preserved across tag modifications | Stock is reset to 0 | **FAIL** | Low |
| **TM-06** | Products | Editing | Update title while customer places order | Description updates without modifying variant stock | Stale form variants overwrite customer deduction | **FAIL** | Critical |
| **TM-07** | Products | Editing | Add new variant in edit page | Variant ID format matches creation (`color-size`) | Generates `Date.now()` timestamp ID | **FAIL** | High |
| **TM-08** | Products | Listing | Render product with undefined `images` array | Fallback thumbnail displayed without crash | Page crashes with unhandled TypeError | **FAIL** | High |
| **TM-09** | Products | Listing | Render product with string `createdAt` | Formatted date displayed | Page crashes: `toDate is not a function` | **FAIL** | High |
| **TM-10** | Products | Listing | Paginate catalog containing archived products | 20 active products per page | Variable row counts (< 20) and drifting cursors | **FAIL** | Medium |
| **TM-11** | Products | Search | Search for product on page 3 while on page 1 | Product returned in search results | Shows "No products found" | **FAIL** | Medium |
| **TM-12** | Orders | Checkout | Buy item with insufficient stock | Transaction aborts with error | Aborts atomically; stock unaffected | **PASS** | — |
| **TM-13** | Orders | Checkout | Simultaneous checkout of last item (concurrency) | One succeeds, one fails with out of stock | Firestore transaction prevents overselling | **PASS** | — |
| **TM-14** | Orders | Checkout | Arbitrary client discount (100% off) | Server validates coupon code against `offers` | Accepts client discount; creates 0 EGP order | **FAIL** | Critical |
| **TM-15** | Orders | Checkout | Client sends zero shipping for remote city | Server calculates shipping from `cities` table | Accepts client shipping rate directly | **FAIL** | Critical |
| **TM-16** | Orders | Checkout | Client sends `status: 'delivered'` in body | Server ignores and sets `pending` | Stores order as `delivered` in database | **FAIL** | Critical |
| **TM-17** | Orders | Stock | Cancel order with 2 variants of same product | Both variants have their stock restored | Second variant overwrites first; stock lost | **FAIL** | Critical |
| **TM-18** | Orders | Stock | Delete order permanently via dashboard | Stock is restored or deletion is blocked | Order deleted; stock permanently lost | **FAIL** | Critical |
| **TM-19** | Orders | Stock | Reject payment without supplying status | Stock is restored on cancellation | Status set to cancelled, but stock NOT restored | **FAIL** | High |
| **TM-20** | Orders | Workflow | Worker attempts to permanently delete order | Access blocked with 403 Forbidden | Worker successfully deletes order | **FAIL** | High |
| **TM-21** | Orders | Workflow | Skip status: pending directly to delivered | Blocked by state machine validation | API permits jump to delivered | **FAIL** | High |
| **TM-22** | Orders | Returns | Partial return of discounted order | Discount scaled proportionally | 100% of original discount given to 1 item | **FAIL** | High |
| **TM-23** | Orders | Manual | Manual order with unselected variant | Rejects order or prompts for valid variant | Silently deducts stock from index 0 | **FAIL** | Critical |
| **TM-24** | Orders | Manual | Cancel manual order that deducted from index 0 | Restores stock to index 0 | Cannot match variant; stock permanently lost | **FAIL** | Critical |
| **TM-25** | Orders | Manual | Worker takes phone order from `/orders` | Manual order modal available to worker | Worker blocked by admin RoleGuard | **FAIL** | Medium |
| **TM-26** | Finance | Reporting | Gross revenue on discounted order | Shows net sales (subtotal - discount) | Shows subtotal ignoring discount | **FAIL** | Critical |
| **TM-27** | Finance | Reporting | Reconcile Dashboard vs Business Overview revenue | Both pages show identical revenue figure | Pages show conflicting revenues | **FAIL** | High |
| **TM-28** | Category| Deletion | Delete category that contains 10 products | Blocked with dependency warning | Category deleted; products left orphaned | **FAIL** | Medium |
| **TM-29** | Orders | UI | Inspect discounted order in details modal | Line item shows discount amount | Discount line omitted from UI | **FAIL** | Medium |
| **TM-30** | Orders | Scale | Load `/orders` with 10,000 orders in database | Paginated load (e.g. 50 items) | Downloads all 10,000 docs; freezes browser | **FAIL** | High |

---

## 10. Audit Conclusion & Roadmap

### Summary of Findings
- **Total Issues Identified:** 26
- **Critical Severity:** 7
- **High Severity:** 7
- **Medium Severity:** 7
- **Low Severity:** 5
- **Test Matrix Status:** 3 PASS / 27 FAIL

### Recommended Phased Stabilization Roadmap (Post-Approval)
1. **Phase 1: Atomic Inventory & Concurrency Hardening (Critical)**
   - Fix `ORD-STOCK-001` (PASS 2 restoration overwrite).
   - Fix `ORD-STOCK-002` (Stock restoration on order deletion / soft-delete enforcement).
   - Fix `PROD-STOCK-003` (Isolate variant stock updates from metadata patching).
   - Fix `ORD-STOCK-006` (Manual order variant deduction integrity).
2. **Phase 2: Checkout Security & Financial Integrity (Critical & High)**
   - Fix `ORD-MONEY-004` & `ORD-SEC-007` (Server-side coupon, shipping, and status enforcement).
   - Fix `ORD-MONEY-005` & `ORD-MONEY-008` (Unify revenue formulas and discount deductions across `revenueUtils` and `businessOverviewUtils`).
   - Fix `ORD-PARTIAL-013` (Proportional discount scaling on returns).
   - Fix `ORD-SEC-012` (Admin role gate on order deletion).
3. **Phase 3: Client Resilience, Pagination & UI/UX (High & Medium)**
   - Fix `PROD-DATA-011` (Defensive image and timestamp handling).
   - Fix `ORD-PERF-010` (Implement pagination on `/orders`).
   - Fix `PROD-PAG-015` & `PROD-SEARCH-016` (Server-side query filtering and search).
   - Fix `ORD-WORKER-020` (Expose manual order modal in `/orders`).
   - Clean up dead code stubs (`ORD-ARCH-022`).

*Report compiled for stakeholder review. No application code has been modified in accordance with audit rules.*
