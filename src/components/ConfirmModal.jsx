import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export default function ConfirmModal({ open, title, message, previousValue, updatedValue, confirmLabel = 'Confirm Change', danger = false, onConfirm, onCancel }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`rounded-xl p-2.5 ${danger ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-700'}`}>
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">{title}</h3>
              <p className="text-sm text-slate-600 mt-0.5">{message}</p>
            </div>
          </div>
          <button onClick={onCancel} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        {(previousValue || updatedValue) && (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 border border-slate-200 text-xs">
            {previousValue && (
              <div>
                <div className="font-semibold uppercase tracking-wider text-slate-500 mb-1">Previous Value</div>
                <pre className="whitespace-pre-wrap font-mono text-slate-700 bg-white p-2 rounded-lg border border-slate-200">{typeof previousValue === 'string' ? previousValue : JSON.stringify(previousValue, null, 2)}</pre>
              </div>
            )}
            {updatedValue && (
              <div>
                <div className="font-semibold uppercase tracking-wider text-emerald-700 mb-1">Updated Value</div>
                <pre className="whitespace-pre-wrap font-mono text-emerald-900 bg-emerald-50/70 p-2 rounded-lg border border-emerald-200">{typeof updatedValue === 'string' ? updatedValue : JSON.stringify(updatedValue, null, 2)}</pre>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-sm ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
