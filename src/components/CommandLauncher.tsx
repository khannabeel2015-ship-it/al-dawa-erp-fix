import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  DatabaseBackup,
  History,
  LayoutDashboard,
  Package,
  Pill,
  Receipt,
  Search,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  UserCog,
  Wand2,
} from 'lucide-react';
import type { NavSectionId, PermissionKey } from '../types';

export interface CommandItem {
  id: string;
  label: string;
  subtitle: string;
  shortcut?: string;
  section: NavSectionId | 'HELP' | 'WIZARD';
  subTab?: string;
  actionType?: string;
  perm?: PermissionKey;
  icon: React.ComponentType<{ className?: string }>;
}

const ALL_COMMANDS: CommandItem[] = [
  { id: 'pos', label: 'New Sale (POS)', subtitle: 'Open counter billing screen & scan medicines', shortcut: 'F2', section: 'pos', perm: 'pos', icon: ShoppingCart },
  { id: 'dashboard', label: 'Dashboard', subtitle: 'Today sales, gross profit, stock value, and recent bills', section: 'dashboard', icon: LayoutDashboard },
  { id: 'add-med', label: 'Add New Medicine', subtitle: 'Open Medicines and create a new medicine record', shortcut: 'Ctrl+N', section: 'medicines', subTab: 'NEW', actionType: 'NEW_MEDICINE', perm: 'medicines', icon: Pill },
  { id: 'medicines', label: 'Medicines Catalog', subtitle: 'Search medicines, prices, barcodes, and units', section: 'medicines', perm: 'medicines', icon: Pill },
  { id: 'stock', label: 'Stock Management', subtitle: 'Check stock available across batches', section: 'stock', subTab: 'STOCK', perm: 'medicines', icon: Package },
  { id: 'batches', label: 'Batch List (FEFO)', subtitle: 'Inspect batch quantities, expiry dates, and cost', section: 'stock', subTab: 'BATCHES', perm: 'medicines', icon: Package },
  { id: 'expiry', label: 'Expiring & Expired Medicines', subtitle: 'Filter expired, 30, 60, and 90-day expiring batches', section: 'stock', subTab: 'EXPIRY', perm: 'medicines', icon: Package },
  { id: 'stock-adj', label: 'Stock Adjustment', subtitle: 'Correct damaged, lost, or physical count differences', section: 'stock', subTab: 'ADJUSTMENT', perm: 'stock_adjustment', icon: Package },
  { id: 'purchases', label: 'Purchases & Stock Receiving', subtitle: 'View supplier bills or record a new purchase', section: 'purchases', subTab: 'LIST', perm: 'purchases', icon: Truck },
  { id: 'new-purchase', label: 'New Purchase Invoice', subtitle: 'Receive new medicine boxes and batches from supplier', section: 'purchases', subTab: 'NEW', perm: 'purchases', icon: Truck },
  { id: 'purchase-returns', label: 'Purchase Returns', subtitle: 'Return expired or damaged stock to suppliers', section: 'purchases', subTab: 'RETURNS', perm: 'returns', icon: Truck },
  { id: 'sales-history', label: 'Sales History', subtitle: 'Browse invoices and reprint receipts', section: 'sales-history', subTab: 'HISTORY', perm: 'sales', icon: History },
  { id: 'sales-returns', label: 'Sales Returns (Refunds)', subtitle: 'Process patient item returns & restore stock', section: 'sales-history', subTab: 'RETURNS', perm: 'returns', icon: History },
  { id: 'customers', label: 'Customers & Due Balances', subtitle: 'Manage customer accounts and Customer Due', section: 'customers', subTab: 'LIST', perm: 'customers', icon: Users },
  { id: 'customer-payment', label: 'Receive Customer Payment', subtitle: 'Record cash or bank collection against Customer Due', section: 'customers', subTab: 'PAYMENT', perm: 'customers', icon: Users },
  { id: 'customer-ledger', label: 'Customer Ledger', subtitle: 'Inspect customer debit/credit statement', section: 'customers', subTab: 'LEDGER', perm: 'customers', icon: Users },
  { id: 'suppliers', label: 'Suppliers & Supplier Due', subtitle: 'Manage distributors and Supplier Due', section: 'suppliers', subTab: 'LIST', perm: 'suppliers', icon: Truck },
  { id: 'supplier-payment', label: 'Pay Supplier', subtitle: 'Record payment to distributor against Supplier Due', section: 'suppliers', subTab: 'PAYMENT', perm: 'suppliers', icon: Truck },
  { id: 'supplier-ledger', label: 'Supplier Ledger', subtitle: 'Inspect supplier purchase and payment ledger', section: 'suppliers', subTab: 'LEDGER', perm: 'suppliers', icon: Truck },
  { id: 'expenses', label: 'Expenses', subtitle: 'Record utility, rent, salary, and shop expenses', section: 'expenses', perm: 'expenses', icon: Receipt },
  { id: 'cashbook', label: 'Cashbook', subtitle: 'Daily cash in/out drawer ledger and running balance', section: 'cashbook', perm: 'reports', icon: BookOpen },
  { id: 'reports', label: 'Reports & Analytics', subtitle: 'Daily/Monthly sales, profit, fast & slow moving items', section: 'reports', subTab: 'SUMMARY', perm: 'reports', icon: BarChart3 },
  { id: 'analytics', label: 'Fast & Slow Moving Items', subtitle: 'View product sales velocity and payment breakdown', section: 'reports', subTab: 'VELOCITY', perm: 'reports', icon: BarChart3 },
  { id: 'backup', label: 'Backup & Restore', subtitle: 'Create verified SQLite backup or restore database', section: 'backup', perm: 'backup', icon: DatabaseBackup },
  { id: 'settings', label: 'Settings', subtitle: 'Pharmacy info, thermal receipt size, tax & rules', section: 'settings', perm: 'settings', icon: Settings },
  { id: 'users', label: 'User Management & Audit Logs', subtitle: 'Manage cashiers, roles, and activity audit log', section: 'users', subTab: 'USERS', perm: 'users', icon: UserCog },
  { id: 'audit-logs', label: 'Audit Logs', subtitle: 'Review security and stock edit history', section: 'users', subTab: 'AUDIT', perm: 'users', icon: UserCog },
  { id: 'wizard', label: 'Run Setup Wizard', subtitle: 'Step-by-step pharmacy, printer & backup setup', section: 'WIZARD', perm: 'settings', icon: Wand2 },
  { id: 'help', label: 'Keyboard Shortcuts & Help', subtitle: 'Open full Zero-Mouse guide', shortcut: 'F1', section: 'HELP', icon: Search },
];

interface CommandLauncherProps {
  open: boolean;
  userPermissions: PermissionKey[];
  isAdmin: boolean;
  onClose: () => void;
  onExecute: (cmd: CommandItem) => void;
}

export const CommandLauncher: React.FC<CommandLauncherProps> = ({
  open,
  userPermissions,
  isAdmin,
  onClose,
  onExecute,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const permitted = useMemo(() => {
    return ALL_COMMANDS.filter((c) => !c.perm || isAdmin || userPermissions.includes(c.perm));
  }, [isAdmin, userPermissions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return permitted;
    return permitted.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        (c.shortcut || '').toLowerCase().includes(q)
    );
  }, [permitted, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-idx="${selectedIndex}"]`) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[selectedIndex];
      if (target) {
        onExecute(target);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-start justify-center pt-16 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Command Launcher"
    >
      <div
        className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <Search className="w-4 h-4 text-[#3978D5] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any screen or action... (e.g., New Sale, Expiry, Receive Payment, Backup)"
            className="flex-1 bg-transparent text-sm text-[#172B4D] placeholder:text-[#94A3B8] focus:outline-none"
          />
          <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#64748B]">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-96 overflow-y-auto divide-y divide-[#F1F5F9]">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[#64748B]">
              No matching command found for "{query}".
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const Icon = cmd.icon;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={cmd.id}
                  data-idx={idx}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => onExecute(cmd)}
                  className={`w-full px-4 py-2.5 flex items-center justify-between text-left transition-colors ${
                    isSelected ? 'bg-[#3978D5]/10 text-[#172B4D]' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-[#3978D5] text-white' : 'bg-[#F3F5F9] text-[#172B4D]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#172B4D] truncate">{cmd.label}</div>
                      <div className="text-xs text-[#64748B] truncate">{cmd.subtitle}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    {cmd.shortcut && (
                      <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F3F5F9] border border-[#E2E8F0] text-[#172B4D]">
                        {cmd.shortcut}
                      </kbd>
                    )}
                    {isSelected && <ArrowRight className="w-4 h-4 text-[#3978D5]" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-[11px] text-[#64748B]">
          <span>Use Up / Down arrows to choose, Enter to open</span>
          <span>Shortcut: Ctrl + K</span>
        </div>
      </div>
    </div>
  );
};
