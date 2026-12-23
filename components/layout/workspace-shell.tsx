'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Award,
  BadgeCheck,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileText,
  GitPullRequest,
  HeartPulse,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Ticket,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import { ROLE_LABELS } from '@/lib/types';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { RestrictedAccountScreen } from '@/components/auth/restricted-account-screen';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
}

interface SearchResultItem {
  id: string;
  type:
    | 'member'
    | 'department'
    | 'task'
    | 'event'
    | 'ticket'
    | 'application'
    | 'document'
    | 'request'
    | 'calendar';
  title: string;
  subtitle: string;
  href: string;
}

const SIDEBAR_SCROLL_KEY = 'oriva_sidebar_scroll_y';
const SIDEBAR_COLLAPSED_KEY = 'oriva_sidebar_collapsed';

export function AccessDeniedPanel({
  title = 'Access Denied',
  description,
  message,
}: {
  title?: string;
  description?: string;
  message?: string;
}) {
  const body =
    description ||
    message ||
    'You do not have permission to view this section. Contact the Super Admin if your role requires access.';

  return (
    <div className="mx-auto max-w-xl rounded-xl border border-[#B91C1C]/30 bg-[#FFFDF8] p-8 text-center space-y-4">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B91C1C]">
        <ShieldAlert className="h-6 w-6" />
      </div>
      <div className="space-y-1.5">
        <h2 className="font-display text-xl font-bold text-[#1E1617]">{title}</h2>
        <p className="text-sm leading-relaxed text-[#5E514F]">{body}</p>
      </div>
      <div className="pt-2">
        <Link
          href="/dashboard"
          className="inline-flex items-center justify-center rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
        >
          Return to Command Centre
        </Link>
      </div>
    </div>
  );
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
  const { notify } = useNotify();
  const {
    firebaseUser,
    profile,
    role,
    accountState,
    restrictionLock,
    loading,
    syncError,
    canClaimInitialSuperAdmin,
    superAdminEmailMismatch,
    hasPermission,
    refreshSession,
    signOut,
    authFetch,
  } = useAuth();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [claimingAdmin, setClaimingAdmin] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);

  // Global search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);

  const desktopNavRef = useRef<HTMLElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Load persisted sidebar collapsed state on mount (avoid hydration mismatch)
  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const saved = window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
        if (saved === '1') {
          setSidebarCollapsed(true);
        }
      } catch {
        // Ignore storage access errors
      }
    });
  }, []);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  };

  const loadUnreadCount = useCallback(async () => {
    try {
      const res = await authFetch('/api/notifications?unreadOnly=true');
      if (res.ok) {
        const json = await res.json();
        setUnreadNotificationsCount(Number(json.unreadCount || 0));
      }
    } catch {
      // Ignore transient network errors for header notification indicator
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadUnreadCount());
    }
  }, [firebaseUser?.emailVerified, loadUnreadCount]);

  useOrivaRealtime(
    ['notifications'],
    () => {
      void loadUnreadCount();
    },
    Boolean(firebaseUser?.emailVerified)
  );

  useEffect(() => {
    if (!loading && !firebaseUser) {
      router.replace('/login');
    } else if (!loading && firebaseUser && !firebaseUser.emailVerified) {
      router.replace('/verify-email');
    }
  }, [loading, firebaseUser, router]);

  // Preserve desktop sidebar scroll position across Next.js route changes
  useLayoutEffect(() => {
    const el = desktopNavRef.current;
    if (!el || typeof window === 'undefined') return;
    const saved = Number(window.sessionStorage.getItem(SIDEBAR_SCROLL_KEY) || '0');
    if (saved > 0) {
      el.scrollTop = saved;
    }
  }, [pathname]);

  // Scroll main content back to top on route change
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [pathname]);

  const handleDesktopNavScroll = () => {
    const el = desktopNavRef.current;
    if (!el || typeof window === 'undefined') return;
    window.sessionStorage.setItem(SIDEBAR_SCROLL_KEY, String(el.scrollTop));
  };

  // Lock background body scroll & handle Escape key when mobile drawer is open
  useEffect(() => {
    if (!sidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sidebarOpen]);

  // Keyboard shortcut Cmd/Ctrl + K for Global Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen]);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 30);
    }
  }, [searchOpen]);

  // Execute global search when query changes
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await authFetch(`/api/dashboard/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.results || []);
        }
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [searchQuery, searchOpen, authFetch]);

  if (loading || !firebaseUser || !firebaseUser.emailVerified) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF1DF] px-6">
        <div className="flex flex-col items-center space-y-3 text-center">
          <OrivaLogo variant="auth" showWordmark={false} />
          <p className="font-display text-lg font-semibold text-[#8A112C]">ORIVA</p>
          <p className="text-sm text-[#5E514F]">Verifying authenticated session...</p>
        </div>
      </div>
    );
  }

  const activeRestriction =
    restrictionLock ||
    (profile?.account_status === 'suspended' ||
    (accountState?.restrictionStatus && accountState.restrictionStatus !== 'normal')
      ? {
          status:
            accountState?.restrictionStatus && accountState.restrictionStatus !== 'normal'
              ? accountState.restrictionStatus
              : ('suspended' as const),
          message: 'Your ORIVA account access is currently restricted.',
          reason: accountState?.restrictionReason || profile?.restriction_reason || '',
          expiresAt: accountState?.restrictionExpiresAt || profile?.restriction_expires_at || null,
          updatedAt: profile?.updated_at || null,
        }
      : null);

  if (activeRestriction) {
    return (
      <RestrictedAccountScreen
        restriction={activeRestriction}
        email={firebaseUser.email}
        onRefresh={() => refreshSession(false)}
        onSignOut={signOut}
      />
    );
  }

  const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(role);
  const isAdmin = role === 'administrator' || role === 'super_admin';
  const isSuperAdmin = role === 'super_admin';

  // Core navigation — obsolete standalone tabs (Contributions, Knowledge Base, Dept. Control) removed.
  const coreNav: NavItem[] = [
    { href: '/dashboard', label: 'Command Centre', icon: LayoutDashboard },
    { href: '/dashboard/profile', label: 'Profile', icon: User },
    ...(isMemberOrAbove
      ? [{ href: '/dashboard/id-card', label: 'Digital ORIVA ID', icon: BadgeCheck }]
      : []),
    { href: '/dashboard/membership', label: 'Membership', icon: Award },
    ...(isSuperAdmin || hasPermission('departments.view')
      ? [{ href: '/dashboard/departments', label: 'Departments', icon: Building2 }]
      : []),
    ...(isSuperAdmin || hasPermission('attendance.view')
      ? [{ href: '/dashboard/attendance', label: 'Attendance', icon: CalendarCheck2 }]
      : []),
    ...(isSuperAdmin || hasPermission('tasks.view')
      ? [{ href: '/dashboard/tasks', label: 'Tasks', icon: CheckSquare }]
      : []),
    ...(isMemberOrAbove && (isSuperAdmin || hasPermission('leaderboard.view'))
      ? [{ href: '/dashboard/leaderboard', label: 'Credit Leaderboard', icon: Trophy }]
      : []),
    { href: '/dashboard/calendar', label: 'Calendar', icon: CalendarDays },
    { href: '/dashboard/events', label: 'Events', icon: Calendar },
    { href: '/dashboard/orders', label: 'Tickets & Orders', icon: Ticket },
    ...(isSuperAdmin || hasPermission('analytics.view')
      ? [{ href: '/dashboard/analytics', label: 'Analytics', icon: BarChart3 }]
      : []),
    {
      href: '/dashboard/notifications',
      label: 'Notifications',
      icon: Bell,
      badgeCount: unreadNotificationsCount,
    },
    { href: '/dashboard/support', label: 'Support', icon: HelpCircle },
    { href: '/dashboard/settings', label: 'Settings', icon: Settings },
  ];

  const adminNav: NavItem[] = [];
  if (isAdmin) {
    adminNav.push({ href: '/admin', label: 'Admin Overview', icon: Shield });
  }
  if (
    isSuperAdmin ||
    hasPermission('approvals.view') ||
    hasPermission('approvals.approve') ||
    hasPermission('approvals.reject')
  ) {
    adminNav.push({ href: '/admin/approvals', label: 'Approvals Hub', icon: GitPullRequest });
  }
  if (isSuperAdmin || hasPermission('roles.view') || hasPermission('members.view')) {
    adminNav.push({ href: '/admin/users', label: 'Users & Access', icon: Users });
  }
  if (isSuperAdmin) {
    adminNav.push({ href: '/admin/roles', label: 'Permissions & Roles', icon: KeyRound });
  }
  if (isSuperAdmin || hasPermission('members.view') || hasPermission('review_applications')) {
    adminNav.push({ href: '/admin/applications', label: 'Applications', icon: FileText });
  }
  if (
    isSuperAdmin ||
    hasPermission('events.create') ||
    hasPermission('events.edit') ||
    hasPermission('events.manage') ||
    hasPermission('events.verify') ||
    hasPermission('guests.view')
  ) {
    adminNav.push({ href: '/admin/events', label: 'Event Ops & Guests', icon: Calendar });
  }
  if (isSuperAdmin || hasPermission('finance.view') || hasPermission('verify_payments')) {
    adminNav.push({ href: '/admin/payments', label: 'Payment Verification', icon: CreditCard });
  }
  if (
    isSuperAdmin ||
    hasPermission('knowledge.create') ||
    hasPermission('knowledge.edit') ||
    hasPermission('manage_documents')
  ) {
    adminNav.push({ href: '/admin/documents', label: 'Document Control', icon: BookOpen });
  }
  if (isSuperAdmin || hasPermission('support.edit') || hasPermission('manage_support')) {
    adminNav.push({ href: '/admin/support', label: 'Support Desk', icon: HelpCircle });
  }
  if (isSuperAdmin || hasPermission('audit.view')) {
    adminNav.push({ href: '/admin/audit-logs', label: 'Audit & Security', icon: Activity });
  }
  if (isSuperAdmin) {
    adminNav.push({ href: '/admin/health', label: 'System Health', icon: HeartPulse });
    adminNav.push({ href: '/admin/settings', label: 'Platform Controls', icon: Settings });
  } else if (
    hasPermission('website.view') ||
    hasPermission('website.edit') ||
    hasPermission('website.publish') ||
    hasPermission('website.media')
  ) {
    adminNav.push({ href: '/admin/settings', label: 'Website Editor', icon: Settings });
  }

  const handleClaimSuperAdmin = async () => {
    setClaimingAdmin(true);
    try {
      await refreshSession(true);
      notify.success('Super Admin Provisioned', 'Your verified Super Admin role and Digital ORIVA ID are now active.');
    } catch {
      notify.error('Provisioning Failed', 'Could not complete Super Admin provisioning.');
    } finally {
      setClaimingAdmin(false);
    }
  };

  const handleRetrySync = async () => {
    setRetryingSync(true);
    try {
      await refreshSession(false);
      notify.info('Session Synchronized', 'Account permissions and profile status refreshed.');
    } finally {
      setRetryingSync(false);
    }
  };

  const renderSidebarBody = (isMobile: boolean) => {
    const collapsed = !isMobile && sidebarCollapsed;

    return (
      <div className="flex h-full min-h-0 flex-col">
        {/* Pinned Sidebar Header */}
        <div
          className={`flex shrink-0 items-center border-b border-[#E3D4B7] py-3.5 ${
            collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4'
          }`}
        >
          <Link
            href="/"
            onClick={() => isMobile && setSidebarOpen(false)}
            title={collapsed ? 'ORIVA Home' : undefined}
            className="inline-flex items-center whitespace-nowrap shrink-0"
          >
            <OrivaLogo variant="sidebar" showWordmark={!collapsed} />
          </Link>
          {!collapsed && (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-medium text-[#8F6224] truncate max-w-[100px]">
                {ROLE_LABELS[role]}
              </span>
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F] hover:bg-[#EAE0C8]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Collapse / Expand Toggle */}
        {!isMobile && (
          <div className={`shrink-0 border-b border-[#E3D4B7]/70 px-2 py-2 ${collapsed ? 'flex justify-center' : 'flex justify-end'}`}>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={collapsed ? 'Expand sidebar navigation' : 'Collapse sidebar navigation'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#E3D4B7] bg-[#FAF1DF] px-2 text-[11px] font-medium text-[#5E514F] transition-colors hover:bg-[#EAE0C8] hover:text-[#1E1617]"
            >
              {collapsed ? (
                <ChevronRight className="h-3.5 w-3.5 text-[#8A112C]" />
              ) : (
                <>
                  <ChevronLeft className="h-3.5 w-3.5 text-[#8A112C]" />
                  <span>Collapse</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Independently Scrollable Navigation Region */}
        <nav
          ref={isMobile ? undefined : desktopNavRef}
          onScroll={isMobile ? undefined : handleDesktopNavScroll}
          aria-label="Workspace navigation"
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain py-4 space-y-6 ${
            collapsed ? 'px-2' : 'px-3'
          }`}
        >
          <div className="space-y-1">
            {coreNav.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  aria-label={item.label}
                  onClick={() => {
                    if (isMobile) setSidebarOpen(false);
                  }}
                  className={`relative flex items-center rounded-lg py-2.5 text-sm font-medium transition-colors duration-150 ${
                    collapsed ? 'justify-center px-2' : 'gap-3 px-3'
                  } ${
                    active
                      ? 'bg-[#8A112C] text-[#FAF1DF]'
                      : 'text-[#5E514F] hover:bg-[#EAE0C8] hover:text-[#1E1617]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    collapsed ? (
                      <span
                        aria-label={`${item.badgeCount} unread`}
                        className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D05D48]"
                      />
                    ) : (
                      <span
                        className={`font-mono text-[11px] font-semibold tabular-nums ${
                          active ? 'text-[#FAF1DF]' : 'text-[#8A112C]'
                        }`}
                      >
                        {item.badgeCount > 99 ? '99+' : item.badgeCount}
                      </span>
                    )
                  )}
                </Link>
              );
            })}
          </div>

          {adminNav.length > 0 && (
            <div className="space-y-1 border-t border-[#E3D4B7] pt-4">
              {!collapsed && (
                <p className="px-3 pb-1 text-xs font-semibold text-[#633056]">Administration</p>
              )}
              {adminNav.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={collapsed ? item.label : undefined}
                    aria-label={item.label}
                    onClick={() => {
                      if (isMobile) setSidebarOpen(false);
                    }}
                    className={`flex items-center rounded-lg py-2.5 text-sm font-medium transition-colors duration-150 ${
                      collapsed ? 'justify-center px-2' : 'gap-3 px-3'
                    } ${
                      active
                        ? 'bg-[#633056] text-[#FAF1DF]'
                        : 'text-[#5E514F] hover:bg-[#EAE0C8] hover:text-[#1E1617]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          )}
        </nav>

        {/* Pinned Account & Sign Out Footer */}
        <div
          className={`shrink-0 border-t border-[#E3D4B7] bg-[#F3E7CE] ${
            collapsed ? 'p-2 flex flex-col items-center gap-2' : 'space-y-3 p-4'
          }`}
        >
          {!collapsed && (
            <div className="px-1">
              <p className="truncate text-sm font-medium text-[#1E1617]">
                {profile?.full_name || firebaseUser.displayName || 'Verified User'}
              </p>
              <p className="truncate text-xs text-[#5E514F]">{firebaseUser.email}</p>
            </div>
          )}
          <button
            type="button"
            title={collapsed ? 'Sign Out' : undefined}
            aria-label="Sign Out"
            onClick={async () => {
              await signOut();
              notify.info('Signed Out', 'You have securely signed out of ORIVA.');
              router.push('/login');
            }}
            className={`flex items-center justify-center rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] py-2 text-sm font-medium text-[#1E1617] transition-colors hover:bg-[#EAE0C8] ${
              collapsed ? 'h-9 w-9 p-0' : 'w-full gap-2 px-3'
            }`}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAF1DF] text-[#1E1617]">
      {/* Stationary Full-Height Collapsible Desktop Sidebar */}
      <aside
        className={`no-print hidden shrink-0 border-r border-[#E3D4B7] bg-[#F3E7CE]/90 transition-[width] duration-200 lg:flex lg:h-screen lg:flex-col ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Responsive Mobile Navigation Drawer */}
      {sidebarOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace menu"
        >
          <div
            className="fixed inset-0 bg-[#1E1617]/45 backdrop-blur-[1px] transition-opacity"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[#E3D4B7] bg-[#F3E7CE] shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}

      {/* Independently Scrolling Main Workspace Pane */}
      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
        <header className="no-print shrink-0 border-b border-[#E3D4B7] bg-[#FAF1DF]/95 backdrop-blur-sm">
          <div
            className="h-[2px] w-full bg-gradient-to-r from-[#8A112C] via-[#D29F58] to-[#633056]"
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] text-[#1E1617] hover:bg-[#F3E7CE] lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                {breadcrumb && (
                  <p className="truncate text-[11px] sm:text-xs text-[#5E514F]">{breadcrumb}</p>
                )}
                <h1 className="truncate font-display text-base sm:text-lg font-semibold text-[#1E1617]">
                  {title}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Global workspace search"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 sm:px-3 text-xs font-medium text-[#5E514F] transition-colors hover:bg-[#F3E7CE] hover:text-[#1E1617]"
              >
                <Search className="h-3.5 w-3.5 text-[#8A112C]" />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden md:inline-block rounded border border-[#E3D4B7] bg-[#FAF1DF] px-1.5 py-0.5 font-mono text-[10px]">
                  Ctrl K
                </kbd>
              </button>

              <Link
                href="/dashboard/notifications"
                aria-label="Notification Centre"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 text-xs font-medium text-[#1E1617] transition-colors hover:bg-[#F3E7CE]"
              >
                <Bell className="h-3.5 w-3.5 text-[#8A112C]" />
                {unreadNotificationsCount > 0 && (
                  <span className="font-mono text-[11px] font-semibold text-[#8A112C] tabular-nums">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </Link>

              {actions}

              <Link
                href="/events"
                className="hidden sm:inline-flex h-9 items-center rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE] whitespace-nowrap shrink-0"
              >
                Public Portal
              </Link>
            </div>
          </div>
        </header>

        <div ref={mainScrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
          {syncError && (
            <div className="no-print border-b border-[#B91C1C]/30 bg-[#FEF2F2] px-4 sm:px-6 py-3">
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
            <div className="no-print border-b border-[#B45309]/30 bg-[#FFFBEB] px-4 sm:px-6 py-3">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#92400E]">
                  A designated Super Admin email is configured, and your signed-in account ({firebaseUser.email}) does not match it. Sign in with the designated administrator account.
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
            <div className="no-print border-b border-[#D29F58]/40 bg-[#F3E7CE] px-4 sm:px-6 py-3">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[#1E1617]">
                  No Super Admin is assigned yet in this ORIVA instance. Provision initial Super Admin stewardship and Digital ID for your verified account ({firebaseUser.email}).
                </p>
                <button
                  type="button"
                  disabled={claimingAdmin}
                  onClick={handleClaimSuperAdmin}
                  className="rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  {claimingAdmin ? 'Provisioning...' : 'Provision Initial Super Admin'}
                </button>
              </div>
            </div>
          )}

          <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            {children}
          </main>
        </div>
      </div>

      {/* Global Permission-Aware Search Modal */}
      {searchOpen && (
        <div
          className="no-print fixed inset-0 z-[80] flex items-start justify-center bg-[#1E1617]/50 p-4 pt-16 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Global workspace search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-2xl">
            <div className="flex items-center gap-3 border-b border-[#E3D4B7] px-4 py-3">
              <Search className="h-4 w-4 text-[#8A112C]" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  if (val.trim().length < 2) {
                    setSearchResults([]);
                  }
                }}
                placeholder="Search members, departments, tasks, events, tickets, applications, documents..."
                className="flex-1 bg-transparent text-sm text-[#1E1617] placeholder:text-[#5E514F] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="rounded-md p-1 text-[#5E514F] hover:bg-[#F3E7CE]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto p-3">
              {searchQuery.trim().length < 2 ? (
                <p className="px-3 py-6 text-center text-xs text-[#5E514F]">
                  Type at least 2 characters to search records authorized for your account.
                </p>
              ) : searching ? (
                <p className="px-3 py-6 text-center text-xs text-[#5E514F]">
                  Searching authorized records...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-[#5E514F]">
                  No matching records found for &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-[#E3D4B7]">
                  {searchResults.map((item) => (
                    <Link
                      key={`${item.type}-${item.id}`}
                      href={item.href}
                      onClick={() => setSearchOpen(false)}
                      className="flex items-center justify-between gap-4 rounded-lg px-3 py-2.5 transition-colors hover:bg-[#FAF1DF]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#1E1617]">{item.title}</p>
                        <p className="truncate text-xs text-[#5E514F]">{item.subtitle}</p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-medium capitalize text-[#8A112C]">
                        {item.type}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
