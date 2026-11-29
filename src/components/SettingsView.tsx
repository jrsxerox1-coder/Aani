import { Download, HelpCircle, Plus, Save, ShieldCheck, Upload, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Branch, RestaurantSettings, StaffUser } from '../types/pos';
import { apiFetch } from '../utils/api';

interface SettingsViewProps {
  user: StaffUser;
  settings: RestaurantSettings;
  branches: Branch[];
  activeBranchId: number;
  onBranchChange: (branchId: number) => void;
  onSettingsUpdated: (s: RestaurantSettings) => void;
  onOpenStaffTab?: () => void;
}

export function SettingsView({
  user,
  settings,
  branches,
  activeBranchId,
  onBranchChange,
  onSettingsUpdated,
  onOpenStaffTab,
}: SettingsViewProps) {
  const [form, setForm] = useState<RestaurantSettings>(settings);
  const [savedMsg, setSavedMsg] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchCode, setNewBranchCode] = useState('');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [showResetHelp, setShowResetHelp] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    apiFetch<RestaurantSettings>('/api/settings')
      .then((latest) => {
        setForm(latest);
        onSettingsUpdated(latest);
      })
      .catch(() => {});
  }, [activeBranchId]);

  const isAdmin = ['Owner', 'Admin', 'Manager'].includes(user.role);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await apiFetch<RestaurantSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(form),
    });
    onSettingsUpdated(updated);
    setSavedMsg('Settings saved successfully');
    setTimeout(() => setSavedMsg(''), 3000);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logo_url: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleBackupDownload = async () => {
    const data = await apiFetch<Record<string, unknown>>('/api/backup');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aani-multi-cuisine-pos-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text);
    await apiFetch('/api/restore', {
      method: 'POST',
      body: JSON.stringify(parsed),
    });
    setSavedMsg('Database restored successfully! Reloading settings...');
    window.location.reload();
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName || !newBranchCode) return;
    const created = await apiFetch<Branch>('/api/branches', {
      method: 'POST',
      body: JSON.stringify({ name: newBranchName, code: newBranchCode }),
    });
    setNewBranchName('');
    setNewBranchCode('');
    onBranchChange(created.id);
  };

  const handleSaveRecoveryKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recoveryKeyInput.trim().length < 4) return;
    await apiFetch('/api/auth/recovery-key', {
      method: 'PUT',
      body: JSON.stringify({ recovery_key: recoveryKeyInput.trim() }),
    });
    setRecoveryKeyInput('');
    setSavedMsg('Account recovery key updated');
    setTimeout(() => setSavedMsg(''), 3000);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            POS Settings &amp; Configuration
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure restaurant profile, Indian GST tax rules, thermal/A4 printers, happy hour, and backups.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {savedMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700">
              {savedMsg}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowResetHelp(true)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <HelpCircle className="h-3.5 w-3.5 text-amber-600" />
            Staff Password Reset Guide
          </button>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Restaurant Identity */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Restaurant Details &amp; Logo</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Restaurant Name</label>
              <input
                type="text"
                value={form.restaurant_name}
                onChange={(e) => setForm({ ...form, restaurant_name: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Phone Number</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">GSTIN (Optional)</label>
              <input
                type="text"
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {form.logo_url && (
              <img
                src={form.logo_url}
                alt="Restaurant Logo"
                referrerPolicy="no-referrer"
                className="h-14 w-14 rounded-lg object-cover border border-slate-200"
              />
            )}
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Upload Custom Logo:
              <input type="file" accept="image/*" onChange={handleLogoUpload} className="ml-2 text-xs" />
            </label>
          </div>
        </div>

        {/* GST, Currency & Happy Hour */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Tax, Currency &amp; Pricing</h2>
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Currency Symbol</label>
              <input
                type="text"
                value={form.currency_symbol}
                onChange={(e) => setForm({ ...form, currency_symbol: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">GST Calculation Mode</label>
              <select
                value={form.tax_mode}
                onChange={(e) => setForm({ ...form, tax_mode: e.target.value as 'exclusive' | 'inclusive' })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="exclusive">GST Exclusive (Add on top)</option>
                <option value="inclusive">GST Inclusive (Included in price)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Default GST Rate (%)</label>
              <input
                type="number"
                step="0.5"
                value={form.default_gst_rate}
                onChange={(e) => setForm({ ...form, default_gst_rate: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Tax Split Type</label>
              <select
                value={form.interstate_igst}
                onChange={(e) => setForm({ ...form, interstate_igst: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value={0}>Intra-State (CGST + SGST)</option>
                <option value={1}>Inter-State (IGST)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-2">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.happy_hour_active === 1}
                onChange={(e) => setForm({ ...form, happy_hour_active: e.target.checked ? 1 : 0 })}
              />
              Enable Happy-Hour Pricing
            </label>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400">Default Happy-Hour Discount %:</span>
              <input
                type="number"
                value={form.happy_hour_discount_pct}
                onChange={(e) => setForm({ ...form, happy_hour_discount_pct: Number(e.target.value) })}
                className="w-16 rounded border border-slate-200 px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* Billing, Printers & Customization */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Bill Format, Printers &amp; Appearance</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Bill Number Prefix</label>
              <input
                type="text"
                value={form.bill_prefix}
                onChange={(e) => setForm({ ...form, bill_prefix: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Next Bill Number</label>
              <input
                type="number"
                value={form.bill_next_number}
                onChange={(e) => setForm({ ...form, bill_next_number: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Default Bill Print Format</label>
              <select
                value={form.printer_type}
                onChange={(e) => setForm({ ...form, printer_type: e.target.value as '80mm' | '58mm' | 'a4' })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="80mm">80mm Thermal Receipt</option>
                <option value="58mm">58mm Thermal Receipt</option>
                <option value="a4">A4 Tax Invoice</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Kitchen Printer Name</label>
              <input
                type="text"
                value={form.kitchen_printer}
                onChange={(e) => setForm({ ...form, kitchen_printer: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Drinks / Bar Printer Name</label>
              <input
                type="text"
                value={form.bar_printer}
                onChange={(e) => setForm({ ...form, bar_printer: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Billing Counter Printer</label>
              <input
                type="text"
                value={form.counter_printer}
                onChange={(e) => setForm({ ...form, counter_printer: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Workspace Theme</label>
              <select
                value={form.theme}
                onChange={(e) => setForm({ ...form, theme: e.target.value as 'light' | 'dark' })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="light">Light Workspace + Dark Sidebar</option>
                <option value="dark">Dark Workspace + Dark Sidebar</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Interface Language</label>
              <select
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value as 'en' | 'hi' })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="en">English (India)</option>
                <option value="hi">हिन्दी + English Bilingual</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Bill Thank-You Footer</label>
            <input
              type="text"
              value={form.bill_footer}
              onChange={(e) => setForm({ ...form, bill_footer: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap gap-5 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.show_logo_on_bill === 1}
                onChange={(e) => setForm({ ...form, show_logo_on_bill: e.target.checked ? 1 : 0 })}
              />
              Show Logo on Bill
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.show_gstin_on_bill === 1}
                onChange={(e) => setForm({ ...form, show_gstin_on_bill: e.target.checked ? 1 : 0 })}
              />
              Show GSTIN on Bill
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.show_address_on_bill === 1}
                onChange={(e) => setForm({ ...form, show_address_on_bill: e.target.checked ? 1 : 0 })}
              />
              Show Address on Bill
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.show_payment_breakup === 1}
                onChange={(e) => setForm({ ...form, show_payment_breakup: e.target.checked ? 1 : 0 })}
              />
              Show Payment Mode Breakup
            </label>
          </div>
        </div>

        {isAdmin && (
          <button
            type="submit"
            className="flex items-center gap-2 rounded-lg bg-amber-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
          >
            <Save className="h-4 w-4" /> Save All Settings
          </button>
        )}
      </form>

      {/* Multi-Branch & Backup/Restore */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Multi-Branch Outlets</h2>
          <div className="space-y-1.5 text-xs">
            {branches.map((b) => (
              <div
                key={b.id}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 ${
                  b.id === activeBranchId
                    ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">{b.name}</div>
                  <div className="font-mono text-[11px] text-slate-500">{b.code}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onBranchChange(b.id)}
                  className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-amber-600"
                >
                  {b.id === activeBranchId ? 'Active' : 'Switch'}
                </button>
              </div>
            ))}
          </div>
          {isAdmin && (
            <form onSubmit={handleAddBranch} className="flex gap-2 pt-2">
              <input
                type="text"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder="New Branch Name"
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="text"
                value={newBranchCode}
                onChange={(e) => setNewBranchCode(e.target.value)}
                placeholder="Code"
                className="w-24 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>

        {['Owner', 'Admin'].includes(user.role) && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Database Backup &amp; Restore</h2>
            <p className="text-xs text-slate-500">
              Download a full JSON snapshot of all bills, menu items, recipes, inventory, and accounts, or restore from a previous backup.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={handleBackupDownload}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600"
              >
                <Download className="h-3.5 w-3.5" /> Download Backup (.json)
              </button>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                <Upload className="h-3.5 w-3.5" /> Restore Backup
                <input type="file" accept="application/json" onChange={handleRestoreUpload} className="hidden" />
              </label>
            </div>

            <form onSubmit={handleSaveRecoveryKey} className="border-t border-slate-200 pt-4 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Set Account Recovery Key (Forgot Username/Password)
                </div>
                <button
                  type="button"
                  onClick={() => setShowResetHelp(true)}
                  className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400 whitespace-nowrap shrink-0"
                >
                  How to reset passwords?
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  required
                  minLength={4}
                  value={recoveryKeyInput}
                  onChange={(e) => setRecoveryKeyInput(e.target.value)}
                  placeholder="Enter recovery key (min 4 chars)"
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button type="submit" className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white">
                  Save Key
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Step-by-Step Password Reset Help Modal */}
      {showResetHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="password-reset-help-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-amber-600 shrink-0" />
                <div>
                  <h3
                    id="password-reset-help-title"
                    className="font-display text-base font-bold text-slate-900 dark:text-white"
                  >
                    How to Reset Forgotten Staff &amp; Cashier Passwords
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Internal security guide for Owners and Admins
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowResetHelp(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                aria-label="Close help modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/60">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Why forgotten passwords cannot be viewed
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">
                  All staff, cashier, kitchen, and owner passwords are stored internally on the server as one-way salted cryptographic hashes. Existing passwords can never be read back in plain text, so an authorized Owner or Admin must assign a new password.
                </p>
              </div>

              <div className="space-y-2.5">
                <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Option 1: Reset a Cashier or Staff Password (Signed In as Owner / Admin)
                </h4>
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Open <strong className="text-slate-900 dark:text-white">Customers &amp; Staff</strong> from the left navigation sidebar.
                  </li>
                  <li>
                    Switch to the <strong className="text-slate-900 dark:text-white">Staff &amp; Permissions</strong> tab to view every active account and its <code className="font-mono text-[11px]">@username</code>.
                  </li>
                  <li>
                    Locate the staff member or cashier row and click the <strong className="text-slate-900 dark:text-white">Reset</strong> button in the <strong className="text-slate-900 dark:text-white">Password</strong> column.
                  </li>
                  <li>
                    Enter a temporary or new password (minimum 4 characters) and click <strong className="text-slate-900 dark:text-white">Update Password</strong>.
                  </li>
                  <li>
                    Give the <code className="font-mono text-[11px]">@username</code> and new password directly to the staff member so they can sign in for their shift.
                  </li>
                </ol>
              </div>

              <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Option 2: Recover an Account from the Login Screen
                </h4>
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Beforehand, save an <strong className="text-slate-900 dark:text-white">Account Recovery Key</strong> in <strong className="text-slate-900 dark:text-white">Settings</strong> (or configure <code className="font-mono text-[11px]">ADMIN_PASSCODE</code> in environment Secrets).
                  </li>
                  <li>
                    On the POS sign-in screen, click <strong className="text-slate-900 dark:text-white">Forgot username or password?</strong>.
                  </li>
                  <li>
                    Enter your Recovery Key or <code className="font-mono text-[11px]">ADMIN_PASSCODE</code> and click <strong className="text-slate-900 dark:text-white">Find Usernames</strong> to look up registered staff accounts.
                  </li>
                  <li>
                    Click the forgotten <code className="font-mono text-[11px]">@username</code>, enter a new password, and submit <strong className="text-slate-900 dark:text-white">Reset Password</strong>.
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              {onOpenStaffTab && (
                <button
                  type="button"
                  onClick={() => {
                    setShowResetHelp(false);
                    onOpenStaffTab();
                  }}
                  className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
                >
                  Open Staff &amp; Permissions
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowResetHelp(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
