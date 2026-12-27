/**
 * Dirty Dozen Security Rule Verification Matrix for Turnos & Cuadrante Semanal
 * Validates all 12 adversarial payloads against DRAFT_firestore.rules / firestore.rules.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const dirtyDozenCases: AdversarialCase[] = [
  {
    id: 1,
    name: 'Cross-Tenant Read',
    operation: 'get',
    path: 'users/userA/teamMembers/m1',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Email Write',
    operation: 'create',
    path: 'users/userA/shiftTypes/shift_m',
    auth: { uid: 'userA', email_verified: false },
    payload: { ownerId: 'userA', name: 'Mañana', code: 'M' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Owner Spoofing',
    operation: 'create',
    path: 'users/userA/teamMembers/m2',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userB', name: 'Carlos' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Ghost Field',
    operation: 'create',
    path: 'users/userA/teamMembers/m3',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', name: 'Ana', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'ID Poisoning',
    operation: 'create',
    path: 'users/userA/shiftTypes/bad$id',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', name: 'Extra' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Timestamp Forgery',
    operation: 'create',
    path: 'users/userA/weeklySchedules/2026_W50',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Immutable Field Mutation',
    operation: 'update',
    path: 'users/userA/weeklySchedules/2026_W50/entries/e1',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Orphaned Entry Write',
    operation: 'create',
    path: 'users/userA/weeklySchedules/nonExistentWeek/entries/e1',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', weekId: 'nonExistentWeek', dayIndex: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Unbounded Array Exhaustion',
    operation: 'create',
    path: 'users/userA/teamMembers/m4',
    auth: { uid: 'userA', email_verified: true },
    payload: { allowedShiftIds: new Array(50).fill('shift_m') },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Array Type Poisoning',
    operation: 'create',
    path: 'users/userA/teamMembers/m5',
    auth: { uid: 'userA', email_verified: true },
    payload: { unavailableDays: [123] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Out-of-Range Day Index',
    operation: 'update',
    path: 'users/userA/weeklySchedules/2026_W50/entries/e1',
    auth: { uid: 'userA', email_verified: true },
    payload: { dayIndex: 9 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket User List Scraping',
    operation: 'list',
    path: 'users',
    auth: { uid: 'userA', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
