import { ArrowLeft, KeyRound, Lock, LogOut, ShieldCheck, User, Users } from 'lucide-react';
import { useState } from 'react';
import { OWNER_EMAIL, type CloudAuthState } from '../lib/cloudPos';
import type { StaffUser } from '../types/pos';
import { apiFetch, setActiveBranchId, setAuthToken } from '../utils/api';

interface AuthScreenProps {
  cloudState: CloudAuthState;
  needsSetup: boolean;
  localBackendAvailable: boolean | null;
  onGoogleSignIn: () => Promise<void>;
  onLocalAuthenticated: (user: StaffUser) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AuthScreen({
  cloudState,
  needsSetup,
  localBackendAvailable,
  onGoogleSignIn,
  onLocalAuthenticated,
  onSignOut,
}: AuthScreenProps) {
  const [view, setView] = useState<'login' | 'setup' | 'recover'>('login');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Recovery state
  const [recoveryPasscode, setRecoveryPasscode] = useState('');
  const [recoveredAccounts, setRecoveredAccounts] = useState<{ username: string; full_name: string; role: string }[]>([]);
  const [resetUsername, setResetUsername] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [recoveryMsg, setRecoveryMsg] = useState('');

  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [showDeviceHelp, setShowDeviceHelp] = useState(false);

  const isCloudOnlyHost = localBackendAvailable === false;

  const formatAuthError = (err: unknown): string => {
    const msg = (err as Error)?.message || 'Sign in failed';
    if (msg.includes('404') || msg.includes('API endpoint not found')) {
      return 'This cloud link uses Google Sign-In. Please tap Continue with Google to open Aani POS.';
    }
    return msg;
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCloudOnlyHost) {
      setLocalError('');
      return;
    }
    setLocalError('');
    setBusy(true);
    try {
      if (view === 'setup') {
        const res = await apiFetch<{ user: StaffUser; token: string }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ username, full_name: fullName, password }),
        });
        setAuthToken(res.token);
        setActiveBranchId(res.user.branch_id);
        await onLocalAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ user: StaffUser; token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        setActiveBranchId(res.user.branch_id);
        await onLocalAuthenticated(res.user);
      }
    } catch (err) {
      const msg = formatAuthError(err);
      setLocalError(msg);
      if (view === 'setup' && msg.includes('already configured')) {
        setView('login');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLookupUsernames = async () => {
    setLocalError('');
    setRecoveryMsg('');
    setBusy(true);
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
      setLocalError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setRecoveryMsg('');
    setBusy(true);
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
      setLocalError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLocalError('');
    setBusy(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setLocalError((err as Error).message || 'Google sign-in was cancelled or failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchAccount = async () => {
    setLocalError('');
    setBusy(true);
    try {
      await onSignOut();
      await onGoogleSignIn();
    } catch (err) {
      setLocalError((err as Error).message || 'Could not switch Google account');
    } finally {
      setBusy(false);
    }
  };

  const displayError = localError || cloudState.error;
  const isBlockedStaff =
    cloudState.status === 'uninvited' ||
    cloudState.status === 'inactive' ||
    cloudState.status === 'unverified';

  const googleButton = (
    <button
      type="button"
      disabled={busy || cloudState.status === 'loading'}
      onClick={handleGoogleLogin}
      className={`flex w-full items-center justify-center gap-3 rounded-lg py-2.5 px-4 text-sm font-semibold text-white transition-colors disabled:opacity-60 ${
        isCloudOnlyHost
          ? 'bg-amber-600 hover:bg-amber-700'
          : 'bg-slate-900 hover:bg-slate-800 dark:border dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700'
      }`}
    >
      <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M12 5.04c1.64 0 3.12.56 4.28 1.67l3.21-3.21C17.55 1.69 15.02.72 12 .72 7.36.72 3.35 3.38 1.4 7.25l3.74 2.9C6.02 7.51 8.76 5.04 12 5.04z"
        />
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.45c-.28 1.49-1.12 2.75-2.39 3.6l3.7 2.87c2.16-1.99 3.73-4.93 3.73-8.71z"
        />
        <path
          fill="#FBBC05"
          d="M5.14 14.85A6.97 6.97 0 0 1 4.77 12c0-.99.18-1.95.37-2.85L1.4 6.25A11.96 11.96 0 0 0 0 12c0 1.94.46 3.77 1.4 5.75l3.74-2.9z"
        />
        <path
          fill="#34A853"
          d="M12 23.28c3.24 0 5.96-1.07 7.95-2.9l-3.7-2.87c-1.07.72-2.44 1.15-4.25 1.15-3.24 0-5.98-2.47-6.86-5.81l-3.74 2.9C3.35 19.62 7.36 23.28 12 23.28z"
        />
      </svg>
      <span>
        {busy || cloudState.status === 'loading' ? 'Connecting to Cloud POS...' : 'Continue with Google'}
      </span>
    </button>
  );

  const credentialsForm = (
    <form onSubmit={handleCredentialsSubmit} className="space-y-3.5">
      {isCloudOnlyHost && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
          This cloud link signs in with <strong>Continue with Google</strong> above for live multi-device sync. Username &amp; password sign-in is only used when connected to a local or dedicated POS server.
        </div>
      )}

      {view === 'setup' && (
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Owner Full Name
          </label>
          <input
            type="text"
            required
            disabled={isCloudOnlyHost}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g. Rajesh Sharma"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:disabled:bg-slate-800/50"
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
            disabled={isCloudOnlyHost}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={view === 'setup' ? 'e.g. owner' : 'Enter username'}
            className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:disabled:bg-slate-800/50"
          />
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Password
          </label>
          {view === 'login' && !isCloudOnlyHost && (
            <button
              type="button"
              onClick={() => {
                setLocalError('');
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
            disabled={isCloudOnlyHost}
            minLength={view === 'setup' ? 6 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={view === 'setup' ? 'Minimum 6 characters' : 'Enter password'}
            className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:disabled:bg-slate-800/50"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={busy || isCloudOnlyHost}
        className={`w-full rounded-lg py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
          isCloudOnlyHost
            ? 'border border-slate-300 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
            : 'bg-amber-600 text-white hover:bg-amber-700'
        }`}
      >
        {busy ? 'Verifying...' : view === 'setup' ? 'Create Owner Account & Launch POS' : 'Sign In'}
      </button>

      {needsSetup && !isCloudOnlyHost && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => {
              setLocalError('');
              setView((prev) => (prev === 'setup' ? 'login' : 'setup'));
            }}
            className="text-xs font-medium text-slate-600 hover:text-amber-700 dark:text-slate-400 dark:hover:text-amber-400"
          >
            {view === 'setup'
              ? 'Already have an account? Sign In'
              : 'First time on this terminal? Create Owner Account'}
          </button>
        </div>
      )}
    </form>
  );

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
              Cloud-synced counter billing, dining floor tables, kitchen KOT routing, GST invoicing, and recipe-linked inventory across all phones, tablets, and desktops.
            </p>
          </div>
          <div className="mt-8 space-y-2 border-t border-slate-800 pt-5 text-xs text-slate-400">
            <div>Supports Dine-in · Takeaway · Parcel · Delivery</div>
            <div>58mm / 80mm Thermal &amp; A4 Indian GST Billing</div>
            <div>Live Owner, Waiter, Cashier &amp; Kitchen Access</div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="flex flex-col justify-center bg-white p-8 dark:bg-slate-900">
          {isBlockedStaff ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                <Users className="h-4 w-4" />
                <span>
                  {cloudState.status === 'inactive'
                    ? 'Account Deactivated'
                    : cloudState.status === 'unverified'
                    ? 'Email Verification Required'
                    : 'Staff Invite Required'}
                </span>
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                {cloudState.status === 'inactive'
                  ? 'Account is currently inactive'
                  : 'Waiting for Owner Authorization'}
              </h2>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                <p>
                  Signed in as{' '}
                  <span className="font-mono font-semibold">
                    {cloudState.uninvitedEmail || cloudState.firebaseUser?.email}
                  </span>
                </p>
                {cloudState.status === 'uninvited' && (
                  <p className="mt-2">
                    Ask the restaurant Owner (<span className="font-mono">{OWNER_EMAIL}</span>) to open{' '}
                    <strong>Customers &amp; Staff → Staff &amp; Permissions</strong> and add this Google email with a Waiter, Cashier, Kitchen, or Manager role.
                  </p>
                )}
                {cloudState.status === 'inactive' && (
                  <p className="mt-2">
                    Your staff access has been disabled. Contact the Owner or Admin to re-enable your account.
                  </p>
                )}
                {cloudState.status === 'unverified' && (
                  <p className="mt-2">
                    Please sign in with a verified Google account email address.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSwitchAccount}
                  className="w-full rounded-lg bg-amber-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
                >
                  {busy ? 'Switching...' : 'Switch Google Account'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onSignOut()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
            </div>
          ) : view === 'recover' ? (
            <div>
              <button
                type="button"
                onClick={() => {
                  setLocalError('');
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

              {displayError && (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {displayError}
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
                      disabled={busy || !recoveryPasscode.trim()}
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
                    disabled={busy}
                    className="w-full rounded-lg bg-amber-600 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                  >
                    {busy ? 'Updating...' : 'Reset Password'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-5">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <ShieldCheck className="h-4 w-4" />
                  <span>{view === 'setup' ? 'First-Run Owner Setup' : 'POS Terminal Sign In'}</span>
                </div>
                <h2 className="font-display mt-1 text-xl font-bold text-slate-900 dark:text-white">
                  {view === 'setup' ? 'Create Owner Account' : 'Sign in to Aani POS'}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {isCloudOnlyHost
                    ? 'Continue with your Owner or invited Staff Google account for live Cloud Sync across devices.'
                    : view === 'setup'
                    ? 'Set up the primary Owner login to unlock the terminal and configure staff accounts.'
                    : 'Sign in with your assigned username and password or continue with Google.'}
                </p>
              </div>

              {displayError && (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {displayError}
                </div>
              )}

              {isCloudOnlyHost ? (
                <>
                  {googleButton}
                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">or</span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>
                  {credentialsForm}
                </>
              ) : (
                <>
                  {credentialsForm}
                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">or</span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  </div>
                  {googleButton}
                </>
              )}

              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowDeviceHelp((prev) => !prev)}
                  className="text-xs font-medium text-slate-600 hover:text-amber-700 dark:text-slate-400 dark:hover:text-amber-400"
                >
                  {showDeviceHelp ? 'Hide multi-device guide' : 'Setting up Waiter phones or Counter tablets?'}
                </button>
                {showDeviceHelp && (
                  <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                    <p>
                      <strong className="text-slate-800 dark:text-white">1. Open the Shared or Deployed App URL:</strong>{' '}
                      Waiters and Cashiers can open the shared URL directly on Android, iPhone, iPad, or desktop browsers and sign in with their invited Google account.
                    </p>
                    <p>
                      <strong className="text-slate-800 dark:text-white">2. Shared Counter PIN Switch:</strong>{' '}
                      On a shared counter computer, multiple cashiers can switch shifts anytime from the bottom-left <em>Switch Operator</em> button.
                    </p>
                    <p>
                      <strong className="text-slate-800 dark:text-white">3. Live Synchronization:</strong>{' '}
                      Every KOT sent by a waiter on mobile appears instantly on the Kitchen KDS and Counter Billing screen.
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
