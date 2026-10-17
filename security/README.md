# Production security rollout

The application patch is local until the dashboard is deployed. No live records or emails were changed during verification.

## Rules audit status

The live Firestore/Storage audit could not run: local FIREBASE_PRIVATE_KEY is missing or unusable. Run `node --env-file=.env.local scripts/audit-firebase-rules.mjs` with the production service-account credentials and Rules read permission. This command only reads deployed rules and saves them in security/deployed-*.rules. Do not commit credentials.

`firestore.rules` is a restricted baseline for sensitive collections, NOT a drop-in replacement for this store's complete rules. Merge it with the actual storefront collection rules, removing overlapping broad allows: Firebase combines matching allows with OR. In particular, a broad authenticated-user write must not override the users write denial. Preserve required storefront customer-owned reads only after verifying ownership fields in the storefront repository. Review products, categories, offers, leads, productStats, activePresence and cities separately. Deny client access to _rateLimits. Server Admin operations bypass these rules.

`storage.rules` permits public product/category image reads and limits writes to active staff and supported images under 10MB. Verify actual upload paths, cross-service Firestore access permissions, and any storefront uploads before release. Test rules in the Firebase emulators and deploy through the production Firebase configuration. This repository has no existing Firebase deployment configuration.

IMPORTANT: Until users rules prohibit browser role/status changes and broad rules are removed, database-role authorization is not sufficient against an attacker who can edit their profile. Deploy the reviewed rules alongside the application patch. Check production logs for prior access to /api/inspect, /api/users/cleanup and /api/leads/send-offer.

## Access policy

- Users (all methods), cleanup and finance: active admin only.
- Products, categories, manual orders, order updates/deletes and offer email: active admin or worker.
- /api/inspect: permanently returns 404 without database access.
- POST /api/orders remains the public storefront checkout endpoint; it is not a staff operation. Checkout financial validation is a separate follow-up.
- Revoked tokens are rejected; each privileged API reads the current user profile instead of trusting cached role claims. Missing or inactive profiles are denied.
- Staff user creation uses Admin Auth and preserves the administrator's session. User edits use server APIs. Self-demotion, self-deactivation and self-deletion are refused.

## Cleanup

POST /api/users/cleanup with an admin bearer token and `{}` defaults to preview. It fully paginates Auth and Firestore. Review the returned uids. Execution requires `{ "preview": false, "uids": ["reviewed-uid"] }`, at most 200 IDs per call. Every candidate is rechecked against Auth and deleted with a Firestore update-time precondition. It never deletes Auth accounts. Do not run cleanup as part of deploying this patch.

## Email limits

Offer requests require a matching existing lead and product. Price/title come from the database; client prices are ignored. Limits are shared through Firestore transactions: 100/hour globally, 20/hour per staff user, and one email per recipient per 10 minutes. Failed attempts after reservation consume a slot. Old fixed-key limiter records are reused. Failed email delivery returns failure rather than marking the lead offered.

## Verification

Run `node --experimental-vm-modules --test tests/security.test.mjs` and `npm run build`. Tests use mocked Auth/Firestore and never send email or modify production. Live rules and authenticated UI smoke tests still require the production credentials/test accounts.
