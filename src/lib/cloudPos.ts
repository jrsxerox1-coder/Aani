import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { onSnapshot } from 'firebase/firestore';
import type {
  Branch,
  CashShift,
  Customer,
  DashboardSummary,
  DiningTable,
  ExpenseRecord,
  Ingredient,
  MenuCategory,
  MenuItem,
  OrderItem,
  OrderRecord,
  PaymentEntry,
  PrinterStation,
  PurchaseRecord,
  RecipeEntry,
  RestaurantSettings,
  StaffRole,
  StaffUser,
  StockMovement,
  Supplier,
} from '../types/pos';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';

export const WORKSPACE_ID = 'aani-main';
export const OWNER_EMAIL = 'jrsxerox1@gmail.com';

export type CloudAuthStatus =
  | 'loading'
  | 'signed_out'
  | 'authenticated'
  | 'uninvited'
  | 'inactive'
  | 'unverified';

export interface CloudAuthState {
  status: CloudAuthStatus;
  firebaseUser: User | null;
  signedInStaff: StaffUser | null;
  activeStaff: StaffUser | null;
  uninvitedEmail: string | null;
  error: string;
}

interface StaffInviteDoc {
  docId: string;
  workspaceId: string;
  email: string;
  username: string;
  fullName: string;
  role: StaffRole;
  branchId: number;
  canDiscount: boolean;
  canCancelBill: boolean;
  canEditPrice: boolean;
  canViewReports: boolean;
  isActive: boolean;
}

interface StaffDirectoryDoc {
  id: number;
  workspaceId: string;
  branchId: number;
  username: string;
  fullName: string;
  role: StaffRole;
  canDiscount: boolean;
  canCancelBill: boolean;
  canEditPrice: boolean;
  canViewReports: boolean;
  isActive: boolean;
  pinHash?: string;
  created_at?: string;
}

interface CloudStore {
  branches: Branch[];
  settings: RestaurantSettings[];
  staff_directory: StaffDirectoryDoc[];
  staff_invites: StaffInviteDoc[];
  categories: MenuCategory[];
  menu_items: MenuItem[];
  tables: DiningTable[];
  orders: OrderRecord[];
  order_items: (OrderItem & { id: number; branch_id: number; order_id: number })[];
  payments: (PaymentEntry & { id: number; branch_id: number; order_id: number; paid_at: string })[];
  ingredients: Ingredient[];
  recipes: (RecipeEntry & { branch_id: number })[];
  stock_movements: StockMovement[];
  purchases: PurchaseRecord[];
  customers: Customer[];
  suppliers: Supplier[];
  supplier_payments: Array<{
    id: number;
    branch_id: number;
    supplier_id: number;
    amount: number;
    payment_mode: string;
    reference_no: string;
    notes: string;
    staff_id?: number;
    paid_at: string;
  }>;
  expenses: ExpenseRecord[];
  cash_shifts: CashShift[];
  login_history: Array<{ id: number; staff_id: number; username: string; role: string; logged_in_at: string }>;
}

const emptyStore = (): CloudStore => ({
  branches: [],
  settings: [],
  staff_directory: [],
  staff_invites: [],
  categories: [],
  menu_items: [],
  tables: [],
  orders: [],
  order_items: [],
  payments: [],
  ingredients: [],
  recipes: [],
  stock_movements: [],
  purchases: [],
  customers: [],
  suppliers: [],
  supplier_payments: [],
  expenses: [],
  cash_shifts: [],
  login_history: [],
});

let store: CloudStore = emptyStore();
let unsubListeners: Unsubscribe[] = [];
let initialSyncPromise: Promise<void> | null = null;
let seedingInProgress = false;

let currentAuthState: CloudAuthState = {
  status: 'loading',
  firebaseUser: null,
  signedInStaff: null,
  activeStaff: null,
  uninvitedEmail: null,
  error: '',
};

const authSubscribers = new Set<(state: CloudAuthState) => void>();
const collectionSubscribers = new Set<{ collections: string[]; cb: () => void }>();

function emitAuthState() {
  for (const cb of authSubscribers) {
    cb(currentAuthState);
  }
}

function notifyCollectionSubscribers(colName: string) {
  for (const sub of collectionSubscribers) {
    if (sub.collections.length === 0 || sub.collections.includes(colName)) {
      sub.cb();
    }
  }
}

export function subscribeCloudAuth(cb: (state: CloudAuthState) => void): () => void {
  authSubscribers.add(cb);
  cb(currentAuthState);
  return () => {
    authSubscribers.delete(cb);
  };
}

export function subscribeCloudSync(collections: string[], cb: () => void): () => void {
  const entry = { collections, cb };
  collectionSubscribers.add(entry);
  return () => {
    collectionSubscribers.delete(entry);
  };
}

export function getCloudAuthState(): CloudAuthState {
  return currentAuthState;
}

export function isCloudSessionActive(): boolean {
  return currentAuthState.status === 'authenticated' && currentAuthState.activeStaff !== null;
}

export function getCloudActiveStaff(): StaffUser | null {
  return currentAuthState.activeStaff;
}

export function getCloudDirectoryStaff(): StaffUser[] {
  return store.staff_directory.map(directoryDocToStaffUser);
}

function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function generateId(): number {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000);
}

function sanitizeUsername(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/[^a-z0-9_.\-]/g, '');
  return clean.length >= 2 ? clean.slice(0, 64) : `user${Math.floor(100 + Math.random() * 899)}`;
}

export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(`aani-pin:${pin.trim()}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function directoryDocToStaffUser(d: StaffDirectoryDoc): StaffUser {
  const invite = store.staff_invites.find(
    (inv) => inv.username.toLowerCase() === d.username.toLowerCase() && inv.branchId === d.branchId
  );
  return {
    id: d.id,
    branch_id: d.branchId,
    username: d.username,
    full_name: d.fullName,
    email: invite?.email || (d.role === 'Owner' ? OWNER_EMAIL : undefined),
    role: d.role,
    can_discount: d.canDiscount ? 1 : 0,
    can_cancel_bill: d.canCancelBill ? 1 : 0,
    can_edit_price: d.canEditPrice ? 1 : 0,
    can_view_reports: d.canViewReports ? 1 : 0,
    is_active: d.isActive ? 1 : 0,
    created_at: d.created_at || nowIso(),
  };
}

function mapMenuItemFromDoc(d: DocumentData): MenuItem {
  return {
    id: Number(d.id),
    branch_id: Number(d.branch_id),
    category_id: Number(d.category_id),
    category_name: d.category_name ? String(d.category_name) : '',
    item_code: String(d.item_code),
    name: String(d.name),
    description: String(d.description || ''),
    image_url: String(d.image_url || ''),
    price: Number(d.price),
    half_price: d.half_price !== undefined && d.half_price !== null ? Number(d.half_price) : null,
    gst_rate: Number(d.gst_rate ?? 5),
    veg_type: (d.veg_type as MenuItem['veg_type']) || 'Veg',
    is_available: Number(d.is_available ?? 1),
    is_combo: Number(d.is_combo ?? 0),
    combo_items_json: JSON.stringify(Array.isArray(d.combo_items) ? d.combo_items : []),
    variants_json: JSON.stringify(Array.isArray(d.variants) ? d.variants : []),
    addons_json: JSON.stringify(Array.isArray(d.addons) ? d.addons : []),
    happy_hour_price: d.happy_hour_price !== undefined && d.happy_hour_price !== null ? Number(d.happy_hour_price) : null,
    printer_station: (d.printer_station as PrinterStation) || 'Kitchen',
  };
}

function mapOrderItemFromDoc(d: DocumentData): OrderItem & { id: number; branch_id: number; order_id: number } {
  return {
    id: Number(d.id),
    branch_id: Number(d.branch_id),
    order_id: Number(d.order_id),
    menu_item_id: d.menu_item_id !== undefined && d.menu_item_id !== null ? Number(d.menu_item_id) : null,
    item_name: String(d.item_name),
    category_name: String(d.category_name || ''),
    printer_station: (d.printer_station as PrinterStation) || 'Kitchen',
    portion: (d.portion as OrderItem['portion']) || 'Full',
    variant_name: String(d.variant_name || ''),
    addons_json: JSON.stringify(Array.isArray(d.addons) ? d.addons : []),
    quantity: Number(d.quantity || 1),
    unit_price: Number(d.unit_price || 0),
    discount_type: (d.discount_type as 'percent' | 'amount') || 'amount',
    discount_value: Number(d.discount_value || 0),
    discount_amount: Number(d.discount_amount || 0),
    gst_rate: Number(d.gst_rate ?? 5),
    tax_amount: Number(d.tax_amount || 0),
    line_total: Number(d.line_total || 0),
    notes: String(d.notes || ''),
    kot_number: Number(d.kot_number || 1),
    kot_status: (d.kot_status as OrderItem['kot_status']) || 'Pending',
    is_custom: Number(d.is_custom ?? 0),
    created_at: String(d.created_at || ''),
  };
}

function mapPurchaseFromDoc(d: DocumentData): PurchaseRecord {
  return {
    id: Number(d.id),
    branch_id: Number(d.branch_id),
    supplier_id: Number(d.supplier_id),
    supplier_name: String(d.supplier_name || ''),
    invoice_no: String(d.invoice_no || ''),
    purchase_date: String(d.purchase_date || ''),
    total_amount: Number(d.total_amount || 0),
    paid_amount: Number(d.paid_amount || 0),
    payment_mode: String(d.payment_mode || 'Cash'),
    notes: String(d.notes || ''),
    items_json: JSON.stringify(Array.isArray(d.items) ? d.items : []),
    staff_id: Number(d.staff_id || 1),
    staff_name: String(d.staff_name || ''),
    created_at: String(d.created_at || ''),
  };
}

function stopAllListeners() {
  for (const unsub of unsubListeners) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  unsubListeners = [];
  store = emptyStore();
  initialSyncPromise = null;
}

function startListenersForRole(role: StaffRole): Promise<void> {
  stopAllListeners();

  const canFinanceAndInv = ['Owner', 'Admin', 'Manager', 'Cashier'].includes(role);
  const canPurchasesAndHistory = ['Owner', 'Admin', 'Manager'].includes(role);
  const isAdminUser = ['Owner', 'Admin'].includes(role);

  const specs: Array<{ name: keyof CloudStore; col: string }> = [
    { name: 'branches', col: 'branches' },
    { name: 'settings', col: 'settings' },
    { name: 'staff_directory', col: 'staff_directory' },
    { name: 'categories', col: 'categories' },
    { name: 'menu_items', col: 'menu_items' },
    { name: 'tables', col: 'tables' },
    { name: 'orders', col: 'orders' },
    { name: 'order_items', col: 'order_items' },
  ];

  if (['Owner', 'Admin', 'Manager', 'Cashier', 'Waiter'].includes(role)) {
    specs.push({ name: 'customers', col: 'customers' });
  }
  if (canFinanceAndInv) {
    specs.push(
      { name: 'payments', col: 'payments' },
      { name: 'ingredients', col: 'ingredients' },
      { name: 'recipes', col: 'recipes' },
      { name: 'stock_movements', col: 'stock_movements' },
      { name: 'suppliers', col: 'suppliers' },
      { name: 'expenses', col: 'expenses' },
      { name: 'cash_shifts', col: 'cash_shifts' }
    );
  }
  if (canPurchasesAndHistory) {
    specs.push(
      { name: 'purchases', col: 'purchases' },
      { name: 'supplier_payments', col: 'supplier_payments' },
      { name: 'login_history', col: 'login_history' }
    );
  }
  if (isAdminUser) {
    specs.push({ name: 'staff_invites', col: 'staff_invites' });
  }

  let settledCount = 0;
  const targetCount = specs.length;

  initialSyncPromise = new Promise<void>((resolve) => {
    let resolved = false;
    const checkDone = () => {
      settledCount++;
      if (!resolved && settledCount >= targetCount) {
        resolved = true;
        resolve();
      }
    };

    // Safety resolve timeout in case offline cache delivers quickly
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve();
      }
    }, 3500);

    for (const spec of specs) {
      const q = query(collection(db, spec.col), where('workspaceId', '==', WORKSPACE_ID));
      let firstSnap = true;
      const unsub = onSnapshot(
        q,
        (snap) => {
          const rows: Array<DocumentData & { docId: string }> = snap.docs.map((docSnap) => ({
            docId: docSnap.id,
            ...docSnap.data(),
          }));
          switch (spec.name) {
            case 'menu_items':
              store.menu_items = rows.map(mapMenuItemFromDoc);
              break;
            case 'order_items':
              store.order_items = rows.map(mapOrderItemFromDoc);
              break;
            case 'purchases':
              store.purchases = rows.map(mapPurchaseFromDoc);
              break;
            case 'staff_invites':
              store.staff_invites = rows.map((r) => ({
                docId: String(r.docId),
                workspaceId: String(r.workspaceId),
                email: String(r.email || '').toLowerCase(),
                username: String(r.username || ''),
                fullName: String(r.fullName || ''),
                role: r.role as StaffRole,
                branchId: Number(r.branchId || 1),
                canDiscount: Boolean(r.canDiscount),
                canCancelBill: Boolean(r.canCancelBill),
                canEditPrice: Boolean(r.canEditPrice),
                canViewReports: Boolean(r.canViewReports),
                isActive: Boolean(r.isActive),
              }));
              break;
            default:
              (store[spec.name] as unknown[]) = rows;
          }
          notifyCollectionSubscribers(spec.col);
          if (firstSnap) {
            firstSnap = false;
            checkDone();
          }
        },
        (err) => {
          console.error(`Snapshot error on ${spec.col}:`, err);
          if (firstSnap) {
            firstSnap = false;
            checkDone();
          }
          handleFirestoreError(err, OperationType.LIST, spec.col);
        }
      );
      unsubListeners.push(unsub);
    }
  });

  return initialSyncPromise;
}

async function seedInitialWorkspaceIfEmpty(): Promise<void> {
  if (seedingInProgress) return;
  seedingInProgress = true;
  try {
    const existingBranches = await getDocs(
      query(collection(db, 'branches'), where('workspaceId', '==', WORKSPACE_ID))
    );
    if (!existingBranches.empty) return;

    const batch = writeBatch(db);
    const branchId = 1;

    batch.set(doc(db, 'branches', '1'), {
      id: 1,
      workspaceId: WORKSPACE_ID,
      name: 'Aani Multi Cuisine',
      code: 'AMC-BLR-01',
      address: '42 MG Road, Indiranagar, Bengaluru 560038',
      phone: '+91 98450 11223',
      gstin: '29AABCK4421N1Z5',
      is_default: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'settings', '1'), {
      id: 1,
      workspaceId: WORKSPACE_ID,
      branch_id: 1,
      restaurant_name: 'Aani Multi Cuisine',
      logo_url: '/src/assets/images/aani_logo_1795958071956.jpg',
      address: '42 MG Road, Indiranagar, Bengaluru 560038',
      phone: '+91 98450 11223',
      gstin: '29AABCK4421N1Z5',
      currency_symbol: '₹',
      tax_mode: 'exclusive',
      default_gst_rate: 5,
      interstate_igst: 0,
      bill_prefix: 'AMC',
      bill_next_number: 1001,
      bill_footer: 'Thank you for dining with us! Visit again.',
      printer_type: '80mm',
      kitchen_printer: 'Kitchen-Thermal-01',
      bar_printer: 'Drinks-Counter-02',
      counter_printer: 'Billing-80mm-Main',
      show_logo_on_bill: 1,
      show_gstin_on_bill: 1,
      show_address_on_bill: 1,
      show_payment_breakup: 1,
      theme: 'light',
      language: 'en',
      happy_hour_active: 0,
      happy_hour_discount_pct: 15,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const catSeed: Array<[number, string, PrinterStation, number]> = [
      [1, 'Breakfast', 'Kitchen', 1],
      [2, 'Starters', 'Kitchen', 2],
      [3, 'Biriyani', 'Kitchen', 3],
      [4, 'Lunch', 'Kitchen', 4],
      [5, 'Dinner', 'Kitchen', 5],
      [6, 'Snacks', 'Kitchen', 6],
      [7, 'Drinks', 'Drinks', 7],
      [8, 'Juices', 'Drinks', 8],
      [9, 'Tea & Coffee', 'Drinks', 9],
      [10, 'Desserts', 'Counter', 10],
    ];
    const catMap: Record<string, number> = {};
    for (const [id, name, station, order] of catSeed) {
      catMap[name] = id;
      batch.set(doc(db, 'categories', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        printer_station: station,
        sort_order: order,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const supSeed: Array<[number, string, string, string, string]> = [
      [1, 'Deccan Agro Grains & Spices', '9845122334', 'Yeshwanthpur APMC Yard, Bengaluru', '29AABCD1234E1Z2'],
      [2, 'FreshFarm Poultry & Dairy', '9900188776', 'KR Market Cold Storage, Bengaluru', '29AABCF5678G1Z9'],
      [3, 'Nilgiri Tea & Beverages Co.', '9886055443', 'Jayanagar 4th Block, Bengaluru', '29AABCN9012H1Z1'],
    ];
    const supNameMap: Record<number, string> = {};
    for (const [id, name, phone, address, gstin] of supSeed) {
      supNameMap[id] = name;
      batch.set(doc(db, 'suppliers', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        phone,
        address,
        gstin,
        total_purchased: 0,
        total_paid: 0,
        pending_balance: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const ingSeed: Array<[number, string, Ingredient['unit'], number, number, number, string | null, number]> = [
      [1, 'Basmati Rice', 'kg', 45, 10, 110, '2027-06-30', 1],
      [2, 'Chicken Fresh Cut', 'kg', 24, 6, 260, '2026-12-02', 2],
      [3, 'Paneer Block', 'kg', 12, 4, 340, '2026-12-05', 2],
      [4, 'Cooking Oil', 'litre', 30, 8, 145, '2027-04-15', 1],
      [5, 'Biryani Spice Mix', 'gram', 3500, 800, 0.9, '2027-08-01', 1],
      [6, 'Wheat Flour / Atta', 'kg', 35, 10, 48, '2027-05-20', 1],
      [7, 'Fresh Cream & Butter', 'kg', 8, 3, 420, '2026-12-10', 2],
      [8, 'Dosa Batter', 'litre', 18, 5, 65, '2026-12-01', 2],
      [9, 'Mango Pulp', 'litre', 10, 3, 180, '2027-03-10', 3],
      [10, 'Milk Whole', 'litre', 22, 6, 58, '2026-12-01', 2],
      [11, 'Assam Tea Leaves', 'gram', 2000, 500, 0.55, '2027-09-01', 3],
      [12, 'Curd / Yogurt', 'kg', 14, 4, 75, '2026-12-02', 2],
    ];
    const ingIds: Record<string, { id: number; unit: string }> = {};
    for (const [id, name, unit, stock, minAlert, cost, expiry, supId] of ingSeed) {
      ingIds[name] = { id, unit };
      batch.set(doc(db, 'ingredients', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        unit,
        current_stock: stock,
        opening_stock: stock,
        min_stock_alert: minAlert,
        cost_per_unit: cost,
        expiry_date: expiry,
        supplier_id: supId,
        supplier_name: supNameMap[supId] || '',
        updated_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const menuSeed: Array<{
      id: number;
      cat: string;
      code: string;
      name: string;
      desc: string;
      img: string;
      price: number;
      half: number | null;
      gst: number;
      veg: 'Veg' | 'Non-Veg' | 'Egg';
      combo?: number;
      comboItems?: string[];
      variants: { name: string; price_delta: number }[];
      addons: { name: string; price: number }[];
      hh: number | null;
      station: PrinterStation;
    }> = [
      {
        id: 1, cat: 'Biriyani', code: 'BIR101', name: 'Hyderabadi Chicken Biryani',
        desc: 'Slow-cooked dum saffron basmati rice layered with marinated chicken, served with raita.',
        img: '/src/assets/images/dish_chicken_biryani_1795957019486.jpg',
        price: 320, half: 190, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Medium Spice', price_delta: 0 }, { name: 'Extra Spicy', price_delta: 0 }, { name: 'Boneless Special', price_delta: 40 }],
        addons: [{ name: 'Extra Boiled Egg', price: 25 }, { name: 'Extra Raita', price: 30 }, { name: 'Double Chicken Piece', price: 90 }],
        hh: 280, station: 'Kitchen',
      },
      {
        id: 2, cat: 'Biriyani', code: 'BIR102', name: 'Subz Dum Biryani',
        desc: 'Fragrant basmati rice cooked with seasonal vegetables, mint, and whole spices.',
        img: '/src/assets/images/dish_chicken_biryani_1795957019486.jpg',
        price: 250, half: 150, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular', price_delta: 0 }, { name: 'Jain (No Onion/Garlic)', price_delta: 0 }],
        addons: [{ name: 'Extra Paneer Cubes', price: 50 }, { name: 'Extra Raita', price: 30 }],
        hh: 220, station: 'Kitchen',
      },
      {
        id: 3, cat: 'Lunch', code: 'CUR201', name: 'Paneer Butter Masala',
        desc: 'Charcoal-simmered cottage cheese in velvety tomato-cashew makhani gravy.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 280, half: 170, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular', price_delta: 0 }, { name: 'Sweet & Mild', price_delta: 0 }],
        addons: [{ name: 'Extra Butter Topping', price: 30 }, { name: 'Extra Gravy', price: 45 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 4, cat: 'Dinner', code: 'CUR202', name: 'Butter Chicken Masala',
        desc: 'Tandoori chicken tikka simmered in rich fenugreek-infused butter tomato sauce.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 340, half: 200, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Boneless', price_delta: 30 }, { name: 'With Bone', price_delta: 0 }],
        addons: [{ name: 'Extra Cream & Butter', price: 35 }, { name: 'Extra Gravy', price: 50 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 5, cat: 'Dinner', code: 'BRD205', name: 'Garlic Butter Naan',
        desc: 'Tandoor-baked leavened flatbread brushed with roasted garlic butter.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 65, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Butter', price_delta: 0 }, { name: 'Cheese Stuffed', price_delta: 35 }],
        addons: [{ name: 'Extra Cheese', price: 30 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 6, cat: 'Breakfast', code: 'BRK301', name: 'Ghee Roast Masala Dosa',
        desc: 'Crisp fermented crepe roasted in pure ghee with spiced potato masala, sambar & chutneys.',
        img: '/src/assets/images/dish_masala_dosa_1795957020119.jpg',
        price: 130, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Crispy Paper', price_delta: 20 }, { name: 'Mysore Red Chutney', price_delta: 15 }],
        addons: [{ name: 'Extra Ghee', price: 25 }, { name: 'Extra Cheese', price: 30 }],
        hh: 110, station: 'Kitchen',
      },
      {
        id: 7, cat: 'Breakfast', code: 'BRK302', name: 'Idli Vada Combo',
        desc: 'Two steamed rice cakes and one crisp medu vada with hot sambar and coconut chutney.',
        img: '/src/assets/images/dish_masala_dosa_1795957020119.jpg',
        price: 95, half: null, gst: 5, veg: 'Veg',
        combo: 1, comboItems: ['2x Idli', '1x Medu Vada', 'Sambar'],
        variants: [],
        addons: [{ name: 'Extra Ghee Podi', price: 20 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 8, cat: 'Starters', code: 'STR401', name: 'Paneer Tikka Angara',
        desc: 'Smoky tandoor-charred cottage cheese marinated in hung curd and Kashmiri chilli.',
        img: '', price: 260, half: 155, gst: 5, veg: 'Veg',
        variants: [{ name: 'Classic', price_delta: 0 }, { name: 'Malai', price_delta: 20 }],
        addons: [{ name: 'Extra Mint Chutney', price: 15 }],
        hh: 220, station: 'Kitchen',
      },
      {
        id: 9, cat: 'Starters', code: 'STR402', name: 'Chicken 65 Hyderabadi',
        desc: 'Crispy curry-leaf tossed spicy chicken morsels tempered with green chillies.',
        img: '', price: 290, half: 170, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Dry', price_delta: 0 }, { name: 'Semi-Gravy', price_delta: 20 }],
        addons: [{ name: 'Extra Cashew Roast', price: 40 }],
        hh: 250, station: 'Kitchen',
      },
      {
        id: 10, cat: 'Snacks', code: 'SNK501', name: 'Punjabi Samosa Platter (2 pcs)',
        desc: 'Crisp flaky pastry stuffed with spiced potatoes & green peas, tamarind chutney.',
        img: '', price: 70, half: null, gst: 5, veg: 'Veg',
        variants: [], addons: [{ name: 'Chole Topping', price: 35 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 11, cat: 'Lunch', code: 'CMB601', name: 'Executive Veg Thali',
        desc: 'Complete meal: Paneer Curry, Dal Tadka, Jeera Rice, 2 Roti, Raita & Sweet.',
        img: '', price: 240, half: null, gst: 5, veg: 'Veg',
        combo: 1, comboItems: ['Paneer Curry', 'Dal Tadka', '2 Roti', 'Rice', 'Gulab Jamun'],
        variants: [], addons: [{ name: 'Extra Roti', price: 25 }],
        hh: null, station: 'Kitchen',
      },
      {
        id: 12, cat: 'Tea & Coffee', code: 'BEV701', name: 'Kulhad Masala Chai',
        desc: 'Freshly brewed Assam tea simmered with crushed cardamom, ginger, and cloves.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 45, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular Sugar', price_delta: 0 }, { name: 'Less Sugar', price_delta: 0 }, { name: 'Sugar Free', price_delta: 5 }],
        addons: [{ name: 'Bun Maska', price: 35 }],
        hh: 35, station: 'Drinks',
      },
      {
        id: 13, cat: 'Tea & Coffee', code: 'BEV702', name: 'South Indian Filter Coffee',
        desc: 'Traditional degree decoction coffee frothed in brass davara tumbler.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 55, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Strong', price_delta: 0 }, { name: 'Mild', price_delta: 0 }],
        addons: [], hh: null, station: 'Drinks',
      },
      {
        id: 14, cat: 'Drinks', code: 'DRK801', name: 'Kesar Mango Lassi',
        desc: 'Thick churned yogurt smoothie blended with Alphonso mango pulp and pistachios.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 120, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Chilled', price_delta: 0 }, { name: 'No Ice', price_delta: 0 }],
        addons: [{ name: 'Extra Dry Fruits', price: 30 }],
        hh: 95, station: 'Drinks',
      },
      {
        id: 15, cat: 'Juices', code: 'JUC802', name: 'Fresh Watermelon Mint Cooler',
        desc: 'Cold-pressed seasonal watermelon juice with crushed mint and rock salt.',
        img: '', price: 110, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'No Sugar', price_delta: 0 }, { name: 'Classic', price_delta: 0 }],
        addons: [{ name: 'Chia Seeds', price: 20 }],
        hh: 85, station: 'Drinks',
      },
      {
        id: 16, cat: 'Desserts', code: 'DES901', name: 'Hot Gulab Jamun (2 pcs)',
        desc: 'Golden khoya dumplings steeped in warm saffron-cardamom sugar syrup.',
        img: '', price: 90, half: null, gst: 5, veg: 'Veg',
        variants: [], addons: [{ name: 'Vanilla Ice Cream Scoop', price: 45 }],
        hh: null, station: 'Counter',
      },
    ];

    const menuCodeMap: Record<string, { id: number; name: string }> = {};
    for (const m of menuSeed) {
      menuCodeMap[m.code] = { id: m.id, name: m.name };
      batch.set(doc(db, 'menu_items', String(m.id)), {
        id: m.id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        category_id: catMap[m.cat] || 1,
        category_name: m.cat,
        item_code: m.code,
        name: m.name,
        description: m.desc,
        image_url: m.img,
        price: m.price,
        half_price: m.half,
        gst_rate: m.gst,
        veg_type: m.veg,
        is_available: 1,
        is_combo: m.combo ?? 0,
        combo_items: m.comboItems ?? [],
        variants: m.variants,
        addons: m.addons,
        happy_hour_price: m.hh,
        printer_station: m.station,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const recipeSeed: Array<[string, 'Full' | 'Half', string, number]> = [
      ['BIR101', 'Full', 'Basmati Rice', 0.25],
      ['BIR101', 'Full', 'Chicken Fresh Cut', 0.25],
      ['BIR101', 'Full', 'Cooking Oil', 0.04],
      ['BIR101', 'Full', 'Biryani Spice Mix', 20],
      ['BIR101', 'Half', 'Basmati Rice', 0.15],
      ['BIR101', 'Half', 'Chicken Fresh Cut', 0.14],
      ['BIR101', 'Half', 'Cooking Oil', 0.025],
      ['BIR101', 'Half', 'Biryani Spice Mix', 12],
      ['BIR102', 'Full', 'Basmati Rice', 0.25],
      ['BIR102', 'Full', 'Cooking Oil', 0.03],
      ['BIR102', 'Full', 'Biryani Spice Mix', 18],
      ['CUR201', 'Full', 'Paneer Block', 0.2],
      ['CUR201', 'Full', 'Fresh Cream & Butter', 0.05],
      ['CUR201', 'Half', 'Paneer Block', 0.12],
      ['CUR202', 'Full', 'Chicken Fresh Cut', 0.25],
      ['CUR202', 'Full', 'Fresh Cream & Butter', 0.06],
      ['BRD205', 'Full', 'Wheat Flour / Atta', 0.1],
      ['BRK301', 'Full', 'Dosa Batter', 0.2],
      ['BRK301', 'Full', 'Cooking Oil', 0.02],
      ['BEV701', 'Full', 'Milk Whole', 0.12],
      ['BEV701', 'Full', 'Assam Tea Leaves', 6],
      ['DRK801', 'Full', 'Mango Pulp', 0.12],
      ['DRK801', 'Full', 'Curd / Yogurt', 0.15],
    ];
    let recId = 1;
    for (const [code, portion, ingName, qty] of recipeSeed) {
      const m = menuCodeMap[code];
      const ing = ingIds[ingName];
      if (!m || !ing) continue;
      batch.set(doc(db, 'recipes', String(recId)), {
        id: recId,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        menu_item_id: m.id,
        menu_item_name: m.name,
        portion,
        ingredient_id: ing.id,
        ingredient_name: ingName,
        ingredient_unit: ing.unit,
        quantity_required: qty,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recId++;
    }

    const tablesSeed: Array<[number, string, string, number]> = [
      [1, 'G-01', 'Ground Floor', 4],
      [2, 'G-02', 'Ground Floor', 4],
      [3, 'G-03', 'Ground Floor', 2],
      [4, 'G-04', 'Ground Floor', 6],
      [5, 'F-01', 'First Floor', 4],
      [6, 'F-02', 'First Floor', 4],
      [7, 'F-03', 'First Floor', 6],
      [8, 'F-04', 'First Floor', 8],
      [9, 'AC-01', 'AC Hall', 4],
      [10, 'AC-02', 'AC Hall', 4],
      [11, 'AC-03', 'AC Hall', 6],
      [12, 'AC-04', 'AC Hall', 2],
    ];
    for (const [id, name, section, capacity] of tablesSeed) {
      batch.set(doc(db, 'tables', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        section,
        capacity,
        status: 'Available',
        merged_into_table_id: null,
        current_order_id: null,
        running_total: 0,
        bill_number: null,
        kot_count: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const custSeed: Array<[number, string, string, string, number]> = [
      [1, 'Walk-in Guest', '0000000000', '', 0],
      [2, 'Arjun Mehta', '9845099887', 'Indiranagar 100ft Rd, Bengaluru', 5],
      [3, 'Priya Nair', '9900244556', 'Koramangala 4th Block, Bengaluru', 0],
    ];
    for (const [id, name, phone, address, discount_pct] of custSeed) {
      batch.set(doc(db, 'customers', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        phone,
        address,
        loyalty_points: 0,
        discount_pct,
        credit_balance: 0,
        total_purchases: 0,
        visit_count: 0,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    console.error('Seed check error:', err);
  } finally {
    seedingInProgress = false;
  }
}

async function resolveAuthenticatedStaff(user: User): Promise<void> {
  if (!user.emailVerified || !user.email) {
    stopAllListeners();
    currentAuthState = {
      status: 'unverified',
      firebaseUser: user,
      signedInStaff: null,
      activeStaff: null,
      uninvitedEmail: user.email || null,
      error: 'Please use a verified Google account email to sign in.',
    };
    emitAuthState();
    return;
  }

  const email = user.email.trim().toLowerCase();
  const isOwnerEmail = email === OWNER_EMAIL;

  try {
    if (isOwnerEmail) {
      const adminRef = doc(db, 'admins', user.uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email,
          createdAt: serverTimestamp(),
        });
      }
    }

    const userRef = doc(db, 'users', user.uid);
    let userSnap = await getDoc(userRef);
    let userData = userSnap.exists() ? userSnap.data() : null;

    if (!userData) {
      if (isOwnerEmail) {
        const ownerPayload = {
          uid: user.uid,
          email,
          fullName: user.displayName || 'Aani Owner',
          username: sanitizeUsername(email.split('@')[0] || 'owner'),
          role: 'Owner' as StaffRole,
          branchId: 1,
          canDiscount: true,
          canCancelBill: true,
          canEditPrice: true,
          canViewReports: true,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, ownerPayload);
        userSnap = await getDoc(userRef);
        userData = userSnap.data()!;
      } else {
        // Look up invite issued by Owner/Admin
        const inviteQ = query(collection(db, 'staff_invites'), where('email', '==', email));
        const inviteSnaps = await getDocs(inviteQ);
        const activeInvite = inviteSnaps.docs.find((d) => d.data().isActive === true);
        if (!activeInvite) {
          stopAllListeners();
          currentAuthState = {
            status: 'uninvited',
            firebaseUser: user,
            signedInStaff: null,
            activeStaff: null,
            uninvitedEmail: email,
            error: `The Google account (${email}) is not registered as staff yet.`,
          };
          emitAuthState();
          return;
        }
        const inv = activeInvite.data();
        await setDoc(userRef, {
          uid: user.uid,
          email,
          fullName: String(inv.fullName),
          username: String(inv.username),
          role: inv.role as StaffRole,
          branchId: Number(inv.branchId || 1),
          canDiscount: Boolean(inv.canDiscount),
          canCancelBill: Boolean(inv.canCancelBill),
          canEditPrice: Boolean(inv.canEditPrice),
          canViewReports: Boolean(inv.canViewReports),
          isActive: true,
          inviteId: activeInvite.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        userSnap = await getDoc(userRef);
        userData = userSnap.data()!;
      }
    }

    if (userData.isActive !== true) {
      stopAllListeners();
      currentAuthState = {
        status: 'inactive',
        firebaseUser: user,
        signedInStaff: null,
        activeStaff: null,
        uninvitedEmail: email,
        error: 'This staff account has been deactivated by the Owner.',
      };
      emitAuthState();
      return;
    }

    // Ensure Owner exists in staff_directory as id 1
    if (isOwnerEmail) {
      const ownerDirRef = doc(db, 'staff_directory', '1');
      const ownerDirSnap = await getDoc(ownerDirRef);
      if (!ownerDirSnap.exists()) {
        await setDoc(ownerDirRef, {
          id: 1,
          workspaceId: WORKSPACE_ID,
          branchId: Number(userData.branchId || 1),
          username: String(userData.username || 'owner'),
          fullName: String(userData.fullName || 'Aani Owner'),
          role: 'Owner',
          canDiscount: true,
          canCancelBill: true,
          canEditPrice: true,
          canViewReports: true,
          isActive: true,
          created_at: nowIso(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await seedInitialWorkspaceIfEmpty();
    }

    const role = userData.role as StaffRole;
    await startListenersForRole(role);

    // Match numeric staff_directory ID
    const dirMatch = store.staff_directory.find(
      (s) => s.username.toLowerCase() === String(userData.username).toLowerCase()
    );
    const staffId = dirMatch ? dirMatch.id : isOwnerEmail ? 1 : 100 + (Math.abs(user.uid.charCodeAt(0) * 31 + user.uid.charCodeAt(1)) % 9000);

    const staffObj: StaffUser = {
      id: staffId,
      branch_id: Number(userData.branchId || 1),
      username: String(userData.username),
      full_name: String(userData.fullName),
      email,
      role,
      can_discount: userData.canDiscount ? 1 : 0,
      can_cancel_bill: userData.canCancelBill ? 1 : 0,
      can_edit_price: userData.canEditPrice ? 1 : 0,
      can_view_reports: userData.canViewReports ? 1 : 0,
      is_active: 1,
      created_at: nowIso(),
    };

    // Record login history silently
    try {
      const histId = generateId();
      await setDoc(doc(db, 'login_history', String(histId)), {
        id: histId,
        workspaceId: WORKSPACE_ID,
        staff_id: staffObj.id,
        username: staffObj.username,
        role: staffObj.role,
        logged_in_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // non-fatal
    }

    currentAuthState = {
      status: 'authenticated',
      firebaseUser: user,
      signedInStaff: staffObj,
      activeStaff: staffObj,
      uninvitedEmail: null,
      error: '',
    };
    emitAuthState();
  } catch (err) {
    console.error('Error resolving staff auth:', err);
    currentAuthState = {
      status: 'signed_out',
      firebaseUser: user,
      signedInStaff: null,
      activeStaff: null,
      uninvitedEmail: null,
      error: err instanceof Error ? err.message : String(err),
    };
    emitAuthState();
  }
}

let authInitStarted = false;
export function initCloudAuthObserver() {
  if (authInitStarted) return;
  authInitStarted = true;
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      stopAllListeners();
      currentAuthState = {
        status: 'signed_out',
        firebaseUser: null,
        signedInStaff: null,
        activeStaff: null,
        uninvitedEmail: null,
        error: '',
      };
      emitAuthState();
      return;
    }
    currentAuthState = {
      ...currentAuthState,
      status: 'loading',
      firebaseUser: user,
      error: '',
    };
    emitAuthState();
    void resolveAuthenticatedStaff(user);
  });
}

export async function signInWithGoogleCloud(): Promise<void> {
  currentAuthState = { ...currentAuthState, error: '' };
  emitAuthState();
  const result = await signInWithPopup(auth, googleProvider);
  if (result.user) {
    await resolveAuthenticatedStaff(result.user);
  }
}

export async function signOutCloud(): Promise<void> {
  stopAllListeners();
  await signOut(auth);
  currentAuthState = {
    status: 'signed_out',
    firebaseUser: null,
    signedInStaff: null,
    activeStaff: null,
    uninvitedEmail: null,
    error: '',
  };
  emitAuthState();
}

export async function switchCounterOperator(staffId: number, pin?: string): Promise<StaffUser> {
  if (!currentAuthState.signedInStaff) {
    throw new Error('Sign in with Google first');
  }
  const target = store.staff_directory.find((s) => s.id === staffId);
  if (!target || !target.isActive) {
    throw new Error('Selected staff member is not active');
  }
  if (target.pinHash) {
    if (!pin) throw new Error('Staff PIN required to switch operator');
    const h = await hashPin(pin);
    if (h !== target.pinHash) {
      throw new Error('Incorrect staff PIN');
    }
  }
  const nextStaff = directoryDocToStaffUser(target);
  currentAuthState = {
    ...currentAuthState,
    activeStaff: nextStaff,
  };
  emitAuthState();
  return nextStaff;
}

// ---------- BUSINESS HELPERS (PURE FIRESTORE) ----------

function hydrateOrderFromStore(orderId: number): OrderRecord | null {
  const ord = store.orders.find((o) => o.id === orderId);
  if (!ord) return null;
  const tbl = ord.table_id ? store.tables.find((t) => t.id === ord.table_id) : undefined;
  const cust = ord.customer_id ? store.customers.find((c) => c.id === ord.customer_id) : undefined;
  const stf = store.staff_directory.find((s) => s.id === ord.staff_id);
  const items = store.order_items
    .filter((it) => it.order_id === orderId)
    .sort((a, b) => (a.id || 0) - (b.id || 0));
  const payments = store.payments
    .filter((p) => p.order_id === orderId)
    .sort((a, b) => (a.id || 0) - (b.id || 0))
    .map((p) => ({
      ...p,
      staff_name: p.staff_name || store.staff_directory.find((s) => s.id === p.staff_id)?.fullName || '',
    }));

  return {
    ...ord,
    table_name: ord.table_name || tbl?.name || undefined,
    customer_name: ord.customer_name || cust?.name || undefined,
    customer_phone: ord.customer_phone || cust?.phone || undefined,
    staff_name: ord.staff_name || stf?.fullName || undefined,
    items,
    payments,
  };
}

function computeOrderNumbers(
  order: {
    branch_id: number;
    bill_discount_type: 'percent' | 'amount';
    bill_discount_value: number;
    paid_amount: number;
  },
  activeItems: Array<{
    id: number;
    quantity: number;
    unit_price: number;
    discount_type: 'percent' | 'amount';
    discount_value: number;
    gst_rate: number;
  }>
) {
  const settings = store.settings.find((s) => s.branch_id === order.branch_id) || store.settings[0];
  const taxMode = settings?.tax_mode || 'exclusive';
  const interstate = Boolean(settings?.interstate_igst);

  let subtotal = 0;
  let itemDiscountTotal = 0;
  let rawLinesAfterItemDisc = 0;

  const lineComputed: Array<{ id: number; afterItemDisc: number; itemDisc: number; gstRate: number }> = [];

  for (const it of activeItems) {
    const gross = Number((it.quantity * it.unit_price).toFixed(2));
    const itemDisc =
      it.discount_type === 'percent'
        ? Number(((gross * it.discount_value) / 100).toFixed(2))
        : Math.min(gross, Number(it.discount_value));
    const afterDisc = Math.max(0, Number((gross - itemDisc).toFixed(2)));
    subtotal += gross;
    itemDiscountTotal += itemDisc;
    rawLinesAfterItemDisc += afterDisc;
    lineComputed.push({ id: it.id, afterItemDisc: afterDisc, itemDisc, gstRate: it.gst_rate });
  }

  const billDiscAmt =
    order.bill_discount_type === 'percent'
      ? Number(((rawLinesAfterItemDisc * order.bill_discount_value) / 100).toFixed(2))
      : Math.min(rawLinesAfterItemDisc, Number(order.bill_discount_value));

  let taxableTotal = 0;
  let taxTotal = 0;
  const itemUpdates: Array<{ id: number; discount_amount: number; tax_amount: number; line_total: number }> = [];

  for (const lc of lineComputed) {
    const share = rawLinesAfterItemDisc > 0 ? lc.afterItemDisc / rawLinesAfterItemDisc : 0;
    const allocatedBillDisc = billDiscAmt * share;
    const netLine = Math.max(0, lc.afterItemDisc - allocatedBillDisc);

    let lineTaxable = netLine;
    let lineTax = 0;
    if (taxMode === 'inclusive') {
      lineTaxable = Number((netLine / (1 + lc.gstRate / 100)).toFixed(2));
      lineTax = Number((netLine - lineTaxable).toFixed(2));
    } else {
      lineTax = Number(((netLine * lc.gstRate) / 100).toFixed(2));
    }
    taxableTotal += lineTaxable;
    taxTotal += lineTax;

    const lineTotal =
      taxMode === 'inclusive' ? Number(netLine.toFixed(2)) : Number((lineTaxable + lineTax).toFixed(2));
    itemUpdates.push({
      id: lc.id,
      discount_amount: Number(lc.itemDisc.toFixed(2)),
      tax_amount: lineTax,
      line_total: lineTotal,
    });
  }

  const exactGrand = Number((taxableTotal + taxTotal).toFixed(2));
  const roundedGrand = Math.round(exactGrand);
  const roundOff = Number((roundedGrand - exactGrand).toFixed(2));
  const cgst = interstate ? 0 : Number((taxTotal / 2).toFixed(2));
  const sgst = interstate ? 0 : Number((taxTotal - cgst).toFixed(2));
  const igst = interstate ? Number(taxTotal.toFixed(2)) : 0;
  const due = Math.max(0, Number((roundedGrand - order.paid_amount).toFixed(2)));
  const payStatus: OrderRecord['payment_status'] =
    order.paid_amount <= 0 ? 'Unpaid' : due <= 0.01 ? 'Paid' : 'Partially Paid';

  return {
    orderTotals: {
      subtotal: Number(subtotal.toFixed(2)),
      item_discount_total: Number(itemDiscountTotal.toFixed(2)),
      bill_discount_amount: Number(billDiscAmt.toFixed(2)),
      taxable_amount: Number(taxableTotal.toFixed(2)),
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      tax_total: Number(taxTotal.toFixed(2)),
      round_off: roundOff,
      grand_total: roundedGrand,
      due_amount: due,
      payment_status: payStatus,
    },
    itemUpdates,
  };
}

function getSafeNextBillNumberFromStore(prefix: string, requestedNext: number): number {
  let candidate = Math.max(1, Math.floor(Number(requestedNext) || 1001));
  const prefixDash = `${prefix}-`;
  const used = new Set<number>();
  for (const o of store.orders) {
    if (o.bill_number.startsWith(prefixDash)) {
      const suffix = o.bill_number.slice(prefixDash.length);
      if (/^\d+$/.test(suffix)) used.add(Number(suffix));
    }
  }
  while (used.has(candidate)) candidate += 1;
  return candidate;
}

async function allocateBillNumberAtomic(branchId: number): Promise<string> {
  const settingsRef = doc(db, 'settings', String(branchId));
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(settingsRef);
    const data = snap.exists() ? snap.data() : null;
    const prefix = (String(data?.bill_prefix || 'AMC').trim() || 'AMC');
    const requested = Number(data?.bill_next_number || 1001);
    const nextNum = getSafeNextBillNumberFromStore(prefix, requested);
    if (snap.exists()) {
      tx.update(settingsRef, {
        bill_next_number: nextNum + 1,
        updatedAt: serverTimestamp(),
      });
    }
    return `${prefix}-${nextNum}`;
  });
}

async function deductRecipesForOrder(
  orderId: number,
  branchId: number,
  billNumber: string,
  staff: StaffUser
): Promise<void> {
  const items = store.order_items.filter(
    (it) => it.order_id === orderId && it.kot_status !== 'Cancelled' && it.menu_item_id !== null
  );

  for (const item of items) {
    const portion = item.portion === 'Half' ? 'Half' : 'Full';
    let recipeRows = store.recipes.filter((r) => r.menu_item_id === item.menu_item_id && r.portion === portion);
    let multiplier = 1;
    if (recipeRows.length === 0 && portion === 'Half') {
      recipeRows = store.recipes.filter((r) => r.menu_item_id === item.menu_item_id && r.portion === 'Full');
      multiplier = 0.6;
    }

    for (const r of recipeRows) {
      const deductQty = Number((r.quantity_required * multiplier * item.quantity).toFixed(3));
      const ing = store.ingredients.find((i) => i.id === r.ingredient_id);
      if (!ing) continue;
      const nextStock = Math.max(0, Number((ing.current_stock - deductQty).toFixed(3)));
      await updateDoc(doc(db, 'ingredients', String(ing.id)), {
        current_stock: nextStock,
        updated_at: nowIso(),
        updatedAt: serverTimestamp(),
      });
      const movId = generateId();
      await setDoc(doc(db, 'stock_movements', String(movId)), {
        id: movId,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        ingredient_id: ing.id,
        ingredient_name: ing.name,
        ingredient_unit: ing.unit,
        movement_type: 'Sale Deduction',
        quantity_delta: -deductQty,
        unit_cost: ing.cost_per_unit,
        reference_id: billNumber,
        notes: `Auto deduction for ${billNumber}`,
        staff_id: staff.id,
        staff_name: staff.full_name,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }
}

async function applyOrderPayments(
  orderId: number,
  branchId: number,
  grandTotal: number,
  currentPaid: number,
  customerId: number | null,
  payments: Array<{ payment_mode: string; amount: number; reference_no?: string }>,
  staff: StaffUser
) {
  let addedCash = 0;
  let addedPaid = 0;
  let addedCredit = 0;
  const batch = writeBatch(db);

  for (const p of payments) {
    const amt = Number(p.amount || 0);
    if (amt <= 0) continue;
    const payId = generateId();
    batch.set(doc(db, 'payments', String(payId)), {
      id: payId,
      workspaceId: WORKSPACE_ID,
      branch_id: branchId,
      order_id: orderId,
      payment_mode: String(p.payment_mode),
      amount: amt,
      reference_no: String(p.reference_no || ''),
      staff_id: staff.id,
      staff_name: staff.full_name,
      paid_at: nowIso(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (p.payment_mode === 'Credit/Due') {
      addedCredit += amt;
    } else {
      addedPaid += amt;
      if (p.payment_mode === 'Cash') addedCash += amt;
    }
  }

  const totalPaid = Number((currentPaid + addedPaid).toFixed(2));
  const due = Math.max(0, Number((grandTotal - totalPaid).toFixed(2)));
  const payStatus: OrderRecord['payment_status'] =
    totalPaid <= 0 ? 'Unpaid' : due <= 0.01 ? 'Paid' : 'Partially Paid';

  batch.update(doc(db, 'orders', String(orderId)), {
    paid_amount: totalPaid,
    due_amount: due,
    payment_status: payStatus,
    updatedAt: serverTimestamp(),
  });

  if (customerId) {
    const cust = store.customers.find((c) => c.id === customerId);
    if (cust) {
      const pointsEarned = Math.floor(totalPaid / 100);
      batch.update(doc(db, 'customers', String(customerId)), {
        total_purchases: Number((cust.total_purchases + grandTotal).toFixed(2)),
        visit_count: cust.visit_count + 1,
        loyalty_points: cust.loyalty_points + pointsEarned,
        credit_balance: Number((cust.credit_balance + (addedCredit > 0 ? addedCredit : 0)).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (addedCash > 0) {
    const openShift = store.cash_shifts.find((s) => s.branch_id === branchId && s.status === 'Open');
    if (openShift) {
      batch.update(doc(db, 'cash_shifts', String(openShift.id)), {
        cash_received: Number((openShift.cash_received + addedCash).toFixed(2)),
        expected_cash: Number((openShift.expected_cash + addedCash).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
    }
  }

  await batch.commit();
}

function getDatePart(ts: string | undefined): string {
  if (!ts) return '';
  return ts.slice(0, 10);
}

function getIsoWeekLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 7);
  const start = new Date(d.getFullYear(), 0, 1);
  const days = Math.floor((d.getTime() - start.getTime()) / 86400000);
  const week = String(Math.ceil((days + start.getDay() + 1) / 7)).padStart(2, '0');
  return `${d.getFullYear()}-W${week}`;
}

function computeDashboard(branchId: number): DashboardSummary {
  const today = todayStr();
  const branchOrders = store.orders.filter((o) => o.branch_id === branchId);
  const completedToday = branchOrders.filter(
    (o) => o.status === 'Completed' && getDatePart(o.created_at) === today
  );

  const todaySales = Number(completedToday.reduce((s, o) => s + o.grand_total, 0).toFixed(2));
  const netSales = Number(completedToday.reduce((s, o) => s + o.taxable_amount, 0).toFixed(2));

  const completedOrderIdsToday = new Set(completedToday.map((o) => o.id));
  const todayPayments = store.payments.filter(
    (p) => p.branch_id === branchId && completedOrderIdsToday.has(p.order_id) && getDatePart(p.paid_at) === today
  );

  let cashSales = 0;
  let upiSales = 0;
  let cardSales = 0;
  let creditSales = 0;
  for (const p of todayPayments) {
    if (p.payment_mode === 'Cash') cashSales += p.amount;
    else if (['UPI', 'Google Pay', 'PhonePe', 'Paytm'].includes(p.payment_mode)) upiSales += p.amount;
    else if (['Debit Card', 'Credit Card'].includes(p.payment_mode)) cardSales += p.amount;
    else if (p.payment_mode === 'Credit/Due') creditSales += p.amount;
  }

  const totalExpenses = Number(
    store.expenses
      .filter((e) => e.branch_id === branchId && e.expense_date === today)
      .reduce((s, e) => s + e.amount, 0)
      .toFixed(2)
  );

  const completedAllIds = new Set(branchOrders.filter((o) => o.status === 'Completed').map((o) => o.id));
  const itemStats = new Map<string, { item_name: string; qty: number; revenue: number }>();
  for (const it of store.order_items) {
    if (completedAllIds.has(it.order_id) && it.kot_status !== 'Cancelled') {
      const prev = itemStats.get(it.item_name) || { item_name: it.item_name, qty: 0, revenue: 0 };
      prev.qty += it.quantity;
      prev.revenue += it.line_total;
      itemStats.set(it.item_name, prev);
    }
  }
  const bestSellingItems = Array.from(itemStats.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 6);

  const lowStockItems = store.ingredients
    .filter((i) => i.branch_id === branchId && i.current_stock <= i.min_stock_alert)
    .sort((a, b) => a.current_stock - b.current_stock)
    .slice(0, 10);

  const recentBills = [...branchOrders]
    .sort((a, b) => b.id - a.id)
    .slice(0, 8)
    .map((o) => hydrateOrderFromStore(o.id)!)
    .filter(Boolean);

  const activeTables = store.tables
    .filter((t) => t.branch_id === branchId && t.status !== 'Available')
    .map((t) => {
      const ord = t.current_order_id ? store.orders.find((o) => o.id === t.current_order_id) : undefined;
      return {
        ...t,
        running_total: ord ? ord.grand_total : t.running_total || 0,
        bill_number: ord ? ord.bill_number : t.bill_number || undefined,
      };
    })
    .sort((a, b) => a.id - b.id);

  // Charts
  const dailyMap = new Map<string, { label: string; sales: number; expenses: number; orders: number }>();
  const weeklyMap = new Map<string, { label: string; sales: number; expenses: number; orders: number }>();
  const monthlyMap = new Map<string, { label: string; sales: number; expenses: number; orders: number }>();

  for (const o of branchOrders) {
    if (o.status !== 'Completed') continue;
    const day = getDatePart(o.created_at);
    if (!day) continue;

    const dEntry = dailyMap.get(day) || { label: day, sales: 0, expenses: 0, orders: 0 };
    dEntry.sales += o.grand_total;
    dEntry.orders += 1;
    dailyMap.set(day, dEntry);

    const wk = getIsoWeekLabel(day);
    const wEntry = weeklyMap.get(wk) || { label: wk, sales: 0, expenses: 0, orders: 0 };
    wEntry.sales += o.grand_total;
    wEntry.orders += 1;
    weeklyMap.set(wk, wEntry);

    const mo = day.slice(0, 7);
    const mEntry = monthlyMap.get(mo) || { label: mo, sales: 0, expenses: 0, orders: 0 };
    mEntry.sales += o.grand_total;
    mEntry.orders += 1;
    monthlyMap.set(mo, mEntry);
  }

  return {
    todaySales,
    todayOrders: completedToday.length,
    cashSales: Number(cashSales.toFixed(2)),
    upiSales: Number(upiSales.toFixed(2)),
    cardSales: Number(cardSales.toFixed(2)),
    creditSales: Number(creditSales.toFixed(2)),
    totalExpenses,
    netSales,
    profitEstimate: Number((netSales - totalExpenses).toFixed(2)),
    activeTablesCount: activeTables.length,
    bestSellingItems,
    lowStockItems,
    recentBills,
    activeTables,
    dailyChart: Array.from(dailyMap.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-7),
    weeklyChart: Array.from(weeklyMap.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-4),
    monthlyChart: Array.from(monthlyMap.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-6),
  };
}

function computeReports(branchId: number, from: string, to: string) {
  const inRange = (dt: string | undefined) => {
    const d = getDatePart(dt);
    return d >= from && d <= to;
  };

  const branchOrders = store.orders.filter((o) => o.branch_id === branchId && inRange(o.created_at));
  const completedOrders = branchOrders
    .filter((o) => o.status === 'Completed')
    .sort((a, b) => b.id - a.id)
    .map((o) => hydrateOrderFromStore(o.id)!)
    .filter(Boolean);

  const cancelledOrders = branchOrders
    .filter((o) => o.status === 'Cancelled')
    .sort((a, b) => b.id - a.id)
    .map((o) => ({
      ...o,
      staff_name: o.staff_name || store.staff_directory.find((s) => s.id === o.staff_id)?.fullName || '',
      cancelled_by_name:
        store.staff_directory.find((s) => s.id === o.cancelled_by_staff_id)?.fullName || '',
    }));

  const completedMap = new Map(completedOrders.map((o) => [o.id, o]));

  const itemAgg = new Map<string, { item_name: string; category_name: string; qty: number; total: number; tax: number }>();
  const catAgg = new Map<string, { category_name: string; qty: number; total: number }>();

  for (const it of store.order_items) {
    if (!completedMap.has(it.order_id) || it.kot_status === 'Cancelled') continue;
    const ik = `${it.item_name}__${it.category_name}`;
    const iv = itemAgg.get(ik) || { item_name: it.item_name, category_name: it.category_name, qty: 0, total: 0, tax: 0 };
    iv.qty += it.quantity;
    iv.total += it.line_total;
    iv.tax += it.tax_amount;
    itemAgg.set(ik, iv);

    const cat = it.category_name || 'Custom';
    const cv = catAgg.get(cat) || { category_name: cat, qty: 0, total: 0 };
    cv.qty += it.quantity;
    cv.total += it.line_total;
    catAgg.set(cat, cv);
  }

  const payAgg = new Map<string, { payment_mode: string; tx_count: number; total: number }>();
  for (const p of store.payments) {
    if (!completedMap.has(p.order_id) || !inRange(p.paid_at)) continue;
    const pv = payAgg.get(p.payment_mode) || { payment_mode: p.payment_mode, tx_count: 0, total: 0 };
    pv.tx_count += 1;
    pv.total += p.amount;
    payAgg.set(p.payment_mode, pv);
  }

  const cashierAgg = new Map<number, { cashier_name: string; bills: number; total_sales: number; total_discount: number }>();
  const typeAgg = new Map<string, { order_type: string; bills: number; total: number }>();
  const tableAgg = new Map<string, { table_name: string; section: string; bills: number; total: number }>();
  const dailyAgg = new Map<string, { period: string; bills: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number; discount: number; grand_total: number }>();
  const monthlyAgg = new Map<string, { period: string; bills: number; taxable: number; tax: number; grand_total: number }>();
  const yearlyAgg = new Map<string, { period: string; bills: number; taxable: number; tax: number; grand_total: number }>();

  for (const o of completedOrders) {
    const cName = o.staff_name || store.staff_directory.find((s) => s.id === o.staff_id)?.fullName || 'Staff';
    const cEntry = cashierAgg.get(o.staff_id) || { cashier_name: cName, bills: 0, total_sales: 0, total_discount: 0 };
    cEntry.bills += 1;
    cEntry.total_sales += o.grand_total;
    cEntry.total_discount += o.bill_discount_amount + o.item_discount_total;
    cashierAgg.set(o.staff_id, cEntry);

    const tEntry = typeAgg.get(o.order_type) || { order_type: o.order_type, bills: 0, total: 0 };
    tEntry.bills += 1;
    tEntry.total += o.grand_total;
    typeAgg.set(o.order_type, tEntry);

    if (o.order_type === 'Dine-in') {
      const tbl = o.table_id ? store.tables.find((t) => t.id === o.table_id) : undefined;
      const tName = tbl?.name || o.table_name || 'Non-Table';
      const tblKey = String(o.table_id || 'none');
      const tbEntry = tableAgg.get(tblKey) || { table_name: tName, section: tbl?.section || '', bills: 0, total: 0 };
      tbEntry.bills += 1;
      tbEntry.total += o.grand_total;
      tableAgg.set(tblKey, tbEntry);
    }

    const day = getDatePart(o.created_at);
    const dEntry = dailyAgg.get(day) || { period: day, bills: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, discount: 0, grand_total: 0 };
    dEntry.bills += 1;
    dEntry.taxable += o.taxable_amount;
    dEntry.cgst += o.cgst_amount;
    dEntry.sgst += o.sgst_amount;
    dEntry.igst += o.igst_amount;
    dEntry.tax += o.tax_total;
    dEntry.discount += o.bill_discount_amount + o.item_discount_total;
    dEntry.grand_total += o.grand_total;
    dailyAgg.set(day, dEntry);

    const mo = day.slice(0, 7);
    const mEntry = monthlyAgg.get(mo) || { period: mo, bills: 0, taxable: 0, tax: 0, grand_total: 0 };
    mEntry.bills += 1;
    mEntry.taxable += o.taxable_amount;
    mEntry.tax += o.tax_total;
    mEntry.grand_total += o.grand_total;
    monthlyAgg.set(mo, mEntry);

    const yr = day.slice(0, 4);
    const yEntry = yearlyAgg.get(yr) || { period: yr, bills: 0, taxable: 0, tax: 0, grand_total: 0 };
    yEntry.bills += 1;
    yEntry.taxable += o.taxable_amount;
    yEntry.tax += o.tax_total;
    yEntry.grand_total += o.grand_total;
    yearlyAgg.set(yr, yEntry);
  }

  const expenses = store.expenses
    .filter((e) => e.branch_id === branchId && e.expense_date >= from && e.expense_date <= to)
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date));

  const wastage = store.stock_movements
    .filter((sm) => sm.branch_id === branchId && sm.movement_type === 'Wastage' && inRange(sm.created_at))
    .sort((a, b) => b.id - a.id);

  const purchases = store.purchases
    .filter((p) => p.branch_id === branchId && p.purchase_date >= from && p.purchase_date <= to)
    .sort((a, b) => b.purchase_date.localeCompare(a.purchase_date));

  const stockSnapshot = store.ingredients
    .filter((i) => i.branch_id === branchId)
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    completedOrders,
    cancelledOrders,
    itemWise: Array.from(itemAgg.values()).sort((a, b) => b.total - a.total),
    categoryWise: Array.from(catAgg.values()).sort((a, b) => b.total - a.total),
    paymentWise: Array.from(payAgg.values()).sort((a, b) => b.total - a.total),
    cashierWise: Array.from(cashierAgg.values()).sort((a, b) => b.total_sales - a.total_sales),
    orderTypeWise: Array.from(typeAgg.values()),
    tableWise: Array.from(tableAgg.values()),
    expenses,
    wastage,
    purchases,
    stockSnapshot,
    dailySales: Array.from(dailyAgg.values()).sort((a, b) => b.period.localeCompare(a.period)),
    monthlySales: Array.from(monthlyAgg.values()).sort((a, b) => b.period.localeCompare(a.period)),
    yearlySales: Array.from(yearlyAgg.values()).sort((a, b) => b.period.localeCompare(a.period)),
  };
}

// ---------- UNIFIED CLOUD API ROUTER ----------

export async function cloudApiFetch<T>(url: string, options: RequestInit = {}, branchId = 1): Promise<T> {
  if (initialSyncPromise) {
    await initialSyncPromise;
  }

  const parsedUrl = new URL(url, 'https://pos.local');
  const path = parsedUrl.pathname;
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? (JSON.parse(String(options.body)) as Record<string, unknown>) : {};
  const staff = currentAuthState.activeStaff || currentAuthState.signedInStaff;

  if (!staff) {
    throw new Error('Authentication required');
  }

  try {
    // BRANCHES
    if (path === '/api/branches' && method === 'GET') {
      const list = [...store.branches].sort((a, b) => b.is_default - a.is_default || a.id - b.id);
      return list as unknown as T;
    }
    if (path === '/api/branches' && method === 'POST') {
      const name = String(body.name || '').trim();
      const code = String(body.code || '').trim().toUpperCase();
      if (!name || !code) throw new Error('Branch name and code are required');
      const id = generateId();
      const branchDoc = {
        id,
        workspaceId: WORKSPACE_ID,
        name,
        code,
        address: String(body.address || ''),
        phone: String(body.phone || ''),
        gstin: String(body.gstin || ''),
        is_default: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'branches', String(id)), branchDoc);
      await setDoc(doc(db, 'settings', String(id)), {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: id,
        restaurant_name: name,
        logo_url: '/src/assets/images/aani_logo_1795958071956.jpg',
        address: String(body.address || ''),
        phone: String(body.phone || ''),
        gstin: String(body.gstin || ''),
        currency_symbol: '₹',
        tax_mode: 'exclusive',
        default_gst_rate: 5,
        interstate_igst: 0,
        bill_prefix: code.slice(0, 4) || 'AMC',
        bill_next_number: 1001,
        bill_footer: 'Thank you for dining with us! Visit again.',
        printer_type: '80mm',
        kitchen_printer: 'Kitchen-Thermal-01',
        bar_printer: 'Drinks-Counter-02',
        counter_printer: 'Billing-80mm-Main',
        show_logo_on_bill: 1,
        show_gstin_on_bill: 1,
        show_address_on_bill: 1,
        show_payment_breakup: 1,
        theme: 'light',
        language: 'en',
        happy_hour_active: 0,
        happy_hour_discount_pct: 15,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { id, name, code, address: branchDoc.address, phone: branchDoc.phone, gstin: branchDoc.gstin, is_default: 0 } as unknown as T;
    }

    // SETTINGS
    if (path === '/api/settings' && method === 'GET') {
      const s = store.settings.find((x) => x.branch_id === branchId) || store.settings[0];
      return s as unknown as T;
    }
    if (path === '/api/settings' && method === 'PUT') {
      const current = store.settings.find((x) => x.branch_id === branchId) || store.settings[0];
      const prefix = String(body.bill_prefix ?? current?.bill_prefix ?? 'AMC').trim() || 'AMC';
      const safeNext = getSafeNextBillNumberFromStore(prefix, Number(body.bill_next_number ?? current?.bill_next_number ?? 1001));
      const docId = String(current?.id || branchId);
      const patch = {
        restaurant_name: String(body.restaurant_name ?? current?.restaurant_name ?? 'Aani Multi Cuisine'),
        logo_url: String(body.logo_url ?? current?.logo_url ?? ''),
        address: String(body.address ?? current?.address ?? ''),
        phone: String(body.phone ?? current?.phone ?? ''),
        gstin: String(body.gstin ?? current?.gstin ?? ''),
        currency_symbol: String(body.currency_symbol ?? current?.currency_symbol ?? '₹'),
        tax_mode: (body.tax_mode as 'exclusive' | 'inclusive') ?? current?.tax_mode ?? 'exclusive',
        default_gst_rate: Number(body.default_gst_rate ?? current?.default_gst_rate ?? 5),
        interstate_igst: Number(body.interstate_igst ?? current?.interstate_igst ?? 0),
        bill_prefix: prefix,
        bill_next_number: safeNext,
        bill_footer: String(body.bill_footer ?? current?.bill_footer ?? ''),
        printer_type: (body.printer_type as '80mm' | '58mm' | 'a4') ?? current?.printer_type ?? '80mm',
        kitchen_printer: String(body.kitchen_printer ?? current?.kitchen_printer ?? 'Kitchen-Thermal-01'),
        bar_printer: String(body.bar_printer ?? current?.bar_printer ?? 'Drinks-Counter-02'),
        counter_printer: String(body.counter_printer ?? current?.counter_printer ?? 'Billing-80mm-Main'),
        show_logo_on_bill: Number(body.show_logo_on_bill ?? current?.show_logo_on_bill ?? 1),
        show_gstin_on_bill: Number(body.show_gstin_on_bill ?? current?.show_gstin_on_bill ?? 1),
        show_address_on_bill: Number(body.show_address_on_bill ?? current?.show_address_on_bill ?? 1),
        show_payment_breakup: Number(body.show_payment_breakup ?? current?.show_payment_breakup ?? 1),
        theme: (body.theme as 'light' | 'dark') ?? current?.theme ?? 'light',
        language: (body.language as 'en' | 'hi') ?? current?.language ?? 'en',
        happy_hour_active: Number(body.happy_hour_active ?? current?.happy_hour_active ?? 0),
        happy_hour_discount_pct: Number(body.happy_hour_discount_pct ?? current?.happy_hour_discount_pct ?? 15),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'settings', docId), patch);
      return { ...current, ...patch, id: Number(docId), branch_id: branchId } as unknown as T;
    }

    // STAFF MANAGEMENT
    if (path === '/api/staff' && method === 'GET') {
      const list = store.staff_directory
        .filter((s) => s.branchId === branchId)
        .sort((a, b) => a.id - b.id)
        .map(directoryDocToStaffUser);
      return list as unknown as T;
    }
    if (path === '/api/staff/login-history' && method === 'GET') {
      const list = [...store.login_history].sort((a, b) => b.id - a.id).slice(0, 100);
      return list as unknown as T;
    }
    if (path === '/api/staff' && method === 'POST') {
      if (!['Owner', 'Admin'].includes(staff.role)) {
        throw new Error('Only Owner or Admin can add staff accounts');
      }
      const username = sanitizeUsername(String(body.username || ''));
      const fullName = String(body.full_name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const role = String(body.role || 'Cashier') as StaffRole;
      const pin = String(body.password || '').trim();
      if (!fullName || username.length < 2) throw new Error('Username and full name are required');
      if (store.staff_directory.some((s) => s.username.toLowerCase() === username)) {
        throw new Error('Username already exists');
      }
      const id = generateId();
      const pinHash = pin ? await hashPin(pin) : '';
      const dirPayload: Record<string, unknown> = {
        id,
        workspaceId: WORKSPACE_ID,
        branchId,
        username,
        fullName,
        role,
        canDiscount: Boolean(body.can_discount),
        canCancelBill: Boolean(body.can_cancel_bill),
        canEditPrice: Boolean(body.can_edit_price),
        canViewReports: Boolean(body.can_view_reports),
        isActive: true,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (pinHash) dirPayload.pinHash = pinHash;
      await setDoc(doc(db, 'staff_directory', String(id)), dirPayload);

      if (email && email.includes('@') && currentAuthState.firebaseUser) {
        await setDoc(doc(db, 'staff_invites', `inv_${id}`), {
          workspaceId: WORKSPACE_ID,
          email,
          username,
          fullName,
          role,
          branchId,
          canDiscount: Boolean(body.can_discount),
          canCancelBill: Boolean(body.can_cancel_bill),
          canEditPrice: Boolean(body.can_edit_price),
          canViewReports: Boolean(body.can_view_reports),
          isActive: true,
          createdByUid: currentAuthState.firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      return {
        id,
        branch_id: branchId,
        username,
        full_name: fullName,
        email: email || undefined,
        role,
        can_discount: body.can_discount ? 1 : 0,
        can_cancel_bill: body.can_cancel_bill ? 1 : 0,
        can_edit_price: body.can_edit_price ? 1 : 0,
        can_view_reports: body.can_view_reports ? 1 : 0,
        is_active: 1,
        created_at: nowIso(),
      } as unknown as T;
    }

    const staffPutMatch = path.match(/^\/api\/staff\/(\d+)$/);
    if (staffPutMatch && method === 'PUT') {
      if (!['Owner', 'Admin'].includes(staff.role)) {
        throw new Error('Only Owner or Admin can edit staff accounts');
      }
      const id = Number(staffPutMatch[1]);
      const existing = store.staff_directory.find((s) => s.id === id);
      if (!existing) throw new Error('Staff member not found');

      const nextFullName = body.full_name !== undefined ? String(body.full_name).trim() : existing.fullName;
      const nextRole = body.role !== undefined ? (String(body.role) as StaffRole) : existing.role;
      const nextCanDiscount = body.can_discount !== undefined ? Boolean(body.can_discount) : existing.canDiscount;
      const nextCanCancel = body.can_cancel_bill !== undefined ? Boolean(body.can_cancel_bill) : existing.canCancelBill;
      const nextCanEdit = body.can_edit_price !== undefined ? Boolean(body.can_edit_price) : existing.canEditPrice;
      const nextCanReports = body.can_view_reports !== undefined ? Boolean(body.can_view_reports) : existing.canViewReports;
      const nextIsActive = body.is_active !== undefined ? Boolean(body.is_active) : existing.isActive;

      const patch: Record<string, unknown> = {
        fullName: nextFullName,
        role: nextRole,
        canDiscount: nextCanDiscount,
        canCancelBill: nextCanCancel,
        canEditPrice: nextCanEdit,
        canViewReports: nextCanReports,
        isActive: nextIsActive,
        updatedAt: serverTimestamp(),
      };
      if (typeof body.password === 'string' && body.password.length >= 4) {
        patch.pinHash = await hashPin(body.password);
      }
      await updateDoc(doc(db, 'staff_directory', String(id)), patch);

      // Sync linked invite & email if updated
      const nextEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const inv = store.staff_invites.find(
        (x) => x.docId === `inv_${id}` || x.username.toLowerCase() === existing.username.toLowerCase()
      );
      if (inv) {
        await updateDoc(doc(db, 'staff_invites', inv.docId), {
          email: nextEmail || inv.email,
          fullName: nextFullName,
          role: nextRole,
          canDiscount: nextCanDiscount,
          canCancelBill: nextCanCancel,
          canEditPrice: nextCanEdit,
          canViewReports: nextCanReports,
          isActive: nextIsActive,
          updatedAt: serverTimestamp(),
        });
      } else if (nextEmail && nextEmail.includes('@') && currentAuthState.firebaseUser) {
        await setDoc(doc(db, 'staff_invites', `inv_${id}`), {
          workspaceId: WORKSPACE_ID,
          email: nextEmail,
          username: existing.username,
          fullName: nextFullName,
          role: nextRole,
          branchId: existing.branchId,
          canDiscount: nextCanDiscount,
          canCancelBill: nextCanCancel,
          canEditPrice: nextCanEdit,
          canViewReports: nextCanReports,
          isActive: nextIsActive,
          createdByUid: currentAuthState.firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Update any existing /users/{uid} docs matching this username (for admin permission live enforcement)
      if (['Owner', 'Admin'].includes(currentAuthState.signedInStaff?.role || '')) {
        try {
          const matchedUsers = await getDocs(
            query(collection(db, 'users'), where('username', '==', existing.username))
          );
          for (const uDoc of matchedUsers.docs) {
            await updateDoc(uDoc.ref, {
              fullName: nextFullName,
              role: nextRole,
              canDiscount: nextCanDiscount,
              canCancelBill: nextCanCancel,
              canEditPrice: nextCanEdit,
              canViewReports: nextCanReports,
              isActive: nextIsActive,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // ignore if non-admin
        }
      }

      return directoryDocToStaffUser({
        ...existing,
        fullName: nextFullName,
        role: nextRole,
        canDiscount: nextCanDiscount,
        canCancelBill: nextCanCancel,
        canEditPrice: nextCanEdit,
        canViewReports: nextCanReports,
        isActive: nextIsActive,
      }) as unknown as T;
    }

    const staffDeleteMatch = path.match(/^\/api\/staff\/(\d+)$/);
    if (staffDeleteMatch && method === 'DELETE') {
      if (!['Owner', 'Admin'].includes(staff.role)) {
        throw new Error('Only Owner or Admin can remove staff accounts');
      }
      const id = Number(staffDeleteMatch[1]);
      if (id === staff.id) {
        throw new Error('You cannot remove your own currently signed-in account');
      }
      const existing = store.staff_directory.find((s) => s.id === id);
      if (!existing) throw new Error('Staff member not found');
      if (existing.role === 'Owner') {
        throw new Error('Primary Owner account cannot be removed');
      }

      await deleteDoc(doc(db, 'staff_directory', String(id)));

      const matchingInvites = store.staff_invites.filter(
        (x) => x.docId === `inv_${id}` || x.username.toLowerCase() === existing.username.toLowerCase()
      );
      for (const inv of matchingInvites) {
        await deleteDoc(doc(db, 'staff_invites', inv.docId));
      }

      try {
        const matchedUsers = await getDocs(
          query(collection(db, 'users'), where('username', '==', existing.username))
        );
        for (const uDoc of matchedUsers.docs) {
          await deleteDoc(uDoc.ref);
        }
      } catch {
        // non-fatal if non-bootstrapped admin cannot list /users
      }

      return { ok: true } as unknown as T;
    }

    // CATEGORIES
    if (path === '/api/categories' && method === 'GET') {
      const list = store.categories
        .filter((c) => c.branch_id === branchId)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
      return list as unknown as T;
    }
    if (path === '/api/categories' && method === 'POST') {
      const name = String(body.name || '').trim();
      if (!name) throw new Error('Category name is required');
      const id = generateId();
      const cat = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        printer_station: (body.printer_station as PrinterStation) || 'Kitchen',
        sort_order: Number(body.sort_order || 99),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'categories', String(id)), cat);
      return { id, branch_id: branchId, name, printer_station: cat.printer_station, sort_order: cat.sort_order } as unknown as T;
    }
    const catDelMatch = path.match(/^\/api\/categories\/(\d+)$/);
    if (catDelMatch && method === 'DELETE') {
      await deleteDoc(doc(db, 'categories', catDelMatch[1]));
      return { ok: true } as unknown as T;
    }

    // MENU ITEMS
    if (path === '/api/menu-items' && method === 'GET') {
      const cats = new Map(store.categories.map((c) => [c.id, c]));
      const list = store.menu_items
        .filter((m) => m.branch_id === branchId)
        .map((m) => ({
          ...m,
          category_name: m.category_name || cats.get(m.category_id)?.name || '',
        }))
        .sort((a, b) => {
          const sa = cats.get(a.category_id)?.sort_order ?? 99;
          const sb = cats.get(b.category_id)?.sort_order ?? 99;
          return sa - sb || a.name.localeCompare(b.name);
        });
      return list as unknown as T;
    }
    if (path === '/api/menu-items' && method === 'POST') {
      if (!body.name || !body.category_id || body.price === undefined) {
        throw new Error('Name, category, and price are required');
      }
      const id = generateId();
      const catName = store.categories.find((c) => c.id === Number(body.category_id))?.name || '';
      const comboItems = Array.isArray(body.combo_items)
        ? body.combo_items.map(String)
        : typeof body.combo_items_json === 'string'
        ? (JSON.parse(body.combo_items_json) as string[])
        : [];
      const variants = Array.isArray(body.variants)
        ? body.variants
        : typeof body.variants_json === 'string'
        ? JSON.parse(body.variants_json)
        : [];
      const addons = Array.isArray(body.addons)
        ? body.addons
        : typeof body.addons_json === 'string'
        ? JSON.parse(body.addons_json)
        : [];

      const docData = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        category_id: Number(body.category_id),
        category_name: catName,
        item_code: String(body.item_code || `ITM${Date.now().toString().slice(-4)}`),
        name: String(body.name).trim(),
        description: String(body.description || ''),
        image_url: String(body.image_url || ''),
        price: Number(body.price),
        half_price: body.half_price !== undefined && body.half_price !== null && body.half_price !== '' ? Number(body.half_price) : null,
        gst_rate: Number(body.gst_rate ?? 5),
        veg_type: String(body.veg_type || 'Veg'),
        is_available: body.is_available !== undefined ? (body.is_available ? 1 : 0) : 1,
        is_combo: body.is_combo ? 1 : 0,
        combo_items: comboItems,
        variants,
        addons,
        happy_hour_price: body.happy_hour_price !== undefined && body.happy_hour_price !== null && body.happy_hour_price !== '' ? Number(body.happy_hour_price) : null,
        printer_station: String(body.printer_station || 'Kitchen'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'menu_items', String(id)), docData);
      return mapMenuItemFromDoc(docData) as unknown as T;
    }

    const menuItemMatch = path.match(/^\/api\/menu-items\/(\d+)$/);
    if (menuItemMatch && method === 'PUT') {
      const id = Number(menuItemMatch[1]);
      const cur = store.menu_items.find((m) => m.id === id);
      const catId = body.category_id !== undefined ? Number(body.category_id) : cur?.category_id || 1;
      const catName = store.categories.find((c) => c.id === catId)?.name || cur?.category_name || '';
      const comboItems = Array.isArray(body.combo_items)
        ? body.combo_items.map(String)
        : typeof body.combo_items_json === 'string'
        ? (JSON.parse(body.combo_items_json) as string[])
        : JSON.parse(cur?.combo_items_json || '[]');
      const variants = Array.isArray(body.variants)
        ? body.variants
        : typeof body.variants_json === 'string'
        ? JSON.parse(body.variants_json)
        : JSON.parse(cur?.variants_json || '[]');
      const addons = Array.isArray(body.addons)
        ? body.addons
        : typeof body.addons_json === 'string'
        ? JSON.parse(body.addons_json)
        : JSON.parse(cur?.addons_json || '[]');

      const patch = {
        category_id: catId,
        category_name: catName,
        item_code: String(body.item_code ?? cur?.item_code ?? 'ITM'),
        name: String(body.name ?? cur?.name ?? ''),
        description: String(body.description ?? cur?.description ?? ''),
        image_url: String(body.image_url ?? cur?.image_url ?? ''),
        price: Number(body.price ?? cur?.price ?? 0),
        half_price: body.half_price !== undefined ? (body.half_price !== null && body.half_price !== '' ? Number(body.half_price) : null) : cur?.half_price ?? null,
        gst_rate: Number(body.gst_rate ?? cur?.gst_rate ?? 5),
        veg_type: String(body.veg_type ?? cur?.veg_type ?? 'Veg'),
        is_available: body.is_available !== undefined ? (body.is_available ? 1 : 0) : cur?.is_available ?? 1,
        is_combo: body.is_combo !== undefined ? (body.is_combo ? 1 : 0) : cur?.is_combo ?? 0,
        combo_items: comboItems,
        variants,
        addons,
        happy_hour_price: body.happy_hour_price !== undefined ? (body.happy_hour_price !== null && body.happy_hour_price !== '' ? Number(body.happy_hour_price) : null) : cur?.happy_hour_price ?? null,
        printer_station: String(body.printer_station ?? cur?.printer_station ?? 'Kitchen'),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'menu_items', String(id)), patch);
      return mapMenuItemFromDoc({ ...cur, ...patch, id, branch_id: branchId }) as unknown as T;
    }
    if (menuItemMatch && method === 'DELETE') {
      await deleteDoc(doc(db, 'menu_items', menuItemMatch[1]));
      return { ok: true } as unknown as T;
    }

    // TABLES
    if (path === '/api/tables' && method === 'GET') {
      const list = store.tables
        .filter((t) => t.branch_id === branchId)
        .map((t) => {
          const ord = t.current_order_id
            ? store.orders.find((o) => o.id === t.current_order_id && ['Active', 'Held'].includes(o.status))
            : undefined;
          return {
            ...t,
            running_total: ord ? ord.grand_total : undefined,
            bill_number: ord ? ord.bill_number : undefined,
            kot_count: ord ? ord.kot_counter : undefined,
          };
        })
        .sort((a, b) => a.section.localeCompare(b.section) || a.id - b.id);
      return list as unknown as T;
    }
    if (path === '/api/tables' && method === 'POST') {
      const name = String(body.name || '').trim();
      const section = String(body.section || '').trim();
      if (!name || !section) throw new Error('Table name and section are required');
      const id = generateId();
      const tbl = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        section,
        capacity: Number(body.capacity || 4),
        status: 'Available',
        merged_into_table_id: null,
        current_order_id: null,
        running_total: 0,
        bill_number: null,
        kot_count: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'tables', String(id)), tbl);
      return tbl as unknown as T;
    }
    if (path === '/api/tables/transfer' && method === 'POST') {
      const fromId = Number(body.from_table_id);
      const toId = Number(body.to_table_id);
      if (!fromId || !toId || fromId === toId) throw new Error('Select two different tables to transfer');
      const fromTbl = store.tables.find((t) => t.id === fromId);
      const toTbl = store.tables.find((t) => t.id === toId);
      if (!fromTbl?.current_order_id) throw new Error('Source table has no active order');
      if (toTbl?.current_order_id) throw new Error('Destination table is already occupied');
      const ord = store.orders.find((o) => o.id === fromTbl.current_order_id);
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', String(fromTbl.current_order_id)), {
        table_id: toId,
        table_name: toTbl?.name || null,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'tables', String(toId)), {
        status: 'Occupied',
        current_order_id: fromTbl.current_order_id,
        running_total: ord?.grand_total || 0,
        bill_number: ord?.bill_number || null,
        kot_count: ord?.kot_counter || 1,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'tables', String(fromId)), {
        status: 'Available',
        current_order_id: null,
        running_total: 0,
        bill_number: null,
        kot_count: 0,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { ok: true } as unknown as T;
    }
    if (path === '/api/tables/merge' && method === 'POST') {
      const primaryId = Number(body.primary_table_id);
      const secondaryId = Number(body.secondary_table_id);
      if (!primaryId || !secondaryId || primaryId === secondaryId) throw new Error('Select two different tables to merge');
      const pTbl = store.tables.find((t) => t.id === primaryId);
      const sTbl = store.tables.find((t) => t.id === secondaryId);
      if (!pTbl?.current_order_id || !sTbl?.current_order_id) {
        throw new Error('Both tables must have active orders to merge bills, or transfer to an empty table');
      }
      const pOrd = store.orders.find((o) => o.id === pTbl.current_order_id);
      if (!pOrd) throw new Error('Primary order not found');

      const secItems = store.order_items.filter((it) => it.order_id === sTbl.current_order_id);
      const primItems = store.order_items.filter((it) => it.order_id === pTbl.current_order_id);
      const combinedActive = [...primItems, ...secItems].filter((it) => it.kot_status !== 'Cancelled');
      const computed = computeOrderNumbers(pOrd, combinedActive);

      const batch = writeBatch(db);
      for (const it of secItems) {
        batch.update(doc(db, 'order_items', String(it.id)), {
          order_id: pTbl.current_order_id,
          updatedAt: serverTimestamp(),
        });
      }
      for (const upd of computed.itemUpdates) {
        batch.update(doc(db, 'order_items', String(upd.id)), {
          discount_amount: upd.discount_amount,
          tax_amount: upd.tax_amount,
          line_total: upd.line_total,
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'orders', String(pTbl.current_order_id)), {
        ...computed.orderTotals,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'orders', String(sTbl.current_order_id)), {
        status: 'Cancelled',
        cancel_reason: 'Merged into another table bill',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'tables', String(pTbl.id)), {
        running_total: computed.orderTotals.grand_total,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'tables', String(secondaryId)), {
        status: 'Available',
        current_order_id: null,
        merged_into_table_id: null,
        running_total: 0,
        bill_number: null,
        kot_count: 0,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { ok: true } as unknown as T;
    }

    const tableMatch = path.match(/^\/api\/tables\/(\d+)$/);
    if (tableMatch && method === 'PUT') {
      const id = Number(tableMatch[1]);
      const cur = store.tables.find((t) => t.id === id);
      if (!cur) throw new Error('Table not found');
      const patch: Record<string, unknown> = {
        status: String(body.status ?? cur.status),
        updatedAt: serverTimestamp(),
      };
      if (body.name !== undefined) patch.name = String(body.name);
      if (body.section !== undefined) patch.section = String(body.section);
      if (body.capacity !== undefined) patch.capacity = Number(body.capacity);
      await updateDoc(doc(db, 'tables', String(id)), patch);
      return { ...cur, ...patch } as unknown as T;
    }
    if (tableMatch && method === 'DELETE') {
      const id = Number(tableMatch[1]);
      const cur = store.tables.find((t) => t.id === id);
      if (cur?.current_order_id) throw new Error('Cannot delete a table with an active order');
      await deleteDoc(doc(db, 'tables', String(id)));
      return { ok: true } as unknown as T;
    }

    // CUSTOMERS
    if (path === '/api/customers' && method === 'GET') {
      const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
      let list = store.customers.filter((c) => c.branch_id === branchId);
      if (q) {
        list = list.filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q));
      } else {
        list = [...list].sort((a, b) => b.total_purchases - a.total_purchases || a.id - b.id);
      }
      return list as unknown as T;
    }
    if (path === '/api/customers' && method === 'POST') {
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      if (!name || !phone) throw new Error('Customer name and phone are required');
      const id = generateId();
      const cust = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        phone,
        address: String(body.address || ''),
        loyalty_points: 0,
        discount_pct: Number(body.discount_pct || 0),
        credit_balance: 0,
        total_purchases: 0,
        visit_count: 0,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'customers', String(id)), cust);
      return cust as unknown as T;
    }
    const custDeleteMatch = path.match(/^\/api\/customers\/(\d+)$/);
    if (custDeleteMatch && method === 'DELETE') {
      if (!['Owner', 'Admin', 'Manager'].includes(staff.role)) {
        throw new Error('Only Owner, Admin, or Manager can remove customers');
      }
      const id = Number(custDeleteMatch[1]);
      const cust = store.customers.find((c) => c.id === id);
      if (!cust) throw new Error('Customer not found');
      if (cust.id === 1 && cust.name === 'Walk-in Guest') {
        throw new Error('Default Walk-in Guest profile cannot be removed');
      }
      if (cust.credit_balance > 0) {
        throw new Error('Cannot remove customer with pending credit due. Collect due first.');
      }
      await deleteDoc(doc(db, 'customers', String(id)));
      return { ok: true } as unknown as T;
    }
    const custSettleMatch = path.match(/^\/api\/customers\/(\d+)\/settle-credit$/);
    if (custSettleMatch && method === 'POST') {
      const id = Number(custSettleMatch[1]);
      const amt = Number(body.amount || 0);
      const payMode = String(body.payment_mode || 'Cash');
      if (amt <= 0) throw new Error('Positive settlement amount required');
      const cust = store.customers.find((c) => c.id === id);
      if (!cust) throw new Error('Customer not found');

      const batch = writeBatch(db);
      const newBal = Math.max(0, Number((cust.credit_balance - amt).toFixed(2)));
      batch.update(doc(db, 'customers', String(id)), {
        credit_balance: newBal,
        updatedAt: serverTimestamp(),
      });

      let remaining = amt;
      const dueOrders = store.orders
        .filter((o) => o.customer_id === id && o.due_amount > 0 && o.status === 'Completed')
        .sort((a, b) => a.id - b.id);
      for (const ord of dueOrders) {
        if (remaining <= 0) break;
        const payHere = Math.min(remaining, ord.due_amount);
        const payId = generateId();
        batch.set(doc(db, 'payments', String(payId)), {
          id: payId,
          workspaceId: WORKSPACE_ID,
          branch_id: cust.branch_id,
          order_id: ord.id,
          payment_mode: payMode,
          amount: payHere,
          reference_no: 'Credit Settlement',
          staff_id: staff.id,
          staff_name: staff.full_name,
          paid_at: nowIso(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const newPaid = Number((ord.paid_amount + payHere).toFixed(2));
        const newDue = Math.max(0, Number((ord.grand_total - newPaid).toFixed(2)));
        const pStatus = newDue <= 0.01 ? 'Paid' : 'Partially Paid';
        batch.update(doc(db, 'orders', String(ord.id)), {
          paid_amount: newPaid,
          due_amount: newDue,
          payment_status: pStatus,
          updatedAt: serverTimestamp(),
        });
        remaining = Number((remaining - payHere).toFixed(2));
      }

      if (payMode === 'Cash') {
        const openShift = store.cash_shifts.find((s) => s.branch_id === cust.branch_id && s.status === 'Open');
        if (openShift) {
          batch.update(doc(db, 'cash_shifts', String(openShift.id)), {
            cash_received: Number((openShift.cash_received + amt).toFixed(2)),
            expected_cash: Number((openShift.expected_cash + amt).toFixed(2)),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      return { ...cust, credit_balance: newBal } as unknown as T;
    }

    // SUPPLIERS
    if (path === '/api/suppliers' && method === 'GET') {
      return store.suppliers
        .filter((s) => s.branch_id === branchId)
        .sort((a, b) => a.name.localeCompare(b.name)) as unknown as T;
    }
    if (path === '/api/suppliers' && method === 'POST') {
      const name = String(body.name || '').trim();
      if (!name) throw new Error('Supplier name is required');
      const id = generateId();
      const sup = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        phone: String(body.phone || ''),
        address: String(body.address || ''),
        gstin: String(body.gstin || ''),
        total_purchased: 0,
        total_paid: 0,
        pending_balance: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'suppliers', String(id)), sup);
      return sup as unknown as T;
    }
    const supPayMatch = path.match(/^\/api\/suppliers\/(\d+)\/pay$/);
    if (supPayMatch && method === 'POST') {
      const id = Number(supPayMatch[1]);
      const amt = Number(body.amount || 0);
      if (amt <= 0) throw new Error('Payment amount must be positive');
      const sup = store.suppliers.find((s) => s.id === id);
      if (!sup) throw new Error('Supplier not found');
      const batch = writeBatch(db);
      const spId = generateId();
      batch.set(doc(db, 'supplier_payments', String(spId)), {
        id: spId,
        workspaceId: WORKSPACE_ID,
        branch_id: sup.branch_id,
        supplier_id: id,
        amount: amt,
        payment_mode: String(body.payment_mode || 'Bank Transfer'),
        reference_no: String(body.reference_no || ''),
        notes: String(body.notes || ''),
        staff_id: staff.id,
        paid_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const nextPaid = Number((sup.total_paid + amt).toFixed(2));
      const nextPending = Math.max(0, Number((sup.pending_balance - amt).toFixed(2)));
      batch.update(doc(db, 'suppliers', String(id)), {
        total_paid: nextPaid,
        pending_balance: nextPending,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { ...sup, total_paid: nextPaid, pending_balance: nextPending } as unknown as T;
    }

    // INGREDIENTS, RECIPES, PURCHASES, STOCK MOVEMENTS
    if (path === '/api/ingredients' && method === 'GET') {
      const supMap = new Map(store.suppliers.map((s) => [s.id, s.name]));
      const list = store.ingredients
        .filter((i) => i.branch_id === branchId)
        .map((i) => ({ ...i, supplier_name: i.supplier_name || (i.supplier_id ? supMap.get(i.supplier_id) : '') || '' }))
        .sort((a, b) => {
          const aLow = a.current_stock <= a.min_stock_alert ? 1 : 0;
          const bLow = b.current_stock <= b.min_stock_alert ? 1 : 0;
          return bLow - aLow || a.name.localeCompare(b.name);
        });
      return list as unknown as T;
    }
    if (path === '/api/ingredients' && method === 'POST') {
      const name = String(body.name || '').trim();
      const unit = String(body.unit || '') as Ingredient['unit'];
      if (!name || !unit) throw new Error('Ingredient name and unit are required');
      const id = generateId();
      const stock = Number(body.current_stock || 0);
      const supId = body.supplier_id ? Number(body.supplier_id) : null;
      const supName = supId ? store.suppliers.find((s) => s.id === supId)?.name || '' : '';
      const ing = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        name,
        unit,
        current_stock: stock,
        opening_stock: stock,
        min_stock_alert: Number(body.min_stock_alert || 5),
        cost_per_unit: Number(body.cost_per_unit || 0),
        expiry_date: body.expiry_date ? String(body.expiry_date) : null,
        supplier_id: supId,
        supplier_name: supName,
        updated_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'ingredients', String(id)), ing);
      if (stock > 0) {
        const movId = generateId();
        batch.set(doc(db, 'stock_movements', String(movId)), {
          id: movId,
          workspaceId: WORKSPACE_ID,
          branch_id: branchId,
          ingredient_id: id,
          ingredient_name: name,
          ingredient_unit: unit,
          movement_type: 'Opening',
          quantity_delta: stock,
          unit_cost: Number(body.cost_per_unit || 0),
          reference_id: 'INIT',
          notes: 'Opening Stock',
          staff_id: staff.id,
          staff_name: staff.full_name,
          created_at: nowIso(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return ing as unknown as T;
    }
    const ingAdjMatch = path.match(/^\/api\/ingredients\/(\d+)\/adjust$/);
    if (ingAdjMatch && method === 'POST') {
      const id = Number(ingAdjMatch[1]);
      const movementType = String(body.movement_type || '');
      const qty = Number(body.quantity || 0);
      if (qty === 0 || !['Adjustment', 'Wastage'].includes(movementType)) {
        throw new Error('Valid movement type (Adjustment/Wastage) and non-zero quantity required');
      }
      const ing = store.ingredients.find((i) => i.id === id);
      if (!ing) throw new Error('Ingredient not found');
      const delta = movementType === 'Wastage' ? -Math.abs(qty) : qty;
      const nextStock = Math.max(0, Number((ing.current_stock + delta).toFixed(3)));
      const batch = writeBatch(db);
      batch.update(doc(db, 'ingredients', String(id)), {
        current_stock: nextStock,
        updated_at: nowIso(),
        updatedAt: serverTimestamp(),
      });
      const movId = generateId();
      batch.set(doc(db, 'stock_movements', String(movId)), {
        id: movId,
        workspaceId: WORKSPACE_ID,
        branch_id: ing.branch_id,
        ingredient_id: id,
        ingredient_name: ing.name,
        ingredient_unit: ing.unit,
        movement_type: movementType,
        quantity_delta: delta,
        unit_cost: ing.cost_per_unit,
        reference_id: 'ADJ',
        notes: String(body.notes || movementType),
        staff_id: staff.id,
        staff_name: staff.full_name,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { ...ing, current_stock: nextStock } as unknown as T;
    }

    if (path === '/api/stock-movements' && method === 'GET') {
      return store.stock_movements
        .filter((sm) => sm.branch_id === branchId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 200) as unknown as T;
    }
    if (path === '/api/purchases' && method === 'GET') {
      return store.purchases
        .filter((p) => p.branch_id === branchId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 100) as unknown as T;
    }
    if (path === '/api/purchases' && method === 'POST') {
      const supId = Number(body.supplier_id || 0);
      const items = Array.isArray(body.items) ? (body.items as Array<{ ingredient_id: number; quantity: number; unit_cost: number; expiry_date?: string }>) : [];
      if (!supId || items.length === 0) throw new Error('Supplier and at least one purchase item are required');
      const sup = store.suppliers.find((s) => s.id === supId);
      const totalAmount = Number(items.reduce((s, it) => s + Number(it.quantity) * Number(it.unit_cost), 0).toFixed(2));
      const paid = Math.min(totalAmount, Number(body.paid_amount || 0));
      const pending = Number((totalAmount - paid).toFixed(2));
      const id = generateId();
      const invNo = String(body.invoice_no || `PUR-${Date.now().toString().slice(-5)}`);
      const purDate = String(body.purchase_date || todayStr());

      const batch = writeBatch(db);
      const purDoc = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        supplier_id: supId,
        supplier_name: sup?.name || '',
        invoice_no: invNo,
        purchase_date: purDate,
        total_amount: totalAmount,
        paid_amount: paid,
        payment_mode: String(body.payment_mode || 'Cash'),
        notes: String(body.notes || ''),
        items,
        staff_id: staff.id,
        staff_name: staff.full_name,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'purchases', String(id)), purDoc);

      for (const it of items) {
        const ing = store.ingredients.find((i) => i.id === Number(it.ingredient_id));
        if (ing) {
          batch.update(doc(db, 'ingredients', String(ing.id)), {
            current_stock: Number((ing.current_stock + Number(it.quantity)).toFixed(3)),
            cost_per_unit: Number(it.unit_cost),
            expiry_date: it.expiry_date || ing.expiry_date || null,
            updated_at: nowIso(),
            updatedAt: serverTimestamp(),
          });
        }
        const movId = generateId();
        batch.set(doc(db, 'stock_movements', String(movId)), {
          id: movId,
          workspaceId: WORKSPACE_ID,
          branch_id: branchId,
          ingredient_id: Number(it.ingredient_id),
          ingredient_name: ing?.name || '',
          ingredient_unit: ing?.unit || '',
          movement_type: 'Purchase',
          quantity_delta: Number(it.quantity),
          unit_cost: Number(it.unit_cost),
          reference_id: invNo,
          notes: String(body.notes || 'Stock Purchase'),
          staff_id: staff.id,
          staff_name: staff.full_name,
          created_at: nowIso(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (sup) {
        batch.update(doc(db, 'suppliers', String(supId)), {
          total_purchased: Number((sup.total_purchased + totalAmount).toFixed(2)),
          total_paid: Number((sup.total_paid + paid).toFixed(2)),
          pending_balance: Number((sup.pending_balance + pending).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return mapPurchaseFromDoc(purDoc) as unknown as T;
    }

    if (path === '/api/recipes' && method === 'GET') {
      return store.recipes
        .filter((r) => r.branch_id === branchId)
        .sort((a, b) => (a.menu_item_name || '').localeCompare(b.menu_item_name || '') || a.portion.localeCompare(b.portion)) as unknown as T;
    }
    if (path === '/api/recipes' && method === 'POST') {
      const menuId = Number(body.menu_item_id);
      const ingId = Number(body.ingredient_id);
      const qty = Number(body.quantity_required);
      if (!menuId || !ingId || qty <= 0) throw new Error('Menu item, ingredient, and positive quantity are required');
      const m = store.menu_items.find((x) => x.id === menuId);
      const ing = store.ingredients.find((x) => x.id === ingId);
      const id = generateId();
      const rec = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        menu_item_id: menuId,
        menu_item_name: m?.name || '',
        portion: body.portion === 'Half' ? 'Half' : 'Full',
        ingredient_id: ingId,
        ingredient_name: ing?.name || '',
        ingredient_unit: ing?.unit || '',
        quantity_required: qty,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'recipes', String(id)), rec);
      return rec as unknown as T;
    }
    const recDelMatch = path.match(/^\/api\/recipes\/(\d+)$/);
    if (recDelMatch && method === 'DELETE') {
      await deleteDoc(doc(db, 'recipes', recDelMatch[1]));
      return { ok: true } as unknown as T;
    }

    // ORDERS & BILLING
    if (path === '/api/orders' && method === 'GET') {
      const status = parsedUrl.searchParams.get('status') || '';
      const list = store.orders
        .filter((o) => o.branch_id === branchId && (!status || o.status === status))
        .sort((a, b) => b.id - a.id)
        .slice(0, 150)
        .map((o) => hydrateOrderFromStore(o.id)!)
        .filter(Boolean);
      return list as unknown as T;
    }
    const orderGetMatch = path.match(/^\/api\/orders\/(\d+)$/);
    if (orderGetMatch && method === 'GET') {
      const hydrated = hydrateOrderFromStore(Number(orderGetMatch[1]));
      if (!hydrated) throw new Error('Order not found');
      return hydrated as unknown as T;
    }

    if (path === '/api/orders' && method === 'POST') {
      const idempotencyKey = String(body.idempotency_key || `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      const existing = store.orders.find((o) => o.idempotency_key === idempotencyKey);
      if (existing) return hydrateOrderFromStore(existing.id) as unknown as T;

      const itemsInput = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
      if (itemsInput.length === 0) throw new Error('At least one item is required in the order');

      const hasItemDiscount = itemsInput.some((it) => Number(it.discount_value || 0) > 0);
      if ((Number(body.bill_discount_value || 0) > 0 || hasItemDiscount) && !staff.can_discount) {
        throw new Error('Your account does not have discount permission');
      }

      const action: OrderRecord['status'] =
        body.action === 'hold' ? 'Held' : body.action === 'complete' ? 'Completed' : 'Active';
      if (action === 'Completed' && staff.role === 'Waiter') {
        throw new Error('Waiters can send KOT and hold bills. A Cashier or Manager must settle payments.');
      }

      const billNumber = await allocateBillNumberAtomic(branchId);
      const orderId = generateId();
      const kotCounter = action === 'Held' ? 0 : 1;
      const tableId = body.table_id ? Number(body.table_id) : null;
      const tbl = tableId ? store.tables.find((t) => t.id === tableId) : undefined;
      const custId = body.customer_id ? Number(body.customer_id) : null;
      const cust = custId ? store.customers.find((c) => c.id === custId) : undefined;

      const preparedItems = itemsInput.map((it) => {
        const itemId = generateId();
        let unitPrice = Number(it.unit_price || 0);
        if (it.menu_item_id && !it.is_custom && !staff.can_edit_price) {
          const menuRow = store.menu_items.find((m) => m.id === Number(it.menu_item_id));
          if (menuRow) {
            const base = it.portion === 'Half' && menuRow.half_price ? menuRow.half_price : menuRow.price;
            if (unitPrice < base * 0.5) unitPrice = base;
          }
        }
        const addons = Array.isArray(it.addons)
          ? it.addons
          : typeof it.addons_json === 'string'
          ? JSON.parse(it.addons_json)
          : [];
        return {
          id: itemId,
          workspaceId: WORKSPACE_ID,
          branch_id: branchId,
          order_id: orderId,
          menu_item_id: it.menu_item_id ? Number(it.menu_item_id) : null,
          item_name: String(it.item_name),
          category_name: String(it.category_name || ''),
          printer_station: (it.printer_station as PrinterStation) || 'Kitchen',
          portion: (it.portion as OrderItem['portion']) || 'Full',
          variant_name: String(it.variant_name || ''),
          addons,
          quantity: Number(it.quantity || 1),
          unit_price: unitPrice,
          discount_type: (it.discount_type === 'percent' ? 'percent' : 'amount') as 'percent' | 'amount',
          discount_value: Number(it.discount_value || 0),
          gst_rate: Number(it.gst_rate ?? 5),
          notes: String(it.notes || ''),
          kot_number: kotCounter || 1,
          kot_status: (action === 'Completed' ? 'Served' : 'Pending') as OrderItem['kot_status'],
          is_custom: it.is_custom ? 1 : 0,
          created_at: nowIso(),
        };
      });

      const billDiscountType = body.bill_discount_type === 'percent' ? 'percent' : 'amount';
      const billDiscountValue = Number(body.bill_discount_value || 0);
      const computed = computeOrderNumbers(
        { branch_id: branchId, bill_discount_type: billDiscountType, bill_discount_value: billDiscountValue, paid_amount: 0 },
        preparedItems
      );
      const updMap = new Map(computed.itemUpdates.map((u) => [u.id, u]));

      const createdAtStr = nowIso();
      const orderDoc = {
        id: orderId,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        bill_number: billNumber,
        idempotency_key: idempotencyKey,
        order_type: (body.order_type as OrderRecord['order_type']) || 'Dine-in',
        table_id: tableId,
        table_name: tbl?.name || null,
        customer_id: custId,
        customer_name: cust?.name || null,
        customer_phone: cust?.phone || null,
        staff_id: staff.id,
        staff_name: staff.full_name,
        status: action,
        bill_discount_type: billDiscountType,
        bill_discount_value: billDiscountValue,
        paid_amount: 0,
        delivery_address: String(body.delivery_address || ''),
        delivery_phone: String(body.delivery_phone || ''),
        notes: String(body.notes || ''),
        cancel_reason: '',
        cancelled_by_staff_id: null,
        kot_counter: kotCounter,
        created_at: createdAtStr,
        completed_at: action === 'Completed' ? createdAtStr : null,
        ...computed.orderTotals,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', String(orderId)), orderDoc);

      for (const pi of preparedItems) {
        const u = updMap.get(pi.id)!;
        batch.set(doc(db, 'order_items', String(pi.id)), {
          ...pi,
          discount_amount: u.discount_amount,
          tax_amount: u.tax_amount,
          line_total: u.line_total,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if ((body.order_type || 'Dine-in') === 'Dine-in' && tableId) {
        if (action === 'Completed') {
          batch.update(doc(db, 'tables', String(tableId)), {
            status: 'Available',
            current_order_id: null,
            running_total: 0,
            bill_number: null,
            kot_count: 0,
            updatedAt: serverTimestamp(),
          });
        } else if (action === 'Active') {
          batch.update(doc(db, 'tables', String(tableId)), {
            status: 'Occupied',
            current_order_id: orderId,
            running_total: computed.orderTotals.grand_total,
            bill_number: billNumber,
            kot_count: kotCounter,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();

      if (action === 'Completed') {
        const paymentsInput = Array.isArray(body.payments) ? (body.payments as Array<{ payment_mode: string; amount: number; reference_no?: string }>) : [];
        await applyOrderPayments(
          orderId,
          branchId,
          computed.orderTotals.grand_total,
          0,
          custId,
          paymentsInput,
          staff
        );
        // Update local store temporarily for recipe deduction if snapshot hasn't arrived yet
        for (const pi of preparedItems) {
          if (!store.order_items.some((x) => x.id === pi.id)) {
            const u = updMap.get(pi.id)!;
            store.order_items.push(mapOrderItemFromDoc({ ...pi, ...u }));
          }
        }
        await deductRecipesForOrder(orderId, branchId, billNumber, staff);
      }

      // Optimistically return hydrated order immediately
      const hydratedItems = preparedItems.map((pi) => {
        const u = updMap.get(pi.id)!;
        return mapOrderItemFromDoc({ ...pi, ...u });
      });
      return {
        ...orderDoc,
        items: hydratedItems,
        payments: [],
      } as unknown as T;
    }

    const orderItemsMatch = path.match(/^\/api\/orders\/(\d+)\/items$/);
    if (orderItemsMatch && method === 'POST') {
      const orderId = Number(orderItemsMatch[1]);
      const order = store.orders.find((o) => o.id === orderId);
      if (!order) throw new Error('Order not found');
      if (order.status === 'Completed' || order.status === 'Cancelled') {
        throw new Error('Cannot modify a completed or cancelled bill');
      }
      const itemsInput = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
      const nextKot = order.kot_counter + 1;
      const nextDiscType = (body.bill_discount_type as 'percent' | 'amount') ?? order.bill_discount_type;
      const nextDiscVal = body.bill_discount_value !== undefined ? Number(body.bill_discount_value) : order.bill_discount_value;
      const nextCustId = body.customer_id !== undefined ? (body.customer_id ? Number(body.customer_id) : null) : order.customer_id;
      const cust = nextCustId ? store.customers.find((c) => c.id === nextCustId) : undefined;
      const nextNotes = body.notes !== undefined ? String(body.notes) : order.notes;

      const newItems = itemsInput.map((it) => {
        const addons = Array.isArray(it.addons)
          ? it.addons
          : typeof it.addons_json === 'string'
          ? JSON.parse(it.addons_json)
          : [];
        return {
          id: generateId(),
          workspaceId: WORKSPACE_ID,
          branch_id: order.branch_id,
          order_id: orderId,
          menu_item_id: it.menu_item_id ? Number(it.menu_item_id) : null,
          item_name: String(it.item_name),
          category_name: String(it.category_name || ''),
          printer_station: (it.printer_station as PrinterStation) || 'Kitchen',
          portion: (it.portion as OrderItem['portion']) || 'Full',
          variant_name: String(it.variant_name || ''),
          addons,
          quantity: Number(it.quantity || 1),
          unit_price: Number(it.unit_price || 0),
          discount_type: (it.discount_type === 'percent' ? 'percent' : 'amount') as 'percent' | 'amount',
          discount_value: Number(it.discount_value || 0),
          gst_rate: Number(it.gst_rate ?? 5),
          notes: String(it.notes || ''),
          kot_number: nextKot,
          kot_status: 'Pending' as OrderItem['kot_status'],
          is_custom: it.is_custom ? 1 : 0,
          created_at: nowIso(),
        };
      });

      const existingActive = store.order_items.filter((it) => it.order_id === orderId && it.kot_status !== 'Cancelled');
      const combined = [...existingActive, ...newItems];
      const computed = computeOrderNumbers(
        {
          branch_id: order.branch_id,
          bill_discount_type: nextDiscType,
          bill_discount_value: nextDiscVal,
          paid_amount: order.paid_amount,
        },
        combined
      );
      const updMap = new Map(computed.itemUpdates.map((u) => [u.id, u]));

      const batch = writeBatch(db);
      for (const ni of newItems) {
        const u = updMap.get(ni.id)!;
        batch.set(doc(db, 'order_items', String(ni.id)), {
          ...ni,
          discount_amount: u.discount_amount,
          tax_amount: u.tax_amount,
          line_total: u.line_total,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const ei of existingActive) {
        const u = updMap.get(ei.id);
        if (u) {
          batch.update(doc(db, 'order_items', String(ei.id)), {
            discount_amount: u.discount_amount,
            tax_amount: u.tax_amount,
            line_total: u.line_total,
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.update(doc(db, 'orders', String(orderId)), {
        status: 'Active',
        kot_counter: nextKot,
        bill_discount_type: nextDiscType,
        bill_discount_value: nextDiscVal,
        customer_id: nextCustId,
        customer_name: cust?.name || order.customer_name || null,
        customer_phone: cust?.phone || order.customer_phone || null,
        notes: nextNotes,
        ...computed.orderTotals,
        updatedAt: serverTimestamp(),
      });
      if (order.table_id) {
        batch.update(doc(db, 'tables', String(order.table_id)), {
          status: 'Occupied',
          current_order_id: orderId,
          running_total: computed.orderTotals.grand_total,
          bill_number: order.bill_number,
          kot_count: nextKot,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const updatedOrder = {
        ...order,
        status: 'Active' as const,
        kot_counter: nextKot,
        bill_discount_type: nextDiscType,
        bill_discount_value: nextDiscVal,
        customer_id: nextCustId,
        notes: nextNotes,
        ...computed.orderTotals,
        items: combined.map((c) => {
          const u = updMap.get(c.id)!;
          return mapOrderItemFromDoc({ ...c, ...u });
        }),
        payments: store.payments.filter((p) => p.order_id === orderId),
      };
      return updatedOrder as unknown as T;
    }

    if (orderGetMatch && method === 'PUT') {
      const orderId = Number(orderGetMatch[1]);
      const order = store.orders.find((o) => o.id === orderId);
      if (!order) throw new Error('Order not found');
      if (Number(body.bill_discount_value || 0) > 0 && !staff.can_discount) {
        throw new Error('Discount permission required');
      }
      const nextStatus = (body.status as OrderRecord['status']) ?? order.status;
      const nextCustId = body.customer_id !== undefined ? (body.customer_id ? Number(body.customer_id) : null) : order.customer_id;
      const cust = nextCustId ? store.customers.find((c) => c.id === nextCustId) : undefined;
      const nextDiscType = (body.bill_discount_type as 'percent' | 'amount') ?? order.bill_discount_type;
      const nextDiscVal = body.bill_discount_value !== undefined ? Number(body.bill_discount_value) : order.bill_discount_value;
      const nextNotes = body.notes !== undefined ? String(body.notes) : order.notes;

      const activeItems = store.order_items.filter((it) => it.order_id === orderId && it.kot_status !== 'Cancelled');
      const computed = computeOrderNumbers(
        { branch_id: order.branch_id, bill_discount_type: nextDiscType, bill_discount_value: nextDiscVal, paid_amount: order.paid_amount },
        activeItems
      );
      const batch = writeBatch(db);
      for (const upd of computed.itemUpdates) {
        batch.update(doc(db, 'order_items', String(upd.id)), {
          discount_amount: upd.discount_amount,
          tax_amount: upd.tax_amount,
          line_total: upd.line_total,
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'orders', String(orderId)), {
        status: nextStatus,
        customer_id: nextCustId,
        customer_name: cust?.name || order.customer_name || null,
        customer_phone: cust?.phone || order.customer_phone || null,
        bill_discount_type: nextDiscType,
        bill_discount_value: nextDiscVal,
        notes: nextNotes,
        ...computed.orderTotals,
        updatedAt: serverTimestamp(),
      });
      if (nextStatus === 'Active' && order.table_id) {
        batch.update(doc(db, 'tables', String(order.table_id)), {
          status: 'Occupied',
          current_order_id: orderId,
          running_total: computed.orderTotals.grand_total,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return { ...hydrateOrderFromStore(orderId), status: nextStatus, ...computed.orderTotals } as unknown as T;
    }

    const orderSplitMatch = path.match(/^\/api\/orders\/(\d+)\/split$/);
    if (orderSplitMatch && method === 'POST') {
      const orderId = Number(orderSplitMatch[1]);
      const itemIds = Array.isArray(body.item_ids) ? body.item_ids.map(Number) : [];
      if (itemIds.length === 0) throw new Error('Select at least one item to split into a separate bill');
      const orig = store.orders.find((o) => o.id === orderId);
      if (!orig) throw new Error('Order not found');

      const splitBillNo = await allocateBillNumberAtomic(orig.branch_id);
      const splitId = generateId();
      const origItems = store.order_items.filter((it) => it.order_id === orderId);
      const movedItems = origItems.filter((it) => itemIds.includes(it.id));
      const keptItems = origItems.filter((it) => !itemIds.includes(it.id) && it.kot_status !== 'Cancelled');

      const keptCalc = computeOrderNumbers(orig, keptItems);
      const movedCalc = computeOrderNumbers(
        { branch_id: orig.branch_id, bill_discount_type: 'amount', bill_discount_value: 0, paid_amount: 0 },
        movedItems.filter((it) => it.kot_status !== 'Cancelled')
      );

      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', String(splitId)), {
        id: splitId,
        workspaceId: WORKSPACE_ID,
        branch_id: orig.branch_id,
        bill_number: splitBillNo,
        idempotency_key: `split-${orderId}-${Date.now()}`,
        order_type: orig.order_type,
        table_id: orig.table_id ?? null,
        table_name: orig.table_name ?? null,
        customer_id: orig.customer_id ?? null,
        customer_name: orig.customer_name ?? null,
        customer_phone: orig.customer_phone ?? null,
        staff_id: staff.id,
        staff_name: staff.full_name,
        status: 'Active',
        bill_discount_type: 'amount',
        bill_discount_value: 0,
        paid_amount: 0,
        delivery_address: '',
        delivery_phone: '',
        notes: 'Split Bill',
        cancel_reason: '',
        cancelled_by_staff_id: null,
        kot_counter: orig.kot_counter,
        created_at: nowIso(),
        completed_at: null,
        ...movedCalc.orderTotals,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const mi of movedItems) {
        const u = movedCalc.itemUpdates.find((x) => x.id === mi.id);
        batch.update(doc(db, 'order_items', String(mi.id)), {
          order_id: splitId,
          ...(u ? { discount_amount: u.discount_amount, tax_amount: u.tax_amount, line_total: u.line_total } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      for (const u of keptCalc.itemUpdates) {
        batch.update(doc(db, 'order_items', String(u.id)), {
          discount_amount: u.discount_amount,
          tax_amount: u.tax_amount,
          line_total: u.line_total,
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'orders', String(orderId)), {
        ...keptCalc.orderTotals,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { original: hydrateOrderFromStore(orderId), split: hydrateOrderFromStore(splitId) } as unknown as T;
    }

    const orderSettleMatch = path.match(/^\/api\/orders\/(\d+)\/settle$/);
    if (orderSettleMatch && method === 'POST') {
      if (staff.role === 'Waiter') {
        throw new Error('Waiters cannot settle bills. Please hand over to the Cashier.');
      }
      const orderId = Number(orderSettleMatch[1]);
      const payments = Array.isArray(body.payments) ? (body.payments as Array<{ payment_mode: string; amount: number; reference_no?: string }>) : [];
      if (payments.length === 0) throw new Error('At least one payment entry is required');

      const order = store.orders.find((o) => o.id === orderId);
      if (!order) throw new Error('Order not found');
      if (order.status === 'Cancelled') throw new Error('Cannot settle a cancelled bill');

      let grandTotal = order.grand_total;
      let billDiscValue = order.bill_discount_value;
      const redeemPts = Number(body.redeem_points || 0);
      const batch = writeBatch(db);

      if (redeemPts > 0 && order.customer_id) {
        const cust = store.customers.find((c) => c.id === order.customer_id);
        const pts = cust ? Math.min(cust.loyalty_points, redeemPts) : 0;
        if (cust && pts > 0) {
          batch.update(doc(db, 'customers', String(cust.id)), {
            loyalty_points: cust.loyalty_points - pts,
            updatedAt: serverTimestamp(),
          });
          billDiscValue += pts;
          const activeItems = store.order_items.filter((it) => it.order_id === orderId && it.kot_status !== 'Cancelled');
          const recomputed = computeOrderNumbers(
            { branch_id: order.branch_id, bill_discount_type: 'amount', bill_discount_value: billDiscValue, paid_amount: order.paid_amount },
            activeItems
          );
          grandTotal = recomputed.orderTotals.grand_total;
          for (const u of recomputed.itemUpdates) {
            batch.update(doc(db, 'order_items', String(u.id)), {
              discount_amount: u.discount_amount,
              tax_amount: u.tax_amount,
              line_total: u.line_total,
              updatedAt: serverTimestamp(),
            });
          }
          batch.update(doc(db, 'orders', String(orderId)), {
            bill_discount_type: 'amount',
            bill_discount_value: billDiscValue,
            ...recomputed.orderTotals,
            updatedAt: serverTimestamp(),
          });
        }
      }

      const alreadyCompleted = order.status === 'Completed';
      const completedAt = order.completed_at || nowIso();
      batch.update(doc(db, 'orders', String(orderId)), {
        status: 'Completed',
        completed_at: completedAt,
        updatedAt: serverTimestamp(),
      });

      if (!alreadyCompleted) {
        const activeItems = store.order_items.filter((it) => it.order_id === orderId && it.kot_status !== 'Cancelled');
        for (const it of activeItems) {
          batch.update(doc(db, 'order_items', String(it.id)), {
            kot_status: 'Served',
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (order.table_id) {
        batch.update(doc(db, 'tables', String(order.table_id)), {
          status: 'Available',
          current_order_id: null,
          running_total: 0,
          bill_number: null,
          kot_count: 0,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      await applyOrderPayments(
        orderId,
        order.branch_id,
        grandTotal,
        order.paid_amount,
        order.customer_id,
        payments,
        staff
      );

      if (!alreadyCompleted) {
        await deductRecipesForOrder(orderId, order.branch_id, order.bill_number, staff);
      }

      return {
        ...(hydrateOrderFromStore(orderId) || order),
        status: 'Completed',
        completed_at: completedAt,
        payment_status: 'Paid',
      } as unknown as T;
    }

    const orderCancelMatch = path.match(/^\/api\/orders\/(\d+)\/cancel$/);
    if (orderCancelMatch && method === 'POST') {
      const orderId = Number(orderCancelMatch[1]);
      const reason = String(body.reason || '').trim();
      if (reason.length < 3) throw new Error('Cancellation reason is required');

      let approverId = staff.id;
      if (!staff.can_cancel_bill && !['Owner', 'Admin', 'Manager'].includes(staff.role)) {
        const adminUsername = String(body.admin_username || '').trim().toLowerCase();
        const adminPin = String(body.admin_password || '');
        const approver = store.staff_directory.find(
          (s) => s.username.toLowerCase() === adminUsername && s.isActive && (s.canCancelBill || ['Owner', 'Admin', 'Manager'].includes(s.role))
        );
        if (!approver || !approver.pinHash || (await hashPin(adminPin)) !== approver.pinHash) {
          throw new Error('Admin/Manager approval with valid PIN is required to cancel bill');
        }
        approverId = approver.id;
      }

      const order = store.orders.find((o) => o.id === orderId);
      if (!order) throw new Error('Order not found');
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', String(orderId)), {
        status: 'Cancelled',
        cancel_reason: reason,
        cancelled_by_staff_id: approverId,
        updatedAt: serverTimestamp(),
      });
      for (const it of store.order_items.filter((x) => x.order_id === orderId)) {
        batch.update(doc(db, 'order_items', String(it.id)), {
          kot_status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      }
      if (order.table_id) {
        batch.update(doc(db, 'tables', String(order.table_id)), {
          status: 'Available',
          current_order_id: null,
          running_total: 0,
          bill_number: null,
          kot_count: 0,
          updatedAt: serverTimestamp(),
        });
      }
      const cashRefund = store.payments
        .filter((p) => p.order_id === orderId && p.payment_mode === 'Cash')
        .reduce((s, p) => s + p.amount, 0);
      if (cashRefund > 0) {
        const openShift = store.cash_shifts.find((s) => s.branch_id === order.branch_id && s.status === 'Open');
        if (openShift) {
          batch.update(doc(db, 'cash_shifts', String(openShift.id)), {
            cash_refunds: Number((openShift.cash_refunds + cashRefund).toFixed(2)),
            expected_cash: Number((openShift.expected_cash - cashRefund).toFixed(2)),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      return hydrateOrderFromStore(orderId) as unknown as T;
    }

    // KOT
    if (path === '/api/kot' && method === 'GET') {
      const station = parsedUrl.searchParams.get('station') || 'All';
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const orderMap = new Map(store.orders.map((o) => [o.id, o]));
      const tableMap = new Map(store.tables.map((t) => [t.id, t]));
      const list = store.order_items
        .filter((oi) => {
          const ord = orderMap.get(oi.order_id);
          if (!ord || ord.branch_id !== branchId) return false;
          if (!['Active', 'Completed'].includes(ord.status)) return false;
          if (station && station !== 'All' && oi.printer_station !== station) return false;
          const d = getDatePart(oi.created_at || ord.created_at);
          return !d || d >= yesterday;
        })
        .map((oi) => {
          const ord = orderMap.get(oi.order_id)!;
          const tbl = ord.table_id ? tableMap.get(ord.table_id) : undefined;
          return {
            ...oi,
            bill_number: ord.bill_number,
            order_type: ord.order_type,
            table_id: ord.table_id,
            table_name: ord.table_name || tbl?.name || undefined,
            order_created_at: ord.created_at,
          };
        })
        .sort((a, b) => b.id - a.id)
        .slice(0, 200);
      return list as unknown as T;
    }

    const kotStatusMatch = path.match(/^\/api\/kot\/item\/(\d+)\/status$/);
    if (kotStatusMatch && method === 'PUT') {
      const itemId = Number(kotStatusMatch[1]);
      const kotStatus = String(body.kot_status || '') as OrderItem['kot_status'];
      if (!['Pending', 'Preparing', 'Ready', 'Served', 'Cancelled'].includes(kotStatus)) {
        throw new Error('Invalid KOT status');
      }
      const item = store.order_items.find((x) => x.id === itemId);
      if (!item) throw new Error('KOT item not found');

      const batch = writeBatch(db);
      batch.update(doc(db, 'order_items', String(itemId)), {
        kot_status: kotStatus,
        updatedAt: serverTimestamp(),
      });
      if (kotStatus === 'Cancelled') {
        const order = store.orders.find((o) => o.id === item.order_id);
        if (order && ['Active', 'Held'].includes(order.status)) {
          const remainingItems = store.order_items.filter(
            (x) => x.order_id === order.id && x.id !== itemId && x.kot_status !== 'Cancelled'
          );
          const computed = computeOrderNumbers(order, remainingItems);
          for (const u of computed.itemUpdates) {
            batch.update(doc(db, 'order_items', String(u.id)), {
              discount_amount: u.discount_amount,
              tax_amount: u.tax_amount,
              line_total: u.line_total,
              updatedAt: serverTimestamp(),
            });
          }
          batch.update(doc(db, 'orders', String(order.id)), {
            ...computed.orderTotals,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      return { ...item, kot_status: kotStatus } as unknown as T;
    }

    // EXPENSES
    if (path === '/api/expenses' && method === 'GET') {
      const from = parsedUrl.searchParams.get('from') || '';
      const to = parsedUrl.searchParams.get('to') || '';
      const list = store.expenses
        .filter((e) => e.branch_id === branchId && (!from || e.expense_date >= from) && (!to || e.expense_date <= to))
        .sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.id - a.id);
      return list as unknown as T;
    }
    if (path === '/api/expenses' && method === 'POST') {
      const category = String(body.category || '');
      const name = String(body.name || '').trim();
      const amt = Number(body.amount || 0);
      if (!category || !name || amt <= 0) throw new Error('Category, expense name, and positive amount are required');
      const id = generateId();
      const expDate = String(body.expense_date || todayStr());
      const payMode = String(body.payment_mode || 'Cash');
      const expDoc = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        category,
        name,
        amount: amt,
        expense_date: expDate,
        payment_mode: payMode,
        notes: String(body.notes || ''),
        staff_id: staff.id,
        staff_name: staff.full_name,
        created_at: nowIso(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'expenses', String(id)), expDoc);
      if (payMode === 'Cash') {
        const openShift = store.cash_shifts.find((s) => s.branch_id === branchId && s.status === 'Open');
        if (openShift) {
          batch.update(doc(db, 'cash_shifts', String(openShift.id)), {
            cash_expenses: Number((openShift.cash_expenses + amt).toFixed(2)),
            expected_cash: Number((openShift.expected_cash - amt).toFixed(2)),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      return expDoc as unknown as T;
    }
    const expDelMatch = path.match(/^\/api\/expenses\/(\d+)$/);
    if (expDelMatch && method === 'DELETE') {
      await deleteDoc(doc(db, 'expenses', expDelMatch[1]));
      return { ok: true } as unknown as T;
    }

    // CASH SHIFTS
    if (path === '/api/cash-shifts' && method === 'GET') {
      return store.cash_shifts
        .filter((s) => s.branch_id === branchId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 60) as unknown as T;
    }
    if (path === '/api/cash-shifts/open' && method === 'POST') {
      if (store.cash_shifts.some((s) => s.branch_id === branchId && s.status === 'Open')) {
        throw new Error('A cash counter shift is already open');
      }
      const openAmt = Number(body.opening_cash || 0);
      const id = generateId();
      const shiftDoc = {
        id,
        workspaceId: WORKSPACE_ID,
        branch_id: branchId,
        staff_id: staff.id,
        staff_name: staff.full_name,
        opened_at: nowIso(),
        closed_at: null,
        opening_cash: openAmt,
        cash_received: 0,
        cash_paid_out: 0,
        cash_expenses: 0,
        cash_refunds: 0,
        expected_cash: openAmt,
        actual_cash: null,
        variance: null,
        status: 'Open',
        notes: String(body.notes || ''),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'cash_shifts', String(id)), shiftDoc);
      return shiftDoc as unknown as T;
    }
    const shiftPayoutMatch = path.match(/^\/api\/cash-shifts\/(\d+)\/payout$/);
    if (shiftPayoutMatch && method === 'POST') {
      const id = Number(shiftPayoutMatch[1]);
      const amt = Number(body.amount || 0);
      if (amt <= 0) throw new Error('Positive payout amount required');
      const shift = store.cash_shifts.find((s) => s.id === id && s.status === 'Open');
      if (!shift) throw new Error('Open cash shift not found');
      const noteText = String(body.notes || 'Cash payout');
      const nextNotes = shift.notes ? `${shift.notes}; ${noteText}` : noteText;
      const patch = {
        cash_paid_out: Number((shift.cash_paid_out + amt).toFixed(2)),
        expected_cash: Number((shift.expected_cash - amt).toFixed(2)),
        notes: nextNotes.slice(0, 300),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'cash_shifts', String(id)), patch);
      return { ...shift, ...patch } as unknown as T;
    }
    const shiftCloseMatch = path.match(/^\/api\/cash-shifts\/(\d+)\/close$/);
    if (shiftCloseMatch && method === 'POST') {
      const id = Number(shiftCloseMatch[1]);
      const shift = store.cash_shifts.find((s) => s.id === id && s.status === 'Open');
      if (!shift) throw new Error('Open cash shift not found');
      const actual = Number(body.actual_cash ?? 0);
      const variance = Number((actual - shift.expected_cash).toFixed(2));
      const patch = {
        actual_cash: actual,
        variance,
        status: 'Closed',
        closed_at: nowIso(),
        notes: String(body.notes || shift.notes || '').slice(0, 300),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'cash_shifts', String(id)), patch);
      return { ...shift, ...patch } as unknown as T;
    }

    // DASHBOARD & REPORTS
    if (path === '/api/dashboard' && method === 'GET') {
      return computeDashboard(branchId) as unknown as T;
    }
    if (path === '/api/reports' && method === 'GET') {
      if (!staff.can_view_reports && !['Owner', 'Admin', 'Manager'].includes(staff.role)) {
        throw new Error('Report access permission required');
      }
      const from = parsedUrl.searchParams.get('from') || '2020-01-01';
      const to = parsedUrl.searchParams.get('to') || '2099-12-31';
      return computeReports(branchId, from, to) as unknown as T;
    }

    // BACKUP & RESTORE
    if (path === '/api/backup' && method === 'GET') {
      const snapshot = {
        branches: store.branches,
        settings: store.settings,
        staff: store.staff_directory.map(directoryDocToStaffUser),
        categories: store.categories,
        menu_items: store.menu_items,
        suppliers: store.suppliers,
        supplier_payments: store.supplier_payments,
        ingredients: store.ingredients,
        recipes: store.recipes,
        customers: store.customers,
        tables: store.tables,
        orders: store.orders,
        order_items: store.order_items,
        payments: store.payments,
        expenses: store.expenses,
        purchases: store.purchases,
        stock_movements: store.stock_movements,
        cash_shifts: store.cash_shifts,
      };
      return { exported_at: new Date().toISOString(), version: 3, snapshot } as unknown as T;
    }
    if (path === '/api/restore' && method === 'POST') {
      const snap = body.snapshot as Record<string, unknown[]> | undefined;
      if (!snap || typeof snap !== 'object') throw new Error('Invalid backup snapshot payload');
      const writeTable = async (colName: string, rows: Record<string, unknown>[], mapRow: (r: Record<string, unknown>) => Record<string, unknown>) => {
        for (let i = 0; i < rows.length; i += 200) {
          const batch = writeBatch(db);
          for (const raw of rows.slice(i, i + 200)) {
            const clean = mapRow(raw);
            if (!clean.id) continue;
            batch.set(doc(db, colName, String(clean.id)), {
              ...clean,
              workspaceId: WORKSPACE_ID,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }
      };

      if (Array.isArray(snap.branches)) {
        await writeTable('branches', snap.branches as Record<string, unknown>[], (r) => ({
          id: Number(r.id), name: String(r.name || ''), code: String(r.code || 'AMC'),
          address: String(r.address || ''), phone: String(r.phone || ''), gstin: String(r.gstin || ''),
          is_default: Number(r.is_default || 0),
        }));
      }
      if (Array.isArray(snap.categories)) {
        await writeTable('categories', snap.categories as Record<string, unknown>[], (r) => ({
          id: Number(r.id), branch_id: Number(r.branch_id || 1), name: String(r.name || ''),
          printer_station: String(r.printer_station || 'Kitchen'), sort_order: Number(r.sort_order || 1),
        }));
      }
      if (Array.isArray(snap.menu_items)) {
        await writeTable('menu_items', snap.menu_items as Record<string, unknown>[], (r) => ({
          id: Number(r.id), branch_id: Number(r.branch_id || 1), category_id: Number(r.category_id || 1),
          category_name: String(r.category_name || ''), item_code: String(r.item_code || 'ITM'),
          name: String(r.name || ''), description: String(r.description || ''), image_url: String(r.image_url || ''),
          price: Number(r.price || 0), half_price: r.half_price != null ? Number(r.half_price) : null,
          gst_rate: Number(r.gst_rate ?? 5), veg_type: String(r.veg_type || 'Veg'),
          is_available: Number(r.is_available ?? 1), is_combo: Number(r.is_combo ?? 0),
          combo_items: Array.isArray(r.combo_items) ? r.combo_items : JSON.parse(String(r.combo_items_json || '[]')),
          variants: Array.isArray(r.variants) ? r.variants : JSON.parse(String(r.variants_json || '[]')),
          addons: Array.isArray(r.addons) ? r.addons : JSON.parse(String(r.addons_json || '[]')),
          happy_hour_price: r.happy_hour_price != null ? Number(r.happy_hour_price) : null,
          printer_station: String(r.printer_station || 'Kitchen'),
        }));
      }
      if (Array.isArray(snap.tables)) {
        await writeTable('tables', snap.tables as Record<string, unknown>[], (r) => ({
          id: Number(r.id), branch_id: Number(r.branch_id || 1), name: String(r.name || ''),
          section: String(r.section || 'Ground Floor'), capacity: Number(r.capacity || 4),
          status: String(r.status || 'Available'),
          merged_into_table_id: r.merged_into_table_id != null ? Number(r.merged_into_table_id) : null,
          current_order_id: r.current_order_id != null ? Number(r.current_order_id) : null,
          running_total: Number(r.running_total || 0),
          bill_number: r.bill_number ? String(r.bill_number) : null,
          kot_count: Number(r.kot_count || 0),
        }));
      }
      if (Array.isArray(snap.customers)) {
        await writeTable('customers', snap.customers as Record<string, unknown>[], (r) => ({
          id: Number(r.id), branch_id: Number(r.branch_id || 1), name: String(r.name || ''),
          phone: String(r.phone || ''), address: String(r.address || ''),
          loyalty_points: Number(r.loyalty_points || 0), discount_pct: Number(r.discount_pct || 0),
          credit_balance: Number(r.credit_balance || 0), total_purchases: Number(r.total_purchases || 0),
          visit_count: Number(r.visit_count || 0), created_at: String(r.created_at || nowIso()),
        }));
      }
      return { ok: true } as unknown as T;
    }

    throw new Error(`Unsupported cloud API endpoint: ${method} ${path}`);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}
