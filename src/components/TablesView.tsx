import { ArrowRightLeft, Edit2, Merge, Plus, Scissors, Trash2, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DiningTable, OrderRecord, RestaurantSettings, StaffUser, TableStatus } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface TablesViewProps {
  user: StaffUser;
  settings: RestaurantSettings;
  onOpenTableInPos: (tableId: number) => void;
}

export function TablesView({ user, settings, onOpenTableInPos }: TablesViewProps) {
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [selectedSection, setSelectedSection] = useState<string>('All');
  const [showTableModal, setShowTableModal] = useState(false);
  const [editingTable, setEditingTable] = useState<DiningTable | null>(null);
  const [tblName, setTblName] = useState('');
  const [tblSection, setTblSection] = useState('Ground Floor');
  const [tblCap, setTblCap] = useState('4');

  const [showTransfer, setShowTransfer] = useState(false);
  const [fromTableId, setFromTableId] = useState<number>(0);
  const [toTableId, setToTableId] = useState<number>(0);

  const [showMerge, setShowMerge] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState<number>(0);
  const [mergeSecondaryId, setMergeSecondaryId] = useState<number>(0);

  const [splitOrder, setSplitOrder] = useState<OrderRecord | null>(null);
  const [splitItemIds, setSplitItemIds] = useState<number[]>([]);
  const [error, setError] = useState('');

  const sym = settings.currency_symbol || '₹';
  const isManager = ['Owner', 'Admin', 'Manager'].includes(user.role);

  const loadTables = async () => {
    const rows = await apiFetch<DiningTable[]>('/api/tables');
    setTables(rows);
  };

  useEffect(() => {
    void loadTables();
    return subscribeCloudSync(['tables', 'orders', 'order_items'], () => {
      void loadTables();
    });
  }, []);

  const sections = ['All', ...Array.from(new Set(tables.map((t) => t.section)))];
  const visibleTables = tables.filter((t) => selectedSection === 'All' || t.section === selectedSection);

  const groupedBySection = new Map<string, DiningTable[]>();
  for (const t of visibleTables) {
    const arr = groupedBySection.get(t.section) || [];
    arr.push(t);
    groupedBySection.set(t.section, arr);
  }

  const saveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editingTable) {
        await apiFetch(`/api/tables/${editingTable.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: tblName, section: tblSection, capacity: Number(tblCap) }),
        });
      } else {
        await apiFetch('/api/tables', {
          method: 'POST',
          body: JSON.stringify({ name: tblName, section: tblSection, capacity: Number(tblCap) }),
        });
      }
      setShowTableModal(false);
      setEditingTable(null);
      await loadTables();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const updateTableStatus = async (id: number, status: TableStatus) => {
    await apiFetch(`/api/tables/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    await loadTables();
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/tables/transfer', {
        method: 'POST',
        body: JSON.stringify({ from_table_id: fromTableId, to_table_id: toTableId }),
      });
      setShowTransfer(false);
      await loadTables();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/tables/merge', {
        method: 'POST',
        body: JSON.stringify({ primary_table_id: mergePrimaryId, secondary_table_id: mergeSecondaryId }),
      });
      setShowMerge(false);
      await loadTables();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openSplitModal = async (orderId: number) => {
    const ord = await apiFetch<OrderRecord>(`/api/orders/${orderId}`);
    setSplitOrder(ord);
    setSplitItemIds([]);
  };

  const handleSplitConfirm = async () => {
    if (!splitOrder || splitItemIds.length === 0) return;
    await apiFetch(`/api/orders/${splitOrder.id}/split`, {
      method: 'POST',
      body: JSON.stringify({ item_ids: splitItemIds }),
    });
    setSplitOrder(null);
    await loadTables();
  };

  const statusClasses = (status: TableStatus) => {
    switch (status) {
      case 'Available':
        return 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20';
      case 'Occupied':
        return 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30';
      case 'Billing':
        return 'border-sky-300 bg-sky-50/60 dark:border-sky-800 dark:bg-sky-950/30';
      case 'Reserved':
        return 'border-slate-300 bg-slate-100/80 dark:border-slate-700 dark:bg-slate-800/70';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Floor &amp; Table Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click any table to take orders, transfer tables, merge bills, or split checks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setError('');
              setShowTransfer(true);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer Table
          </button>
          <button
            onClick={() => {
              setError('');
              setShowMerge(true);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Merge className="h-3.5 w-3.5" /> Merge Tables
          </button>
          {isManager && (
            <button
              onClick={() => {
                setEditingTable(null);
                setTblName('');
                setTblSection('Ground Floor');
                setTblCap('4');
                setShowTableModal(true);
              }}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <Plus className="h-3.5 w-3.5" /> Add Table
            </button>
          )}
        </div>
      </div>

      {/* Section Filter */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        {sections.map((sec) => (
          <button
            key={sec}
            onClick={() => setSelectedSection(sec)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              selectedSection === sec
                ? 'bg-slate-900 text-white dark:bg-amber-600'
                : 'bg-white border border-slate-200 text-slate-700 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            {sec}
          </button>
        ))}
      </div>

      {/* Floor Sections */}
      <div className="space-y-6">
        {Array.from(groupedBySection.entries()).map(([sectionName, sectionTables]) => (
          <div key={sectionName}>
            <h2 className="font-display mb-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
              {sectionName} ({sectionTables.length})
            </h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {sectionTables.map((tbl) => (
                <div
                  key={tbl.id}
                  className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${statusClasses(tbl.status)}`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-display text-lg font-bold text-slate-900 dark:text-white">{tbl.name}</div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-500">
                        <Users className="h-3 w-3" /> {tbl.capacity} Seats · {tbl.status}
                      </div>
                    </div>
                    {isManager && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setEditingTable(tbl);
                            setTblName(tbl.name);
                            setTblSection(tbl.section);
                            setTblCap(String(tbl.capacity));
                            setShowTableModal(true);
                          }}
                          className="rounded p-1 text-slate-400 hover:text-slate-800"
                          title="Edit table"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        {!tbl.current_order_id && (
                          <button
                            onClick={async () => {
                              await apiFetch(`/api/tables/${tbl.id}`, { method: 'DELETE' });
                              await loadTables();
                            }}
                            className="rounded p-1 text-slate-400 hover:text-rose-600"
                            title="Delete table"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="my-3">
                    {tbl.current_order_id ? (
                      <div>
                        <div className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatINR(tbl.running_total || 0, sym)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {tbl.bill_number} · KOT #{tbl.kot_count || 1}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400">Ready for guests</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => onOpenTableInPos(tbl.id)}
                      className="flex-1 rounded-lg bg-slate-900 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600"
                    >
                      {tbl.current_order_id ? 'Open Bill' : 'New Order'}
                    </button>
                    {tbl.current_order_id ? (
                      <>
                        <button
                          onClick={() => openSplitModal(tbl.current_order_id!)}
                          className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          title="Split Bill"
                        >
                          <Scissors className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => updateTableStatus(tbl.id, tbl.status === 'Billing' ? 'Occupied' : 'Billing')}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          {tbl.status === 'Billing' ? 'Occupied' : 'Billing'}
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => updateTableStatus(tbl.id, tbl.status === 'Reserved' ? 'Available' : 'Reserved')}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        {tbl.status === 'Reserved' ? 'Unreserve' : 'Reserve'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Add/Edit Table Modal */}
      {showTableModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={saveTable}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {editingTable ? 'Edit Table' : 'Add New Table'}
              </h3>
              <button type="button" onClick={() => setShowTableModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              value={tblName}
              onChange={(e) => setTblName(e.target.value)}
              placeholder="Table Name (e.g. G-05, Rooftop-1)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              required
              value={tblSection}
              onChange={(e) => setTblSection(e.target.value)}
              placeholder="Section (e.g. Ground Floor, First Floor, AC Hall)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="number"
              required
              min={1}
              value={tblCap}
              onChange={(e) => setTblCap(e.target.value)}
              placeholder="Seating Capacity"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Save Table
            </button>
          </form>
        </div>
      )}

      {/* Transfer Table Modal */}
      {showTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleTransfer}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Transfer Order Between Tables</h3>
              <button type="button" onClick={() => setShowTransfer(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            {error && <div className="text-xs text-rose-600">{error}</div>}
            <select
              required
              value={fromTableId}
              onChange={(e) => setFromTableId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value={0}>From Occupied Table...</option>
              {tables
                .filter((t) => t.current_order_id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.section}) — {formatINR(t.running_total || 0, sym)}
                  </option>
                ))}
            </select>
            <select
              required
              value={toTableId}
              onChange={(e) => setToTableId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value={0}>To Available Table...</option>
              {tables
                .filter((t) => !t.current_order_id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.section})
                  </option>
                ))}
            </select>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Confirm Transfer
            </button>
          </form>
        </div>
      )}

      {/* Merge Tables Modal */}
      {showMerge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleMerge}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Merge Active Table Bills</h3>
              <button type="button" onClick={() => setShowMerge(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            {error && <div className="text-xs text-rose-600">{error}</div>}
            <select
              required
              value={mergePrimaryId}
              onChange={(e) => setMergePrimaryId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value={0}>Primary Table (Keep Bill)...</option>
              {tables
                .filter((t) => t.current_order_id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {formatINR(t.running_total || 0, sym)}
                  </option>
                ))}
            </select>
            <select
              required
              value={mergeSecondaryId}
              onChange={(e) => setMergeSecondaryId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value={0}>Secondary Table (Merge Into Primary)...</option>
              {tables
                .filter((t) => t.current_order_id && t.id !== mergePrimaryId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {formatINR(t.running_total || 0, sym)}
                  </option>
                ))}
            </select>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Merge Tables
            </button>
          </form>
        </div>
      )}

      {/* Split Bill Modal */}
      {splitOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Split Items from {splitOrder.bill_number}
              </h3>
              <button onClick={() => setSplitOrder(null)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-500">Select items to move into a new separate bill:</p>
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {(splitOrder.items || []).map((it) => (
                <label key={it.id} className="flex cursor-pointer items-center justify-between py-2 text-xs">
                  <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={splitItemIds.includes(it.id!)}
                      onChange={() =>
                        setSplitItemIds((prev) =>
                          prev.includes(it.id!) ? prev.filter((x) => x !== it.id!) : [...prev, it.id!]
                        )
                      }
                    />
                    {it.quantity}x {it.item_name}
                  </span>
                  <span className="font-mono">{formatINR(it.line_total, sym)}</span>
                </label>
              ))}
            </div>
            <button
              onClick={handleSplitConfirm}
              disabled={splitItemIds.length === 0}
              className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              Create Split Bill ({splitItemIds.length} items)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
