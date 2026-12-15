import { useState, type FormEvent } from 'react';
import { Lock, User as UserIcon } from 'lucide-react';
import { apiFetch, setStoredToken } from '../lib/api';
import type { AppSettings, User } from '../types';

interface LoginViewProps {
  onLoginSuccess: (user: User, settings: AppSettings) => void;
}

export function LoginView({ onLoginSuccess }: LoginViewProps) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User; settings: AppSettings }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setStoredToken(res.token);
      onLoginSuccess(res.user, res.settings);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F5F9] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl bg-white border border-[#E2E8F0] rounded-lg shadow-sm grid grid-cols-1 md:grid-cols-12 overflow-hidden">
        <div className="md:col-span-5 bg-[#172B4D] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="w-16 h-16 rounded-full overflow-hidden mb-6 flex items-center justify-center border border-white/20 shadow-sm">
              <img
                src="/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg"
                alt="Al-Dawa Medicos"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.06]"
              />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-white">AL-DAWA MEDICOS</h1>
            <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
              Aqsa Masjid, Main Mominabad Road, Karachi
            </p>
            <div className="mt-8 pt-6 border-t border-white/10 space-y-2.5 text-xs text-slate-300">
              <div>Three-unit Tablet / Strip / Box inventory engine</div>
              <div>FEFO batch &amp; expiry control with ledger audit</div>
              <div>Offline SQLite WAL persistence &amp; safe snapshots</div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-white/10 text-[11px] text-slate-400">
            Retail Pharmacy POS &amp; Enterprise Resource Planning
          </div>
        </div>

        <div className="md:col-span-7 p-8 md:p-10 flex flex-col justify-center">
          <div className="mb-6">
            <h2 className="text-lg font-bold text-[#172B4D]">Operator Sign In</h2>
            <p className="text-xs text-[#64748B] mt-1">
              Enter your assigned pharmacy credentials to start a counter or back-office session.
            </p>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#172B4D] mb-1.5">Username</label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white text-[#172B4D] focus:outline-none focus:border-[#3978D5] focus:ring-2 focus:ring-[#3978D5]/15"
                  placeholder="Enter username"
                  autoFocus
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#172B4D] mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-[#E2E8F0] rounded bg-white text-[#172B4D] focus:outline-none focus:border-[#3978D5] focus:ring-2 focus:ring-[#3978D5]/15"
                  placeholder="Enter password"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] disabled:opacity-60 rounded transition-colors cursor-pointer"
            >
              {loading ? 'Signing In...' : 'Sign In to Workspace'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[#E2E8F0]">
            <div className="text-[11px] font-semibold text-[#64748B] mb-2">Quick Counter Presets</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setUsername('admin');
                  setPassword('admin123');
                }}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded bg-[#F3F5F9] hover:bg-slate-200/70 text-[#172B4D] cursor-pointer"
              >
                Admin: admin / admin123
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsername('cashier');
                  setPassword('cashier123');
                }}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded bg-[#F3F5F9] hover:bg-slate-200/70 text-[#172B4D] cursor-pointer"
              >
                Cashier: cashier / cashier123
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
