import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Customer, RestaurantSettings, StaffRole, StaffUser, Supplier } from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface PeopleViewProps {
  user: StaffUser;
  settings: RestaurantSettings;
  initialTab?: 'customers' | 'suppliers' | 'staff';
}

export function PeopleView({ user, settings, initialTab = 'customers' }: PeopleViewProps) {
  const [tab, setTab] = useState<'customers' | 'suppliers' | 'staff'>(initialTab);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [staffList, setStaffList] = useState<StaffUser[]>([]);
  const [loginHistory, setLoginHistory] = useState<
    { id: number; username: string; role: string; logged_in_at: string }[]
  >([]);

  // Customer modals
  const [showAddCust, setShowAddCust] = useState(false);
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cAddr, setCAddr] = useState('');
  const [cDisc, setCDisc] = useState('0');
  const [settleCust, setSettleCust] = useState<Customer | null>(null);
  const [settleAmt, setSettleAmt] = useState('');
  const [settleMode, setSettleMode] = useState('Cash');

  // Supplier modals
  const [showAddSup, setShowAddSup] = useState(false);
  const [sName, setSName] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sAddr, setSAddr] = useState('');
  const [sGstin, setSGstin] = useState('');
  const [paySup, setPaySup] = useState<Supplier | null>(null);
  const [paySupAmt, setPaySupAmt] = useState('');

  // Staff modals
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [stUsername, setStUsername] = useState('');
  const [stFullName, setStFullName] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stRole, setStRole] = useState<StaffRole>('Cashier');
  const [stPassword, setStPassword] = useState('');
  const [canDisc, setCanDisc] = useState(true);
  const [canCancel, setCanCancel] = useState(false);
  const [canEditPrice, setCanEditPrice] = useState(false);
  const [canReports, setCanReports] = useState(false);
  const [resetStaff, setResetStaff] = useState<StaffUser | null>(null);
  const [editStaffEmail, setEditStaffEmail] = useState('');
  const [newStaffPw, setNewStaffPw] = useState('');

  const sym = settings.currency_symbol || '₹';
  const isManager = ['Owner', 'Admin', 'Manager'].includes(user.role);
  const isAdmin = ['Owner', 'Admin'].includes(user.role);

  const loadAll = async () => {
    const [custs, sups] = await Promise.all([
      apiFetch<Customer[]>('/api/customers'),
      apiFetch<Supplier[]>('/api/suppliers'),
    ]);
    setCustomers(custs);
    setSuppliers(sups);
    if (isManager) {
      const [st, hist] = await Promise.all([
        apiFetch<StaffUser[]>('/api/staff'),
        apiFetch<{ id: number; username: string; role: string; logged_in_at: string }[]>('/api/staff/login-history'),
      ]);
      setStaffList(st);
      setLoginHistory(hist);
    }
  };

  useEffect(() => {
    void loadAll();
    return subscribeCloudSync(
      ['customers', 'suppliers', 'staff_directory', 'staff_invites', 'login_history'],
      () => {
        void loadAll();
      }
    );
  }, []);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/customers', {
      method: 'POST',
      body: JSON.stringify({ name: cName, phone: cPhone, address: cAddr, discount_pct: Number(cDisc) }),
    });
    setShowAddCust(false);
    setCName('');
    setCPhone('');
    setCAddr('');
    await loadAll();
  };

  const handleSettleCustomerCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleCust) return;
    await apiFetch(`/api/customers/${settleCust.id}/settle-credit`, {
      method: 'POST',
      body: JSON.stringify({ amount: Number(settleAmt), payment_mode: settleMode }),
    });
    setSettleCust(null);
    setSettleAmt('');
    await loadAll();
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/suppliers', {
      method: 'POST',
      body: JSON.stringify({ name: sName, phone: sPhone, address: sAddr, gstin: sGstin }),
    });
    setShowAddSup(false);
    setSName('');
    setSPhone('');
    await loadAll();
  };

  const handlePaySupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paySup) return;
    await apiFetch(`/api/suppliers/${paySup.id}/pay`, {
      method: 'POST',
      body: JSON.stringify({ amount: Number(paySupAmt), payment_mode: 'Bank Transfer' }),
    });
    setPaySup(null);
    setPaySupAmt('');
    await loadAll();
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/staff', {
      method: 'POST',
      body: JSON.stringify({
        username: stUsername,
        full_name: stFullName,
        email: stEmail.trim().toLowerCase(),
        role: stRole,
        password: stPassword,
        can_discount: canDisc,
        can_cancel_bill: canCancel,
        can_edit_price: canEditPrice,
        can_view_reports: canReports,
      }),
    });
    setShowAddStaff(false);
    setStUsername('');
    setStFullName('');
    setStEmail('');
    setStPassword('');
    await loadAll();
  };

  const toggleStaffPerm = async (s: StaffUser, key: 'can_discount' | 'can_cancel_bill' | 'can_edit_price' | 'can_view_reports' | 'is_active') => {
    await apiFetch(`/api/staff/${s.id}`, {
      method: 'PUT',
      body: JSON.stringify({ [key]: s[key] === 1 ? 0 : 1 }),
    });
    await loadAll();
  };

  const handleResetStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetStaff) return;
    const payload: Record<string, unknown> = {};
    if (editStaffEmail.trim()) {
      payload.email = editStaffEmail.trim().toLowerCase();
    }
    if (newStaffPw.trim().length >= 4) {
      payload.password = newStaffPw.trim();
    }
    if (Object.keys(payload).length === 0) return;
    await apiFetch(`/api/staff/${resetStaff.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    setResetStaff(null);
    setEditStaffEmail('');
    setNewStaffPw('');
    await loadAll();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Customers, Suppliers &amp; Staff
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage guest loyalty &amp; credit dues, supplier payables, and staff role permissions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'customers' && (
            <button
              onClick={() => setShowAddCust(true)}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Customer
            </button>
          )}
          {tab === 'suppliers' && isManager && (
            <button
              onClick={() => setShowAddSup(true)}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Supplier
            </button>
          )}
          {tab === 'staff' && isAdmin && (
            <button
              onClick={() => setShowAddStaff(true)}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Staff Account
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        <button
          onClick={() => setTab('customers')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
            tab === 'customers' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Customers ({customers.length})
        </button>
        <button
          onClick={() => setTab('suppliers')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
            tab === 'suppliers' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Suppliers ({suppliers.length})
        </button>
        {isManager && (
          <button
            onClick={() => setTab('staff')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium ${
              tab === 'staff' ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Staff &amp; Permissions ({staffList.length})
          </button>
        )}
      </div>

      {tab === 'customers' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold text-right">Visits</th>
                <th className="px-4 py-3 font-semibold text-right">Total Spend</th>
                <th className="px-4 py-3 font-semibold text-right">Loyalty Pts</th>
                <th className="px-4 py-3 font-semibold text-right">Discount</th>
                <th className="px-4 py-3 font-semibold text-right">Credit Due</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {customers.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                    <div className="text-[11px] text-slate-500">{c.address || '—'}</div>
                  </td>
                  <td className="px-4 py-3 font-mono">{c.phone}</td>
                  <td className="px-4 py-3 text-right font-mono">{c.visit_count}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(c.total_purchases, sym)}</td>
                  <td className="px-4 py-3 text-right font-mono">{c.loyalty_points}</td>
                  <td className="px-4 py-3 text-right font-mono">{c.discount_pct}%</td>
                  <td className={`px-4 py-3 text-right font-mono font-bold ${c.credit_balance > 0 ? 'text-rose-600' : ''}`}>
                    {formatINR(c.credit_balance, sym)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {c.credit_balance > 0 && (
                      <button
                        onClick={() => {
                          setSettleCust(c);
                          setSettleAmt(String(c.credit_balance));
                        }}
                        className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Collect Due
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'suppliers' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">GSTIN &amp; Phone</th>
                <th className="px-4 py-3 font-semibold text-right">Total Purchased</th>
                <th className="px-4 py-3 font-semibold text-right">Paid</th>
                <th className="px-4 py-3 font-semibold text-right">Pending Payable</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{s.name}</div>
                    <div className="text-[11px] text-slate-500">{s.address}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <div>{s.gstin || 'Unregistered'}</div>
                    <div className="text-slate-500">{s.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono">{formatINR(s.total_purchased, sym)}</td>
                  <td className="px-4 py-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {formatINR(s.total_paid, sym)}
                  </td>
                  <td className={`px-4 py-3 text-right font-mono font-bold ${s.pending_balance > 0 ? 'text-rose-600' : ''}`}>
                    {formatINR(s.pending_balance, sym)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.pending_balance > 0 && isManager && (
                      <button
                        onClick={() => {
                          setPaySup(s);
                          setPaySupAmt(String(s.pending_balance));
                        }}
                        className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-amber-600"
                      >
                        Record Payment
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'staff' && isManager && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Staff</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold text-center">Discount</th>
                  <th className="px-4 py-3 font-semibold text-center">Cancel Bill</th>
                  <th className="px-4 py-3 font-semibold text-center">Edit Price</th>
                  <th className="px-4 py-3 font-semibold text-center">Reports</th>
                  <th className="px-4 py-3 font-semibold text-center">Active</th>
                  {isAdmin && <th className="px-4 py-3 font-semibold text-right">Access / PIN</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {staffList.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{s.full_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        @{s.username}
                        {s.email ? ` · ${s.email}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium">{s.role}</td>
                    {(['can_discount', 'can_cancel_bill', 'can_edit_price', 'can_view_reports', 'is_active'] as const).map((k) => (
                      <td key={k} className="px-4 py-3 text-center">
                        <input
                          type="checkbox"
                          disabled={!isAdmin}
                          checked={s[k] === 1}
                          onChange={() => toggleStaffPerm(s, k)}
                        />
                      </td>
                    ))}
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => {
                            setResetStaff(s);
                            setEditStaffEmail(s.email || '');
                            setNewStaffPw('');
                          }}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                        >
                          Edit / PIN
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display mb-3 text-sm font-bold text-slate-900 dark:text-white">Recent Login History</h3>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loginHistory.map((h) => (
                <div key={h.id} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">@{h.username}</div>
                    <div className="text-[11px] text-slate-500">{h.role}</div>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">{h.logged_in_at}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {showAddCust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddCustomer} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Add Customer</h3>
              <button type="button" onClick={() => setShowAddCust(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Name" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input required value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="Phone" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input value={cAddr} onChange={(e) => setCAddr(e.target.value)} placeholder="Address" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input type="number" value={cDisc} onChange={(e) => setCDisc(e.target.value)} placeholder="Standing Discount %" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Save Customer</button>
          </form>
        </div>
      )}

      {settleCust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSettleCustomerCredit} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Collect Credit Due — {settleCust.name}</h3>
              <button type="button" onClick={() => setSettleCust(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input type="number" step="0.01" required value={settleAmt} onChange={(e) => setSettleAmt(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <select value={settleMode} onChange={(e) => setSettleMode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Bank Transfer">Bank Transfer</option>
            </select>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Record Settlement</button>
          </form>
        </div>
      )}

      {showAddSup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddSupplier} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Add Supplier</h3>
              <button type="button" onClick={() => setShowAddSup(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input required value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Supplier Name" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input value={sPhone} onChange={(e) => setSPhone(e.target.value)} placeholder="Phone" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input value={sGstin} onChange={(e) => setSGstin(e.target.value)} placeholder="GSTIN" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input value={sAddr} onChange={(e) => setSAddr(e.target.value)} placeholder="Address" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Save Supplier</button>
          </form>
        </div>
      )}

      {paySup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handlePaySupplier} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Pay Supplier — {paySup.name}</h3>
              <button type="button" onClick={() => setPaySup(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input type="number" step="0.01" required value={paySupAmt} onChange={(e) => setPaySupAmt(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Confirm Payment</button>
          </form>
        </div>
      )}

      {showAddStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddStaff} className="w-full max-w-md rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Create Staff Account</h3>
              <button type="button" onClick={() => setShowAddStaff(false)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <input required value={stFullName} onChange={(e) => setStFullName(e.target.value)} placeholder="Full Name" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input
              type="email"
              value={stEmail}
              onChange={(e) => setStEmail(e.target.value)}
              placeholder="Google Email for Mobile / Multi-Device Login"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <input required value={stUsername} onChange={(e) => setStUsername(e.target.value)} placeholder="Username" className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              <select value={stRole} onChange={(e) => setStRole(e.target.value as StaffRole)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                <option value="Waiter">Waiter</option>
                <option value="Cashier">Cashier</option>
                <option value="Kitchen">Kitchen Staff</option>
                <option value="Manager">Manager</option>
                <option value="Admin">Admin</option>
              </select>
            </div>
            <input
              type="password"
              value={stPassword}
              onChange={(e) => setStPassword(e.target.value)}
              placeholder="Quick-Switch PIN (optional, 4+ chars)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={canDisc} onChange={(e) => setCanDisc(e.target.checked)} /> Discount Permission</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={canCancel} onChange={(e) => setCanCancel(e.target.checked)} /> Cancel Bill</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={canEditPrice} onChange={(e) => setCanEditPrice(e.target.checked)} /> Edit Price</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={canReports} onChange={(e) => setCanReports(e.target.checked)} /> View Reports</label>
            </div>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">Create Staff Account</button>
          </form>
        </div>
      )}

      {resetStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleResetStaffPassword} className="w-full max-w-sm rounded-xl bg-white p-5 dark:bg-slate-900 space-y-3">
            <div className="flex justify-between">
              <h3 className="font-display text-base font-bold dark:text-white">Edit Staff Access — @{resetStaff.username}</h3>
              <button type="button" onClick={() => setResetStaff(null)}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Google Login Email</label>
              <input
                type="email"
                value={editStaffEmail}
                onChange={(e) => setEditStaffEmail(e.target.value)}
                placeholder="staff@gmail.com"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">New Quick-Switch PIN (optional, min 4 chars)</label>
              <input
                type="password"
                minLength={4}
                value={newStaffPw}
                onChange={(e) => setNewStaffPw(e.target.value)}
                placeholder="Leave blank to keep unchanged"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Save Staff Access
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
