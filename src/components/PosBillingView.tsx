import {
  Ban,
  Check,
  Clock,
  CreditCard,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserPlus,
  Utensils,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Customer,
  DiningTable,
  MenuAddon,
  MenuCategory,
  MenuItem,
  MenuVariant,
  OrderRecord,
  OrderType,
  PaymentMode,
  PrinterStation,
  RestaurantSettings,
  StaffUser,
} from '../types/pos';
import { apiFetch, getOfflineOrdersCount, queueOfflineOrder, subscribeCloudSync, syncOfflineOrders } from '../utils/api';
import { formatINR } from '../utils/export';
import type { PrintDocumentMode } from './PrintTemplates';

interface CartLine {
  uid: string;
  menu_item_id: number | null;
  item_name: string;
  category_name: string;
  printer_station: PrinterStation;
  portion: 'Full' | 'Half' | 'Custom';
  variant_name: string;
  addons: MenuAddon[];
  quantity: number;
  unit_price: number;
  discount_type: 'percent' | 'amount';
  discount_value: number;
  gst_rate: number;
  notes: string;
  is_custom: number;
}

interface PosBillingViewProps {
  user: StaffUser;
  settings: RestaurantSettings;
  preselectedTableId: number | null;
  onClearPreselectedTable: () => void;
  onPrintOrder: (order: OrderRecord, mode?: PrintDocumentMode, station?: string, kotNumber?: number) => void;
}

const PAYMENT_MODES: PaymentMode[] = [
  'Cash',
  'UPI',
  'Google Pay',
  'PhonePe',
  'Paytm',
  'Debit Card',
  'Credit Card',
  'Bank Transfer',
  'Credit/Due',
];

export function PosBillingView({
  user,
  settings,
  preselectedTableId,
  onClearPreselectedTable,
  onPrintOrder,
}: PosBillingViewProps) {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [heldOrders, setHeldOrders] = useState<OrderRecord[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderRecord[]>([]);

  // Filters
  const [selectedCatId, setSelectedCatId] = useState<number | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [vegFilter, setVegFilter] = useState<'All' | 'Veg' | 'Non-Veg'>('All');

  // Active Order Context
  const [orderType, setOrderType] = useState<OrderType>('Dine-in');
  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderRecord | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [billDiscountType, setBillDiscountType] = useState<'percent' | 'amount'>('amount');
  const [billDiscountValue, setBillDiscountValue] = useState<number>(0);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  // Modals & Drawers
  const [configItem, setConfigItem] = useState<MenuItem | null>(null);
  const [configPortion, setConfigPortion] = useState<'Full' | 'Half'>('Full');
  const [configVariant, setConfigVariant] = useState<MenuVariant | null>(null);
  const [configAddons, setConfigAddons] = useState<MenuAddon[]>([]);
  const [configNotes, setConfigNotes] = useState('');

  const [showCustomItem, setShowCustomItem] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customGst, setCustomGst] = useState('5');
  const [customStation, setCustomStation] = useState<PrinterStation>('Kitchen');

  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddr, setNewCustAddr] = useState('');

  const [showHeldDrawer, setShowHeldDrawer] = useState(false);
  const [showReprintDrawer, setShowReprintDrawer] = useState(false);

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentSplits, setPaymentSplits] = useState<{ mode: PaymentMode; amount: string; ref: string }[]>([
    { mode: 'Cash', amount: '', ref: '' },
  ]);
  const [redeemPoints, setRedeemPoints] = useState(0);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [adminUser, setAdminUser] = useState('');
  const [adminPass, setAdminPass] = useState('');

  const [offlineCount, setOfflineCount] = useState(0);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const sym = settings.currency_symbol || '₹';

  const loadAll = async () => {
    try {
      const [cats, items, tbls, custs, held, recent] = await Promise.all([
        apiFetch<MenuCategory[]>('/api/categories'),
        apiFetch<MenuItem[]>('/api/menu-items'),
        apiFetch<DiningTable[]>('/api/tables'),
        apiFetch<Customer[]>('/api/customers'),
        apiFetch<OrderRecord[]>('/api/orders?status=Held'),
        apiFetch<OrderRecord[]>('/api/orders?status=Completed'),
      ]);
      setCategories(cats);
      setMenuItems(items);
      setTables(tbls);
      setCustomers(custs);
      setHeldOrders(held);
      setRecentOrders(recent.slice(0, 25));
      setOfflineCount(await getOfflineOrdersCount());
    } catch (err) {
      setFeedback({ type: 'err', msg: (err as Error).message });
    }
  };

  const activeOrderRef = useRef<OrderRecord | null>(null);
  activeOrderRef.current = activeOrder;
  const isWaiterOnly = user.role === 'Waiter';

  useEffect(() => {
    void loadAll();
    return subscribeCloudSync(
      ['categories', 'menu_items', 'tables', 'customers', 'orders', 'order_items'],
      () => {
        void loadAll();
        const cur = activeOrderRef.current;
        if (cur) {
          void apiFetch<OrderRecord>(`/api/orders/${cur.id}`)
            .then((fresh) => {
              if (fresh.status === 'Completed' || fresh.status === 'Cancelled') {
                setActiveOrder(null);
              } else {
                setActiveOrder(fresh);
              }
            })
            .catch(() => {});
        }
      }
    );
  }, []);

  useEffect(() => {
    if (preselectedTableId && tables.length > 0) {
      handleSelectTable(preselectedTableId);
      onClearPreselectedTable();
    }
  }, [preselectedTableId, tables]);

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleSelectTable = async (tableId: number) => {
    setOrderType('Dine-in');
    setSelectedTableId(tableId);
    const tbl = tables.find((t) => t.id === tableId);
    if (tbl?.current_order_id) {
      const ord = await apiFetch<OrderRecord>(`/api/orders/${tbl.current_order_id}`);
      setActiveOrder(ord);
      setCart([]);
      setSelectedCustomerId(ord.customer_id);
      setBillDiscountType(ord.bill_discount_type);
      setBillDiscountValue(ord.bill_discount_value);
      setOrderNotes(ord.notes);
    } else {
      setActiveOrder(null);
      setCart([]);
    }
  };

  const resetCart = () => {
    setActiveOrder(null);
    setCart([]);
    setSelectedTableId(null);
    setSelectedCustomerId(null);
    setBillDiscountValue(0);
    setDeliveryAddress('');
    setDeliveryPhone('');
    setOrderNotes('');
  };

  const effectiveUnitPrice = (item: MenuItem, portion: 'Full' | 'Half'): number => {
    if (portion === 'Half' && item.half_price) return item.half_price;
    if (settings.happy_hour_active === 1) {
      if (item.happy_hour_price) return item.happy_hour_price;
      return Number((item.price * (1 - settings.happy_hour_discount_pct / 100)).toFixed(2));
    }
    return item.price;
  };

  const handleItemQuickClick = (item: MenuItem, portion: 'Full' | 'Half' = 'Full') => {
    if (!item.is_available) return;
    let variants: MenuVariant[] = [];
    let addons: MenuAddon[] = [];
    try {
      variants = JSON.parse(item.variants_json || '[]');
      addons = JSON.parse(item.addons_json || '[]');
    } catch {
      variants = [];
      addons = [];
    }

    if (variants.length > 0 || addons.length > 0) {
      setConfigItem(item);
      setConfigPortion(portion);
      setConfigVariant(variants[0] || null);
      setConfigAddons([]);
      setConfigNotes('');
      return;
    }

    addToCart({
      menu_item_id: item.id,
      item_name: item.name,
      category_name: item.category_name || '',
      printer_station: item.printer_station,
      portion,
      variant_name: '',
      addons: [],
      unit_price: effectiveUnitPrice(item, portion),
      gst_rate: item.gst_rate,
      notes: '',
      is_custom: 0,
    });
  };

  const addToCart = (line: Omit<CartLine, 'uid' | 'quantity' | 'discount_type' | 'discount_value'>) => {
    setCart((prev) => {
      const existingIdx = prev.findIndex(
        (c) =>
          c.menu_item_id === line.menu_item_id &&
          c.item_name === line.item_name &&
          c.portion === line.portion &&
          c.variant_name === line.variant_name &&
          JSON.stringify(c.addons) === JSON.stringify(line.addons) &&
          c.notes === line.notes
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = { ...next[existingIdx], quantity: next[existingIdx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          ...line,
          uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          quantity: 1,
          discount_type: 'amount',
          discount_value: 0,
        },
      ];
    });
  };

  const confirmConfiguredItem = () => {
    if (!configItem) return;
    const base = effectiveUnitPrice(configItem, configPortion);
    const varDelta = configVariant ? Number(configVariant.price_delta) : 0;
    const addonTotal = configAddons.reduce((acc, a) => acc + Number(a.price), 0);
    const addonLabel = configAddons.length > 0 ? ` + ${configAddons.map((a) => a.name).join(', ')}` : '';
    addToCart({
      menu_item_id: configItem.id,
      item_name: `${configItem.name}${addonLabel}`,
      category_name: configItem.category_name || '',
      printer_station: configItem.printer_station,
      portion: configPortion,
      variant_name: configVariant?.name || '',
      addons: configAddons,
      unit_price: Number((base + varDelta + addonTotal).toFixed(2)),
      gst_rate: configItem.gst_rate,
      notes: configNotes,
      is_custom: 0,
    });
    setConfigItem(null);
  };

  const addCustomItemToCart = (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(customPrice);
    if (!customName.trim() || price <= 0) return;
    addToCart({
      menu_item_id: null,
      item_name: customName.trim(),
      category_name: 'Custom',
      printer_station: customStation,
      portion: 'Custom',
      variant_name: '',
      addons: [],
      unit_price: price,
      gst_rate: Number(customGst || 5),
      notes: '',
      is_custom: 1,
    });
    setCustomName('');
    setCustomPrice('');
    setShowCustomItem(false);
  };

  // Compute live cart + existing active order totals
  const totals = useMemo(() => {
    const existingItems = (activeOrder?.items || []).filter((i) => i.kot_status !== 'Cancelled');
    const allLines = [
      ...existingItems.map((i) => ({
        quantity: i.quantity,
        unit_price: i.unit_price,
        discount_type: i.discount_type,
        discount_value: i.discount_value,
        gst_rate: i.gst_rate,
      })),
      ...cart.map((c) => ({
        quantity: c.quantity,
        unit_price: c.unit_price,
        discount_type: c.discount_type,
        discount_value: c.discount_value,
        gst_rate: c.gst_rate,
      })),
    ];

    let subtotal = 0;
    let itemDiscount = 0;
    let afterItemDiscTotal = 0;
    const lineNets: { net: number; gst: number }[] = [];

    for (const l of allLines) {
      const gross = l.quantity * l.unit_price;
      const disc =
        l.discount_type === 'percent' ? (gross * l.discount_value) / 100 : Math.min(gross, l.discount_value);
      const net = Math.max(0, gross - disc);
      subtotal += gross;
      itemDiscount += disc;
      afterItemDiscTotal += net;
      lineNets.push({ net, gst: l.gst_rate });
    }

    const billDisc =
      billDiscountType === 'percent'
        ? (afterItemDiscTotal * billDiscountValue) / 100
        : Math.min(afterItemDiscTotal, billDiscountValue);

    let taxable = 0;
    let tax = 0;
    for (const ln of lineNets) {
      const share = afterItemDiscTotal > 0 ? ln.net / afterItemDiscTotal : 0;
      const netAfterBill = Math.max(0, ln.net - billDisc * share);
      if (settings.tax_mode === 'inclusive') {
        const base = netAfterBill / (1 + ln.gst / 100);
        taxable += base;
        tax += netAfterBill - base;
      } else {
        taxable += netAfterBill;
        tax += (netAfterBill * ln.gst) / 100;
      }
    }

    const exactGrand = taxable + tax;
    const grandTotal = Math.round(exactGrand);
    const cgst = settings.interstate_igst ? 0 : tax / 2;
    const sgst = settings.interstate_igst ? 0 : tax - cgst;
    const igst = settings.interstate_igst ? tax : 0;

    return {
      subtotal,
      itemDiscount,
      billDisc,
      taxable,
      cgst,
      sgst,
      igst,
      tax,
      grandTotal,
      totalQty: allLines.reduce((s, l) => s + l.quantity, 0),
    };
  }, [cart, activeOrder, billDiscountType, billDiscountValue, settings]);

  const buildOrderPayload = (action: 'kot' | 'hold' | 'complete', payments?: { payment_mode: PaymentMode; amount: number; reference_no: string }[]) => ({
    idempotency_key: `kls-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    order_type: orderType,
    table_id: orderType === 'Dine-in' ? selectedTableId : null,
    customer_id: selectedCustomerId,
    bill_discount_type: billDiscountType,
    bill_discount_value: billDiscountValue,
    delivery_address: deliveryAddress,
    delivery_phone: deliveryPhone,
    notes: orderNotes,
    action,
    payments,
    items: cart.map((c) => ({
      menu_item_id: c.menu_item_id,
      item_name: c.item_name,
      category_name: c.category_name,
      printer_station: c.printer_station,
      portion: c.portion,
      variant_name: c.variant_name,
      addons: c.addons,
      quantity: c.quantity,
      unit_price: c.unit_price,
      discount_type: c.discount_type,
      discount_value: c.discount_value,
      gst_rate: c.gst_rate,
      notes: c.notes,
      is_custom: c.is_custom,
    })),
  });

  const handleSendKotOrHold = async (action: 'kot' | 'hold') => {
    if (orderType === 'Dine-in' && !selectedTableId && !activeOrder) {
      showToast('err', 'Please select a dining table for Dine-in order');
      return;
    }
    if (cart.length === 0 && !activeOrder) {
      showToast('err', 'Add items to cart first');
      return;
    }
    setBusy(true);
    try {
      let resultOrder: OrderRecord;
      if (activeOrder) {
        if (cart.length > 0) {
          resultOrder = await apiFetch<OrderRecord>(`/api/orders/${activeOrder.id}/items`, {
            method: 'POST',
            body: JSON.stringify({
              items: buildOrderPayload(action).items,
              bill_discount_type: billDiscountType,
              bill_discount_value: billDiscountValue,
              customer_id: selectedCustomerId,
              notes: orderNotes,
            }),
          });
        } else {
          resultOrder = await apiFetch<OrderRecord>(`/api/orders/${activeOrder.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              status: action === 'hold' ? 'Held' : 'Active',
              bill_discount_type: billDiscountType,
              bill_discount_value: billDiscountValue,
              customer_id: selectedCustomerId,
              notes: orderNotes,
            }),
          });
        }
      } else {
        resultOrder = await apiFetch<OrderRecord>('/api/orders', {
          method: 'POST',
          body: JSON.stringify(buildOrderPayload(action)),
        });
      }

      if (action === 'kot') {
        showToast('ok', `KOT #${resultOrder.kot_counter} sent to kitchen (${resultOrder.bill_number})`);
        onPrintOrder(resultOrder, 'kot', 'All', resultOrder.kot_counter);
        if (orderType === 'Dine-in') {
          setActiveOrder(resultOrder);
          setCart([]);
        } else {
          resetCart();
        }
      } else {
        showToast('ok', `Bill ${resultOrder.bill_number} put on Hold`);
        resetCart();
      }
      await loadAll();
    } catch (err) {
      showToast('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openPaymentModal = () => {
    if (orderType === 'Dine-in' && !selectedTableId && !activeOrder) {
      showToast('err', 'Select a table for Dine-in billing');
      return;
    }
    if (cart.length === 0 && !activeOrder) {
      showToast('err', 'Add items to cart first');
      return;
    }
    if (orderType === 'Delivery' && (!deliveryPhone.trim() || !deliveryAddress.trim())) {
      showToast('err', 'Enter customer phone and delivery address');
      return;
    }
    const remaining = Math.max(0, totals.grandTotal - (activeOrder?.paid_amount || 0));
    setPaymentSplits([{ mode: 'Cash', amount: String(remaining), ref: '' }]);
    setRedeemPoints(0);
    setShowPaymentModal(true);
  };

  const handleSettleAndBill = async (e: React.FormEvent) => {
    e.preventDefault();
    const payments = paymentSplits
      .map((p) => ({
        payment_mode: p.mode,
        amount: Number(p.amount || 0),
        reference_no: p.ref.trim(),
      }))
      .filter((p) => p.amount > 0);

    if (payments.length === 0) {
      showToast('err', 'Enter payment amount');
      return;
    }

    setBusy(true);
    try {
      let settled: OrderRecord;
      if (!navigator.onLine && !activeOrder) {
        const offlinePayload = buildOrderPayload('complete', payments);
        await queueOfflineOrder(offlinePayload);
        setOfflineCount(await getOfflineOrdersCount());
        setShowPaymentModal(false);
        resetCart();
        showToast('ok', 'Offline mode: Bill queued safely and will sync when online');
        return;
      }

      if (activeOrder) {
        if (cart.length > 0) {
          await apiFetch<OrderRecord>(`/api/orders/${activeOrder.id}/items`, {
            method: 'POST',
            body: JSON.stringify({
              items: buildOrderPayload('complete').items,
              bill_discount_type: billDiscountType,
              bill_discount_value: billDiscountValue,
              customer_id: selectedCustomerId,
              notes: orderNotes,
            }),
          });
        }
        settled = await apiFetch<OrderRecord>(`/api/orders/${activeOrder.id}/settle`, {
          method: 'POST',
          body: JSON.stringify({ payments, redeem_points: redeemPoints }),
        });
      } else {
        settled = await apiFetch<OrderRecord>('/api/orders', {
          method: 'POST',
          body: JSON.stringify(buildOrderPayload('complete', payments)),
        });
      }

      setShowPaymentModal(false);
      resetCart();
      await loadAll();
      showToast('ok', `Bill ${settled.bill_number} settled (${settled.payment_status})`);
      onPrintOrder(settled, settings.printer_type);
    } catch (err) {
      showToast('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelActiveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder) return;
    setBusy(true);
    try {
      await apiFetch(`/api/orders/${activeOrder.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({
          reason: cancelReason,
          admin_username: adminUser,
          admin_password: adminPass,
        }),
      });
      setShowCancelModal(false);
      setCancelReason('');
      setAdminUser('');
      setAdminPass('');
      resetCart();
      await loadAll();
      showToast('ok', 'Bill cancelled and logged');
    } catch (err) {
      showToast('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const cust = await apiFetch<Customer>('/api/customers', {
        method: 'POST',
        body: JSON.stringify({ name: newCustName, phone: newCustPhone, address: newCustAddr }),
      });
      setCustomers((prev) => [cust, ...prev]);
      setSelectedCustomerId(cust.id);
      if (orderType === 'Delivery') {
        setDeliveryPhone(cust.phone);
        setDeliveryAddress(cust.address);
      }
      setNewCustName('');
      setNewCustPhone('');
      setNewCustAddr('');
      setShowNewCustomer(false);
    } catch (err) {
      showToast('err', (err as Error).message);
    }
  };

  const handleSyncOffline = async () => {
    const synced = await syncOfflineOrders();
    setOfflineCount(await getOfflineOrdersCount());
    if (synced > 0) {
      showToast('ok', `Synced ${synced} offline bill(s) to database`);
      await loadAll();
    }
  };

  const filteredItems = menuItems.filter((it) => {
    if (selectedCatId !== 'All' && it.category_id !== selectedCatId) return false;
    if (vegFilter !== 'All' && it.veg_type !== vegFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return it.name.toLowerCase().includes(q) || it.item_code.toLowerCase().includes(q);
    }
    return true;
  });

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);
  const splitSum = paymentSplits.reduce((s, p) => s + Number(p.amount || 0), 0);
  const payableRemaining = Math.max(0, totals.grandTotal - (activeOrder?.paid_amount || 0) - redeemPoints);

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col gap-4 lg:flex-row">
      {/* LEFT: MENU CATALOG */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Top Workflow Strip */}
        <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Order Types */}
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(['Dine-in', 'Takeaway', 'Parcel', 'Delivery'] as OrderType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setOrderType(t);
                    if (t !== 'Dine-in') setSelectedTableId(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    orderType === t
                      ? 'bg-slate-900 text-white dark:bg-amber-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {offlineCount > 0 && (
                <button
                  onClick={handleSyncOffline}
                  className="flex items-center gap-1.5 rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-800"
                >
                  <WifiOff className="h-3.5 w-3.5" />
                  Sync {offlineCount} Offline
                </button>
              )}
              <button
                onClick={() => setShowCustomItem(true)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                + Custom Item
              </button>
              <button
                onClick={() => setShowHeldDrawer(true)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                Held ({heldOrders.length})
              </button>
              <button
                onClick={() => setShowReprintDrawer(true)}
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5" />
                Reprint
              </button>
            </div>
          </div>

          {/* Order-Type Specific Controls */}
          {orderType === 'Dine-in' && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
              <Utensils className="h-4 w-4 text-amber-600 shrink-0" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Table:</span>
              <select
                value={selectedTableId || ''}
                onChange={(e) => (e.target.value ? handleSelectTable(Number(e.target.value)) : resetCart())}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="">Select Dining Table...</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.section}) — {t.status}
                    {t.running_total ? ` · ${formatINR(t.running_total, sym)}` : ''}
                  </option>
                ))}
              </select>
              {activeOrder && (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                  Active Bill: {activeOrder.bill_number} · KOT #{activeOrder.kot_counter}
                </span>
              )}
            </div>
          )}

          {orderType === 'Delivery' && (
            <div className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-2.5 dark:bg-slate-800/60 sm:grid-cols-2">
              <input
                type="text"
                value={deliveryPhone}
                onChange={(e) => setDeliveryPhone(e.target.value)}
                placeholder="Delivery Phone Number *"
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="Full Delivery Address *"
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          )}

          {/* Search & Veg Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search menu by name or item code (e.g. BIR101, Dosa)..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-amber-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(['All', 'Veg', 'Non-Veg'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setVegFilter(v)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                    vegFilter === v
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Large Touch-Friendly Category Bar */}
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              onClick={() => setSelectedCatId('All')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedCatId === 'All'
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCatId(cat.id)}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedCatId === cat.id
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Menu Item Grid */}
        <div className="flex-1 overflow-y-auto p-3.5">
          {filteredItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-400">
              No menu items match your current filter.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {filteredItems.map((item) => {
                const fullPrice = effectiveUnitPrice(item, 'Full');
                const hasHappyHour = settings.happy_hour_active === 1 && fullPrice < item.price;
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors dark:border-slate-800 dark:bg-slate-900 ${
                      !item.is_available ? 'opacity-50' : 'hover:border-amber-500'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!item.is_available}
                      onClick={() => handleItemQuickClick(item, 'Full')}
                      className="text-left focus:outline-none"
                    >
                      {item.image_url ? (
                        <div className="h-24 w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                          <img
                            src={item.image_url}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="flex h-16 items-center justify-between bg-slate-50 px-3 dark:bg-slate-800/70">
                          <span className="font-mono text-[11px] font-semibold text-slate-500">{item.item_code}</span>
                          <span className="text-[11px] text-slate-400">{item.category_name}</span>
                        </div>
                      )}
                      <div className="p-3">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="text-xs font-semibold leading-snug text-slate-900 dark:text-white line-clamp-2">
                            {item.name}
                          </span>
                          <span
                            className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-xs border ${
                              item.veg_type === 'Veg'
                                ? 'border-emerald-600 bg-emerald-600'
                                : item.veg_type === 'Egg'
                                ? 'border-amber-500 bg-amber-500'
                                : 'border-rose-600 bg-rose-600'
                            }`}
                            title={item.veg_type}
                          />
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">
                          {item.veg_type} · GST {item.gst_rate}%
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 dark:border-slate-800">
                      <div className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatINR(fullPrice, sym)}
                        {hasHappyHour && (
                          <span className="ml-1 text-[10px] font-normal text-slate-400 line-through">
                            {formatINR(item.price, sym)}
                          </span>
                        )}
                      </div>
                      {item.half_price ? (
                        <button
                          type="button"
                          disabled={!item.is_available}
                          onClick={() => handleItemQuickClick(item, 'Half')}
                          className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                        >
                          Half {formatINR(item.half_price, sym)}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!item.is_available}
                          onClick={() => handleItemQuickClick(item, 'Full')}
                          className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-slate-700"
                        >
                          + Add
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: CART & BILLING PANEL */}
      <div className="flex w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:w-[420px] xl:w-[450px]">
        {/* Customer & Toast Header */}
        <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 space-y-2.5">
          {feedback && (
            <div
              className={`rounded-lg px-3 py-2 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {feedback.msg}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <select
              value={selectedCustomerId || ''}
              onChange={(e) => {
                const cid = e.target.value ? Number(e.target.value) : null;
                setSelectedCustomerId(cid);
                const c = customers.find((x) => x.id === cid);
                if (c) {
                  if (c.discount_pct > 0 && user.can_discount) {
                    setBillDiscountType('percent');
                    setBillDiscountValue(c.discount_pct);
                  }
                  if (orderType === 'Delivery') {
                    setDeliveryPhone(c.phone);
                    setDeliveryAddress(c.address);
                  }
                }
              }}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">Walk-in Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone}) {c.loyalty_points > 0 ? `· ${c.loyalty_points} pts` : ''}
                </option>
              ))}
            </select>
            <button
              onClick={() => setShowNewCustomer(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              title="Add New Customer"
            >
              <UserPlus className="h-4 w-4" />
            </button>
            {(cart.length > 0 || activeOrder) && (
              <button
                onClick={resetCart}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Cart Items List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-3.5 dark:divide-slate-800">
          {activeOrder && activeOrder.items && activeOrder.items.length > 0 && (
            <div className="py-2">
              <div className="mb-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                Running KOT Items ({activeOrder.bill_number})
              </div>
              {activeOrder.items
                .filter((it) => it.kot_status !== 'Cancelled')
                .map((it) => (
                  <div key={it.id} className="flex items-center justify-between py-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <div>
                      <span className="font-mono font-semibold">{it.quantity}x</span> {it.item_name}{' '}
                      {it.portion !== 'Full' ? `(${it.portion})` : ''}
                      <span className="ml-1.5 text-[10px] text-slate-400">KOT #{it.kot_number} · {it.kot_status}</span>
                    </div>
                    <span className="font-mono tabular-nums">{formatINR(it.line_total, sym)}</span>
                  </div>
                ))}
            </div>
          )}

          {cart.length === 0 && !activeOrder ? (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <ShoppingBag className="h-8 w-8 text-slate-300 dark:text-slate-700" />
              <p className="mt-2 text-xs font-medium text-slate-500">Cart is empty</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Tap menu items on the left to build a bill.</p>
            </div>
          ) : (
            cart.map((line) => (
              <div key={line.uid} className="py-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {line.item_name}
                      {line.portion !== 'Full' && line.portion !== 'Custom' ? ` (${line.portion})` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {formatINR(line.unit_price, sym)} each {line.variant_name ? `· ${line.variant_name}` : ''} · GST {line.gst_rate}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((c) => (c.uid === line.uid ? { ...c, quantity: c.quantity - 1 } : c))
                            .filter((c) => c.quantity > 0)
                        )
                      }
                      className="rounded border border-slate-200 p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-6 text-center font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                      {line.quantity}
                    </span>
                    <button
                      onClick={() =>
                        setCart((prev) => prev.map((c) => (c.uid === line.uid ? { ...c, quantity: c.quantity + 1 } : c)))
                      }
                      className="rounded border border-slate-200 p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() => setCart((prev) => prev.filter((c) => c.uid !== line.uid))}
                      className="rounded p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Item Discount & Note */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={line.notes}
                    onChange={(e) =>
                      setCart((prev) => prev.map((c) => (c.uid === line.uid ? { ...c, notes: e.target.value } : c)))
                    }
                    placeholder="Cooking note (e.g. Less spicy)"
                    className="flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  {user.can_discount === 1 && (
                    <div className="flex items-center rounded border border-slate-200 dark:border-slate-700">
                      <input
                        type="number"
                        min={0}
                        value={line.discount_value || ''}
                        onChange={(e) =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.uid === line.uid ? { ...c, discount_value: Math.max(0, Number(e.target.value)) } : c
                            )
                          )
                        }
                        placeholder="Disc"
                        className="w-12 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] focus:outline-none dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.uid === line.uid
                                ? { ...c, discount_type: c.discount_type === 'amount' ? 'percent' : 'amount' }
                                : c
                            )
                          )
                        }
                        className="border-l border-slate-200 px-1.5 py-1 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        {line.discount_type === 'percent' ? '%' : sym}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Totals & Action Footer */}
        <div className="border-t border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60 space-y-2.5">
          {user.can_discount === 1 && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400">Bill Discount</span>
              <div className="flex items-center rounded-md border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                <input
                  type="number"
                  min={0}
                  value={billDiscountValue || ''}
                  onChange={(e) => setBillDiscountValue(Math.max(0, Number(e.target.value)))}
                  placeholder="0"
                  className="w-20 px-2 py-1 text-right font-mono text-xs focus:outline-none dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setBillDiscountType((t) => (t === 'amount' ? 'percent' : 'amount'))}
                  className="border-l border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  {billDiscountType === 'percent' ? '%' : sym}
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1 text-xs tabular-nums">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal ({totals.totalQty} items)</span>
              <span>{formatINR(totals.subtotal, sym)}</span>
            </div>
            {(totals.itemDiscount + totals.billDisc) > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>Discount</span>
                <span>-{formatINR(totals.itemDiscount + totals.billDisc, sym)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>
                GST ({settings.tax_mode === 'inclusive' ? 'Incl.' : 'Excl.'}
                {settings.interstate_igst ? ' · IGST' : ' · CGST+SGST'})
              </span>
              <span>{formatINR(totals.tax, sym)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-white">
              <span>Grand Total</span>
              <span className="font-mono">{formatINR(totals.grandTotal, sym)}</span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSendKotOrHold('kot')}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-800 dark:hover:bg-slate-700"
            >
              <Clock className="h-3.5 w-3.5" />
              {activeOrder ? 'Add KOT' : 'Send KOT'}
            </button>
            {isWaiterOnly ? (
              <button
                type="button"
                disabled
                title="Waiters send KOTs; Cashiers or Managers settle bills"
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 py-2.5 text-xs font-semibold text-slate-400 cursor-not-allowed dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500"
              >
                <CreditCard className="h-3.5 w-3.5" />
                Cashier Settles
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={openPaymentModal}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <CreditCard className="h-3.5 w-3.5" />
                Settle &amp; Bill
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSendKotOrHold('hold')}
              className="flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <PauseCircle className="h-3.5 w-3.5" />
              Hold Bill
            </button>
            {activeOrder && !isWaiterOnly ? (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-400"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel Bill
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setOrderNotes(prompt('Bill Notes / Special Request:', orderNotes) || orderNotes)}
                className="rounded-lg border border-slate-300 bg-white py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Bill Note
              </button>
            )}
          </div>
        </div>
      </div>

      {/* MODAL: VARIANT & ADD-ON CONFIGURATOR */}
      {configItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">{configItem.name}</h3>
                <p className="text-xs text-slate-500">Select portion, variation, and add-ons</p>
              </div>
              <button onClick={() => setConfigItem(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              {configItem.half_price && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Portion</div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['Full', 'Half'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setConfigPortion(p)}
                        className={`rounded-lg border py-2 text-xs font-semibold ${
                          configPortion === p
                            ? 'border-amber-600 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {p} ({formatINR(effectiveUnitPrice(configItem, p), sym)})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(() => {
                const vars: MenuVariant[] = JSON.parse(configItem.variants_json || '[]');
                if (vars.length === 0) return null;
                return (
                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Variation</div>
                    <div className="grid grid-cols-2 gap-2">
                      {vars.map((v) => (
                        <button
                          key={v.name}
                          type="button"
                          onClick={() => setConfigVariant(v)}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                            configVariant?.name === v.name
                              ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-600 dark:bg-amber-600'
                              : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {v.name} {v.price_delta > 0 ? `+${formatINR(v.price_delta, sym)}` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {(() => {
                const ads: MenuAddon[] = JSON.parse(configItem.addons_json || '[]');
                if (ads.length === 0) return null;
                return (
                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">Add-ons</div>
                    <div className="space-y-1.5">
                      {ads.map((a) => {
                        const checked = configAddons.some((x) => x.name === a.name);
                        return (
                          <label
                            key={a.name}
                            className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                          >
                            <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setConfigAddons((prev) =>
                                    checked ? prev.filter((x) => x.name !== a.name) : [...prev, a]
                                  )
                                }
                              />
                              {a.name}
                            </span>
                            <span className="font-mono font-semibold">+{formatINR(a.price, sym)}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <input
                type="text"
                value={configNotes}
                onChange={(e) => setConfigNotes(e.target.value)}
                placeholder="Special cooking instruction (optional)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />

              <button
                type="button"
                onClick={confirmConfiguredItem}
                className="w-full rounded-lg bg-amber-600 py-2.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                Add to Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CUSTOM ITEM */}
      {showCustomItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={addCustomItemToCart}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Add Custom Item</h3>
              <button type="button" onClick={() => setShowCustomItem(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Item Name (e.g. Custom Catering Platter)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                min={1}
                step="0.01"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
                placeholder="Price (₹)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="number"
                min={0}
                value={customGst}
                onChange={(e) => setCustomGst(e.target.value)}
                placeholder="GST %"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <select
              value={customStation}
              onChange={(e) => setCustomStation(e.target.value as PrinterStation)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="Kitchen">Kitchen Station</option>
              <option value="Drinks">Drinks Station</option>
              <option value="Counter">Counter Station</option>
            </select>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Add Item
            </button>
          </form>
        </div>
      )}

      {/* MODAL: NEW CUSTOMER */}
      {showNewCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateCustomer}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Quick Add Customer</h3>
              <button type="button" onClick={() => setShowNewCustomer(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              placeholder="Customer Name"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              required
              value={newCustPhone}
              onChange={(e) => setNewCustPhone(e.target.value)}
              placeholder="Mobile Number"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              value={newCustAddr}
              onChange={(e) => setNewCustAddr(e.target.value)}
              placeholder="Address (optional)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Save Customer
            </button>
          </form>
        </div>
      )}

      {/* MODAL: SPLIT PAYMENT & SETTLEMENT */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSettleAndBill}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Collect Payment &amp; Generate Bill
                </h3>
                <p className="text-xs text-slate-500">
                  Net Payable: <span className="font-mono font-bold text-slate-900 dark:text-white">{formatINR(payableRemaining, sym)}</span>
                </p>
              </div>
              <button type="button" onClick={() => setShowPaymentModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>

            {selectedCustomer && selectedCustomer.loyalty_points > 0 && (
              <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-xs dark:bg-amber-950/40">
                <span className="text-amber-900 dark:text-amber-200">
                  {selectedCustomer.name} has <strong>{selectedCustomer.loyalty_points}</strong> loyalty points
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const pts = Math.min(selectedCustomer.loyalty_points, totals.grandTotal);
                    setRedeemPoints(pts);
                    setPaymentSplits([{ mode: 'Cash', amount: String(Math.max(0, totals.grandTotal - pts)), ref: '' }]);
                  }}
                  className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Redeem Points
                </button>
              </div>
            )}

            <div className="space-y-2.5 max-h-60 overflow-y-auto">
              {paymentSplits.map((sp, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={sp.mode}
                    onChange={(e) =>
                      setPaymentSplits((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, mode: e.target.value as PaymentMode } : x))
                      )
                    }
                    className="col-span-5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={sp.amount}
                    onChange={(e) =>
                      setPaymentSplits((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x))
                      )
                    }
                    placeholder="Amount"
                    className="col-span-3 rounded-lg border border-slate-200 px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <input
                    type="text"
                    value={sp.ref}
                    onChange={(e) =>
                      setPaymentSplits((prev) => prev.map((x, i) => (i === idx ? { ...x, ref: e.target.value } : x)))
                    }
                    placeholder="UPI/Card Ref"
                    className="col-span-3 rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  {paymentSplits.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPaymentSplits((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-rose-500 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  setPaymentSplits((prev) => [
                    ...prev,
                    { mode: 'UPI', amount: String(Math.max(0, payableRemaining - splitSum)), ref: '' },
                  ])
                }
                className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-400"
              >
                + Add Split Payment Mode
              </button>
              <div className="text-xs tabular-nums">
                {splitSum > payableRemaining ? (
                  <span className="font-semibold text-emerald-700">
                    Change Return: {formatINR(splitSum - payableRemaining, sym)}
                  </span>
                ) : splitSum < payableRemaining ? (
                  <span className="font-semibold text-amber-700">
                    Due Balance: {formatINR(payableRemaining - splitSum, sym)}
                  </span>
                ) : (
                  <span className="font-semibold text-emerald-700 flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> Exact Match
                  </span>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-amber-600 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {busy ? 'Processing...' : 'Complete Settlement & Print Bill'}
            </button>
          </form>
        </div>
      )}

      {/* MODAL: CANCEL BILL WITH ADMIN APPROVAL */}
      {showCancelModal && activeOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCancelActiveOrder}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-rose-700 dark:text-rose-400">
                Cancel Bill {activeOrder.bill_number}
              </h3>
              <button type="button" onClick={() => setShowCancelModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <textarea
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for bill cancellation..."
              rows={2}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            {!user.can_cancel_bill && (
              <div className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Admin / Manager Approval Required
                </div>
                <input
                  type="text"
                  required
                  value={adminUser}
                  onChange={(e) => setAdminUser(e.target.value)}
                  placeholder="Admin Username"
                  className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <input
                  type="password"
                  required
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  placeholder="Admin Password"
                  className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            )}
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-rose-600 py-2 text-xs font-semibold text-white">
              Confirm Bill Cancellation
            </button>
          </form>
        </div>
      )}

      {/* DRAWER: HELD BILLS */}
      {showHeldDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
          <div className="flex h-full w-full max-w-md flex-col bg-white p-5 shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Held Bills</h3>
              <button onClick={() => setShowHeldDrawer(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <div className="mt-4 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {heldOrders.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-400">No bills currently on hold.</p>
              ) : (
                heldOrders.map((h) => (
                  <div key={h.id} className="flex items-center justify-between py-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {h.bill_number} · {h.order_type} {h.table_name ? `(${h.table_name})` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {h.items?.length || 0} items · {formatINR(h.grand_total, sym)}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setActiveOrder(h);
                        setOrderType(h.order_type);
                        setSelectedTableId(h.table_id);
                        setSelectedCustomerId(h.customer_id);
                        setBillDiscountType(h.bill_discount_type);
                        setBillDiscountValue(h.bill_discount_value);
                        setCart([]);
                        setShowHeldDrawer(false);
                      }}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Resume
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* DRAWER: REPRINT PREVIOUS BILLS */}
      {showReprintDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
          <div className="flex h-full w-full max-w-md flex-col bg-white p-5 shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Reprint Previous Bills</h3>
              <button onClick={() => setShowReprintDrawer(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <div className="mt-4 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {recentOrders.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-400">No completed bills yet.</p>
              ) : (
                recentOrders.map((o) => (
                  <div key={o.id} className="flex items-center justify-between py-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {o.bill_number} · {o.order_type}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {o.created_at.slice(0, 16)} · {formatINR(o.grand_total, sym)} ({o.payment_status})
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setShowReprintDrawer(false);
                          onPrintOrder(o, 'duplicate');
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                      >
                        Duplicate
                      </button>
                      <button
                        onClick={() => {
                          setShowReprintDrawer(false);
                          onPrintOrder(o, settings.printer_type);
                        }}
                        className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-amber-600"
                      >
                        Print
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
