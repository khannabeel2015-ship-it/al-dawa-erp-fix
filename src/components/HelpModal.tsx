import React, { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

const GLOBAL_SHORTCUTS = [
  { key: 'Ctrl + K', desc: 'Open Quick Command Launcher (jump anywhere)' },
  { key: 'F1', desc: 'Open this Keyboard Shortcuts & Quick Help' },
  { key: 'F2', desc: 'Open New Sale (POS) / Reset New Sale cart' },
  { key: 'F10', desc: 'Focus Main Navigation Sidebar (use Up/Down + Enter)' },
  { key: 'Ctrl + B', desc: 'Collapse or expand Navigation Sidebar' },
  { key: 'Alt + Left', desc: 'Return to previous screen' },
  { key: 'Ctrl + F', desc: 'Focus Search box on current screen' },
  { key: 'Ctrl + N', desc: 'Add New record (Medicine, Purchase, Customer, Supplier, Expense)' },
  { key: 'Ctrl + S', desc: 'Save open form or Settings' },
  { key: 'Esc', desc: 'Close active dialog or cancel search' },
];

const POS_SHORTCUTS = [
  { key: 'F2', desc: 'Start New Sale (clear cart & focus Medicine Search)' },
  { key: 'F3', desc: 'Focus Medicine Search / Barcode input' },
  { key: 'F4', desc: 'Focus Customer Selection' },
  { key: 'F5', desc: 'Complete Sale' },
  { key: 'F6', desc: 'Complete Sale & Print Receipt' },
  { key: 'F7', desc: 'Hold Current Sale for later' },
  { key: 'F8', desc: 'Focus Amount Paid / Payment section' },
  { key: 'F9', desc: 'Reprint Last Completed Bill' },
  { key: 'Alt + 1 / 2 / 3', desc: 'Switch unit of selected row (Tablet / Strip / Box)' },
  { key: 'Up / Down', desc: 'Move between Medicine Search results or Cart lines' },
  { key: 'Enter', desc: 'Add highlighted medicine to Cart (or complete checkout in Payment)' },
  { key: '+ / -', desc: 'Increase or decrease quantity of selected cart line' },
  { key: 'Delete', desc: 'Remove selected item from Cart' },
];

export const HelpModal: React.FC<HelpModalProps> = ({ open, onClose }) => {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => closeBtnRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts and Help"
    >
      <div
        className="w-full max-w-3xl bg-white border border-[#E2E8F0] rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#172B4D] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Keyboard className="w-5 h-5 text-[#93C5FD]" />
            <div>
              <h2 className="text-base font-bold font-display">Zero-Mouse Keyboard Reference</h2>
              <p className="text-xs text-[#CBD5E1]">Operate AL-DAWA MEDICOS quickly without touching the mouse</p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-white/10 text-white"
            aria-label="Close help"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 max-h-[75vh] overflow-y-auto">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#3978D5] mb-2.5">
              Global Navigation & Forms
            </h3>
            <div className="border border-[#E2E8F0] rounded-md divide-y divide-[#F1F5F9]">
              {GLOBAL_SHORTCUTS.map((s) => (
                <div key={s.key} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#172B4D]">{s.desc}</span>
                  <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#F3F5F9] border border-[#E2E8F0] text-[#172B4D] shrink-0">
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#3978D5] mb-2.5">
              Point of Sale (New Sale)
            </h3>
            <div className="border border-[#E2E8F0] rounded-md divide-y divide-[#F1F5F9]">
              {POS_SHORTCUTS.map((s) => (
                <div key={s.key} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#172B4D]">{s.desc}</span>
                  <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#F3F5F9] border border-[#E2E8F0] text-[#172B4D] shrink-0">
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
          <span>Tip: Press Tab / Shift+Tab to move between fields, Space/Enter to press buttons.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded bg-[#172B4D] text-white font-semibold hover:bg-[#1E365F]"
          >
            Close (Esc)
          </button>
        </div>
      </div>
    </div>
  );
};
