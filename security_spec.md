# Bhritak Bandhu — Firestore Security Specification

## 1. Data Invariants
1. **Role & Privilege Isolation**: No client may self-assign `admin` privileges or mutate their `accountType` after registration (only bootstrapped admin can modify account types).
2. **PII Isolation**: Email, phone, physical address, and linked bank account IDs reside exclusively under `/users/{userId}/private/{privateId}` and are readable/writable only by `isOwner(userId)` or `isAdmin()`.
3. **Finalized Payment Immutability**: Once a payment reaches terminal status `Successful` or `Refunded`, no client (including contractors) can modify or delete the payment record.
4. **Append-Only Audit Trails**: `/paymentEvents/{eventId}` and `/agnesAuditLogs/{logId}` strictly forbid `update` and `delete`.
5. **Verified Historical Attendance Lock**: Once an attendance record has `locked == true` or `status == 'Verified'`, contractors cannot alter wages, shift type, or status.
6. **Zero Raw Identity Credentials**: `/verificationRecords/{verificationId}` enforces `hasOnly(...)` permitting only `maskedLast4` (`^[0-9]{4}$`), strictly rejecting raw Aadhaar numbers or OTP codes.
7. **Scoped Queries**: Every `allow list` rule evaluates `resource.data` against `request.auth.uid` (no blanket `isSignedIn()` list reads).
8. **Temporal Integrity**: `createdAt == request.time` on `create` and `updatedAt == request.time` on `update`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Admin Escalation via User Update**: `{ accountType: "admin", updatedAt: serverTimestamp() }` on `/users/{uid}`.
2. **Cross-User PII Read**: `get /users/{otherUid}/private/contact` by non-owner.
3. **Shadow Field Injection on Verification**: `{ ...validVerification, rawAadhaar: "123456789012", otpCode: "999999" }` on `/verificationRecords/{id}`.
4. **Finalized Payment Tampering**: `update /payments/{id}` changing `amountInr` when existing `status == "Successful"`.
5. **Payment Event Mutation**: `update` or `delete` on `/paymentEvents/{id}`.
6. **Agnes Audit Log Deletion**: `delete` on `/agnesAuditLogs/{id}`.
7. **Verified Attendance Overwrite**: Contractor updating `wageEarnedInr` on `/attendance/{id}` where `existing().locked == true`.
8. **Identity Spoofing on Project Create**: Creating `/projects/{id}` with `builderId: "victimUid"` != `request.auth.uid`.
9. **Resource Poisoning via Oversized ID**: Creating `/projects/` + `"a".repeat(200)`.
10. **Client Timestamp Forgery**: Creating `/disputes/{id}` with client-fabricated `createdAt` instead of `request.time`.
11. **Unverified Email Write**: Any write where `request.auth.token.email_verified == false`.
12. **Blanket Payment Collection Scrape**: `list /payments` without participant scoping matching `workerId`, `contractorId`, or `builderId`.
