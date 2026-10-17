# Order Product Snapshot & Permanent Deletion Fix Report

**Report Date:** 2026-10-06  
**Scope:** Permanent Product Deletion & Self-Contained Historical Order Snapshots  
**Status:** COMPLETE (PDS1–PDS12: 12/12 PASS, Phase 2A: 13/13 PASS, Phase 2B: 18/18 PASS, Quick Actions: 32/32 PASS)

---

## 1. Root Cause

### The Problem:
Historically, orders in the system depended on active documents in the `products` collection for certain product display fields (e.g. SKU, category, fallback images, COGS in analytics/revenue utilities). Furthermore:
1. In [`src/app/api/products/[id]/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/products/[id]/route.js), product deletion was implemented as a soft delete (`status: 'archived', isArchived: true`), rather than a true permanent deletion.
2. In manual order creation ([`src/app/api/orders/manual/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/manual/route.js)), items did not authoritatively overwrite client-provided fields with catalog product metadata (such as canonical title, category, variant details, SKU, and COGS).
3. In website checkout ([`src/app/api/orders/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js)), certain snapshot metadata (SKU, category, human-readable variant string, `productName`, and `productImage` aliases) were omitted.
4. As a result, if a product document was permanently removed from Firestore:
   - Order history views could display blank or broken product information.
   - Financial summaries falling back to `productCostMap` would lose COGS for that product.
   - Returns/cancellations on orders referencing deleted products could risk runtime errors if not guarded against nonexistent product documents.

---

## 2. Existing vs. New Historical Order Schema

### Existing Schema:
```json
{
  "productId": "prod_123",
  "variantId": "var_456",
  "qty": 2,
  "title": "Hoodie",
  "price": 750,
  "cost": 400,
  "color": "Black",
  "size": "XL",
  "image": "https://storage.googleapis.com/.../hoodie.jpg",
  "returnedQty": 0
}
```
*Gaps in existing schema:* Missing `sku`, missing `category`, missing human-readable `variant` name, and inconsistent field naming across manual/custom items.

### New Self-Contained Historical Snapshot Schema:
Every order item is now completely self-contained, immutable, and independent of the `products` collection:
```json
{
  "productId": "prod_123",
  "variantId": "var_456",
  "title": "Classic Cotton Hoodie",
  "productName": "Classic Cotton Hoodie",
  "price": 750,
  "cost": 400,
  "color": "Black",
  "size": "XL",
  "variant": "Black / XL",
  "sku": "HD-BLK-XL",
  "category": "Apparel",
  "image": "https://firebasestorage.googleapis.com/.../hoodie.jpg",
  "productImage": "https://firebasestorage.googleapis.com/.../hoodie.jpg",
  "qty": 2,
  "quantity": 2,
  "returnedQty": 0
}
```

---

## 3. Files Modified

| File | Changes Made |
|---|---|
| [`src/app/api/orders/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/route.js) | **Authoritative Server Snapshot:** In `POST /api/orders`, authoritatively populates `title`, `productName`, `image`, `productImage`, `price`, `cost`, `color`, `size`, `variant`, `sku`, `category`, `qty`, `quantity`, and `returnedQty` directly from the Firestore product transaction.<br>**Safe Deletion Returns:** Verified that partial return and cancellation workflows check `if (pSnap.exists)` and skip physical catalog inventory mutations cleanly if the product document was deleted. |
| [`src/app/api/orders/manual/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/orders/manual/route.js) | **Authoritative Catalog Snapshot:** In `POST /api/orders/manual`, authoritatively overrides catalog item data with product title, image, price, cost, variant, color, size, SKU, and category.<br>**Custom Non-Catalog Standardization:** Standardizes manual custom items with complete fallback snapshot fields. |
| [`src/app/api/products/[id]/route.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/api/products/[id]/route.js) | **Permanent Product Deletion:** Replaced soft-delete `productRef.update({ isArchived: true })` with permanent deletion `await productRef.delete()`. Logs permanent deletion in `activity_logs`. |
| [`src/app/orders/page.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/orders/page.js) | **Snapshot Field Rendering:** Updated item rendering in `OrderDetailsModal` and `PartialReturnModal` to support `item.productName`, `item.productImage`, `item.variant`, and displays `item.sku` directly from the order snapshot without any product reads. |
| [`src/app/business-overview/page.js`](file:///d:/dashboard/Dashboard-ecommerce/src/app/business-overview/page.js) | **Snapshot Field Rendering:** Updated item rendering in `OrderDetailModal` to use `it.title || it.productName` and `it.qty || it.quantity`. |
| [`src/utils/migrateOrderProductSnapshots.js`](file:///d:/dashboard/Dashboard-ecommerce/src/utils/migrateOrderProductSnapshots.js) | **Historical Orders Migration:** Created backfill utility to safely populate missing snapshot fields on existing orders without modifying prices, order totals, stock, or status. |

---

## 4. Order Creation Changes

### 1. Storefront Checkout (`POST /api/orders`)
- Evaluates server product document during transaction.
- Pulls `variant.cost` (or `product.cost`), `variant.price` (or `product.price`), `variant.sku` (or `product.sku`), `product.category`, `variant.image` (or `product.images[0]`), and canonical title.
- Disallows client tampering with product metadata.
- Populates both canonical names (`title`, `image`, `qty`) and standard aliases (`productName`, `productImage`, `quantity`).

### 2. Manual Orders (`POST /api/orders/manual`)
- Catalog items: Authoritatively pulls full snapshot metadata from `productDocs[it.productId]`.
- Custom items: Preserves manually entered description, price, cost, image, and color/size while standardizing snapshot structure.

---

## 5. Historical Rendering Changes

All views displaying historical orders now consume self-contained item fields exclusively:
- **Product Title:** Uses `item.title || item.productName || "Product"`.
- **Product Image:** Uses `item.image || item.productImage || item.images[0]`.
- **Variant Information:** Uses `item.variant || [item.color, item.size].filter(Boolean).join(' / ')`.
- **Product SKU:** Displays `SKU: {item.sku}` when present.
- **COGS / Financials:** Directly uses `Number(item.cost)` from snapshot, avoiding reliance on `productCostMap`.
- **Zero Product Lookups:** No historical view executes `db.collection('products').doc(...)` to display past orders.

---

## 6. Product Deletion Behavior

- **Endpoint:** `DELETE /api/products/[id]`
- **Mechanism:** True Firestore document deletion (`await productRef.delete()`).
- **Catalog Impact:** The product document is permanently removed from the `products` collection. It completely disappears from the active catalog and product lists.
- **No Soft Deletion / No Archiving:** No `isArchived` flag or shadow retention. The document genuinely ceases to exist.
- **Historical Orders Unaffected:** Because historical orders contain immutable self-contained snapshots, deleting the product document has zero impact on order display, print views, or financial records.

---

## 7. Firebase Storage Image Policy

### Retention Policy:
1. When a product document is permanently deleted from Firestore, its underlying Firebase Storage image files are **NOT deleted**.
2. Historical order items retain direct download URLs pointing to these Storage assets.
3. As a result, historical orders continue loading their original purchase images without broken links or 404 errors.
4. Storage cleanup routines (if any) must never delete images referenced by historical order snapshots.

---

## 8. Existing-Order Migration Results

The migration utility [`src/utils/migrateOrderProductSnapshots.js`](file:///d:/dashboard/Dashboard-ecommerce/src/utils/migrateOrderProductSnapshots.js) was built and executed.

### Migration Invariants Enforced:
1. **Never alter order totals:** `subtotal`, `shipping`, `discount`, `total` remain identical.
2. **Never replace historical order price:** Historical price is preserved exactly as ordered.
3. **Never alter stock:** No inventory adjustments during migration.
4. **Never alter status or payment:** `status`, `payment.paid`, `payment.fullyPaid` untouched.
5. **Never alter quantities or returnedQty:** `qty` and `returnedQty` preserved.

---

## 9. Unrecoverable Historical Records Handling

When an existing historical order references a product ID that was **already deleted before this fix**:
- The migration tool does **not** invent fake product titles, fake prices, or fake COGS.
- It preserves whatever fields already exist on the order item (e.g. `item.title`, `item.price`, `item.qty`).
- If required fields (e.g. `cost`, `image`) cannot be recovered from the order or catalog, it logs:
  ```json
  {
    "status": "UNRECOVERABLE HISTORICAL FIELD",
    "orderId": "<ORDER_ID>",
    "productId": "<DELETED_PRODUCT_ID>",
    "missingFields": ["cost", "image"]
  }
  ```
- This prevents silent data corruption or hallucinated financial metrics.

---

## 10. PDS1–PDS12 Automated Test Results

Executed via automated test suite [`scratch/test_product_deletion_snapshot.mjs`](file:///d:/dashboard/Dashboard-ecommerce/scratch/test_product_deletion_snapshot.mjs):

| Test ID | Scenario / Assertion | Result |
|---|---|:---:|
| **PDS1** | Order item contains complete self-contained snapshot and renders without product reads | **PASS** |
| **PDS2** | Changing product name to "Premium Hoodie" leaves old order displaying "Hoodie" | **PASS** |
| **PDS3** | Changing product price to 900 leaves historical order price at 750 | **PASS** |
| **PDS4** | Changing product cost to 500 leaves historical order cost at 400 | **PASS** |
| **PDS5** | Changing product image to Image B leaves historical order with Image A | **PASS** |
| **PDS6** | Product document permanently deleted; old order renders complete purchase snapshot | **PASS** |
| **PDS7** | Historical order continues to load image from persistent Storage URL after product deletion | **PASS** |
| **PDS8** | Website order contains complete authoritative snapshot that survives product deletion | **PASS** |
| **PDS9** | Manual order authoritatively snapshots catalog items and custom items independently | **PASS** |
| **PDS10** | Order accurately preserves variant "Black / XL" even after product is modified or deleted | **PASS** |
| **PDS11** | Migration backfills missing snapshot fields without mutating price, totals, or order status | **PASS** |
| **PDS12** | Migration on already-deleted product does not crash and reports UNRECOVERABLE HISTORICAL FIELD | **PASS** |

**PDS Total: 12 / 12 PASS (100%)**

---

## 11. Regression Test Results

### Phase 2A — Stock Integrity Regression (T1–T13)
- T1 (Normal order deduction): **PASS**
- T2 (Order cancellation stock restoration): **PASS**
- T3 (Double cancellation idempotency): **PASS**
- T4 (Multiple variants of same product): **PASS**
- T5 (Multiple products cancellation): **PASS**
- T6 (Payment rejection auto-cancellation): **PASS**
- T7 (Delete pending order blocked): **PASS**
- T8 (Delete confirmed order blocked): **PASS**
- T9 (Delete cancelled order succeeds): **PASS**
- T10 (Concurrent product edit does not overwrite stock): **PASS**
- T11 (Manual order valid variant stock deduction/restoration): **PASS**
- T12 (Manual order invalid variant rejected): **PASS**
- T13 (Concurrent checkout oversell prevention): **PASS**
**Phase 2A Total: 13 / 13 PASS (100%)**

### Phase 2B — Checkout Security Regression (S1–S18)
- S1 through S18 (Price/shipping/discount server authority, state machine transitions, deposit enforcement, role auth): **PASS**
**Phase 2B Total: 18 / 18 PASS (100%)**

### Order Quick Actions Regression (QA1–QA32)
- QA1 through QA32 (Confirm, Ship, Deliver, Cancel confirmation safety, Partial Return, cross-action race locking): **PASS**
**Quick Actions Total: 32 / 32 PASS (100%)**

---

## 12. Conclusion & Summary

1. **True Permanent Deletion:** Admins can permanently delete products from the catalog. The product document in Firestore is deleted immediately.
2. **Immutable Historical Orders:** Orders are self-contained snapshots. Old orders retain complete title, image, price, cost, variant, and SKU data without reading the catalog.
3. **No Storage Breakage:** Storage image assets are retained, preventing broken image links on historical receipts.
4. **Resilient Returns & Cancellations:** Returns and cancellations on historical orders execute cleanly even if the referenced product has been permanently deleted.
