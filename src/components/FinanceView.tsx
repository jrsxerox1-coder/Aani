import { Lock, Plus, Trash2, Unlock, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CashShift, ExpenseRecord, RestaurantSettings, StaffUser } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface FinanceViewProps {
  user: StaffUser;
  settings: RestaurantSettings;
}

const EXPENSE_CATEGORIES = [
  'Rent',
  'Salary',
  'Electricity',
  'Gas',
  'Vegetables',
  'Meat',
  'Groceries',
  'Transport',
  'Maintenance',
  'Other expenses',
];

export function FinanceView({ user, settings }: FinanceViewProps) {
  const [tab, setTab] = useState<'expenses' | 'cash'>('cash');
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [shifts, setShifts] = useState<CashShift[]>([]);

  // Expense form
  const [showAddExp, setShowAddExp] = useState(false);
  const [expCat, setExpCat] = useState('Vegetables');
  const [expName, setExpName] = useState('');
  const [expAmt, setExpAmt] = useState('');
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [expMode, setExpMode] = useState('Cash');
  const [expNotes, setExpNotes] = useState('');

  // Cash shift forms
  const [openCashInput, setOpenCashInput] = useState('2000');
  const [payoutAmt, setPayoutAmt] = useState('');
  const [payoutNotes, setPayoutNotes] = useState('');
  const [showPayoutModal, setShowPayoutModal] = useState(false);

  const [showCloseModal, setShowCloseModal] = useState(false);
  const [actualCash, setActualCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const sym = settings.currency_symbol || '₹';
  const isManager = ['Owner', 'Admin', 'Manager'].includes(user.role);

  const loadAll = async () => {
    const [exps, sh] = await Promise.all([
      apiFetch<ExpenseRecord[]>('/api/expenses'),
      apiFetch<CashShift[]>('/api/cash-shifts'),
    ]);
    setExpenses(exps);
    setShifts(sh);
  };

  useEffect(() => {
    void loadAll();
    return subscribeCloudSync(['expenses', 'cash_shifts'], () => {
      void loadAll();
    });
  }, []);

  const openShift = shifts.find((s) => s.status === 'Open');

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({
        category: expCat,
        name: expName,
        amount: Number(expAmt),
        expense_date: expDate,
        payment_mode: expMode,
        notes: expNotes,
      }),
    });
    setShowAddExp(false);
    setExpName('');
    setExpAmt('');
    setExpNotes('');
    await loadAll();
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/cash-shifts/open', {
      method: 'POST',
      body: JSON.stringify({ opening_cash: Number(openCashInput || 0) }),
    });
    await loadAll();
  };

  const handlePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift) return;
    await apiFetch(`/api/cash-shifts/${openShift.id}/payout`, {
      method: 'POST',
      body: JSON.stringify({ amount: Number(payoutAmt), notes: payoutNotes }),
    });
    setShowPayoutModal(false);
    setPayoutAmt('');
    setPayoutNotes('');
    await loadAll();
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift) return;
    await apiFetch(`/api/cash-shifts/${openShift.id}/close`, {
      method: 'POST',
      body: JSON.stringify({ actual_cash: Number(actualCash), notes: closeNotes }),
    });
    setShowCloseModal(false);
    setActualCash('');
    setCloseNotes('');
    await loadAll();
  };

  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Cash Counter &amp; Expenses
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage daily cash drawer shifts, day closing reconciliation, and operating expenses.
          </p>
        </div>
        <button
          onClick={() => setShowAddExp(true)}
          className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
        >
          <Plus className="h-3.5 w-3.5" /> Record Expense
        </button>
      </div>

      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        <button
          onClick={() => setTab('cash')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
            tab === 'cash' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Cash Counter / Day Closing
        </button>
        <button
          onClick={() => setTab('expenses')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
            tab === 'expenses' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Expenses ({expenses.length})
        </button>
      </div>

      {tab === 'cash' && (
        <div className="space-y-6">
          {openShift ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Active Cash Counter Shift</div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Opened by {openShift.staff_name} · {openShift.opened_at}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowPayoutModal(true)}
                    className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    Record Cash Paid Out
                  </button>
                  <button
                    onClick={() => {
                      setActualCash(String(openShift.expected_cash));
                      setShowCloseModal(true);
                    }}
                    className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600"
                  >
                    <Lock className="h-3.5 w-3.5" /> Close Shift / Day Closing
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6 tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">Opening Cash</div>
                  <div className="font-mono text-base font-bold text-slate-900 dark:text-white">{formatINR(openShift.opening_cash, sym)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Received</div>
                  <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">+{formatINR(openShift.cash_received, sym)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Paid Out</div>
                  <div className="font-mono text-base font-bold text-rose-600">-{formatINR(openShift.cash_paid_out, sym)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Expenses</div>
                  <div className="font-mono text-base font-bold text-rose-600">-{formatINR(openShift.cash_expenses, sym)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Refunds</div>
                  <div className="font-mono text-base font-bold text-rose-600">-{formatINR(openShift.cash_refunds, sym)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Expected Cash</div>
                  <div className="font-mono text-lg font-bold text-amber-700 dark:text-amber-400">{formatINR(openShift.expected_cash, sym)}</div>
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleOpenShift}
              className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Open Cash Counter Shift</h2>
                <p className="text-xs text-slate-500">Enter opening drawer float to start tracking today&apos;s cash sales &amp; payouts.</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={openCashInput}
                  onChange={(e) => setOpenCashInput(e.target.value)}
                  placeholder="Opening Cash (₹)"
                  className="w-40 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  <Unlock className="h-3.5 w-3.5" /> Open Shift
                </button>
              </div>
            </form>
          )}

          {/* Shift Closing History */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:text-slate-200">
              Daily Closing History
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Opened / Closed</th>
                  <th className="px-4 py-3 font-semibold">Staff</th>
                  <th className="px-4 py-3 font-semibold text-right">Opening</th>
                  <th className="px-4 py-3 font-semibold text-right">Received</th>
                  <th className="px-4 py-3 font-semibold text-right">Out / Exp</th>
                  <th className="px-4 py-3 font-semibold text-right">Expected</th>
                  <th className="px-4 py-3 font-semibold text-right">Actual</th>
                  <th className="px-4 py-3 font-semibold text-right">Shortage / Excess</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {shifts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      No cash counter shifts recorded yet.
                    </td>
                  </tr>
                ) : (
                  shifts.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 text-[11px]">
                        <div className="font-medium text-slate-900 dark:text-white">{s.opened_at}</div>
                        <div className="text-slate-500">{s.closed_at || 'Active Shift'}</div>
                      </td>
                      <td className="px-4 py-2.5">{s.staff_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{formatINR(s.opening_cash, sym)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-700">{formatINR(s.cash_received, sym)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-rose-600">
                        {formatINR(s.cash_paid_out + s.cash_expenses + s.cash_refunds, sym)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatINR(s.expected_cash, sym)}</td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {s.actual_cash !== null ? formatINR(s.actual_cash, sym) : '—'}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-bold ${
                          s.variance === null
                            ? ''
                            : s.variance < 0
                            ? 'text-rose-600'
                            : s.variance > 0
                            ? 'text-emerald-600'
                            : 'text-slate-600'
                        }`}
                      >
                        {s.variance === null
                          ? '—'
                          : s.variance === 0
                          ? 'Exact'
                          : `${s.variance > 0 ? '+' : ''}${formatINR(s.variance, sym)}`}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'expenses' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs flex justify-between dark:border-slate-800 dark:bg-slate-900">
            <span className="text-slate-600 dark:text-slate-400">Total Recorded Expenses</span>
            <span className="font-mono text-sm font-bold text-rose-600 tabular-nums">{formatINR(totalExpenses, sym)}</span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Expense Name</th>
                  <th className="px-4 py-3 font-semibold">Mode</th>
                  <th className="px-4 py-3 font-semibold">Staff</th>
                  <th className="px-4 py-3 font-semibold text-right">Amount</th>
                  {isManager && <th className="px-4 py-3 font-semibold text-right">Remove</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {expenses.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      No expenses recorded yet.
                    </td>
                  </tr>
                ) : (
                  expenses.map((ex) => (
                    <tr key={ex.id}>
                      <td className="px-4 py-2.5">{ex.expense_date}</td>
                      <td className="px-4 py-2.5 font-medium">{ex.category}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white">{ex.name}</div>
                        {ex.notes && <div className="text-[11px] text-slate-500">{ex.notes}</div>}
                      </td>
                      <td className="px-4 py-2.5">{ex.payment_mode}</td>
                      <td className="px-4 py-2.5 text-slate-500">{ex.staff_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-rose-600">{formatINR(ex.amount, sym)}</td>
                      {isManager && (
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={async () => {
                              await apiFetch(`/api/expenses/${ex.id}`, { method: 'DELETE' });
                              await loadAll();
                            }}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Record Expense */}
      {showAddExp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddExpense} className="w-full max-w-md rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Record Daily Expense</h3>
              <button type="button" onClick={() => setShowAddExp(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={expCat} onChange={(e) => setExpCat(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            </div>
            <input required value={expName} onChange={(e) => setExpName(e.target.value)} placeholder="Expense Description (e.g. Morning Fresh Vegetables)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" step="0.01" required value={expAmt} onChange={(e) => setExpAmt(e.target.value)} placeholder="Amount (₹)" className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              <select value={expMode} onChange={(e) => setExpMode(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Card">Card</option>
              </select>
            </div>
            <input value={expNotes} onChange={(e) => setExpNotes(e.target.value)} placeholder="Notes (optional)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Save Expense</button>
          </form>
        </div>
      )}

      {/* Modal: Cash Payout */}
      {showPayoutModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handlePayout} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Record Cash Paid Out</h3>
              <button type="button" onClick={() => setShowPayoutModal(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input type="number" step="0.01" required value={payoutAmt} onChange={(e) => setPayoutAmt(e.target.value)} placeholder="Amount (₹)" className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input required value={payoutNotes} onChange={(e) => setPayoutNotes(e.target.value)} placeholder="Reason (e.g. Owner withdrawal, petty cash)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Record Payout</button>
          </form>
        </div>
      )}

      {/* Modal: Close Shift */}
      {showCloseModal && openShift && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleCloseShift} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Day Closing Reconciliation</h3>
              <button type="button" onClick={() => setShowCloseModal(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800 space-y-1 tabular-nums">
              <div className="flex justify-between"><span>Expected Drawer Cash:</span><strong>{formatINR(openShift.expected_cash, sym)}</strong></div>
              <div className="flex justify-between">
                <span>Difference:</span>
                <strong className={Number(actualCash) - openShift.expected_cash < 0 ? 'text-rose-600' : 'text-emerald-600'}>
                  {formatINR(Number(actualCash || 0) - openShift.expected_cash, sym)}
                </strong>
              </div>
            </div>
            <input type="number" step="0.01" required value={actualCash} onChange={(e) => setActualCash(e.target.value)} placeholder="Actual Counted Cash in Drawer" className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} placeholder="Closing remarks" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-slate-900 py-2.5 text-xs font-semibold text-white dark:bg-amber-600">Close Shift &amp; Save Report</button>
          </form>
        </div>
      )}
    </div>
  );
}
