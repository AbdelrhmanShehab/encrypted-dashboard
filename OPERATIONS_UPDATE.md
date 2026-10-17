# Store operations update

## What changed

- Refunds & Returns: returned-item list, customer/order links, simple payment filters, and an admin-only form recording the total already refunded, payment status, method and notes. Payment changes are saved with an audit history. This does not transfer money.
- Product editing: three clearly explained price fields: sale price, original price and product cost. Invalid prices are rejected. A removed category must be replaced before saving.
- Product categories: filters use the current category collection. Old category names stored on products appear under Uncategorized / deleted category; they no longer recreate deleted filter options.
- Recent carts: rolling 24-hour window, automatic minute refresh, live updates, shopper/session deduplication, and order reconciliation so a completed checkout stops appearing as abandoned.
- Leads: consistent cart/view/click classification, newest/oldest sorting, latest-record grouping per shopper/product, and suppression of archived or already-converted activity.
- Customer profiles: visible links to individual orders and all orders for the selected customer, using the same identity rules on both pages.
- Product statistics: separate product IDs, authoritative order-based sales, returned-unit subtraction, proportional discount allocation, no shipping in product revenue, a Delivered / Include pending orders switch, and Excel export matching the current filters and sales view.
- Help icons: click/tap explanations in plain language, keyboard access, Escape/outside-click dismissal, and unclipped popups.
- Archiving: admin-only, bounded transactions, preserved source records and original snapshots, new reporting-period markers, archive history and downloads. No deletion is performed. Orders/products/customers remain unchanged.

## Storefront tracking

Approved code changes also exist in `D:\hedoomyy`:

- Product-page view events after authentication state settles.
- Stable browser-session event IDs, server deduplication and bounded optimistic retries.
- Product statistics stored separately for each reporting period, preserving archived counters.
- Known-user product interests and anonymous session-based cart tracking.
- Cart intent survives later views while recent; old carts do not remain active forever.
- REST updates merge the changed fields instead of overwriting whole lead documents.
- Six isolated tracking tests and `npm run test:tracking`.

Both repositories need deployment for the complete tracking changes to take effect. A completed guest cart without an email cannot be matched to an order that has no session identity; its cart still expires after 24 hours.

## Explicit limits and decisions

- No production database records were changed during this task. Archiving is implemented in code only, as requested.
- The two pending test orders were skipped because the user already deleted them.
- Checkout was left unchanged at the user's request. It currently has no personalized-code entry field. Offer emails tell the customer to contact staff; the dashboard explains the manual step.
- SMTP connection and account login were verified without sending an email. No customer received a test message.
- Existing deployments still require valid Firebase Admin credentials for refund recording and archive APIs. The local private key is missing; this does not prevent building or mocked tests.
- The files in `security/` remain proposed rule changes, not a complete deployable replacement for the storefront's actual Firebase rules. Review overlapping broad allows before enabling archive/payment-history storage. Archives and refund histories must not be publicly writable.
- Legacy engagement counts cannot be proven accurate from aggregate counters alone. The new tracking fixes apply after deployment; archiving starts a new reporting period without destroying the old data.

## Validation

- Dashboard: `node --experimental-vm-modules --test tests/security.test.mjs tests/store-operations.test.mjs` (46 tests).
- Storefront: `npm run test:tracking` (6 tests).
- Storefront TypeScript: `node node_modules/typescript/bin/tsc --noEmit --incremental false`.
- Production builds checked separately in both repositories.

## Business Overview update

- Net item profit uses the order selling price minus cost for each piece kept, with a visible quantity x unit profit breakdown (3 x 150 = 450 EGP). Price changes and removed products retain their order history; missing costs are called out and excluded from profit.
- Gross sales is product price x original quantity, excluding shipping, before returns and order discounts. Returns are deducted once in reconciliation. Separate cards show business expenses, return value, and expenses plus return value. Refund payment completion remains on the Refunds page.
- Customer and order tables include Egypt-time dates, newest/oldest sorting and recent-date filters. Excel mirrors the financial totals and includes the dates. Loading/read errors do not display misleading zero totals.
- Cash area has only Cash, V Cash, Bank account, Shipping company, Money outside and New cash. New cash atomically increases the chosen account and saves an idempotent entry. Money outside changes no balances; Delete hides the entry while retaining its history. Balance replacement checks for stale edits and writes an audit record. Legacy stored balances are preserved.
- Help icons explain the summary, columns, date filters, export, forms, balances and cash entries in simple language.
- New cash APIs are admin-only. No live records were edited and no rules were deployed. Local Firebase Admin credentials are still required to exercise live financial writes. The restricted rules baseline is not a complete storefront rules replacement.
- Validation: all 63 automated tests passed, including calculation examples, removed products, page rendering, authorization, invalid amounts, cash retries and stale balance conflicts. Final Next.js production build passed.
