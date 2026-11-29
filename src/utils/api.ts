// In-memory auth token & branch state (never persisted in localStorage/sessionStorage)
let authToken: string | null = null;
let activeBranchId = 1;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setActiveBranchId(branchId: number) {
  activeBranchId = branchId;
}

export function getActiveBranchId(): number {
  return activeBranchId;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-branch-id': String(activeBranchId),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

// ---------- OFFLINE BILLING QUEUE (IndexedDB) ----------

const DB_NAME = 'aani_pos_offline';
const STORE_QUEUE = 'pending_orders';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'idempotency_key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function queueOfflineOrder(payload: Record<string, unknown>): Promise<void> {
  const idb = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOfflineOrdersCount(): Promise<number> {
  try {
    const idb = await openOfflineDb();
    return await new Promise((resolve) => {
      const tx = idb.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function syncOfflineOrders(): Promise<number> {
  if (!navigator.onLine || !authToken) return 0;
  const idb = await openOfflineDb();
  const items: Record<string, unknown>[] = await new Promise((resolve) => {
    const tx = idb.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });

  let synced = 0;
  for (const ord of items) {
    try {
      await apiFetch('/api/orders', { method: 'POST', body: JSON.stringify(ord) });
      await new Promise<void>((resolve) => {
        const tx = idb.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).delete(String(ord.idempotency_key));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      synced++;
    } catch {
      // Stop syncing if connectivity drops again
      break;
    }
  }
  return synced;
}
