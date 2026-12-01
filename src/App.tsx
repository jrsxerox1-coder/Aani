import {
  ArrowRightLeft,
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
import { useEffect, useRef, useState } from 'react';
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
import {
  getCloudDirectoryStaff,
  initCloudAuthObserver,
  signInWithGoogleCloud,
  signOutCloud,
  subscribeCloudAuth,
  subscribeCloudSync,
  switchCounterOperator,
  type CloudAuthState,
} from './lib/cloudPos';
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
  { key: 'pos', en: 'POS Billing', hi: 'बिलिंग', icon: Receipt, roles: ['Owner', 'Admin', 'Manager', 'Cashier', 'Waiter'] },
  { key: 'tables', en: 'Tables', hi: 'टेबल', icon: UtensilsCrossed, roles: ['Owner', 'Admin', 'Manager', 'Cashier', 'Waiter'] },
  { key: 'kot', en: 'Kitchen KOT', hi: 'किचन KOT', icon: ChefHat, roles: ['Owner', 'Admin', 'Manager', 'Cashier', 'Waiter', 'Kitchen'] },
  { key: 'menu', en: 'Menu & Items', hi: 'मेनू', icon: CreditCard, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'inventory', en: 'Inventory & Recipes', hi: 'स्टॉक व रेसिपी', icon: Boxes, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'people', en: 'Customers & Staff', hi: 'ग्राहक व स्टाफ', icon: Users, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'finance', en: 'Cash & Expenses', hi: 'कैश व खर्च', icon: Wallet, roles: ['Owner', 'Admin', 'Manager', 'Cashier'] },
  { key: 'reports', en: 'Reports', hi: 'रिपोर्ट्स', icon: BarChart3, roles: ['Owner', 'Admin', 'Manager'] },
  { key: 'settings', en: 'Settings', hi: 'सेटिंग्स', icon: Settings, roles: ['Owner', 'Admin', 'Manager'] },
];

function getDefaultTabForRole(role: StaffUser['role']): NavKey {
  if (role === 'Kitchen') return 'kot';
  if (role === 'Waiter') return 'tables';
  if (role === 'Cashier') return 'pos';
  return 'dashboard';
}

export default function App() {
  const [cloudState, setCloudState] = useState<CloudAuthState>({
    status: 'loading',
    firebaseUser: null,
    signedInStaff: null,
    activeStaff: null,
    uninvitedEmail: null,
    error: '',
  });
  const [localUser, setLocalUser] = useState<StaffUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [localBackendAvailable, setLocalBackendAvailable] = useState<boolean | null>(null);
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

  // Switch Operator modal state
  const [showSwitchModal, setShowSwitchModal] = useState(false);
  const [switchTargetId, setSwitchTargetId] = useState<number>(0);
  const [switchPin, setSwitchPin] = useState('');
  const [switchError, setSwitchError] = useState('');
  const [directoryStaff, setDirectoryStaff] = useState<StaffUser[]>([]);

  const lastUserKeyRef = useRef<string>('');
  const localUserRef = useRef<StaffUser | null>(null);
  localUserRef.current = localUser;

  const loadWorkspaceContext = async () => {
    const [bList, sObj] = await Promise.all([
      apiFetch<Branch[]>('/api/branches'),
      apiFetch<RestaurantSettings>('/api/settings'),
    ]);
    setBranches(bList);
    if (sObj) {
      setSettings(sObj);
      if (sObj.theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  };

  useEffect(() => {
    const checkLocalBackend = () => {
      apiFetch<{ needsSetup?: boolean }>('/api/auth/status')
        .then((res) => {
          if (res && typeof res.needsSetup === 'boolean') {
            setNeedsSetup(res.needsSetup);
            setLocalBackendAvailable(true);
          } else {
            setLocalBackendAvailable(false);
          }
        })
        .catch(() => {
          // Static/serverless deploy without local SQLite auth — keep silent
          setLocalBackendAvailable(false);
        });
    };

    checkLocalBackend();
    window.addEventListener('online', checkLocalBackend);

    initCloudAuthObserver();
    const unsubAuth = subscribeCloudAuth((nextState) => {
      setCloudState(nextState);
      if (nextState.status === 'authenticated' && nextState.activeStaff) {
        setLocalUser(null);
        const staff = nextState.activeStaff;
        const userKey = `${staff.id}:${staff.role}:${staff.branch_id}`;
        setBranchId(staff.branch_id);
        setActiveBranchId(staff.branch_id);
        if (lastUserKeyRef.current !== userKey) {
          lastUserKeyRef.current = userKey;
          setActiveTab(getDefaultTabForRole(staff.role));
        }
        setDirectoryStaff(getCloudDirectoryStaff());
        void loadWorkspaceContext();
      } else if (nextState.status !== 'loading' && !localUserRef.current) {
        lastUserKeyRef.current = '';
        setSettings(null);
        setBranches([]);
        document.documentElement.classList.remove('dark');
      }
    });

    const unsubSync = subscribeCloudSync(['settings', 'branches', 'staff_directory'], () => {
      setDirectoryStaff(getCloudDirectoryStaff());
      void loadWorkspaceContext();
    });

    return () => {
      window.removeEventListener('online', checkLocalBackend);
      unsubAuth();
      unsubSync();
    };
  }, []);

  const user = cloudState.activeStaff || localUser;

  const handleLocalAuthenticated = async (loggedUser: StaffUser) => {
    setLocalUser(loggedUser);
    localUserRef.current = loggedUser;
    setBranchId(loggedUser.branch_id);
    setActiveBranchId(loggedUser.branch_id);
    setActiveTab(getDefaultTabForRole(loggedUser.role));
    try {
      await loadWorkspaceContext();
    } catch (err) {
      setAuthToken(null);
      setLocalUser(null);
      localUserRef.current = null;
      setSettings(null);
      throw err;
    }
  };

  const handleBranchSwitch = async (nextBranchId: number) => {
    setBranchId(nextBranchId);
    setActiveBranchId(nextBranchId);
    await loadWorkspaceContext();
  };

  const handleSignOut = async () => {
    setAuthToken(null);
    setLocalUser(null);
    localUserRef.current = null;
    setSettings(null);
    document.documentElement.classList.remove('dark');
    if (cloudState.firebaseUser) {
      await signOutCloud();
    }
  };

  const handleOpenSwitchOperator = () => {
    const list = getCloudDirectoryStaff().filter((s) => s.is_active === 1);
    setDirectoryStaff(list);
    setSwitchTargetId(list.find((s) => s.id !== user?.id)?.id || user?.id || 0);
    setSwitchPin('');
    setSwitchError('');
    setShowSwitchModal(true);
  };

  const handleConfirmSwitchOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!switchTargetId) return;
    setSwitchError('');
    try {
      const switched = await switchCounterOperator(switchTargetId, switchPin || undefined);
      setShowSwitchModal(false);
      setSwitchPin('');
      setActiveTab(getDefaultTabForRole(switched.role));
    } catch (err) {
      setSwitchError((err as Error).message);
    }
  };

  if (cloudState.status === 'loading' && !localUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-xs text-slate-400">
        Connecting to Aani Cloud POS...
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <AuthScreen
        cloudState={cloudState}
        needsSetup={needsSetup}
        localBackendAvailable={localBackendAvailable}
        onGoogleSignIn={signInWithGoogleCloud}
        onLocalAuthenticated={handleLocalAuthenticated}
        onSignOut={handleSignOut}
      />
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

  const canSwitchOnCounter =
    ['Owner', 'Admin', 'Manager', 'Cashier'].includes(cloudState.signedInStaff?.role || '') &&
    directoryStaff.filter((s) => s.is_active === 1).length > 1;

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

        <div className="border-t border-slate-800 p-3.5 text-xs space-y-2.5">
          {canSwitchOnCounter && (
            <button
              type="button"
              onClick={handleOpenSwitchOperator}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-amber-600 hover:text-white"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Switch Operator
            </button>
          )}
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
            {user.role !== 'Kitchen' && (
              <button
                onClick={() => setActiveTab('pos')}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600 whitespace-nowrap shrink-0"
              >
                Quick Bill
              </button>
            )}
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

      {showSwitchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
          <form
            onSubmit={handleConfirmSwitchOperator}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Switch Counter Operator
              </h3>
              <button type="button" onClick={() => setShowSwitchModal(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            {switchError && (
              <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {switchError}
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Staff Member
              </label>
              <select
                value={switchTargetId}
                onChange={(e) => setSwitchTargetId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {directoryStaff
                  .filter((s) => s.is_active === 1)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({s.role})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Operator PIN (if set)
              </label>
              <input
                type="password"
                value={switchPin}
                onChange={(e) => setSwitchPin(e.target.value)}
                placeholder="Enter PIN if required"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Switch Operator
            </button>
          </form>
        </div>
      )}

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
