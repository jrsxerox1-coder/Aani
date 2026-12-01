export type StaffRole = 'Owner' | 'Admin' | 'Manager' | 'Cashier' | 'Waiter' | 'Kitchen';

export type OrderType = 'Dine-in' | 'Takeaway' | 'Parcel' | 'Delivery';

export type OrderStatus = 'Active' | 'Held' | 'Completed' | 'Cancelled';

export type PaymentStatus = 'Unpaid' | 'Partially Paid' | 'Paid';

export type KotStatus = 'Pending' | 'Preparing' | 'Ready' | 'Served' | 'Cancelled';

export type TableStatus = 'Available' | 'Occupied' | 'Reserved' | 'Billing';

export type PrinterStation = 'Kitchen' | 'Drinks' | 'Counter';

export type PaymentMode =
  | 'Cash'
  | 'UPI'
  | 'Google Pay'
  | 'PhonePe'
  | 'Paytm'
  | 'Debit Card'
  | 'Credit Card'
  | 'Bank Transfer'
  | 'Credit/Due';

export interface StaffUser {
  id: number;
  branch_id: number;
  username: string;
  full_name: string;
  email?: string;
  role: StaffRole;
  can_discount: number;
  can_cancel_bill: number;
  can_edit_price: number;
  can_view_reports: number;
  is_active: number;
  created_at: string;
}

export interface Branch {
  id: number;
  name: string;
  code: string;
  address: string;
  phone: string;
  gstin: string;
  is_default: number;
}

export interface RestaurantSettings {
  id: number;
  branch_id: number;
  restaurant_name: string;
  logo_url: string;
  address: string;
  phone: string;
  gstin: string;
  currency_symbol: string;
  tax_mode: 'exclusive' | 'inclusive';
  default_gst_rate: number;
  interstate_igst: number;
  bill_prefix: string;
  bill_next_number: number;
  bill_footer: string;
  printer_type: '80mm' | '58mm' | 'a4';
  kitchen_printer: string;
  bar_printer: string;
  counter_printer: string;
  show_logo_on_bill: number;
  show_gstin_on_bill: number;
  show_address_on_bill: number;
  show_payment_breakup: number;
  theme: 'light' | 'dark';
  language: 'en' | 'hi';
  happy_hour_active: number;
  happy_hour_discount_pct: number;
}

export interface MenuCategory {
  id: number;
  branch_id: number;
  name: string;
  printer_station: PrinterStation;
  sort_order: number;
}

export interface MenuVariant {
  name: string;
  price_delta: number;
}

export interface MenuAddon {
  name: string;
  price: number;
}

export interface MenuItem {
  id: number;
  branch_id: number;
  category_id: number;
  category_name?: string;
  item_code: string;
  name: string;
  description: string;
  image_url: string;
  price: number;
  half_price: number | null;
  gst_rate: number;
  veg_type: 'Veg' | 'Non-Veg' | 'Egg';
  is_available: number;
  is_combo: number;
  combo_items_json: string;
  variants_json: string;
  addons_json: string;
  happy_hour_price: number | null;
  printer_station: PrinterStation;
}

export interface Ingredient {
  id: number;
  branch_id: number;
  name: string;
  unit: 'kg' | 'gram' | 'litre' | 'ml' | 'piece';
  current_stock: number;
  opening_stock: number;
  min_stock_alert: number;
  cost_per_unit: number;
  expiry_date: string | null;
  supplier_id: number | null;
  supplier_name?: string;
  updated_at: string;
}

export interface RecipeEntry {
  id: number;
  menu_item_id: number;
  menu_item_name?: string;
  portion: 'Full' | 'Half';
  ingredient_id: number;
  ingredient_name?: string;
  ingredient_unit?: string;
  quantity_required: number;
}

export interface Supplier {
  id: number;
  branch_id: number;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  total_purchased: number;
  total_paid: number;
  pending_balance: number;
}

export interface PurchaseRecord {
  id: number;
  branch_id: number;
  supplier_id: number;
  supplier_name?: string;
  invoice_no: string;
  purchase_date: string;
  total_amount: number;
  paid_amount: number;
  payment_mode: string;
  notes: string;
  items_json: string;
  staff_id: number;
  staff_name?: string;
  created_at: string;
}

export interface StockMovement {
  id: number;
  branch_id: number;
  ingredient_id: number;
  ingredient_name?: string;
  ingredient_unit?: string;
  movement_type: 'Purchase' | 'Sale Deduction' | 'Adjustment' | 'Wastage' | 'Opening';
  quantity_delta: number;
  unit_cost: number;
  reference_id: string;
  notes: string;
  staff_id: number | null;
  staff_name?: string;
  created_at: string;
}

export interface Customer {
  id: number;
  branch_id: number;
  name: string;
  phone: string;
  address: string;
  loyalty_points: number;
  discount_pct: number;
  credit_balance: number;
  total_purchases: number;
  visit_count: number;
  created_at: string;
}

export interface DiningTable {
  id: number;
  branch_id: number;
  name: string;
  section: string;
  capacity: number;
  status: TableStatus;
  merged_into_table_id: number | null;
  current_order_id: number | null;
  running_total?: number;
  bill_number?: string;
  kot_count?: number;
}

export interface OrderItem {
  id?: number;
  order_id?: number;
  menu_item_id: number | null;
  item_name: string;
  category_name: string;
  printer_station: PrinterStation;
  portion: 'Full' | 'Half' | 'Custom';
  variant_name: string;
  addons_json: string;
  quantity: number;
  unit_price: number;
  discount_type: 'percent' | 'amount';
  discount_value: number;
  discount_amount: number;
  gst_rate: number;
  tax_amount: number;
  line_total: number;
  notes: string;
  kot_number: number;
  kot_status: KotStatus;
  is_custom: number;
  created_at?: string;
}

export interface PaymentEntry {
  id?: number;
  order_id?: number;
  branch_id?: number;
  payment_mode: PaymentMode;
  amount: number;
  reference_no: string;
  staff_id?: number;
  staff_name?: string;
  paid_at?: string;
}

export interface OrderRecord {
  id: number;
  branch_id: number;
  bill_number: string;
  idempotency_key: string;
  order_type: OrderType;
  table_id: number | null;
  table_name?: string;
  customer_id: number | null;
  customer_name?: string;
  customer_phone?: string;
  staff_id: number;
  staff_name?: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  subtotal: number;
  item_discount_total: number;
  bill_discount_type: 'percent' | 'amount';
  bill_discount_value: number;
  bill_discount_amount: number;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  tax_total: number;
  round_off: number;
  grand_total: number;
  paid_amount: number;
  due_amount: number;
  delivery_address: string;
  delivery_phone: string;
  notes: string;
  cancel_reason: string;
  cancelled_by_staff_id: number | null;
  kot_counter: number;
  created_at: string;
  completed_at: string | null;
  items?: OrderItem[];
  payments?: PaymentEntry[];
}

export interface ExpenseRecord {
  id: number;
  branch_id: number;
  category: string;
  name: string;
  amount: number;
  expense_date: string;
  payment_mode: string;
  notes: string;
  staff_id: number;
  staff_name?: string;
  created_at: string;
}

export interface CashShift {
  id: number;
  branch_id: number;
  staff_id: number;
  staff_name?: string;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  cash_received: number;
  cash_paid_out: number;
  cash_expenses: number;
  cash_refunds: number;
  expected_cash: number;
  actual_cash: number | null;
  variance: number | null;
  status: 'Open' | 'Closed';
  notes: string;
}

export interface DashboardSummary {
  todaySales: number;
  todayOrders: number;
  cashSales: number;
  upiSales: number;
  cardSales: number;
  creditSales: number;
  totalExpenses: number;
  netSales: number;
  profitEstimate: number;
  activeTablesCount: number;
  bestSellingItems: { item_name: string; qty: number; revenue: number }[];
  lowStockItems: Ingredient[];
  recentBills: OrderRecord[];
  activeTables: DiningTable[];
  dailyChart: { label: string; sales: number; expenses: number; orders: number }[];
  weeklyChart: { label: string; sales: number; expenses: number; orders: number }[];
  monthlyChart: { label: string; sales: number; expenses: number; orders: number }[];
}
