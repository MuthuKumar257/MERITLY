import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Flame, Menu, Moon, Sun, X } from 'lucide-react';
import { Button } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

const NAV_LINKS = [
  { to: '/about', label: 'About' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/categories', label: 'Categories' },
  { to: '/impact', label: 'Impact' },
];

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col bg-cream-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100">
      <header className="sticky top-0 z-40 border-b border-cream-300/80 dark:border-stone-800 bg-cream-50/90 dark:bg-stone-950/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 font-bold text-lg tracking-tight">
            <span className="p-2 rounded-xl bg-forest-600 text-white">
              <Flame className="w-5 h-5 text-amberwarm-400" />
            </span>
            <span>{import.meta.env.VITE_APP_NAME || 'Meritly'}</span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive
                    ? 'text-forest-600 dark:text-forest-400 font-semibold'
                    : 'text-stone-600 hover:text-stone-900 dark:text-stone-300 dark:hover:text-white'
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2.5">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-cream-300 dark:border-stone-700 hover:bg-cream-100 dark:hover:bg-stone-800"
              aria-label="Toggle color mode"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            {user ? (
              <Link to="/dashboard">
                <Button>Open Portal</Button>
              </Link>
            ) : (
              <>
                <Link to="/login">
                  <Button variant="secondary">Log in</Button>
                </Link>
                <Link to="/register">
                  <Button>Join Meritly</Button>
                </Link>
              </>
            )}
          </div>

          <div className="flex md:hidden items-center gap-2">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-cream-300 dark:border-stone-700"
              aria-label="Toggle color mode"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="p-2 rounded-xl border border-cream-300 dark:border-stone-700"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden border-t border-cream-300 dark:border-stone-800 px-4 py-4 space-y-3 bg-cream-50 dark:bg-stone-950">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="block py-1.5 text-sm font-medium text-stone-700 dark:text-stone-200"
              >
                {item.label}
              </Link>
            ))}
            <div className="pt-2 flex gap-2">
              {user ? (
                <Link to="/dashboard" onClick={() => setMobileOpen(false)} className="flex-1">
                  <Button className="w-full">Open Portal</Button>
                </Link>
              ) : (
                <>
                  <Link to="/login" onClick={() => setMobileOpen(false)} className="flex-1">
                    <Button variant="secondary" className="w-full">
                      Log in
                    </Button>
                  </Link>
                  <Link to="/register" onClick={() => setMobileOpen(false)} className="flex-1">
                    <Button className="w-full">Register</Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-cream-300/80 dark:border-stone-800 bg-cream-100/70 dark:bg-stone-900/50 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-sm text-stone-600 dark:text-stone-400">
          <div>
            <p className="font-semibold text-stone-900 dark:text-stone-100">
              Meritly — Connecting kindness. Delivering warmth.
            </p>
            <p className="mt-1">Connecting donors, volunteers, collection centres, and shelters.</p>
          </div>
          <div className="flex flex-wrap gap-4">
            <Link to="/about" className="hover:underline">About</Link>
            <Link to="/how-it-works" className="hover:underline">How It Works</Link>
            <Link to="/categories" className="hover:underline">Categories</Link>
            <Link to="/impact" className="hover:underline">Live Impact</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
