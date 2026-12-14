# Firestore Security Specification (SPMB SMP Xaverius Metro)

## Architecture Scope
- Primary relational data (applicants, parents, payments, TPA scores, documents, settings) remains strictly in **Cloud SQL PostgreSQL**.
- Cloud Firestore stores only companion administrator RBAC records (`/admins/{uid}`) and non-PII Workspace integration audit records (`/workspaceAuditLogs/{logId}`).

## Data Invariants
1. Default-deny catch-all at `/databases/{database}/documents` blocks every unspecified path (`/test/connection`, unknown collections, etc.).
2. All writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. Path document IDs (`uid`, `logId`) must match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
4. `AdminMember` documents (`/admins/{uid}`):
   - Only bootstrapped super-admin (`thomasanggian94@gmail.com` verified) can list, create, update, or delete admin allowlist documents.
   - An authenticated user can `get` only their own `/admins/{uid}` document (`request.auth.uid == uid`).
   - Self-escalation or shadow fields (`isSuperAdmin`, etc.) are rejected via `hasAll`/`hasOnly`.
   - `uid` and `createdAt` are immutable after creation; `updatedAt == request.time`.
5. `WorkspaceSyncEvent` documents (`/workspaceAuditLogs/{logId}`):
   - `ownerUid` must strictly equal `request.auth.uid`.
   - Only verified admins (`isAdmin()`) can create/read audit events, and `list` requires `resource.data.ownerUid == request.auth.uid || isSuperAdmin()`.
   - Audit logs are append-only (`update` and `delete` denied for all clients).

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/admins/{uid}` or `/workspaceAuditLogs/{logId}`.
2. Authenticated non-verified email (`email_verified: false`) pretending to be `thomasanggian94@gmail.com`.
3. Regular user attempting self-promotion by creating `/admins/{ownUid}` with `role: 'ADMINISTRATOR'`.
4. Shadow field injection (`isVerified: true`) on `/admins/{uid}` create.
5. Client-forged `createdAt` timestamp not equal to `request.time`.
6. Path ID poisoning (`uid` containing `/` or `>128` chars or invalid symbols).
7. Non-admin reading another user's `/admins/{otherUid}` document (`PII` email isolation).
8. Updating immutable `uid` or `createdAt` on `/admins/{uid}`.
9. Non-admin attempting `list` on `/admins` or `/workspaceAuditLogs`.
10. Creating `/workspaceAuditLogs/{logId}` with `ownerUid` belonging to a different user (identity spoofing).
11. Attempting `update` or `delete` on `/workspaceAuditLogs/{logId}` to tamper with audit history.
12. Value poisoning on `WorkspaceSyncEvent.summary` with `>400` chars or invalid `serviceName` / `actionType`.
