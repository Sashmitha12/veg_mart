import React, { useState } from 'react';
import { Lock, ShieldCheck, KeyRound, ArrowLeft } from 'lucide-react';
import { apiRequest } from '../api.js';

export default function AdminLogin({ onSuccess, onNavigateStore }) {
  const [mode, setMode] = useState('login'); // 'login' | '2fa' | 'recover'
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password })
      });
      if (res.requiresTwoFactor) {
        setMode('2fa');
        setMessage(res.message);
      } else if (res.authenticated) {
        onSuccess(res.owner);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify2FA(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode })
      });
      if (res.authenticated) {
        onSuccess(res.owner);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRecover(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await apiRequest('/api/auth/recover-password', {
        method: 'POST',
        body: JSON.stringify({ identifier, recoveryCode, newPassword })
      });
      setMessage(res.message);
      setMode('login');
      setPassword('');
      setRecoveryCode('');
      setNewPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl border border-slate-200 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-emerald-600 p-2.5 text-white">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">Owner Admin Sign-In</h1>
              <p className="text-xs text-slate-500">Private single-owner portal • Server-enforced auth</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateStore}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Store
          </button>
        </div>

        {error && <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">{error}</div>}
        {message && <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-700">{message}</div>}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Owner Username or Email</label>
              <input
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-600 focus:outline-none"
                placeholder="Enter owner username or email"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Password</label>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-600 focus:outline-none"
                placeholder="Enter owner password"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Signing in...' : 'Sign In to Owner Dashboard'}
            </button>
            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setMode('recover');
                  setError('');
                }}
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Forgot password? Recover with backup recovery code
              </button>
            </div>
          </form>
        )}

        {mode === '2fa' && (
          <form onSubmit={handleVerify2FA} className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-700 text-sm font-bold">
              <ShieldCheck className="h-5 w-5" /> Two-Factor Authentication
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">6-Digit Authenticator Code (or Recovery Code)</label>
              <input
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-center font-mono text-lg tracking-widest"
                placeholder="000000"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700"
            >
              Verify & Continue
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              Back to Login
            </button>
          </form>
        )}

        {mode === 'recover' && (
          <form onSubmit={handleRecover} className="space-y-4">
            <div className="flex items-center gap-2 text-slate-800 text-sm font-bold">
              <KeyRound className="h-5 w-5 text-emerald-600" /> Owner Password Recovery
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Owner Username or Email</label>
              <input
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">One-Time Recovery Code</label>
              <input
                required
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                placeholder="XXXXXX-XXXXXX"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">New Password (8+ characters)</label>
              <input
                required
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-extrabold text-white hover:bg-slate-800"
            >
              Reset Owner Password
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              Back to Login
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
