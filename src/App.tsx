import {
  BarChart3,
  Boxes,
  ChefHat,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Settings,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { FinanceView } from './components/FinanceView';
import { InventoryView } from './components/InventoryView';
import { KotView } from './components/KotView';
import { MenuView } from './components/MenuView';
import { PeopleView } from './components/PeopleView';
import { PosBillingView } from './components/PosBillingView';
import { PrintModal, type PrintDocumentMode } from './components/PrintTemplates';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TablesView } from './components/TablesView';
import type { Branch, OrderRecord, RestaurantSettings, StaffUser } from './types/pos';
import { apiFetch, setActiveBranchId, setAuthToken } from './utils/api';

type NavKey =
  | 'dashboard'
  | 'pos'
  | 'tables'
  | 'kot'
  | 'menu'
  | 'inventory'
  | 'people'
  | 'finance'
  | 'reports'
  | 'settings';

const NAV_ITEMS: { key: NavKey; en: string; hi: string; icon: typeof LayoutDashboard; roles: StaffUser['role'][] }[] = [
  { key: 'dashboard', en: 'Dashboard', hi: 'डैशबोर्ड', icon: LayoutDashboard, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'pos', en: 'POS Billing', hi: 'बिलिंग', icon: Receipt, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'tables', en: 'Tables', hi: 'टेबल', icon: UtensilsCrossed, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'kot', en: 'Kitchen KOT', hi: 'किचन KOT', icon: ChefHat, roles: ['Owner', 'Admin', 'Manager', 'Cashier', 'Kitchen'] },
  { key: 'menu', en: 'Menu & Items', hi: 'मेनू', icon: CreditCard, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'inventory', en: 'Inventory & Recipes', hi: 'स्टॉक व रेसिपी', icon: Boxes, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'people', en: 'Customers & Staff', hi: 'ग्राहक व स्टाफ', icon: Users, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'finance', en: 'Cash & Expenses', hi: 'कैश व खर्च', icon: Wallet, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'reports', en: 'Reports', hi: 'रिपोर्ट्स', icon: BarChart3, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'settings', en: 'Settings', hi: 'सेटिंग्स', icon: Settings, roles: ['Owner', 'Admin', 'Manager'] },
];

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<StaffUser | null>(null);
  const [activeTab, setActiveTab] = useState<NavKey>('pos');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState(1);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);

  const [preselectedTableId, setPreselectedTableId] = useState<number | null>(null);
  const [peopleInitialTab, setPeopleInitialTab] = useState<'customers' | 'suppliers' | 'staff'>('customers');
  const [printState, setPrintState] = useState<{
    order: OrderRecord;
    mode?: PrintDocumentMode;
    station?: string;
    kotNumber?: number;
  } | null>(null);

  useEffect(() => {
    apiFetch<{ needsSetup: boolean }>('/api/auth/status')
      .then((res) => {
        setNeedsSetup(res.needsSetup);
        setBootError('');
      })
      .catch((err: Error) => {
        setBootError(err.message);
      })
      .finally(() => setBootLoading(false));
  }, []);

  const loadWorkspaceContext = async () => {
    const [bList, sObj] = await Promise.all([
      apiFetch<Branch[]>('/api/branches'),
      apiFetch<RestaurantSettings>('/api/settings'),
    ]);
    setBranches(bList);
    setSettings(sObj);
    if (sObj.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const handleAuthenticated = async (loggedUser: StaffUser) => {
    setUser(loggedUser);
    setBranchId(loggedUser.branch_id);
    setActiveBranchId(loggedUser.branch_id);
    if (loggedUser.role === 'Kitchen') {
      setActiveTab('kot');
    } else if (loggedUser.role === 'Cashier') {
      setActiveTab('pos');
    } else {
      setActiveTab('dashboard');
    }
    try {
      await loadWorkspaceContext();
    } catch (err) {
      setAuthToken(null);
      setUser(null);
      setSettings(null);
      throw err;
    }
  };

  const handleBranchSwitch = async (nextBranchId: number) => {
    setBranchId(nextBranchId);
    setActiveBranchId(nextBranchId);
    await loadWorkspaceContext();
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setSettings(null);
    document.documentElement.classList.remove('dark');
  };

  if (bootLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-xs text-slate-400">
        Initializing POS terminal...
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <>
        {bootError && (
          <div className="bg-amber-600 px-4 py-2 text-center text-xs font-medium text-white">
            {bootError}
          </div>
        )}
        <AuthScreen needsSetup={needsSetup} onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  const allowedNav = NAV_ITEMS.filter((item) => {
    if (item.key === 'reports' && user.can_view_reports === 1) return true;
    return item.roles.includes(user.role);
  });

  const handleOpenTableInPos = (tableId: number) => {
    setPreselectedTableId(tableId);
    setActiveTab('pos');
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Dark POS Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-slate-950 text-slate-200 border-r border-slate-800 transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {settings.logo_url && (
              <img
                src={settings.logo_url}
                alt={settings.restaurant_name}
                referrerPolicy="no-referrer"
                className="h-9 w-9 rounded-lg object-cover border border-amber-500/30 shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="font-display truncate text-sm font-bold text-white">
                {settings.restaurant_name}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {branches.find((b) => b.id === branchId)?.code || 'MAIN'}
              </div>
            </div>
          </div>
          <button onClick={() => setMobileMenuOpen(false)} className="lg:hidden text-slate-400">
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-1">
          {allowedNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{settings.language === 'hi' ? `${item.en} / ${item.hi}` : item.en}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <div className="truncate font-semibold text-white">{user.full_name}</div>
              <div className="text-[11px] text-slate-400">{user.role}</div>
            </div>
            <button
              onClick={handleSignOut}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-900 hover:text-white"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Light Workspace */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 lg:hidden dark:border-slate-700 dark:text-slate-300"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {NAV_ITEMS.find((n) => n.key === activeTab)?.en}
              {settings.happy_hour_active === 1 && (
                <span className="ml-3 font-semibold text-amber-700 dark:text-amber-400">
                  · Happy Hour Active ({settings.happy_hour_discount_pct}% Off)
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {branches.length > 1 && (
              <select
                value={branchId}
                onChange={(e) => handleBranchSwitch(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => setActiveTab('pos')}
              className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600 whitespace-nowrap shrink-0"
            >
              Quick Bill
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              settings={settings}
              onNavigate={(t) => setActiveTab(t as NavKey)}
              onPrintOrder={(order) => setPrintState({ order })}
            />
          )}
          {activeTab === 'pos' && (
            <PosBillingView
              user={user}
              settings={settings}
              preselectedTableId={preselectedTableId}
              onClearPreselectedTable={() => setPreselectedTableId(null)}
              onPrintOrder={(order, mode, station, kotNumber) =>
                setPrintState({ order, mode, station, kotNumber })
              }
            />
          )}
          {activeTab === 'tables' && (
            <TablesView
              user={user}
              settings={settings}
              onOpenTableInPos={handleOpenTableInPos}
            />
          )}
          {activeTab === 'kot' && (
            <KotView
              onPrintKot={(order, station, kotNumber) =>
                setPrintState({ order, mode: 'kot', station, kotNumber })
              }
            />
          )}
          {activeTab === 'menu' && <MenuView settings={settings} />}
          {activeTab === 'inventory' && <InventoryView settings={settings} />}
          {activeTab === 'people' && (
            <PeopleView user={user} settings={settings} initialTab={peopleInitialTab} />
          )}
          {activeTab === 'finance' && <FinanceView user={user} settings={settings} />}
          {activeTab === 'reports' && <ReportsView settings={settings} />}
          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              settings={settings}
              branches={branches}
              activeBranchId={branchId}
              onBranchChange={handleBranchSwitch}
              onOpenStaffTab={() => {
                setPeopleInitialTab('staff');
                setActiveTab('people');
              }}
              onSettingsUpdated={(updated) => {
                setSettings(updated);
                if (updated.theme === 'dark') {
                  document.documentElement.classList.add('dark');
                } else {
                  document.documentElement.classList.remove('dark');
                }
              }}
            />
          )}
        </main>
      </div>

      {printState && (
        <PrintModal
          order={printState.order}
          settings={settings}
          initialMode={printState.mode}
          stationFilter={printState.station}
          kotNumberFilter={printState.kotNumber}
          onClose={() => setPrintState(null)}
        />
      )}
    </div>
  );
}
