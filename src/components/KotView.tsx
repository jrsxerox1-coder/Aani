import { CheckCircle2, Clock, Flame, Printer, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { KotStatus, OrderItem, OrderRecord, PrinterStation } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';

interface KotRow extends OrderItem {
  id: number;
  order_id: number;
  bill_number: string;
  order_type: string;
  table_name?: string;
  order_created_at: string;
}

interface KotViewProps {
  onPrintKot: (order: OrderRecord, station?: string, kotNumber?: number) => void;
}

export function KotView({ onPrintKot }: KotViewProps) {
  const [items, setItems] = useState<KotRow[]>([]);
  const [stationFilter, setStationFilter] = useState<'All' | PrinterStation>('All');
  const [statusFilter, setStatusFilter] = useState<'ActiveQueue' | KotStatus>('ActiveQueue');
  const [loading, setLoading] = useState(true);

  const loadKot = async () => {
    setLoading(true);
    try {
      const rows = await apiFetch<KotRow[]>(`/api/kot?station=${stationFilter}`);
      setItems(rows);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadKot();
    const unsub = subscribeCloudSync(['orders', 'order_items', 'tables'], () => {
      void loadKot();
    });
    const timer = setInterval(loadKot, 15000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [stationFilter]);

  const updateItemStatus = async (itemId: number, status: KotStatus) => {
    await apiFetch(`/api/kot/item/${itemId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ kot_status: status }),
    });
    await loadKot();
  };

  const handlePrintTicket = async (orderId: number, station: string, kotNumber: number) => {
    const order = await apiFetch<OrderRecord>(`/api/orders/${orderId}`);
    onPrintKot(order, station, kotNumber);
  };

  const filtered = items.filter((it) => {
    if (statusFilter === 'ActiveQueue') {
      return it.kot_status === 'Pending' || it.kot_status === 'Preparing' || it.kot_status === 'Ready';
    }
    return it.kot_status === statusFilter;
  });

  // Group items by order_id + kot_number
  const grouped = new Map<string, KotRow[]>();
  for (const it of filtered) {
    const key = `${it.order_id}-${it.kot_number}`;
    const list = grouped.get(key) || [];
    list.push(it);
    grouped.set(key, list);
  }

  const counts = {
    Pending: items.filter((i) => i.kot_status === 'Pending').length,
    Preparing: items.filter((i) => i.kot_status === 'Preparing').length,
    Ready: items.filter((i) => i.kot_status === 'Ready').length,
    Served: items.filter((i) => i.kot_status === 'Served').length,
    Cancelled: items.filter((i) => i.kot_status === 'Cancelled').length,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Kitchen Order Tickets (KDS)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live preparation queue · Pending: {counts.Pending} · Preparing: {counts.Preparing} · Ready: {counts.Ready}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(['All', 'Kitchen', 'Drinks', 'Counter'] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStationFilter(st)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  stationFilter === st
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <button
            onClick={loadKot}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        {(
          [
            ['ActiveQueue', `Active Queue (${counts.Pending + counts.Preparing + counts.Ready})`],
            ['Pending', `Pending (${counts.Pending})`],
            ['Preparing', `Preparing (${counts.Preparing})`],
            ['Ready', `Ready (${counts.Ready})`],
            ['Served', `Served (${counts.Served})`],
            ['Cancelled', `Cancelled (${counts.Cancelled})`],
          ] as ['ActiveQueue' | KotStatus, string][]
        ).map(([val, lbl]) => (
          <button
            key={val}
            onClick={() => setStatusFilter(val)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === val
                ? 'bg-slate-900 text-white dark:bg-amber-600'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {loading && items.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-52 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
      ) : grouped.size === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No KOT tickets in this queue</p>
          <p className="mt-1 text-xs text-slate-400">New orders sent to the kitchen from POS Billing will appear here immediately.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from(grouped.entries()).map(([groupKey, rows]) => {
            const first = rows[0];
            return (
              <div
                key={groupKey}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                    <div>
                      <div className="font-display text-base font-bold text-slate-900 dark:text-white">
                        {first.bill_number} · KOT #{first.kot_number}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {first.order_type} {first.table_name ? `· Table ${first.table_name}` : ''} · {first.created_at?.slice(11, 16)}
                      </div>
                    </div>
                    <button
                      onClick={() => handlePrintTicket(first.order_id, stationFilter, first.kot_number)}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                      title="Print Station KOT"
                    >
                      <Printer className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.map((item) => (
                      <div key={item.id} className="py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              <span className="font-mono text-amber-700 dark:text-amber-400">{item.quantity}x</span>{' '}
                              {item.item_name}
                              {item.portion !== 'Full' ? ` (${item.portion})` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Station: {item.printer_station}
                              {item.variant_name ? ` · ${item.variant_name}` : ''}
                            </div>
                            {item.notes && (
                              <div className="mt-1 rounded bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                                Instruction: {item.notes}
                              </div>
                            )}
                          </div>
                          <span
                            className={`text-[11px] font-semibold ${
                              item.kot_status === 'Pending'
                                ? 'text-amber-600'
                                : item.kot_status === 'Preparing'
                                ? 'text-sky-600'
                                : item.kot_status === 'Ready'
                                ? 'text-emerald-600'
                                : item.kot_status === 'Cancelled'
                                ? 'text-rose-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {item.kot_status}
                          </span>
                        </div>

                        {item.kot_status !== 'Served' && item.kot_status !== 'Cancelled' && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {item.kot_status === 'Pending' && (
                              <button
                                onClick={() => updateItemStatus(item.id, 'Preparing')}
                                className="flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-700"
                              >
                                <Flame className="h-3 w-3" /> Start Preparing
                              </button>
                            )}
                            {(item.kot_status === 'Pending' || item.kot_status === 'Preparing') && (
                              <button
                                onClick={() => updateItemStatus(item.id, 'Ready')}
                                className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3 w-3" /> Mark Ready
                              </button>
                            )}
                            {item.kot_status === 'Ready' && (
                              <button
                                onClick={() => updateItemStatus(item.id, 'Served')}
                                className="flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-amber-600"
                              >
                                <Clock className="h-3 w-3" /> Mark Served
                              </button>
                            )}
                            <button
                              onClick={() => updateItemStatus(item.id, 'Cancelled')}
                              className="flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-400"
                            >
                              <XCircle className="h-3 w-3" /> Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
