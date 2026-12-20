import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import {
  AboutPage,
  CategoriesPage,
  HowItWorksPage,
  ImpactPage,
  LandingPage,
} from './pages/public/PublicPages';
import { LoginPage, RegisterPage } from './pages/public/AuthPages';
import { DashboardPage } from './pages/app/DashboardPage';
import { DonationsPage } from './pages/app/DonationsPage';
import { InventoryPage } from './pages/app/InventoryPage';
import { RequirementsPage } from './pages/app/RequirementsPage';
import { AllocationsPage } from './pages/app/AllocationsPage';
import { DeliveryTasksPage } from './pages/app/DeliveryTasksPage';
import { AnalyticsPage } from './pages/app/AnalyticsPage';
import { NotificationsPage } from './pages/app/NotificationsPage';
import { ProfilePage } from './pages/app/ProfilePage';
import { AdminPage } from './pages/app/AdminPage';
import { UserRole } from './types/api';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 2_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  },
});

function ProtectedRoute({
  children,
  roles,
}: {
  children: React.ReactNode;
  roles?: UserRole[];
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream-50 dark:bg-stone-950 text-sm text-stone-500">
        Loading Meritly...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/how-it-works" element={<HowItWorksPage />} />
                <Route path="/categories" element={<CategoriesPage />} />
                <Route path="/impact" element={<ImpactPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />

                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute>
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/donations"
                  element={
                    <ProtectedRoute roles={['DONOR', 'COLLECTION_MANAGER', 'ADMIN']}>
                      <DonationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/inventory"
                  element={
                    <ProtectedRoute roles={['COLLECTION_MANAGER', 'ADMIN']}>
                      <InventoryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/requirements"
                  element={
                    <ProtectedRoute roles={['SHELTER_MANAGER', 'COLLECTION_MANAGER', 'ADMIN']}>
                      <RequirementsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/allocations"
                  element={
                    <ProtectedRoute roles={['COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN']}>
                      <AllocationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/tasks"
                  element={
                    <ProtectedRoute roles={['DONOR', 'VOLUNTEER', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN']}>
                      <DeliveryTasksPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/analytics"
                  element={
                    <ProtectedRoute>
                      <AnalyticsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/notifications"
                  element={
                    <ProtectedRoute>
                      <NotificationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <ProtectedRoute>
                      <ProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute roles={['ADMIN']}>
                      <AdminPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
