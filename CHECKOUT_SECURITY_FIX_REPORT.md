# Phase 2B — Checkout Security & Order State Integrity Fix Report

**Report Date:** 2026-10-06  
**Scope:** Public Checkout Security, State Machine Validation, and Sensitive Mutation Authorization (`ORD-MONEY-004`, `ORD-SEC-007`, `ORD-SEC-012`).  
**Audit Reference:** `PRODUCTS_ORDERS_AUDIT.md`  

---

## 1. Files Modified

| File | Changes Made & Rationale |
|---|---|
| `src/app/api/orders/route.js` | **1. Authoritative Checkout (`ORD-MONEY-004`, `ORD-SEC-007`):** Refactored `POST /api/orders` to completely strip arbitrary client input spreading (`{ ...orderData }`). Explicitly sanitizes and constructs order document server-side. Ignores client-supplied `item.price` (uses server Firestore prices/costs), looks up authoritative shipping from `cities` collection, validates promotional coupons in `offers` collection, computes authoritative subtotal/discount/shipping/total, enforces initial status as `pending`, and enforces unverified payment states (`paid: false`, `fullyPaid: false`, `verified: false`).<br>**2. Input & Quantity Pre-Validation:** Rejects negative/decimal/malformed/extreme quantities and negative client totals before transactions start.<br>**3. Order State Machine (`ORD-SEC-012`):** In `PATCH /api/orders`, implemented strict status transition validation. Forbids transitioning out of terminal `delivered` and `cancelled` states. Blocks `shipped -> cancelled` to prevent fake inventory while items are in transit with courier. Validates deposit verification before `pending -> confirmed` for online payments.<br>**4. Admin Authorization on Deletion (`ORD-SEC-007`):** In `DELETE /api/orders`, added strict check requiring `authUser.role === 'admin'`. Non-admin roles (e.g., workers) receive HTTP 403 Forbidden. |
| `src/app/api/orders/manual/route.js` | Stabilized in Phase 2A: Preserves explicit `variantId` and rejects invalid variant selections. |
| `src/app/api/products/[id]/route.js` | Stabilized in Phase 2A: Decouples metadata saves from variant inventory arrays. |
| `src/app/products/edit/[id]/page.js` | Stabilized in Phase 2A: Tracks variant modifications to avoid sending stale inventory in metadata edit requests. |

---

## 2. Authoritative Checkout Calculation Flow

```mermaid
graph TD
    ClientReq[Client Sends Items & Delivery Info] --> ServerValidate[Server Pre-Validation: Qty integer > 0, Totals >= 0]
    ServerValidate --> TxStart[Firestore Transaction Begins]
    TxStart --> ReadProducts[Read Authoritative Products from DB]
    TxStart --> ReadShipping[Read Delivery City Fee from 'cities' Collection]
    TxStart --> ReadOffers[Read & Validate Coupon Code from 'offers' Collection]
    ReadProducts --> CalcSubtotal["authoritativeSubtotal = sum(item.serverPrice * item.qty)"]
    ReadOffers --> CalcDiscount["authoritativeDiscount = Validated Promo Discount (% or fixed)"]
    ReadShipping --> CalcShipping["authoritativeShipping = Server City Fee"]
    CalcSubtotal --> CalcTotal["authoritativeTotal = max(0, Subtotal - Discount + Shipping)"]
    CalcDiscount --> CalcTotal
    CalcShipping --> CalcTotal
    CalcTotal --> SanitizeDoc["Build Sanitized Order: status='pending', paid=false, sanitized items & totals"]
    SanitizeDoc --> AtomicWrite[Atomic Write Order & Deduct Product Stock]
```

---

## 3. Allowed Order Status Transition Matrix

| Current Status | Allowed Target Statuses | Disallowed / Blocked Transitions | Rationale / Enforcement |
|---|---|---|---|
| **`pending`** | `confirmed`, `cancelled` | `shipped`, `delivered`, terminal reversal | Must be confirmed before shipping. For online payment, deposit must be verified before confirmation. Cancellation safely restores inventory. |
| **`confirmed`** | `shipped`, `cancelled` | `pending`, `delivered` | Backward transitions blocked. Direct leap to `delivered` blocked (must ship first). Cancellation restores inventory. |
| **`shipped`** | `delivered` | `cancelled`, `confirmed`, `pending` | **Blocked `shipped -> cancelled`:** Items are physically with the courier. Immediate database cancellation creates fake warehouse inventory. Requires dedicated return-from-courier workflow. |
| **`delivered`** | *None (Terminal)* | `pending`, `confirmed`, `shipped`, `cancelled` | Financials and COD collections are finalized. Ordinary status APIs cannot reopen or cancel delivered orders. Returns must use dedicated return workflow. |
| **`cancelled`** | *None (Terminal)* | `pending`, `confirmed`, `shipped`, `delivered` | Cancelled orders cannot be reopened arbitrarily through the status API. Reopening requires a dedicated re-reservation flow. |
| **`payment_rejected`** | *None (Terminal)* | Any | Terminal rejection state. |

---

## 4. Authorization Rules

1. **Storefront Public Checkout (`POST /api/orders`):**
   - Publicly accessible.
   - Zero trust in client calculations.
   - Client cannot set status, paid state, or authoritative pricing.
2. **Order Management (`PATCH /api/orders`):**
   - Authenticated users (`admin`, `worker`) through `verifyAuth`.
   - Constrained by the state machine matrix above.
3. **Permanent Order Deletion (`DELETE /api/orders`):**
   - **Admin Only (`authUser.role === 'admin'`).**
   - Workers attempting deletion receive **HTTP 403 Forbidden**.
   - Active orders (`pending`, `confirmed`, `shipped`) cannot be deleted (HTTP 400 — must cancel first).
   - Delivered orders cannot be deleted (HTTP 403).
   - Only cancelled orders can be permanently deleted by Admins.

---

## 5. Security Test Results (S1 – S18)

All 18 security tests were executed via the automated test suite in `scratch/test_phase2b_security_and_regression.mjs`.

| Test | Attack / Input | Expected | Actual | Result |
|---|---|---|---|---|
| **S1 — Fake Price** | Product price = 500 EGP. Client sends `items[0].price = 1`. | Server uses 500 EGP. Order doc contains price: 500, subtotal: 500. | Server price applied: 500. Subtotal: 500. Client value ignored. | **PASS** |
| **S2 — Fake Subtotal** | 2 items @ 500 EGP (Real subtotal = 1000). Client sends `totals.subtotal = 1, totals.total = 1`. | Server calculates 1000 EGP. Stored subtotal: 1000, total: 1000. | Calculated subtotal: 1000. Stored total: 1000. Client totals overridden. | **PASS** |
| **S3 — Fake Shipping** | Destination = Cairo (Real shipping = 80 EGP). Client sends `totals.shipping = 0`. | Server looks up Cairo in `cities`, applies 80 EGP shipping. | Server looked up Cairo in `cities`, applied 80 EGP shipping. Total: 180. | **PASS** |
| **S4 — Fake Discount** | No promo code. Client sends `totals.discount = 1000, totals.total = 0`. | Discount rejected/ignored (discount = 0). Order does not become free. | Discount set to 0. Total remained 1000. Order did not become free. | **PASS** |
| **S5 — Valid Discount** | Active offer `SUMMER20` (20% off all items). Subtotal = 1000 EGP. | Server validates offer in `offers`, applies 200 EGP discount. Total = 800 EGP. | Server applied 200 discount. Stored total: 800. Coupon logged. | **PASS** |
| **S6 — Fake Delivered Status** | Client passes `status: "delivered"` in public checkout payload. | Server forces initial status to `pending`. | Server ignored client status. Stored status: `pending`. | **PASS** |
| **S7 — Fake Payment** | Client passes `payment: { paid: true, fullyPaid: true, verified: true }`. | Server forces payment flags to `false`. | Stored `paid: false`, `fullyPaid: false`, `verified: false`. | **PASS** |
| **S8 — Pending → Confirmed** | Valid COD order in `pending` transitioned to `confirmed`. | Transition allowed. Order status updated. | Allowed. Status transitioned to `confirmed`. | **PASS** |
| **S9 — Pending → Shipped** | Direct API call attempting `pending → shipped` without confirmation. | Rejected with state machine validation error. | Rejected with error: `Invalid order status transition from "pending" to "shipped"`. | **PASS** |
| **S10 — Pending → Delivered** | Direct API call attempting `pending → delivered`. | Rejected with state machine validation error. | Rejected with error: `Invalid order status transition from "pending" to "delivered"`. | **PASS** |
| **S11 — Confirmed → Shipped** | Valid confirmed order transitioned to `shipped`. | Transition allowed. Status becomes `shipped`. | Allowed. Status transitioned to `shipped`. | **PASS** |
| **S12 — Confirmed → Delivered** | Direct API call attempting `confirmed → delivered` without shipping. | Rejected with state machine validation error. | Rejected with error: `Invalid order status transition from "confirmed" to "delivered"`. | **PASS** |
| **S13 — Shipped → Delivered** | Shipped order transitioned to `delivered`. | Transition allowed. Auto-collection applied for COD. | Allowed. Status transitioned to `delivered`. | **PASS** |
| **S14 — Delivered → Pending** | Reversal attempt from terminal `delivered` status back to `pending`. | Rejected. Delivered is terminal state. | Rejected with error: `Cannot change status of a delivered order. Delivered is a terminal state...`. | **PASS** |
| **S15 — Cancelled → Confirmed** | Reopening attempt from terminal `cancelled` status back to `confirmed`. | Rejected. Cancelled orders cannot be reopened through status API. Stock unchanged. | Rejected with error: `Cannot reopen a cancelled order through the status API.`. Stock untouched. | **PASS** |
| **S16 — Worker Permanent Delete** | Authenticated worker (`role: "worker"`) calls `DELETE /api/orders`. | Rejected with HTTP 403 Forbidden. Order document remains intact. | Rejected with HTTP 403 (`Forbidden: Admin authorization required`). Order remains. | **PASS** |
| **S17 — Admin Delete Cancelled Order** | Authenticated admin (`role: "admin"`) calls `DELETE /api/orders` on cancelled order. | Allowed with HTTP 200. Order document deleted. Stock remains unchanged. | Allowed with HTTP 200. Order removed from database. Stock untouched. | **PASS** |
| **S18 — Malformed Financial Values** | Payloads with: negative shipping (-50), negative discount (-20), negative qty (-2), zero qty (0), decimal qty (1.5), NaN qty, large qty (999999). | All malformed payloads safely rejected. Zero orders created. Zero stock mutations. | All 7 malformed payloads rejected with validation errors. Product stock intact at 10. | **PASS** |

---

## 6. Phase 2A Stock Regression Results (T1 – T13)

All 13 regression tests were executed in the exact same runner to ensure zero regressions to the Phase 2A stock invariants:

| Test | Description | Result |
|---|---|---|
| **T1** | Normal Order (Stock 10 → 7, `totalStock` 7) | **PASS** |
| **T2** | Cancel Order (Stock 7 → 10, `totalStock` 10) | **PASS** |
| **T3** | Double Cancel Idempotency (Stock stays 10, never 13) | **PASS** |
| **T4** | Multiple Variants Same Product (Red & Blue restore correctly, `totalStock` = 20) | **PASS** |
| **T5** | Multiple Products Restore Correctly | **PASS** |
| **T6** | Payment Rejection Restores Stock Once | **PASS** |
| **T7** | Delete Pending Blocked with HTTP 400 | **PASS** |
| **T8** | Delete Confirmed Blocked with HTTP 400 | **PASS** |
| **T9** | Delete Cancelled Allowed for Admin with HTTP 200 | **PASS** |
| **T10** | Concurrent Product Metadata Edit Protected | **PASS** |
| **T11** | Manual Order Valid Variant Deducts & Restores Accurately | **PASS** |
| **T12** | Manual Order Invalid Variant Rejected Safely | **PASS** |
| **T13** | Concurrent Checkout (1 succeeds, 1 fails, 0 overselling) | **PASS** |

**Regression Suite Result: 13/13 PASS (100%)**

---

## 7. Business-Rule Ambiguities Discovered

1. **`shipped → cancelled` Courier Returns:**
   - In physical operations, goods marked as `shipped` are in possession of shipping couriers.
   - If an order is cancelled or customer refuses delivery at the door, the item does not immediately reappear on warehouse shelves until the courier physically returns the package to the merchant.
   - Per Section 9, normal status cancellation from `shipped` is blocked.
   - **Recommendation for Next Phase:** Implement a dedicated `return_from_courier` / `courier_failed_delivery` reconciliation workflow with separate courier tracking before restoring warehouse stock.

2. **Personalized Offers Scope:**
   - Offers in the `offers` collection support `isPersonal` with `personalEmail`.
   - When present, the server validates `customerEmail === offer.personalEmail`. If customers place an order using a different email from the one that received the coupon, the server safely rejects it.
