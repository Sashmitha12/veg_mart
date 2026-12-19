import React, { useEffect, useState } from 'react';
import { ClipboardList, Shield, ScrollText, KeyRound, ShieldCheck } from 'lucide-react';
import { apiRequest, formatInr } from '../../api.js';

export default function OrdersSecurityTab({ mode, notify }) {
  const [orders, setOrders] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [security, setSecurity] = useState(null);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });
  const [totpCode, setTotpCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const [newCodes, setNewCodes] = useState([]);
  const [auditFilter, setAuditFilter] = useState('');

  async function loadTab() {
    if (mode === 'orders') {
      const res = await apiRequest('/api/admin/orders');
      setOrders(res.orders || []);
    } else if (mode === 'audit') {
      const res = await apiRequest('/api/admin/audit-logs');
      setAuditLogs(res.logs || []);
    } else if (mode === 'security') {
      const res = await apiRequest('/api/auth/security-status');
      setSecurity(res);
    }
  }

  useEffect(() => {
    loadTab().catch((err) => notify('error', err.message));
  }, [mode]);

  async function handleStatusChange(orderId, status) {
    await apiRequest(`/api/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
    await loadTab();
    notify('success', `Order ${orderId} marked ${status}`);
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwForm)
      });
      setPwForm({ currentPassword: '', newPassword: '' });
      notify('success', 'Owner password updated securely');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleEnable2FA(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode })
      });
      setTotpCode('');
      await loadTab();
      notify('success', 'Two-Factor Authentication enabled');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleDisable2FA(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePw })
      });
      setDisablePw('');
      await loadTab();
      notify('success', 'Two-Factor Authentication disabled');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleRegenerateCodes() {
    const res = await apiRequest('/api/auth/recovery-codes/regenerate', { method: 'POST' });
    setNewCodes(res.recoveryCodes || []);
    await loadTab();
    notify('success', 'Generated new backup recovery codes — store them safely!');
  }

  if (mode === 'orders') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-emerald-600" /> Customer Orders (Owner View)
        </h2>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">No customer orders yet.</p>
        ) : (
          <div className="space-y-4">
            {orders.map((o) => (
              <div key={o.id} className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-sm text-slate-900">{o.id}</span>
                    <span className="ml-2 text-xs text-slate-500">{new Date(o.created_at).toLocaleString()}</span>
                  </div>
                  <select
                    value={o.status}
                    onChange={(e) => handleStatusChange(o.id, e.target.value)}
                    className="rounded-xl border border-slate-300 px-3 py-1 text-xs font-bold bg-white"
                  >
                    {['CONFIRMED', 'PACKING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
                <div className="text-xs text-slate-700">
                  <strong>{o.customer_name}</strong> • {o.customer_phone} • {o.delivery_address}
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 divide-y divide-slate-200 text-xs">
                  {o.items.map((it) => (
                    <div key={it.id} className="py-1 flex justify-between">
                      <span>{it.item_name} ({it.pack_size || 'Combo'}) × {it.quantity} @ {formatInr(it.unit_price)}</span>
                      <span className="font-bold">{formatInr(it.line_total)}</span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between text-xs font-bold text-slate-900">
                  <span>Subtotal: {formatInr(o.subtotal)} {o.discount_amount > 0 ? `• Discount: -${formatInr(o.discount_amount)}` : ''}</span>
                  <span className="text-sm text-emerald-700">Total: {formatInr(o.total_amount)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (mode === 'audit') {
    const filtered = auditLogs.filter((l) => {
      const q = auditFilter.trim().toLowerCase();
      if (!q) return true;
      return l.action.toLowerCase().includes(q) || l.entity_type.toLowerCase().includes(q) || l.performed_by.toLowerCase().includes(q);
    });

    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ScrollText className="h-5 w-5 text-emerald-600" /> Complete Admin Audit History ({filtered.length})
          </h2>
          <input
            value={auditFilter}
            onChange={(e) => setAuditFilter(e.target.value)}
            placeholder="Filter action, entity, owner..."
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs w-64"
          />
        </div>
        <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3">Date & Time</th>
                <th className="py-2 px-2">Action</th>
                <th className="py-2 px-2">Entity</th>
                <th className="py-2 px-2">Previous Value</th>
                <th className="py-2 px-2">Updated Value</th>
                <th className="py-2 pl-2">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((log) => (
                <tr key={log.id} className="align-top">
                  <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{new Date(log.created_at).toLocaleString()}</td>
                  <td className="py-2.5 px-2 font-mono font-bold text-slate-900">{log.action}</td>
                  <td className="py-2.5 px-2">{log.entity_type}{log.entity_id ? ` #${log.entity_id}` : ''}</td>
                  <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 max-w-xs break-words">{log.previous_value || '—'}</td>
                  <td className="py-2.5 px-2 font-mono text-[11px] text-emerald-800 max-w-xs break-words">{log.updated_value || '—'}</td>
                  <td className="py-2.5 pl-2 font-semibold">{log.performed_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Owner Security Tab
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
          <Shield className="h-5 w-5 text-emerald-600" /> Single-Owner Security & Privacy
        </h2>
        <div className="text-xs text-slate-600 space-y-1">
          <p>Authorized Owner: <strong>{security?.username}</strong> ({security?.email})</p>
          <p>Public Admin Registration: <strong className="text-emerald-700">Disabled (Single Owner Enforced at DB Level)</strong></p>
          <p>Remaining Backup Recovery Codes: <strong>{security?.remainingRecoveryCodes ?? '—'}</strong></p>
        </div>

        <form onSubmit={handleChangePassword} className="border-t border-slate-100 pt-4 space-y-3 max-w-md">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 text-emerald-600" /> Change Owner Password
          </h3>
          <input required type="password" placeholder="Current Password" value={pwForm.currentPassword} onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input required type="password" minLength={8} placeholder="New Password (8+ chars)" value={pwForm.newPassword} onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800">Update Password</button>
        </form>
      </div>

      {/* Two-Factor Authentication */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" /> Two-Factor Authentication (TOTP Authenticator App)
        </h3>
        {security?.totpEnabled ? (
          <form onSubmit={handleDisable2FA} className="space-y-3 max-w-md">
            <p className="text-xs font-bold text-emerald-700">2FA is currently ENABLED for your owner account.</p>
            <input required type="password" placeholder="Enter password to disable 2FA" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700">Disable 2FA</button>
          </form>
        ) : (
          <form onSubmit={handleEnable2FA} className="space-y-3 max-w-lg">
            <p className="text-xs text-slate-600">
              Add this setup key to Google Authenticator / Authy, then enter the 6-digit code to activate 2FA:
            </p>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-mono text-xs break-all">
              <div><strong>Secret Key:</strong> {security?.totpSecret}</div>
              <div className="mt-1 text-slate-500"><strong>OTPAuth URI:</strong> {security?.otpAuthUri}</div>
            </div>
            <div className="flex gap-2">
              <input required placeholder="6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm w-40" />
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700">Verify & Enable 2FA</button>
            </div>
          </form>
        )}

        <div className="border-t border-slate-100 pt-4 space-y-2">
          <button onClick={handleRegenerateCodes} className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold hover:bg-slate-50">
            Regenerate One-Time Recovery Codes
          </button>
          {newCodes.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs space-y-1">
              <div className="font-bold text-amber-900">Save these one-time recovery codes now (shown only once):</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono font-bold text-slate-900">
                {newCodes.map((c) => <div key={c}>{c}</div>)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
