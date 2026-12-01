import { Download, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RestaurantSettings } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { exportToExcel, exportToPdf, formatINR } from '../utils/export';

interface ReportsPayload {
  completedOrders: Record<string, unknown>[];
  cancelledOrders: Record<string, unknown>[];
  itemWise: { item_name: string; category_name: string; qty: number; total: number; tax: number }[];
  categoryWise: { category_name: string; qty: number; total: number }[];
  paymentWise: { payment_mode: string; tx_count: number; total: number }[];
  cashierWise: { cashier_name: string; bills: number; total_sales: number; total_discount: number }[];
  orderTypeWise: { order_type: string; bills: number; total: number }[];
  tableWise: { table_name: string; section: string; bills: number; total: number }[];
  expenses: { expense_date: string; category: string; name: string; payment_mode: string; amount: number; staff_name: string }[];
  wastage: { created_at: string; ingredient_name: string; ingredient_unit: string; quantity_delta: number; notes: string; staff_name: string }[];
  purchases: { purchase_date: string; invoice_no: string; supplier_name: string; total_amount: number; paid_amount: number; payment_mode: string }[];
  stockSnapshot: { name: string; unit: string; opening_stock: number; current_stock: number; min_stock_alert: number; cost_per_unit: number }[];
  dailySales: { period: string; bills: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number; discount: number; grand_total: number }[];
  monthlySales: { period: string; bills: number; taxable: number; tax: number; grand_total: number }[];
  yearlySales: { period: string; bills: number; taxable: number; tax: number; grand_total: number }[];
}

type ReportKey =
  | 'daily'
  | 'monthly'
  | 'yearly'
  | 'gst'
  | 'item'
  | 'category'
  | 'payment'
  | 'discount'
  | 'cancelled'
  | 'expense'
  | 'profit'
  | 'stock'
  | 'wastage'
  | 'purchase'
  | 'cashier'
  | 'table'
  | 'ordertype';

const REPORT_TABS: [ReportKey, string][] = [
  ['daily', 'Daily Sales'],
  ['monthly', 'Monthly Sales'],
  ['yearly', 'Yearly Sales'],
  ['gst', 'GST Report'],
  ['item', 'Item-Wise'],
  ['category', 'Category-Wise'],
  ['payment', 'Payment Modes'],
  ['discount', 'Discounts'],
  ['cancelled', 'Cancelled Bills'],
  ['expense', 'Expenses'],
  ['profit', 'Profit & Loss'],
  ['stock', 'Stock Report'],
  ['wastage', 'Wastage'],
  ['purchase', 'Purchases'],
  ['cashier', 'Cashier-Wise'],
  ['table', 'Table-Wise'],
  ['ordertype', 'Order Types'],
];

export function ReportsView({ settings }: { settings: RestaurantSettings }) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [activeReport, setActiveReport] = useState<ReportKey>('daily');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [error, setError] = useState('');

  const sym = settings.currency_symbol || '₹';

  const loadReports = async () => {
    setError('');
    try {
      const res = await apiFetch<ReportsPayload>(`/api/reports?from=${from}&to=${to}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void loadReports();
    return subscribeCloudSync(
      ['orders', 'order_items', 'payments', 'expenses', 'ingredients', 'purchases', 'stock_movements'],
      () => {
        void loadReports();
      }
    );
  }, [from, to]);

  const getExportDataset = (): { title: string; cols: string[]; rows: (string | number)[][]; objects: Record<string, unknown>[] } => {
    if (!data) return { title: 'Report', cols: [], rows: [], objects: [] };
    switch (activeReport) {
      case 'daily':
        return {
          title: 'Daily Sales Report',
          cols: ['Date', 'Bills', 'Taxable', 'Discount', 'GST', 'Grand Total'],
          rows: data.dailySales.map((r) => [r.period, r.bills, r.taxable.toFixed(2), r.discount.toFixed(2), r.tax.toFixed(2), r.grand_total.toFixed(2)]),
          objects: data.dailySales,
        };
      case 'monthly':
        return {
          title: 'Monthly Sales Report',
          cols: ['Month', 'Bills', 'Taxable', 'GST', 'Grand Total'],
          rows: data.monthlySales.map((r) => [r.period, r.bills, r.taxable.toFixed(2), r.tax.toFixed(2), r.grand_total.toFixed(2)]),
          objects: data.monthlySales,
        };
      case 'yearly':
        return {
          title: 'Yearly Sales Report',
          cols: ['Year', 'Bills', 'Taxable', 'GST', 'Grand Total'],
          rows: data.yearlySales.map((r) => [r.period, r.bills, r.taxable.toFixed(2), r.tax.toFixed(2), r.grand_total.toFixed(2)]),
          objects: data.yearlySales,
        };
      case 'gst':
        return {
          title: 'GST Tax Summary Report',
          cols: ['Date', 'Bills', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total Tax', 'Invoice Total'],
          rows: data.dailySales.map((r) => [
            r.period,
            r.bills,
            r.taxable.toFixed(2),
            r.cgst.toFixed(2),
            r.sgst.toFixed(2),
            r.igst.toFixed(2),
            r.tax.toFixed(2),
            r.grand_total.toFixed(2),
          ]),
          objects: data.dailySales,
        };
      case 'item':
        return {
          title: 'Item-Wise Sales Report',
          cols: ['Item', 'Category', 'Qty', 'GST', 'Revenue'],
          rows: data.itemWise.map((r) => [r.item_name, r.category_name, r.qty, r.tax.toFixed(2), r.total.toFixed(2)]),
          objects: data.itemWise,
        };
      case 'category':
        return {
          title: 'Category-Wise Sales Report',
          cols: ['Category', 'Qty Sold', 'Total Revenue'],
          rows: data.categoryWise.map((r) => [r.category_name, r.qty, r.total.toFixed(2)]),
          objects: data.categoryWise,
        };
      case 'payment':
        return {
          title: 'Payment Mode Report',
          cols: ['Mode', 'Transactions', 'Total Amount'],
          rows: data.paymentWise.map((r) => [r.payment_mode, r.tx_count, r.total.toFixed(2)]),
          objects: data.paymentWise,
        };
      case 'discount':
        return {
          title: 'Discount Report',
          cols: ['Bill No', 'Date', 'Subtotal', 'Item Disc', 'Bill Disc', 'Grand Total'],
          rows: data.completedOrders
            .filter((o) => Number(o.item_discount_total || 0) + Number(o.bill_discount_amount || 0) > 0)
            .map((o) => [
              String(o.bill_number),
              String(o.created_at).slice(0, 10),
              Number(o.subtotal).toFixed(2),
              Number(o.item_discount_total).toFixed(2),
              Number(o.bill_discount_amount).toFixed(2),
              Number(o.grand_total).toFixed(2),
            ]),
          objects: data.completedOrders,
        };
      case 'cancelled':
        return {
          title: 'Cancelled Bills Report',
          cols: ['Bill No', 'Date', 'Order Type', 'Amount', 'Reason', 'Cancelled By'],
          rows: data.cancelledOrders.map((o) => [
            String(o.bill_number),
            String(o.created_at),
            String(o.order_type),
            Number(o.grand_total).toFixed(2),
            String(o.cancel_reason || ''),
            String(o.cancelled_by_name || ''),
          ]),
          objects: data.cancelledOrders,
        };
      case 'expense':
        return {
          title: 'Expense Report',
          cols: ['Date', 'Category', 'Description', 'Mode', 'Staff', 'Amount'],
          rows: data.expenses.map((e) => [e.expense_date, e.category, e.name, e.payment_mode, e.staff_name, e.amount.toFixed(2)]),
          objects: data.expenses,
        };
      case 'stock':
        return {
          title: 'Inventory Stock Report',
          cols: ['Ingredient', 'Unit', 'Opening', 'Current', 'Min Alert', 'Stock Value'],
          rows: data.stockSnapshot.map((s) => [
            s.name,
            s.unit,
            s.opening_stock,
            s.current_stock,
            s.min_stock_alert,
            (s.current_stock * s.cost_per_unit).toFixed(2),
          ]),
          objects: data.stockSnapshot,
        };
      case 'wastage':
        return {
          title: 'Wastage Report',
          cols: ['Date', 'Ingredient', 'Qty Lost', 'Notes', 'Staff'],
          rows: data.wastage.map((w) => [w.created_at, w.ingredient_name, `${Math.abs(w.quantity_delta)} ${w.ingredient_unit}`, w.notes, w.staff_name]),
          objects: data.wastage,
        };
      case 'purchase':
        return {
          title: 'Purchase Report',
          cols: ['Date', 'Invoice', 'Supplier', 'Mode', 'Total', 'Paid'],
          rows: data.purchases.map((p) => [p.purchase_date, p.invoice_no, p.supplier_name, p.payment_mode, p.total_amount.toFixed(2), p.paid_amount.toFixed(2)]),
          objects: data.purchases,
        };
      case 'cashier':
        return {
          title: 'Cashier Sales Report',
          cols: ['Cashier', 'Bills', 'Discounts Given', 'Total Sales'],
          rows: data.cashierWise.map((c) => [c.cashier_name, c.bills, c.total_discount.toFixed(2), c.total_sales.toFixed(2)]),
          objects: data.cashierWise,
        };
      case 'table':
        return {
          title: 'Table-Wise Sales Report',
          cols: ['Table', 'Section', 'Bills', 'Revenue'],
          rows: data.tableWise.map((t) => [t.table_name, t.section || '—', t.bills, t.total.toFixed(2)]),
          objects: data.tableWise,
        };
      case 'ordertype':
        return {
          title: 'Order Type Report (Dine-in / Takeaway / Parcel / Delivery)',
          cols: ['Order Type', 'Bills', 'Total Sales'],
          rows: data.orderTypeWise.map((o) => [o.order_type, o.bills, o.total.toFixed(2)]),
          objects: data.orderTypeWise,
        };
      case 'profit': {
        const netSales = data.dailySales.reduce((s, d) => s + d.taxable, 0);
        const totalExp = data.expenses.reduce((s, e) => s + e.amount, 0);
        const totalPur = data.purchases.reduce((s, p) => s + p.total_amount, 0);
        const rows = [
          ['Net Taxable Sales', netSales.toFixed(2)],
          ['Operating Expenses', totalExp.toFixed(2)],
          ['Raw Material Purchases', totalPur.toFixed(2)],
          ['Estimated Net Profit', (netSales - totalExp - totalPur).toFixed(2)],
        ];
        return {
          title: 'Profit & Loss Summary',
          cols: ['Metric', 'Amount'],
          rows,
          objects: rows.map(([Metric, Amount]) => ({ Metric, Amount })),
        };
      }
    }
  };

  const dataset = getExportDataset();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Business &amp; GST Reports
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Filter by date range and export any report to Excel (.xlsx) or PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            onClick={() => exportToExcel(`${activeReport}-${from}-${to}`, dataset.title, dataset.objects)}
            disabled={dataset.objects.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
          <button
            onClick={() =>
              exportToPdf(
                `${activeReport}-${from}-${to}`,
                `${settings.restaurant_name} — ${dataset.title}`,
                `Period: ${from} to ${to} | GSTIN: ${settings.gstin}`,
                dataset.cols,
                dataset.rows
              )
            }
            disabled={dataset.rows.length === 0}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-amber-600"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Report Selector Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        {REPORT_TABS.map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setActiveReport(k)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              activeReport === k
                ? 'bg-amber-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* Report Data Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:text-slate-200">
          {dataset.title} ({from} to {to})
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            <tr>
              {dataset.cols.map((c) => (
                <th key={c} className="px-4 py-3 font-semibold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
            {dataset.rows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, dataset.cols.length)} className="px-4 py-12 text-center text-slate-400">
                  No records found for this report in the selected date range ({sym}0.00).
                </td>
              </tr>
            ) : (
              dataset.rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-200">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
