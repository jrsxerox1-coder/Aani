import { ArrowLeft, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import { useState } from 'react';
import type { StaffUser } from '../types/pos';
import { apiFetch, setActiveBranchId, setAuthToken } from '../utils/api';

interface AuthScreenProps {
  needsSetup: boolean;
  onAuthenticated: (user: StaffUser) => void;
}

export function AuthScreen({ needsSetup, onAuthenticated }: AuthScreenProps) {
  const [view, setView] = useState<'login' | 'setup' | 'recover'>(needsSetup ? 'setup' : 'login');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Recovery state
  const [recoveryPasscode, setRecoveryPasscode] = useState('');
  const [recoveredAccounts, setRecoveredAccounts] = useState<{ username: string; full_name: string; role: string }[]>([]);
  const [resetUsername, setResetUsername] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [recoveryMsg, setRecoveryMsg] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showDeviceHelp, setShowDeviceHelp] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (view === 'setup') {
        const res = await apiFetch<{ user: StaffUser; token: string }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ username, full_name: fullName, password }),
        });
        setAuthToken(res.token);
        setActiveBranchId(res.user.branch_id);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ user: StaffUser; token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        setActiveBranchId(res.user.branch_id);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError((err as Error).message);
      if (view === 'setup' && (err as Error).message.includes('already configured')) {
        setView('login');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLookupUsernames = async () => {
    setError('');
    setRecoveryMsg('');
    setLoading(true);
    try {
      const res = await apiFetch<{ accounts: { username: string; full_name: string; role: string }[] }>('/api/auth/recover', {
        method: 'POST',
        body: JSON.stringify({ action: 'lookup', recovery_passcode: recoveryPasscode }),
      });
      setRecoveredAccounts(res.accounts);
      if (res.accounts.length > 0 && !resetUsername) {
        setResetUsername(res.accounts[0].username);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setRecoveryMsg('');
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; username: string }>('/api/auth/recover', {
        method: 'POST',
        body: JSON.stringify({
          action: 'reset',
          recovery_passcode: recoveryPasscode,
          username: resetUsername,
          new_password: resetNewPassword,
        }),
      });
      setRecoveryMsg(`Password updated for @${res.username}. You can sign in now.`);
      setUsername(res.username);
      setPassword('');
      setResetNewPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl md:grid-cols-2">
        {/* Left Brand Panel */}
        <div className="flex flex-col justify-between bg-slate-950 p-8 text-slate-100 border-b border-slate-800 md:border-b-0 md:border-r">
          <div>
            <img
              src="/src/assets/images/aani_logo_1795958071956.jpg"
              alt="Aani Multi Cuisine"
              referrerPolicy="no-referrer"
              className="h-16 w-16 rounded-xl object-cover border border-amber-500/30"
            />
            <h1 className="font-display mt-6 text-2xl font-bold tracking-tight text-white">
              Aani Multi Cuisine
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Fast counter billing, floor table service, kitchen KOT routing, GST invoicing, and recipe-linked inventory in one terminal.
            </p>
          </div>
          <div className="mt-8 space-y-2 border-t border-slate-800 pt-5 text-xs text-slate-400">
            <div>Supports Dine-in · Takeaway · Parcel · Delivery</div>
            <div>58mm / 80mm Thermal &amp; A4 Indian GST Billing</div>
            <div>Role-Based Cashier, Kitchen &amp; Manager Access</div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="bg-white p-8 dark:bg-slate-900">
          {view === 'recover' ? (
            <div>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setRecoveryMsg('');
                  setView('login');
                }}
                className="mb-4 flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
              </button>

              <div className="mb-5">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <KeyRound className="h-4 w-4" />
                  <span>Account Recovery</span>
                </div>
                <h2 className="font-display mt-1 text-xl font-bold text-slate-900 dark:text-white">
                  Forgot Username or Password
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Enter your configured Recovery Key or server ADMIN_PASSCODE to look up usernames and reset a password.
                </p>
              </div>

              {error && (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </div>
              )}

              {recoveryMsg && (
                <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                  {recoveryMsg}
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Admin Passcode / Recovery Key
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={recoveryPasscode}
                      onChange={(e) => setRecoveryPasscode(e.target.value)}
                      placeholder="Enter ADMIN_PASSCODE or Recovery Key"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={loading || !recoveryPasscode.trim()}
                      onClick={handleLookupUsernames}
                      className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                    >
                      Find Usernames
                    </button>
                  </div>
                </div>

                {recoveredAccounts.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
                    <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-300">Registered Accounts (click to select):</div>
                    <div className="space-y-1">
                      {recoveredAccounts.map((acc) => (
                        <button
                          key={acc.username}
                          type="button"
                          onClick={() => setResetUsername(acc.username)}
                          className={`flex w-full items-center justify-between rounded px-2 py-1 text-left ${
                            resetUsername === acc.username
                              ? 'bg-amber-600 text-white'
                              : 'hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <span className="font-mono font-semibold">@{acc.username}</span>
                          <span className="text-[11px] opacity-85">{acc.full_name} · {acc.role}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <form onSubmit={handleResetPassword} className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Username to Reset
                    </label>
                    <input
                      type="text"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={resetUsername}
                      onChange={(e) => setResetUsername(e.target.value)}
                      placeholder="e.g. john"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      placeholder="Minimum 4 characters"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-lg bg-amber-600 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                  >
                    {loading ? 'Updating...' : 'Reset Password'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <ShieldCheck className="h-4 w-4" />
                  <span>{view === 'setup' ? 'First-Run Owner Setup' : 'Staff Terminal Sign In'}</span>
                </div>
                <h2 className="font-display mt-1 text-xl font-bold text-slate-900 dark:text-white">
                  {view === 'setup' ? 'Create Owner Account' : 'Sign in to POS'}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {view === 'setup'
                    ? 'Set up the primary Owner login to unlock the terminal and configure staff accounts.'
                    : 'Enter your assigned username and password to open your billing shift.'}
                </p>
              </div>

              {error && (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {view === 'setup' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Owner Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Rajesh Sharma"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={view === 'setup' ? 'e.g. owner' : 'Enter username'}
                      className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    {view === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setRecoveryMsg('');
                          setView('recover');
                        }}
                        className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
                      >
                        Forgot username or password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="password"
                      required
                      minLength={view === 'setup' ? 6 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={view === 'setup' ? 'Minimum 6 characters' : 'Enter password'}
                      className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-amber-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
                >
                  {loading ? 'Verifying...' : view === 'setup' ? 'Create Owner Account & Launch POS' : 'Sign In'}
                </button>
              </form>

              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowDeviceHelp((prev) => !prev)}
                  className="text-xs font-medium text-slate-600 hover:text-amber-700 dark:text-slate-400 dark:hover:text-amber-400"
                >
                  {showDeviceHelp ? 'Hide multi-device login guide' : 'Cannot sign in on another phone or device?'}
                </button>
                {showDeviceHelp && (
                  <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                    <p>
                      <strong className="text-slate-800 dark:text-white">1. Use the same Shared App URL on all devices:</strong>{' '}
                      Publish/Share the app in AI Studio and open that Shared URL on both your main PC and secondary phones.
                    </p>
                    <p>
                      <strong className="text-slate-800 dark:text-white">2. Dev URL vs Shared URL have separate databases:</strong>{' '}
                      Staff accounts created on the Dev preview do not appear on the Shared URL until you set up the Shared URL (or export/import a backup from Settings).
                    </p>
                    <p>
                      <strong className="text-slate-800 dark:text-white">3. Using the private Dev URL on another phone:</strong>{' '}
                      Sign into the owner Google account in Chrome/Safari on that phone first before opening the link.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
