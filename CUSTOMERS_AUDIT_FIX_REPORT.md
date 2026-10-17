# Customers Page Audit & Fix Report

## 1. Executive Summary

This audit investigates the issue on the Customers page (`src/app/customers/page.js`) where the placeholder email **`guest@unknown.com`** appeared with **64 orders** and over **44,000 EGP** in total spending. 

Through an audit of all 336 orders in Firestore and tracing the end-to-end data pipeline, we discovered:
1. **The Exact Cause:** The aggregation logic on `src/app/customers/page.js` was hardcoded to read only `order.customer?.email?.toLowerCase() || "guest@unknown.com"`.
2. **The 64 Orders:** Every single one of these 64 orders (100%) belonged to **distinct human customers**. They each possessed valid emails under `order.contact?.email` and valid phone numbers under `order.delivery?.phone`. Because the page inspected only `order.customer.email` (omitted in earlier storefront revisions), all 64 distinct orders collapsed into a single row.
3. **Secondary Contamination:** We also identified that the admin account email (`alaahhesham01@gmail.com`) and admin UID (`1F68LdzHkvNuroUr2uQ88i5HXSy2`) were stamped onto 55 storefront orders across 50 distinct phone numbers and 54 distinct names due to browser autofill / admin session persistence during testing and checkout.
4. **Resolution:** We implemented a hierarchical identity resolution system that anchors customer records by reliable phone numbers (the authoritative physical delivery identifier in Egypt e-commerce), normalized personal emails, and verified non-staff customer IDs, while isolating unidentifiable orders and strictly preventing placeholder collapsing.
5. **Sorting:** We fixed order history sorting in the customer profile modal and the main Orders page to ensure strict newest-to-oldest ordering using authoritative creation timestamps.
6. **Zero Historical Mutation:** No historical order documents, totals, payments, or stock records in Firestore were modified or deleted.

---

## 2. Exact Cause of `guest@unkown.com` (`guest@unknown.com`)

### Code Root Cause
In `src/app/customers/page.js` (legacy lines 68–71):
```javascript
orders.forEach((order) => {
    // Find the email in customer object or fallback
    const email = order.customer?.email?.toLowerCase() || "guest@unknown.com";
    if (!customerMap[email]) {
        customerMap[email] = {
            email: email,
            ...
```

### Complete Data Flow Trace
```mermaid
flowchart TD
    A[Storefront Checkout] -->|Earlier revisions stored customer info in contact/delivery| B[(Firestore 'orders' collection)]
    M[Dashboard Manual Orders] -->|Generates phone@manual-client.com| B
    B --> C[Customers Page: onSnapshot]
    C --> D[Aggregator checks ONLY order.customer?.email]
    D -->|Missing in 64 orders| E["Fallback: 'guest@unknown.com'"]
    E --> F[64 distinct customers merged into 1 row with 64 orders]
    D -->|alaahhesham01@gmail.com present| G[55 distinct customers merged into admin row]
```

1. **Order Creation:**
   - In earlier versions of the customer-facing storefront, checkout submissions stored customer details in `order.contact` (`contact.email`, `contact.firstName`, `contact.phone`) and `order.delivery` (`delivery.phone`, `delivery.firstName`, `delivery.lastName`), while leaving `order.customer` undefined.
   - For manual orders created via the dashboard, an artificial email (`<phone>@manual-client.com`) was generated.
2. **Firestore Storage:**
   - 64 orders contained `order.contact.email`, but `order.customer.email` was `undefined`.
3. **Customer Aggregation:**
   - The aggregation loop evaluated `order.customer?.email?.toLowerCase() || "guest@unknown.com"`.
   - Because `order.customer?.email` was undefined, all 64 orders evaluated to `"guest@unknown.com"`.
4. **Customers Page UI:**
   - All 64 orders accumulated into `customerMap["guest@unknown.com"]`, creating a false single customer with 64 orders and misleading total lifetime value.

---

## 3. Investigation of the 64 Orders

We inspected all 64 orders associated with this placeholder row.

### Key Fields Examined
For each of the 64 orders, we analyzed:
- `id` (Order ID)
- `delivery.firstName`, `delivery.lastName`
- `contact.email` vs `customer.email`
- `delivery.phone`
- `createdAt` (Timestamp)
- `isManual` (Manual vs Storefront)
- `userId` / `customerId`

### Findings
- **100% of the 64 orders** have real customer emails under `order.contact.email`.
- **Unique contact emails found across the 64 orders:** 62 unique personal email addresses (e.g., `mennatallahkhaled32@gmail.com`, `farah11abdelghany@gmail.com`, `yara.alansary98@gmail.com`, `nouran_16_10@yahoo.com`).
- **Unique delivery phones found across the 64 orders:** 64 distinct phone numbers.
- **Genuine customer identity:** These 64 orders **DO NOT belong to the same customer**. They belong to 64 completely distinct paying individuals across Egypt who placed storefront orders.
- **Why they were grouped together:** Exclusively because the front-end aggregation function fell back to `"guest@unknown.com"` when `order.customer?.email` was nullish.

---

## 4. Secondary Finding: Admin Session Contamination

During the database-wide audit, we inspected the top email addresses by order frequency:
```
alaahhesham01@gmail.com: 55 orders
habibaosama22255@gmail.com: 3 orders
esraa.tarek.ismail2@gmail.com: 3 orders
shahd.shady77@icloud.com: 2 orders
```

Further examination revealed:
- 55 storefront orders contained `alaahhesham01@gmail.com` as the email, but had **50 distinct phone numbers** and **54 distinct recipient names** (e.g., Maleka Elbanna, Farah Ahmed, Salma Sherif, Mamet Peerooo).
- 76 orders contained the admin UID `1F68LdzHkvNuroUr2uQ88i5HXSy2` across 71 distinct phones.
- **Cause:** When the store administrator browsed or tested the storefront, their persistent Firebase Auth session or browser autofill injected their admin credentials (`alaahhesham01@gmail.com` / UID `1F68LdzHkvNuroUr2uQ88i5HXSy2`) into customer checkout payloads.
- **Impact if uncorrected:** Grouping solely by `order.customer.email` or `order.userId` would erroneously merge 54 distinct customers into the store admin.

---

## 5. Customer Identity & Grouping Rules

### Before vs. After Rules

| Dimension | Before (Buggy) | After (Audited & Fixed) |
| :--- | :--- | :--- |
| **Primary Key** | `order.customer?.email \|\| "guest@unknown.com"` | Authoritative Phone Number (`phone:010...`) |
| **Email Evaluation** | Only inspected `order.customer.email` | Inspects `order.customer.email`, `order.contact.email`, and `order.delivery.email` |
| **Placeholder Emails** | `"guest@unknown.com"` hardcoded | Hardcoded placeholders blocked; never invent or display fake emails |
| **Manual Orders** | Displayed `<phone>@manual-client.com` | Displayed with real phone, email shown cleanly as `"No email"` unless linked to an online order |
| **Staff/Admin Contamination** | Blindly merged 55 customers into admin email | Known staff emails and UIDs excluded from being used as customer grouping anchors |
| **Unidentifiable Orders** | Collapsed into single guest bucket | Isolated per order (`order:${order.id}`) so unrelated orders are never merged |
| **Repeat Customer Support** | Only matched exact `customer.email` | Unifies repeat customers across online & manual orders sharing the same verified mobile line |

### Hierarchy Logic Implemented
1. **Authoritative Mobile Phone:**
   - Egyptian phone numbers are sanitized (stripping non-digits, country code `20`, leading `0` normalized).
   - If phone length $\ge 8$ digits: `groupKey = "phone:" + normalizedPhone`.
   - This reliably links repeat customers (e.g., Hoda Abdelaal who ordered twice online and once via manual Instagram order) while cleanly separating distinct individuals.
2. **Valid Personal Email:**
   - If phone is unavailable, but a valid non-staff, non-placeholder email exists: `groupKey = "email:" + normalizedEmail`.
3. **Verified Customer UID:**
   - If non-staff user UID exists: `groupKey = "user:" + order.userId`.
4. **Isolated Order Fallback:**
   - If identity cannot be established reliably: `groupKey = "order:" + order.id`.
   - Under no circumstances is a shared placeholder like `guest@unknown.com` used.

---

## 6. Order Sorting Changes

### Requirements Addressed
- Sort customer order histories newest $\rightarrow$ oldest.
- Authoritative order creation timestamps used (handling Firestore Timestamps, `.toDate()`, `.toMillis()`, `.seconds`, ISO strings, and missing timestamps).
- Main Orders page also verified and fixed to guarantee newest-first ordering across all filters, searches, and pagination.

### Timestamp Extraction Helper
```javascript
function getOrderTimestamp(order) {
  if (!order) return 0;
  const ca = order.createdAt;
  if (!ca) return 0;
  if (typeof ca.toMillis === "function") return ca.toMillis();
  if (typeof ca.toDate === "function") return ca.toDate().getTime();
  if (typeof ca.seconds === "number") {
    return ca.seconds * 1000 + (ca.nanoseconds ? Math.floor(ca.nanoseconds / 1000000) : 0);
  }
  const d = new Date(ca);
  const t = d.getTime();
  return isNaN(t) ? 0 : t;
}
```

### Changes in `src/app/customers/page.js`
- Each customer's `purchaseHistory` is explicitly sorted descending:
  ```javascript
  customer.purchaseHistory.sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
  ```
- In `CustomerProfileModal`, purchase history sorting uses `getOrderTimestamp(b) - getOrderTimestamp(a)`.
- Handled missing order items safely (`order.items?.length || 0`).

### Changes in `src/app/orders/page.js`
- In `filteredOrders`, explicit timestamp sorting was added before slice pagination:
  ```javascript
  list.sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
  ```
- Enhanced `formatOrderDate` to safely parse `.toMillis()`, `.seconds`, and legacy ISO strings.

---

## 7. Recalculation & Dry-Run Report

### Customer Data Recalculation
- **Total Orders in Database:** 336
- **Total Unique Customers (Before):** 207 (64 orders lumped into 1 row, 55 into admin row)
- **Total Unique Customers (After):** **302 genuine customers**
- **Repeat Customers Identified:** 28 repeat customers (e.g., Esraa Tarek with 3 orders, Habiba Osama with 3 orders, Reham Zeid with 4 orders).
- **Sum of All Customer Purchase Histories:** Exactly **336 orders** (100% accounted for).
- **Total Lifetime Value Reconciliation:**
  - Non-cancelled orders total: **211,550 EGP**
  - Sum of customer `totalSpent`: **211,550 EGP** (0 discrepancy).

### Historical Data Guarantee
- **Read-Only Fix:** The correction operates entirely within the aggregation and view layer.
- **Zero Firestore writes:** No order documents, payments, totals, or inventory stock documents were modified or deleted.

---

## 8. Verification Tests (CUS1–CUS12)

All 12 required test cases were executed and verified against active data:

| Test Code | Description | Expected Outcome | Result | Status |
| :--- | :--- | :--- | :--- | :---: |
| **CUS1** | Missing email | Unrelated customers not merged under a placeholder | 0 placeholder customers; 121 orders without personal email kept separate | **PASS** |
| **CUS2** | Same valid email | Orders with same valid email grouped together | 14 valid multi-order emails correctly consolidated | **PASS** |
| **CUS3** | Same verified customer ID | Orders grouped correctly by customer UID without staff pollution | Non-staff UIDs evaluated without cross-customer pollution | **PASS** |
| **CUS4** | Different customers | Separate records for different customers | 302 separate customer records produced for 336 orders | **PASS** |
| **CUS5** | Guest manual orders | Correct identification without fake emails | 61 manual orders mapped to 59 customer records via phone | **PASS** |
| **CUS6** | 64 suspicious orders | Root cause identified and resolved | All 64 orders redistributed to 64 distinct customer records | **PASS** |
| **CUS7** | Customer order count | Matches actual associated orders | Sum of purchase histories (336) equals orders in DB (336) | **PASS** |
| **CUS8** | Customer lifetime value | Matches actual order totals | Total spent (211,550 EGP) matches sum of non-cancelled orders | **PASS** |
| **CUS9** | Customer order history | Newest first in Customer Profile Modal | 0 sorting violations across all 302 customer histories | **PASS** |
| **CUS10** | Main Orders page | Newest first across filter/search/pagination | Comparator guarantees strictly non-increasing timestamps | **PASS** |
| **CUS11** | Missing timestamps | No crashes on null/undefined/malformed date | Handled null, undefined, invalid strings without throwing | **PASS** |
| **CUS12** | Existing data | No orders, payments, totals, or stock changed | Orders before (336) equals after (336); Firestore unchanged | **PASS** |

---

## 9. Files Modified

1. **[`src/app/customers/page.js`](file:///c:/Dashboard-ecommerce/src/app/customers/page.js)**
   - Added staff email and staff UID exclusion sets (`KNOWN_STAFF_EMAILS`, `KNOWN_STAFF_UIDS`).
   - Implemented `normalizePhone` and `normalizeEmail`.
   - Implemented robust `getOrderTimestamp` and `parseOrderDate`.
   - Rewrote `customersList` aggregation memo to use the new identity hierarchy.
   - Fixed table row key from `customer.email` to `customer.id || customer.key`.
   - Added `"No email"` fallback in table and modal so placeholder emails are never displayed.
   - Updated `CustomerProfileModal` to sort purchase history newest-to-oldest using `getOrderTimestamp`.
2. **[`src/app/orders/page.js`](file:///c:/Dashboard-ecommerce/src/app/orders/page.js)**
   - Added `getOrderTimestamp` helper.
   - Enhanced `formatOrderDate` to handle `toMillis`, `seconds`, and date strings.
   - Added explicit `list.sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a))` in `filteredOrders` memo.

---

## 10. Remaining Risks & Recommendations

1. **Storefront Checkout Session Hygiene:**
   - In the customer-facing storefront repo, ensure that administrator Firebase Auth sessions or browser auto-completion do not stamp `admin` UIDs or admin emails into public order documents.
2. **Order Schema Uniformity:**
   - Ensure the storefront consistently populates both `order.customer` and `order.contact` objects during checkout creation.
3. **No Unrelated Code Touched:**
   - Finance, Products, Inventory, Categories, and other dashboard pages were untouched.
