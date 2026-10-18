# Dashboard help icons

- Scope: dashboard only. The storefront checkout/account security and validation fixes remain separate; no storefront help notes were added.
- Info icons explain pricing, stock, variants, order/payment status, returns/refunds, sales/profit/cash, filters, exports, historical reconciliation, permissions and archives. Notes are also added to form fields, table columns and shared metric cards.
- Notes use short Egyptian Arabic, with occasional mild humour. Payment, permission and destructive-action instructions stay direct. The dashboard's main labels stay in English.
- Definitions depend on the page: gross sales differs from Product Stats revenue, product cost differs from an expense amount, and product/account/order status has a different meaning. New Cash and Money Outside have separate definitions and effects.
- Tap/click to open, use Escape or tap outside to close. The close button returns focus. Notes use Arabic RTL text, stay outside clipped tables, and can scroll on small screens. Help buttons do not submit forms, toggle checkboxes, sort a column or navigate a link.
- Reviewed copy is in src/utils/egyptianHelp.js. Add a reviewed definition when introducing another unclear term. Do not infer financial definitions from a label alone.
- Validation includes reviewed-copy coverage, context differences, prevention of nested interactive controls, Arabic popup rendering, and click/focus/viewport behavior. The complete dashboard suite has 80 passing tests.
