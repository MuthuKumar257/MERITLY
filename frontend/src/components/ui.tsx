import React from 'react';
import { Loader2, X } from 'lucide-react';

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-cream-300/80 bg-white dark:border-stone-800 dark:bg-stone-900 shadow-sm ${className}`}
    >
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'accent' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const variants = {
    primary:
      'bg-forest-600 text-white hover:bg-forest-700 focus-visible:ring-forest-500 disabled:bg-forest-400/60',
    secondary:
      'bg-cream-100 text-stone-800 border border-cream-300 hover:bg-cream-200 dark:bg-stone-800 dark:text-stone-100 dark:border-stone-700 dark:hover:bg-stone-700',
    accent:
      'bg-amberwarm-500 text-white hover:bg-amberwarm-600 focus-visible:ring-amberwarm-400',
    danger: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500',
    ghost: 'text-stone-700 hover:bg-cream-200/70 dark:text-stone-300 dark:hover:bg-stone-800',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-base',
  };
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const upper = status.toUpperCase();
  let tone = 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300';
  if (
    ['VERIFIED', 'APPROVED', 'FULFILLED', 'COMPLETED', 'DELIVERED', 'AVAILABLE'].includes(upper)
  ) {
    tone = 'bg-forest-50 text-forest-700 border border-forest-200 dark:bg-forest-900/60 dark:text-forest-200 dark:border-forest-700';
  } else if (
    ['PENDING', 'SUBMITTED', 'OPEN', 'PARTIALLY_ALLOCATED', 'PARTIALLY_FULFILLED', 'HIGH', 'CLAIMED'].includes(upper)
  ) {
    tone = 'bg-amberwarm-50 text-amberwarm-700 border border-amberwarm-200 dark:bg-amberwarm-700/20 dark:text-amberwarm-200 dark:border-amberwarm-700';
  } else if (
    ['CRITICAL', 'REJECTED', 'SUSPENDED', 'CANCELLED', 'DISPUTED', 'FAILED', 'EXPIRED'].includes(upper)
  ) {
    tone = 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/60 dark:text-red-200 dark:border-red-800';
  } else if (['ALLOCATED', 'RESERVED', 'IN_TRANSIT', 'PICKUP_VERIFIED', 'ACCEPTED', 'RECEIVED'].includes(upper)) {
    tone = 'bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800';
  }
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}

export function SkeletonCard() {
  return (
    <Card className="p-5 animate-pulse">
      <div className="h-4 w-1/3 bg-cream-200 dark:bg-stone-800 rounded mb-3" />
      <div className="h-8 w-1/2 bg-cream-200 dark:bg-stone-800 rounded mb-2" />
      <div className="h-3 w-2/3 bg-cream-200 dark:bg-stone-800 rounded" />
    </Card>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-10 text-center flex flex-col items-center justify-center">
      <div className="p-3 rounded-2xl bg-cream-100 dark:bg-stone-800 text-forest-600 dark:text-forest-400 mb-3">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100">{title}</h3>
      <p className="text-sm text-stone-600 dark:text-stone-400 mt-1 max-w-md">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-cream-300 dark:border-stone-700 bg-white dark:bg-stone-900 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-cream-200 dark:border-stone-800">
          <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100">{title}</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-stone-500 hover:bg-cream-100 dark:hover:bg-stone-800"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
