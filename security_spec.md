# Security Specification & Hardening Audit — Aani Multi Cuisine POS

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every Firestore path not explicitly matched is denied (`allow read, write: if false;`).
2. **Verified Email Identity**: Only Google-authenticated users with `request.auth.token.email_verified == true` can read or mutate restaurant records.
3. **Zero Self-Assigned Roles**: Non-admin users cannot create `/admins/{uid}`, cannot elevate their own `role` or permission flags on `/users/{uid}`, and can only claim `/users/{uid}` if an exact matching `/staff_invites` document was created by an Owner/Admin.
4. **Bootstrapped Admin**: `jrsxerox1@gmail.com` (with `email_verified == true`) is authorized as Owner/Admin without relying on client custom claims.
5. **PII Isolation**: `/users/{uid}` is readable only by its owner (`uid == request.auth.uid`) or Admin. `/staff_invites/{inviteId}` is readable only by Admin or the exact invited verified email (`resource.data.email == request.auth.token.email`). Operational roster `/staff_directory/{staffId}` stores no email/phone PII.
6. **Temporal Integrity**: `createdAt` and `updatedAt` timestamps on validated documents must match `request.time` (Firestore `serverTimestamp()`), and `createdAt` is immutable on update.
7. **Terminal State Protection**: Completed or Cancelled orders cannot be modified by non-Admin staff.
8. **Path ID & String Size Guarding**: All document IDs are validated with `isValidId()`, and every string field enforces explicit `.size()` bounds.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Order Read**: `GET /orders/1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `GET /orders/1` with `email == 'jrsxerox1@gmail.com'` and `email_verified == false` -> `PERMISSION_DENIED`.
3. **Self-Assigned Owner Escalation**: Non-admin creates `/users/{uid}` with `role: 'Owner'` without matching invite -> `PERMISSION_DENIED`.
4. **Role Escalation via Update**: Waiter updates `/users/{uid}` with `{ role: 'Owner', canCancelBill: true }` -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['fullName', 'updatedAt'])`).
5. **Shadow Ghost Field Injection**: Staff creates `/orders/99` with extra field `isAdminApproved: true` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
6. **PII Cross-User Read**: Waiter reads `/users/otherUid` -> `PERMISSION_DENIED`.
7. **Other User Invite Scraping**: Waiter lists `/staff_invites` belonging to another email -> `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: Create `/orders/invalid$id*1500chars` -> `PERMISSION_DENIED` (`isValidId()`).
9. **Client Timestamp Forgery**: Create `/orders/100` with client-forged `createdAt` != `request.time` -> `PERMISSION_DENIED`.
10. **Terminal Order Tampering**: Cashier attempts to update `/orders/1` whose `status` is `'Completed'` -> `PERMISSION_DENIED`.
11. **Waiter Unauthorized Settings Overwrite**: Waiter attempts to change `gstin` or `default_gst_rate` in `/settings/1` -> `PERMISSION_DENIED`.
12. **Blanket Unscoped List Query**: Non-staff authenticated user lists `/orders` without workspace membership -> `PERMISSION_DENIED`.
