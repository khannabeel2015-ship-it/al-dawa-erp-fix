import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Printer, ShieldCheck, Store, X } from 'lucide-react';
import type { AppSettings } from '../types';
import { apiFetch } from '../lib/api';

interface SetupWizardModalProps {
  open: boolean;
  settings: AppSettings;
  onComplete: (updated: AppSettings) => void;
  onClose: () => void;
}

export const SetupWizardModal: React.FC<SetupWizardModalProps> = ({
  open,
  settings,
  onComplete,
  onClose,
}) => {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setStep(0);
      setForm(settings);
      setError('');
      setTimeout(() => firstInputRef.current?.focus(), 30);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleSkip();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!open) return null;

  const handleSaveAndFinish = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await apiFetch<AppSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...form, setupCompleted: true }),
      });
      onComplete(updated);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    try {
      const updated = await apiFetch<AppSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ setupCompleted: true }),
      });
      onComplete(updated);
    } catch {
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const steps = [
    { title: 'Pharmacy Details', icon: Store },
    { title: 'Printer & Currency', icon: Printer },
    { title: 'Backup & Quick Guide', icon: ShieldCheck },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#172B4D]/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="First-Time Pharmacy Setup Wizard"
    >
      <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-lg shadow-2xl overflow-hidden">
        <div className="px-6 py-4 bg-[#172B4D] text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full overflow-hidden border border-white/25 bg-[#0F1E38] shrink-0">
              <img
                src={form.pharmacyLogoUrl || '/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg'}
                alt="Pharmacy Logo"
                className="w-full h-full object-cover scale-[1.06]"
              />
            </div>
            <div>
              <h2 className="text-base font-bold font-display">Welcome to AL-DAWA MEDICOS Setup</h2>
              <p className="text-xs text-[#CBD5E1]">Step {step + 1} of {steps.length} — Configure your pharmacy in under a minute</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" /> Skip
          </button>
        </div>

        <div className="px-6 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-3 gap-2">
          {steps.map((s, idx) => {
            const Icon = s.icon;
            const active = idx === step;
            const done = idx < step;
            return (
              <button
                key={s.title}
                type="button"
                onClick={() => setStep(idx)}
                className={`flex items-center gap-2 px-3 py-2 rounded text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-white border-[#3978D5] text-[#172B4D]'
                    : done
                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                      : 'bg-transparent border-transparent text-[#64748B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{s.title}</span>
              </button>
            );
          })}
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
          )}

          {step === 0 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] mb-1">Pharmacy Name</label>
                <input
                  ref={firstInputRef}
                  type="text"
                  value={form.pharmacyName}
                  onChange={(e) => setForm({ ...form, pharmacyName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] mb-1">Store Address (Printed on Receipts)</label>
                <input
                  type="text"
                  value={form.pharmacyAddress}
                  onChange={(e) => setForm({ ...form, pharmacyAddress: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Contact Phone</label>
                  <input
                    type="text"
                    value={form.pharmacyPhone}
                    onChange={(e) => setForm({ ...form, pharmacyPhone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Logo Asset Path</label>
                  <input
                    type="text"
                    value={form.pharmacyLogoUrl}
                    onChange={(e) => setForm({ ...form, pharmacyLogoUrl: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Thermal Receipt Width</label>
                  <select
                    value={form.receiptSize}
                    onChange={(e) => setForm({ ...form, receiptSize: e.target.value as '58mm' | '80mm' })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  >
                    <option value="80mm">80mm Standard Thermal</option>
                    <option value="58mm">58mm Compact Thermal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Receipt Printer Name</label>
                  <input
                    type="text"
                    value={form.printerName}
                    onChange={(e) => setForm({ ...form, printerName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Currency Code</label>
                  <input
                    type="text"
                    value={form.currencyCode}
                    onChange={(e) => setForm({ ...form, currencyCode: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Max Discount %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.maxDiscountPercent}
                    onChange={(e) => setForm({ ...form, maxDiscountPercent: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172B4D] mb-1">Expiry Alert (Days)</label>
                  <input
                    type="number"
                    min={7}
                    max={365}
                    value={form.expiryAlertDays}
                    onChange={(e) => setForm({ ...form, expiryAlertDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#172B4D] mb-1">SQLite Backup Folder</label>
                <input
                  type="text"
                  value={form.backupDirectory}
                  onChange={(e) => setForm({ ...form, backupDirectory: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded bg-white"
                />
              </div>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 text-xs font-medium text-[#172B4D]">
                  <input
                    type="checkbox"
                    checked={form.autoBackupAfterSale}
                    onChange={(e) => setForm({ ...form, autoBackupAfterSale: e.target.checked })}
                  />
                  Auto backup after sale
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[#172B4D]">
                  <input
                    type="checkbox"
                    checked={form.profitProtectionEnabled}
                    onChange={(e) => setForm({ ...form, profitProtectionEnabled: e.target.checked })}
                  />
                  Warn before selling below purchase cost
                </label>
              </div>
              <div className="p-3.5 rounded bg-[#F3F5F9] border border-[#E2E8F0] space-y-1.5 text-xs text-[#172B4D]">
                <div className="font-bold flex items-center gap-1.5 text-[#3978D5]">
                  <CheckCircle2 className="w-4 h-4" /> Quick-Start Keyboard Checklist
                </div>
                <p>1. Press <strong>F2</strong> anytime to open <strong>New Sale</strong> and start billing.</p>
                <p>2. Press <strong>Ctrl + K</strong> to jump to any screen or receive payments without the mouse.</p>
                <p>3. Press <strong>F1</strong> anytime for the complete shortcut reference.</p>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="px-3.5 py-2 rounded border border-[#E2E8F0] bg-white text-xs font-semibold text-[#172B4D] disabled:opacity-40 flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" /> Back
          </button>

          <div className="flex items-center gap-2">
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="px-4 py-2 rounded bg-[#3978D5] hover:bg-[#2D63B5] text-white text-xs font-semibold flex items-center gap-1"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAndFinish}
                className="px-4 py-2 rounded bg-[#172B4D] hover:bg-[#1E365F] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> {saving ? 'Saving...' : 'Finish & Open Workspace'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
