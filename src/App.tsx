import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Pill,
  Boxes,
  Truck,
  ReceiptText,
  Users,
  Building2,
  Receipt,
  Landmark,
  CalendarCheck,
  BarChart3,
  UserCog,
  DatabaseBackup,
  Settings as SettingsIcon,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Search,
  HelpCircle,
  Wand2,
  ArrowLeft,
  type LucideIcon,
} from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken } from './lib/api';
import type { AppSettings, NavSectionId, PermissionKey, User } from './types';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { PosView } from './components/PosView';
import { DailyClosingView } from './components/DailyClosingView';
import { InventoryModules } from './components/InventoryModules';
import { TransactionsModules } from './components/TransactionsModules';
import { AccountsModules } from './components/AccountsModules';
import { AnalyticsAdminModules } from './components/AnalyticsAdminModules';
import { CommandLauncher, type CommandItem } from './components/CommandLauncher';
import { HelpModal } from './components/HelpModal';
import { SetupWizardModal } from './components/SetupWizardModal';

interface NavItem {
  id: NavSectionId;
  label: string;
  group: string;
  icon: LucideIcon;
  perm?: PermissionKey;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'WORKSPACE', icon: LayoutDashboard },
  { id: 'pos', label: 'New Sale', group: 'WORKSPACE', icon: ShoppingCart, perm: 'pos' },

  { id: 'medicines', label: 'Medicines', group: 'INVENTORY', icon: Pill, perm: 'medicines' },
  { id: 'stock', label: 'Stock Management', group: 'INVENTORY', icon: Boxes, perm: 'medicines' },

  { id: 'purchases', label: 'Purchases', group: 'TRANSACTIONS', icon: Truck, perm: 'purchases' },
  { id: 'sales-history', label: 'Sales History', group: 'TRANSACTIONS', icon: ReceiptText, perm: 'sales' },

  { id: 'customers', label: 'Customers', group: 'ACCOUNTS', icon: Users, perm: 'customers' },
  { id: 'suppliers', label: 'Suppliers', group: 'ACCOUNTS', icon: Building2, perm: 'suppliers' },
  { id: 'expenses', label: 'Expenses', group: 'ACCOUNTS', icon: Receipt, perm: 'expenses' },
  { id: 'cashbook', label: 'Cashbook', group: 'ACCOUNTS', icon: Landmark, perm: 'reports' },
  { id: 'daily-closing', label: 'Daily Opening / Closing', group: 'ACCOUNTS', icon: CalendarCheck, perm: 'reports' },

  { id: 'reports', label: 'Reports', group: 'ANALYTICS', icon: BarChart3, perm: 'reports' },

  { id: 'backup', label: 'Backup & Restore', group: 'ADMINISTRATION', icon: DatabaseBackup, perm: 'backup' },
  { id: 'settings', label: 'Settings', group: 'ADMINISTRATION', icon: SettingsIcon, perm: 'settings' },
  { id: 'users', label: 'User Management', group: 'ADMINISTRATION', icon: UserCog, perm: 'users' },
];

const NAV_GROUPS = ['WORKSPACE', 'INVENTORY', 'TRANSACTIONS', 'ACCOUNTS', 'ANALYTICS', 'ADMINISTRATION'];

export interface NavRouteState {
  nav: NavSectionId;
  subTab?: string;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);

  const [activeNav, setActiveNav] = useState<NavSectionId>('dashboard');
  const [activeSubTab, setActiveSubTab] = useState<string | undefined>(undefined);
  const [navHistory, setNavHistory] = useState<NavRouteState[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [commandOpen, setCommandOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  const navContainerRef = useRef<HTMLElement>(null);
  const restoreFocusElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBootstrapping(false);
      return;
    }
    apiFetch<{ user: User; settings: AppSettings }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setSettings(res.settings);
        if (!res.settings.setupCompleted && (res.user.roleName === 'Administrator' || res.user.permissions.includes('settings'))) {
          setWizardOpen(true);
        }
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBootstrapping(false));
  }, []);

  const hasPermission = useCallback(
    (perm?: PermissionKey): boolean => {
      if (!perm || !user) return true;
      return user.roleName === 'Administrator' || user.permissions.includes(perm);
    },
    [user]
  );

  const navigateTo = useCallback(
    (nav: NavSectionId, subTab?: string) => {
      setNavHistory((prev) => [...prev.slice(-19), { nav: activeNav, subTab: activeSubTab }]);
      setActiveNav(nav);
      setActiveSubTab(subTab);
    },
    [activeNav, activeSubTab]
  );

  const navigateBack = useCallback(() => {
    setNavHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setActiveNav(last.nav);
      setActiveSubTab(last.subTab);
      return prev.slice(0, -1);
    });
  }, []);

  const openModalRememberFocus = useCallback((setter: (val: boolean) => void) => {
    restoreFocusElRef.current = document.activeElement as HTMLElement | null;
    setter(true);
  }, []);

  const closeModalRestoreFocus = useCallback((setter: (val: boolean) => void) => {
    setter(false);
    setTimeout(() => {
      restoreFocusElRef.current?.focus();
    }, 20);
  }, []);

  // Global Keyboard Architecture: Ctrl+K, F1, F2, F10, Ctrl+B, Alt+Left
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openModalRememberFocus(setCommandOpen);
        return;
      }
      if (e.key === 'F1') {
        e.preventDefault();
        openModalRememberFocus(setHelpOpen);
        return;
      }
      if (e.key === 'F2' && hasPermission('pos')) {
        if (activeNav !== 'pos') {
          e.preventDefault();
          navigateTo('pos');
        }
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
        return;
      }
      if (e.key === 'F10') {
        e.preventDefault();
        setSidebarCollapsed(false);
        setTimeout(() => {
          const activeBtn =
            (navContainerRef.current?.querySelector('[data-active="true"]') as HTMLButtonElement | null) ||
            (navContainerRef.current?.querySelector('button') as HTMLButtonElement | null);
          activeBtn?.focus();
        }, 30);
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        navigateBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user, activeNav, hasPermission, navigateTo, navigateBack, openModalRememberFocus]);

  const handleSidebarKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = Array.from(navContainerRef.current?.querySelectorAll('button') || []) as HTMLButtonElement[];
    if (buttons.length === 0) return;
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (idx === -1) return;
    e.preventDefault();
    const nextIdx = e.key === 'ArrowDown' ? (idx + 1) % buttons.length : (idx - 1 + buttons.length) % buttons.length;
    buttons[nextIdx]?.focus();
  };

  const handleCommandExecute = (cmd: CommandItem) => {
    closeModalRestoreFocus(setCommandOpen);
    if (cmd.section === 'HELP') {
      openModalRememberFocus(setHelpOpen);
      return;
    }
    if (cmd.section === 'WIZARD') {
      openModalRememberFocus(setWizardOpen);
      return;
    }
    navigateTo(cmd.section, cmd.subTab);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-[#F3F5F9] flex items-center justify-center text-xs text-[#64748B]">
        Initializing Al-Dawa Medicos POS &amp; ERP...
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <LoginView
        onLoginSuccess={(u, s) => {
          setUser(u);
          setSettings(s);
          setActiveNav('dashboard');
          setActiveSubTab(undefined);
          setNavHistory([]);
          if (!s.setupCompleted && (u.roleName === 'Administrator' || u.permissions.includes('settings'))) {
            setWizardOpen(true);
          }
        }}
      />
    );
  }

  const currentNavMeta = NAV_ITEMS.find((n) => n.id === activeNav) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-[#F3F5F9] text-[#172B4D]">
      {/* Deep Navy Collapsible Navigation Sidebar (~224px) */}
      {!sidebarCollapsed && (
        <aside className="w-[224px] shrink-0 bg-[#172B4D] text-white flex flex-col border-r border-[#1E365F] no-print">
          <div className="h-16 px-4 flex items-center gap-2.5 border-b border-white/10 shrink-0">
            <div className="w-9 h-9 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-white/20">
              <img
                src={settings.pharmacyLogoUrl}
                alt={settings.pharmacyName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.06]"
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold tracking-wide text-white truncate">{settings.pharmacyName}</div>
              <div className="text-[10px] text-slate-300 truncate">Karachi · Pharmacy ERP</div>
            </div>
          </div>

          <nav
            ref={navContainerRef}
            onKeyDown={handleSidebarKeyDown}
            aria-label="Primary Navigation"
            className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4"
          >
            {NAV_GROUPS.map((group) => {
              const items = NAV_ITEMS.filter((i) => i.group === group && hasPermission(i.perm));
              if (items.length === 0) return null;
              return (
                <div key={group}>
                  <div className="px-2.5 mb-1 text-[10px] font-semibold tracking-wider text-slate-400">{group}</div>
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = activeNav === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-active={active ? 'true' : 'false'}
                          onClick={() => navigateTo(item.id)}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-colors cursor-pointer text-left ${
                            active
                              ? 'bg-[#3978D5] text-white'
                              : 'text-slate-200 hover:bg-white/8 hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="px-3 py-2.5 border-t border-white/10 text-[11px] text-slate-300 flex items-center justify-between">
            <span>Sidebar Focus</span>
            <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white">F10</kbd>
          </div>
        </aside>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Navigation Bar (64px) */}
        <header className="h-16 bg-white border-b border-[#E2E8F0] px-5 flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              title="Toggle Sidebar (Ctrl+B)"
              className="p-1.5 rounded border border-[#E2E8F0] text-[#172B4D] hover:bg-[#F3F5F9] cursor-pointer shrink-0"
              aria-label="Toggle Navigation Sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>

            {navHistory.length > 0 && (
              <button
                type="button"
                onClick={navigateBack}
                title="Back to previous screen (Alt+Left)"
                className="p-1.5 rounded border border-[#E2E8F0] text-[#172B4D] hover:bg-[#F3F5F9] cursor-pointer shrink-0"
                aria-label="Back to previous screen"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            <div className="min-w-0">
              <div className="text-xs text-[#64748B] truncate">
                {settings.pharmacyName} / {currentNavMeta.group}
              </div>
              <h1 className="text-sm font-bold text-[#172B4D] truncate">{currentNavMeta.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openModalRememberFocus(setCommandOpen)}
              title="Quick Command Launcher (Ctrl+K)"
              className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F3F5F9] text-[#172B4D] rounded cursor-pointer whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 text-[#3978D5]" />
              <span className="hidden md:inline">Quick Jump</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#64748B]">
                Ctrl+K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => openModalRememberFocus(setHelpOpen)}
              title="Keyboard Shortcuts & Help (F1)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] bg-white hover:bg-[#F3F5F9] text-[#172B4D] rounded cursor-pointer whitespace-nowrap shrink-0"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#64748B]" />
              <span className="hidden lg:inline">Shortcuts</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-[#F3F5F9] border border-[#E2E8F0] text-[#64748B]">
                F1
              </kbd>
            </button>

            {hasPermission('settings') && (
              <button
                type="button"
                onClick={() => openModalRememberFocus(setWizardOpen)}
                title="Setup Wizard"
                className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] bg-white hover:bg-[#F3F5F9] text-[#172B4D] rounded cursor-pointer whitespace-nowrap shrink-0"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#3978D5]" />
                Wizard
              </button>
            )}

            {activeNav !== 'pos' && hasPermission('pos') && (
              <button
                type="button"
                onClick={() => navigateTo('pos')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                New Sale (F2)
              </button>
            )}

            <div className="text-right hidden sm:block pl-1">
              <div className="text-xs font-semibold text-[#172B4D]">{user.fullName}</div>
              <div className="text-[11px] text-[#64748B]">{user.roleName}</div>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded text-[#64748B] hover:text-[#DC2626] hover:bg-red-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 lg:p-5 overflow-y-auto">
          {activeNav === 'dashboard' && (
            <DashboardView
              key={`dash-${refreshKey}`}
              onNavigate={(tab, subTab) => navigateTo(tab, subTab)}
              onInspectSale={(id) => {
                setSelectedSaleId(id);
                navigateTo('sales-history', 'DETAILS');
              }}
            />
          )}

          {activeNav === 'pos' && (
            <DailyClosingView mode="pos">
              <PosView settings={settings} onSaleCompleted={() => setRefreshKey((k) => k + 1)} />
            </DailyClosingView>
          )}

          {activeNav === 'daily-closing' && <DailyClosingView mode="management" isAdmin={user.roleName === 'Administrator'} />}

          {(activeNav === 'medicines' || activeNav === 'stock') && (
            <InventoryModules
              mode={activeNav}
              initialSubTab={activeSubTab}
              settings={settings}
            />
          )}

          {(activeNav === 'purchases' || activeNav === 'sales-history') && (
            <TransactionsModules
              mode={activeNav}
              initialSubTab={activeSubTab}
              settings={settings}
              selectedSaleId={selectedSaleId}
              onSelectSale={(id) => setSelectedSaleId(id)}
              onNavigateMode={(m, sub) => navigateTo(m, sub)}
            />
          )}

          {(activeNav === 'customers' ||
            activeNav === 'suppliers' ||
            activeNav === 'expenses' ||
            activeNav === 'cashbook') && (
            <AccountsModules
              mode={activeNav}
              initialSubTab={activeSubTab}
              isAdmin={user.roleName === 'Administrator'}
            />
          )}

          {(activeNav === 'reports' ||
            activeNav === 'backup' ||
            activeNav === 'settings' ||
            activeNav === 'users') && (
            <AnalyticsAdminModules
              mode={activeNav}
              initialSubTab={activeSubTab}
              settings={settings}
              onSettingsUpdated={(s) => setSettings(s)}
            />
          )}
        </main>
      </div>

      <CommandLauncher
        open={commandOpen}
        userPermissions={user.permissions}
        isAdmin={user.roleName === 'Administrator'}
        onClose={() => closeModalRestoreFocus(setCommandOpen)}
        onExecute={handleCommandExecute}
      />

      <HelpModal
        open={helpOpen}
        onClose={() => closeModalRestoreFocus(setHelpOpen)}
      />

      <SetupWizardModal
        open={wizardOpen}
        settings={settings}
        onComplete={(updated) => {
          setSettings(updated);
          closeModalRestoreFocus(setWizardOpen);
        }}
        onClose={() => closeModalRestoreFocus(setWizardOpen)}
      />
    </div>
  );
}
