import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Boxes,
  Building2,
  Flame,
  HeartHandshake,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  UserCircle,
  X,
} from 'lucide-react';
import { StatusBadge } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useNotifications } from '../hooks/useNotifications';

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const { data: notifData } = useNotifications(Boolean(user));
  const unreadCount = notifData?.items.filter((n) => !n.read).length ?? 0;

  if (!user) return null;

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['DONOR', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'VOLUNTEER', 'ADMIN'] },
    { to: '/donations', label: 'Donations', icon: HeartHandshake, roles: ['DONOR', 'COLLECTION_MANAGER', 'ADMIN'] },
    { to: '/inventory', label: 'Inventory', icon: Boxes, roles: ['COLLECTION_MANAGER', 'ADMIN'] },
    { to: '/requirements', label: 'Shelter Needs', icon: Building2, roles: ['SHELTER_MANAGER', 'COLLECTION_MANAGER', 'ADMIN'] },
    { to: '/allocations', label: 'Allocations', icon: Sparkles, roles: ['COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN'] },
    { to: '/tasks', label: 'Delivery Tasks', icon: Truck, roles: ['DONOR', 'VOLUNTEER', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN'] },
    { to: '/analytics', label: 'Analytics', icon: BarChart3, roles: ['DONOR', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'VOLUNTEER', 'ADMIN'] },
    { to: '/notifications', label: 'Notifications', icon: Bell, badge: unreadCount, roles: ['DONOR', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'VOLUNTEER', 'ADMIN'] },
    { to: '/admin', label: 'Administration', icon: ShieldCheck, roles: ['ADMIN'] },
    { to: '/profile', label: 'Profile & Setup', icon: UserCircle, roles: ['DONOR', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'VOLUNTEER', 'ADMIN'] },
  ].filter((item) => item.roles.includes(user.role));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-cream-300/80 dark:border-stone-800">
        <Link to="/" className="flex items-center gap-2.5 font-bold text-base">
          <span className="p-1.5 rounded-xl bg-forest-600 text-white">
            <Flame className="w-4 h-4 text-amberwarm-400" />
          </span>
          <span>{import.meta.env.VITE_APP_NAME || 'Meritly'}</span>
        </Link>
        <button
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 rounded-lg hover:bg-cream-200 dark:hover:bg-stone-800"
          aria-label="Close navigation drawer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 py-3 border-b border-cream-200 dark:border-stone-800">
        <p className="text-xs font-semibold truncate">{user.name}</p>
        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
          <span className="text-[11px] font-medium text-forest-700 dark:text-forest-300">
            {user.role.replaceAll('_', ' ')}
          </span>
          <StatusBadge status={user.approvalStatus} />
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-forest-600 text-white shadow-sm'
                    : 'text-stone-700 hover:bg-cream-200/70 dark:text-stone-300 dark:hover:bg-stone-800'
                }`
              }
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </span>
              {item.badge ? (
                <span className="rounded-full bg-amberwarm-500 text-white text-[11px] font-semibold px-2 py-0.5">
                  {item.badge}
                </span>
              ) : null}
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-cream-200 dark:border-stone-800 space-y-1.5">
        <button
          onClick={toggleTheme}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-stone-700 hover:bg-cream-200/70 dark:text-stone-300 dark:hover:bg-stone-800"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
        </button>
        <button
          onClick={() => void handleLogout()}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-cream-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100">
      <aside className="hidden lg:block w-64 shrink-0 border-r border-cream-300/80 dark:border-stone-800 bg-white dark:bg-stone-900 no-print">
        {sidebarContent}
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-stone-950/50" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[80vw] bg-white dark:bg-stone-900 h-full shadow-xl z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 border-b border-cream-300/80 dark:border-stone-800 bg-white/80 dark:bg-stone-900/80 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-cream-300 dark:border-stone-700"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs sm:text-sm text-stone-500 dark:text-stone-400">
              {import.meta.env.VITE_APP_NAME || 'Meritly'} — Connecting kindness. Delivering warmth.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/notifications"
              className="relative p-2 rounded-xl border border-cream-300 dark:border-stone-700 hover:bg-cream-100 dark:hover:bg-stone-800"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 rounded-full bg-amberwarm-500 text-white text-[10px] font-bold px-1.5">
                  {unreadCount}
                </span>
              )}
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}

export const AppShell = AppLayout;
