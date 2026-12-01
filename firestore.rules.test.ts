import assert from 'node:assert/strict';

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email: string; email_verified: boolean; role?: string } | null;
  docId?: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated order read',
    collection: 'orders',
    operation: 'get',
    auth: null,
    docId: 'ord-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email spoof as admin',
    collection: 'orders',
    operation: 'get',
    auth: { uid: 'spoof-uid', email: 'jrsxerox1@gmail.com', email_verified: false },
    docId: 'ord-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Self-assigned Owner role without invite',
    collection: 'users',
    operation: 'create',
    auth: { uid: 'attacker-1', email: 'attacker@example.com', email_verified: true },
    docId: 'attacker-1',
    payload: {
      uid: 'attacker-1',
      email: 'attacker@example.com',
      fullName: 'Attacker',
      username: 'attacker',
      role: 'Owner',
      branchId: 1,
      canDiscount: true,
      canCancelBill: true,
      canEditPrice: true,
      canViewReports: true,
      isActive: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Waiter role escalation via profile update',
    collection: 'users',
    operation: 'update',
    auth: { uid: 'waiter-1', email: 'waiter@example.com', email_verified: true, role: 'Waiter' },
    docId: 'waiter-1',
    payload: { role: 'Owner', canCancelBill: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow ghost field injection on order create',
    collection: 'orders',
    operation: 'create',
    auth: { uid: 'cashier-1', email: 'cashier@example.com', email_verified: true, role: 'Cashier' },
    docId: '99',
    payload: {
      id: 99,
      workspaceId: 'aani-main',
      branch_id: 1,
      bill_number: 'AMC-1099',
      isAdminApproved: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'PII cross-user profile read',
    collection: 'users',
    operation: 'get',
    auth: { uid: 'waiter-1', email: 'waiter@example.com', email_verified: true, role: 'Waiter' },
    docId: 'cashier-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Scraping another staff email invite',
    collection: 'staff_invites',
    operation: 'get',
    auth: { uid: 'waiter-1', email: 'waiter@example.com', email_verified: true, role: 'Waiter' },
    docId: 'invite-other',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID poisoning with invalid characters and oversized ID',
    collection: 'orders',
    operation: 'create',
    auth: { uid: 'cashier-1', email: 'cashier@example.com', email_verified: true, role: 'Cashier' },
    docId: `bad$id_${'x'.repeat(200)}`,
    payload: { id: 101 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-forged timestamp bypass',
    collection: 'orders',
    operation: 'create',
    auth: { uid: 'cashier-1', email: 'cashier@example.com', email_verified: true, role: 'Cashier' },
    docId: '100',
    payload: { createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Terminal completed order tampering by Cashier',
    collection: 'orders',
    operation: 'update',
    auth: { uid: 'cashier-1', email: 'cashier@example.com', email_verified: true, role: 'Cashier' },
    docId: 'completed-order-1',
    payload: { status: 'Active', grand_total: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Waiter unauthorized GST/settings overwrite',
    collection: 'settings',
    operation: 'update',
    auth: { uid: 'waiter-1', email: 'waiter@example.com', email_verified: true, role: 'Waiter' },
    docId: '1',
    payload: { default_gst_rate: 0, gstin: 'FAKE' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unscoped order list by non-staff signed-in account',
    collection: 'orders',
    operation: 'list',
    auth: { uid: 'stranger-1', email: 'stranger@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];

assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12);
for (const tc of DIRTY_DOZEN_PAYLOADS) {
  assert.equal(tc.expected, 'PERMISSION_DENIED');
}
