import { AlertTriangle, ArrowUpRight, Printer, RefreshCw, Utensils } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardSummary, OrderRecord, RestaurantSettings } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface DashboardViewProps {
  settings: RestaurantSettings;
  onNavigate: (tab: string) => void;
  onPrintOrder: (order: OrderRecord) => void;
}

export function DashboardView({ settings, onNavigate, onPrintOrder }: DashboardViewProps) {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [chartPeriod, setChartPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [loading, setLoading] = useState(true);

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<DashboardSummary>('/api/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
    return subscribeCloudSync(
      ['orders', 'order_items', 'payments', 'expenses', 'ingredients', 'tables'],
      () => {
        void loadDashboard();
      }
    );
  }, []);

  const sym = settings.currency_symbol || '₹';

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
      </div>
    );
  }

  if (!data) return null;

  const chartSeries =
    chartPeriod === 'daily'
      ? data.dailyChart
      : chartPeriod === 'weekly'
      ? data.weeklyChart
      : data.monthlyChart;

  const kpis = [
    { label: "Today's Total Sales", value: formatINR(data.todaySales, sym), sub: `${data.todayOrders} completed bills`, tone: 'text-slate-900 dark:text-white' },
    { label: 'Net Taxable Sales', value: formatINR(data.netSales, sym), sub: 'Excl. GST collected', tone: 'text-slate-900 dark:text-white' },
    { label: 'Cash Sales', value: formatINR(data.cashSales, sym), sub: 'Counter drawer inflow', tone: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'UPI Sales', value: formatINR(data.upiSales, sym), sub: 'GPay / PhonePe / Paytm', tone: 'text-sky-700 dark:text-sky-400' },
    { label: 'Card Sales', value: formatINR(data.cardSales, sym), sub: 'Debit & Credit cards', tone: 'text-slate-900 dark:text-white' },
    { label: 'Credit / Due Sales', value: formatINR(data.creditSales, sym), sub: 'Receivable customer dues', tone: 'text-amber-700 dark:text-amber-400' },
    { label: "Today's Expenses", value: formatINR(data.totalExpenses, sym), sub: 'Recorded payouts', tone: 'text-rose-700 dark:text-rose-400' },
    {
      label: "Today's Profit Est.",
      value: formatINR(data.profitEstimate, sym),
      sub: `${data.activeTablesCount} active tables`,
      tone: data.profitEstimate >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Operations Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live branch summary · {settings.restaurant_name} · {new Date().toLocaleDateString('en-IN', { dateStyle: 'medium' })}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={loadDashboard}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            onClick={() => onNavigate('pos')}
            className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
          >
            <Utensils className="h-3.5 w-3.5" />
            Open POS Billing
          </button>
        </div>
      </div>

      {/* 8-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{k.label}</div>
            <div className={`font-display mt-1.5 text-xl font-bold tabular-nums ${k.tone}`}>{k.value}</div>
            <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Sales Trend Chart & Active Tables */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Revenue Trend
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Completed sales across selected period
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setChartPeriod(p)}
                  className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    chartPeriod === p
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {chartSeries.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 text-center dark:border-slate-800">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">No completed sales recorded yet</p>
              <p className="mt-1 text-xs text-slate-400">Bills settled in POS Billing will automatically chart here.</p>
              <button
                onClick={() => onNavigate('pos')}
                className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-amber-600"
              >
                Create First Bill
              </button>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartPeriod === 'daily' ? (
                  <AreaChart data={chartSeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#d97706" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#d97706" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(value) => [formatINR(Number(value), sym), 'Sales']}
                      contentStyle={{ borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 }}
                    />
                    <Area type="monotone" dataKey="sales" stroke="#d97706" strokeWidth={2} fillOpacity={1} fill="url(#salesFill)" />
                  </AreaChart>
                ) : (
                  <BarChart data={chartSeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(value) => [formatINR(Number(value), sym), 'Sales']}
                      contentStyle={{ borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 }}
                    />
                    <Bar dataKey="sales" fill="#d97706" radius={[6, 6, 0, 0]} />
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Active Tables Panel */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Active Tables
            </h2>
            <button
              onClick={() => onNavigate('tables')}
              className="flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
            >
              Floor View <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {data.activeTables.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              All dining tables are currently available.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.activeTables.map((t) => (
                <div key={t.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {t.name} · <span className="font-normal text-slate-500">{t.section}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t.status} {t.bill_number ? `· ${t.bill_number}` : ''}
                    </div>
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatINR(t.running_total || 0, sym)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Best Selling, Low Stock & Recent Bills */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Best Selling Items */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-display mb-3 text-base font-semibold text-slate-900 dark:text-white">
            Best-Selling Items
          </h2>
          {data.bestSellingItems.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">No item sales yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.bestSellingItems.map((it, idx) => (
                <div key={idx} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">{it.item_name}</div>
                    <div className="text-[11px] text-slate-500">{it.qty} sold</div>
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatINR(it.revenue, sym)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Low Stock Alerts */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Low-Stock Alerts
            </h2>
            <button
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
            >
              Manage Stock
            </button>
          </div>
          {data.lowStockItems.length === 0 ? (
            <p className="py-8 text-center text-xs text-emerald-600 dark:text-emerald-400">
              All raw material stocks are above minimum alert levels.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.lowStockItems.map((ing) => (
                <div key={ing.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <div>
                      <div className="font-medium text-slate-900 dark:text-white">{ing.name}</div>
                      <div className="text-[11px] text-slate-500">Min: {ing.min_stock_alert} {ing.unit}</div>
                    </div>
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {ing.current_stock} {ing.unit}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Bills */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Bills
            </h2>
            <button
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
            >
              All Bills
            </button>
          </div>
          {data.recentBills.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">No bills generated yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.recentBills.map((ord) => (
                <div key={ord.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">
                      {ord.bill_number} · {ord.order_type}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {ord.status} · {ord.payment_status}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {formatINR(ord.grand_total, sym)}
                    </span>
                    <button
                      onClick={() => onPrintOrder(ord)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800"
                      title="Reprint bill"
                    >
                      <Printer className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
