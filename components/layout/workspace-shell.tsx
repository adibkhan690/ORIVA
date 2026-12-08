'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Award,
  BadgeCheck,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckSquare,
  CreditCard,
  FileText,
  FolderKanban,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Shield,
  Ticket,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { ROLE_LABELS } from '@/lib/types';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function WorkspaceShell({
  title,
  breadcrumb,
  actions,
  children,
}: {
  title: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    firebaseUser,
    profile,
    role,
    permissions,
    loading,
    syncError,
    canClaimInitialSuperAdmin,
    superAdminEmailMismatch,
    refreshSession,
    signOut,
  } = useAuth();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [claimingAdmin, setClaimingAdmin] = React.useState(false);
  const [retryingSync, setRetryingSync] = React.useState(false);

  useEffect(() => {
    if (!loading && !firebaseUser) {
      router.replace('/login');
    } else if (!loading && firebaseUser && !firebaseUser.emailVerified) {
      router.replace('/verify-email');
    }
  }, [loading, firebaseUser, router]);

  if (loading || !firebaseUser || !firebaseUser.emailVerified) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2]">
        <div className="space-y-3 text-center">
          <p className="font-display text-lg font-semibold text-[#6B1D2F]">ORIVA</p>
          <p className="text-sm text-[#5C514E]">Verifying authenticated session...</p>
        </div>
      </div>
    );
  }

  const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(role);
  const isAdmin = role === 'administrator' || role === 'super_admin';
  const isSuperAdmin = role === 'super_admin';

  const coreNav: NavItem[] = [
    { href: '/dashboard', label: 'Command Centre', icon: LayoutDashboard },
    { href: '/dashboard/profile', label: 'Profile', icon: User },
    ...(isMemberOrAbove
      ? [{ href: '/dashboard/id-card', label: 'Digital ORIVA ID', icon: BadgeCheck }]
      : []),
    { href: '/dashboard/membership', label: 'Membership', icon: Award },
    ...(isMemberOrAbove
      ? [
          { href: '/dashboard/departments', label: 'Departments', icon: Building2 },
          { href: '/dashboard/tasks', label: 'Tasks', icon: CheckSquare },
        ]
      : []),
    { href: '/dashboard/events', label: 'Events', icon: Calendar },
    { href: '/dashboard/orders', label: 'Tickets & Orders', icon: Ticket },
    ...(isMemberOrAbove
      ? [
          { href: '/dashboard/knowledge', label: 'Knowledge Base', icon: BookOpen },
          { href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 },
        ]
      : []),
    { href: '/dashboard/support', label: 'Support', icon: HelpCircle },
    { href: '/dashboard/settings', label: 'Settings', icon: Settings },
  ];

  const adminNav: NavItem[] = [];
  if (isAdmin || permissions.length > 0) {
    if (isAdmin) {
      adminNav.push({ href: '/admin', label: 'Admin Overview', icon: Shield });
    }
    if (isSuperAdmin) {
      adminNav.push({ href: '/admin/users', label: 'Users & Roles', icon: Users });
    }
    if (isAdmin || permissions.includes('review_applications')) {
      adminNav.push({ href: '/admin/applications', label: 'Applications', icon: FileText });
    }
    if (isSuperAdmin || permissions.includes('manage_departments')) {
      adminNav.push({ href: '/admin/departments', label: 'Dept. Control', icon: FolderKanban });
    }
    if (isAdmin || permissions.includes('manage_events')) {
      adminNav.push({ href: '/admin/events', label: 'Event Ops', icon: Calendar });
    }
    if (isAdmin || permissions.includes('verify_payments')) {
      adminNav.push({ href: '/admin/payments', label: 'Payment Verification', icon: CreditCard });
    }
    if (isAdmin || permissions.includes('manage_documents')) {
      adminNav.push({ href: '/admin/documents', label: 'Document Control', icon: BookOpen });
    }
    if (isAdmin || permissions.includes('manage_support')) {
      adminNav.push({ href: '/admin/support', label: 'Support Desk', icon: HelpCircle });
    }
    if (isSuperAdmin) {
      adminNav.push({ href: '/admin/audit-logs', label: 'Audit Logs', icon: Activity });
      adminNav.push({ href: '/admin/settings', label: 'Platform Settings', icon: Settings });
    }
  }

  const handleClaimSuperAdmin = async () => {
    setClaimingAdmin(true);
    try {
      await refreshSession(true);
    } finally {
      setClaimingAdmin(false);
    }
  };

  const handleRetrySync = async () => {
    setRetryingSync(true);
    try {
      await refreshSession(false);
    } finally {
      setRetryingSync(false);
    }
  };

  const renderSidebarLinks = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <Link href="/" className="font-display text-lg font-bold tracking-tight text-[#6B1D2F]">
            ORIVA
          </Link>
          <span className="text-xs font-medium text-[#5C514E]">{ROLE_LABELS[role]}</span>
        </div>

        <nav className="space-y-1">
          {coreNav.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                  active
                    ? 'bg-[#6B1D2F] text-[#FAF7F2]'
                    : 'text-[#5C514E] hover:bg-[#EDE5D9] hover:text-[#1B1615]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {adminNav.length > 0 && (
          <div className="space-y-1 border-t border-[#E5DDD0] pt-4">
            <p className="px-3 pb-1 text-xs font-semibold text-[#5C514E]">Administration</p>
            {adminNav.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-[#C45B3E] text-[#FAF7F2]'
                      : 'text-[#5C514E] hover:bg-[#EDE5D9] hover:text-[#1B1615]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-[#E5DDD0] pt-4">
        <div className="px-2">
          <p className="truncate text-sm font-medium text-[#1B1615]">
            {profile?.full_name || firebaseUser.displayName || 'Verified User'}
          </p>
          <p className="truncate text-xs text-[#5C514E]">{firebaseUser.email}</p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await signOut();
            router.push('/login');
          }}
          className="flex w-full items-center gap-2 rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm font-medium text-[#1B1615] transition-colors hover:bg-[#EDE5D9]"
        >
          <LogOut className="h-4 w-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#FAF7F2] text-[#1B1615]">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 border-r border-[#E5DDD0] bg-[#F3EDE4]/70 lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebarLinks()}</div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-68 max-w-[85vw] bg-[#F3EDE4] shadow-xl">
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
              className="absolute right-3 top-3 rounded-lg p-1.5 text-[#5C514E] hover:bg-[#EDE5D9]"
            >
              <X className="h-5 w-5" />
            </button>
            {renderSidebarLinks()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#E5DDD0] bg-[#FAF7F2]/95 px-6 py-3.5 backdrop-blur-sm">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation sidebar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5DDD0] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              {breadcrumb && <p className="truncate text-xs text-[#5C514E]">{breadcrumb}</p>}
              <h1 className="truncate font-display text-lg font-semibold text-[#1B1615]">{title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {actions}
            <Link
              href="/events"
              className="hidden sm:inline-flex items-center rounded-lg border border-[#E5DDD0] bg-white px-3 py-1.5 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4] whitespace-nowrap shrink-0"
            >
              Public Portal
            </Link>
          </div>
        </header>

        {syncError && (
          <div className="no-print border-b border-[#B91C1C]/30 bg-[#FEF2F2] px-6 py-3">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-[#B91C1C]">Database Sync Issue</p>
                <p className="text-xs text-[#7F1D1D]">{syncError}</p>
              </div>
              <button
                type="button"
                disabled={retryingSync}
                onClick={handleRetrySync}
                className="rounded-lg bg-[#B91C1C] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#991B1B] disabled:opacity-60"
              >
                {retryingSync ? 'Retrying...' : 'Retry Sync'}
              </button>
            </div>
          </div>
        )}

        {!syncError && superAdminEmailMismatch && (
          <div className="no-print border-b border-[#B45309]/30 bg-[#FFFBEB] px-6 py-3">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#92400E]">
                A <span className="font-mono">SUPER_ADMIN_EMAIL</span> secret is configured, and your signed-in email ({firebaseUser.email}) does not match it. Sign in with the configured Super Admin email or update <span className="font-mono">SUPER_ADMIN_EMAIL</span> in AI Studio Secrets.
              </p>
              <button
                type="button"
                disabled={retryingSync}
                onClick={handleRetrySync}
                className="rounded-lg border border-[#B45309]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-60"
              >
                {retryingSync ? 'Checking...' : 'Re-check Role'}
              </button>
            </div>
          </div>
        )}

        {canClaimInitialSuperAdmin && (
          <div className="no-print border-b border-[#C45B3E]/30 bg-[#C45B3E]/10 px-6 py-3">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[#1B1615]">
                No Super Admin is assigned yet in this ORIVA instance. Claim initial Super Admin stewardship for your verified account ({firebaseUser.email}).
              </p>
              <button
                type="button"
                disabled={claimingAdmin}
                onClick={handleClaimSuperAdmin}
                className="rounded-lg bg-[#6B1D2F] px-3.5 py-1.5 text-xs font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
              >
                {claimingAdmin ? 'Provisioning...' : 'Claim Initial Super Admin'}
              </button>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
