# Security Specification: Turnos & Cuadrante Semanal

## 1. Data Invariants
1. **Identity Isolation**: All workspace data (`shiftTypes`, `teamMembers`, `weeklySchedules`, `entries`) resides under `/users/{userId}` and is readable/writable strictly by the authenticated, email-verified owner (`request.auth.uid == userId`).
2. **PII Protection**: `/users/{userId}` holds `email` and `displayName` and is never exposed via `list` or non-owner `get`.
3. **Master Gate Integrity**: Subcollection creates under `/users/{userId}/...` verify parent existence (`exists(/databases/$(database)/documents/users/$(userId))`) and `entries` creates verify parent `weeklySchedules/{weekId}` existence (`exists(...)` or `existsAfter(...)` for atomic batch writes).
4. **Immutable Ownership & Creation Time**: `ownerId`, `uid`, `weekId` (on entries), and `createdAt` cannot be modified after creation.
5. **Temporal Integrity**: `createdAt` must equal `request.time` on creation; `updatedAt` must equal `request.time` on create and update.
6. **Bounded Strings & Arrays**: All strings have strict `.size()` limits, all IDs match `^[a-zA-Z0-9_\-]+$` (`size() <= 128`), and arrays (`allowedShiftIds`, `preferredShiftIds`, `unavailableDays`) have explicit `.size()` bounds (`<= 20` / `<= 7`) with first-element type validation when non-empty.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get(/users/userA/teamMembers/m1)` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: User A with `email_verified: false` creates a shiftType -> `PERMISSION_DENIED`.
3. **Owner Spoofing**: User A creates a `teamMember` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field**: User A creates a `teamMember` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
5. **ID Poisoning**: User A writes to `/users/userA/shiftTypes/bad$id..1500chars` -> `PERMISSION_DENIED`.
6. **Timestamp Forgery**: User A creates a `weeklySchedule` with backdated `createdAt` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
7. **Immutable Field Mutation**: User A updates `entry.createdAt` or `entry.ownerId` -> `PERMISSION_DENIED`.
8. **Orphaned Entry Write**: User A writes an entry under non-existent `weeklySchedules/fakeWeek` without batch-creating the parent -> `PERMISSION_DENIED`.
9. **Unbounded Array Exhaustion**: User A creates a `teamMember` with 50 strings in `allowedShiftIds` -> `PERMISSION_DENIED`.
10. **Array Type Poisoning**: User A sets `unavailableDays: [123]` (integer instead of string) -> `PERMISSION_DENIED`.
11. **Out-of-Range Day Index**: User A updates `entry.dayIndex = 9` (outside `0..6`) -> `PERMISSION_DENIED`.
12. **Blanket User List Scraping**: Any user attempts `list(/users)` -> `PERMISSION_DENIED`.
