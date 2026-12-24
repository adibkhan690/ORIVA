'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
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

const sidebarCollapsedListeners = new Set<() => void>();

function subscribeSidebarCollapsed(listener: () => void) {
  sidebarCollapsedListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === SIDEBAR_COLLAPSED_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    sidebarCollapsedListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function getSidebarCollapsedSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function getSidebarCollapsedServerSnapshot(): boolean {
  return false;
}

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
    <div className="mx-auto max-w-xl rounded-xl border border-[#9B2C2C]/30 bg-[#FFFCF7] p-8 text-center space-y-4">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#FBF2F1] text-[#9B2C2C]">
        <ShieldAlert className="h-6 w-6" />
      </div>
      <div className="space-y-1.5">
        <h2 className="font-display text-xl font-bold text-[#282321]">{title}</h2>
        <p className="text-sm leading-relaxed text-[#665E59]">{body}</p>
      </div>
      <div className="pt-2">
        <Link
          href="/dashboard"
          className="inline-flex items-center justify-center rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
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
    isHrHead,
    headedDepartments,
    hasPermission,
    refreshSession,
    signOut,
    authFetch,
  } = useAuth();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarCollapsed = useSyncExternalStore(
    subscribeSidebarCollapsed,
    getSidebarCollapsedSnapshot,
    getSidebarCollapsedServerSnapshot
  );
  const [sidebarTransitionReady, setSidebarTransitionReady] = useState(false);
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
  const searchSeqRef = useRef(0);

  // Gate sidebar width transition until after initial paint so persisted collapsed state never animates shrinking on reload
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setSidebarTransitionReady(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const toggleSidebarCollapsed = () => {
    const next = !sidebarCollapsed;
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage access errors
    }
    sidebarCollapsedListeners.forEach((listener) => listener());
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

  // Lock background body scroll & handle Escape / resize to desktop when mobile drawer is open
  useEffect(() => {
    if (!sidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    const mq = window.matchMedia('(min-width: 1024px)');
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    mq.addEventListener('change', onMqChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      mq.removeEventListener('change', onMqChange);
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
    if (!searchOpen) return;
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 30);
    return () => window.clearTimeout(focusTimer);
  }, [searchOpen]);

  // Execute global search when query changes (guarded against stale out-of-order responses)
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      searchSeqRef.current += 1;
      return;
    }
    const seq = ++searchSeqRef.current;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await authFetch(`/api/dashboard/search?q=${encodeURIComponent(trimmed)}`);
        if (seq !== searchSeqRef.current) return;
        if (res.ok) {
          const data = await res.json();
          if (seq === searchSeqRef.current) {
            setSearchResults(data.results || []);
          }
        }
      } catch {
        if (seq === searchSeqRef.current) {
          setSearchResults([]);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [searchQuery, searchOpen, authFetch]);

  if (loading || !firebaseUser || !firebaseUser.emailVerified) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F4ED] px-6">
        <div className="flex flex-col items-center space-y-3 text-center">
          <OrivaLogo variant="auth" showWordmark={false} />
          <p className="font-display text-lg font-semibold text-[#571C2C]">ORIVA</p>
          <p className="text-sm text-[#665E59]">Verifying authenticated session...</p>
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
  if (
    isSuperAdmin ||
    isHrHead ||
    hasPermission('roles.view') ||
    hasPermission('members.view') ||
    (role === 'department_head' && headedDepartments.length > 0)
  ) {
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
          className={`flex shrink-0 items-center border-b border-[#DDD4C6] py-3.5 ${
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
              <span className="text-[11px] font-medium text-[#82612E] truncate max-w-[100px]">
                {ROLE_LABELS[role]}
              </span>
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59] hover:bg-[#E5DDD1] hover:text-[#282321]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Collapse / Expand Toggle */}
        {!isMobile && (
          <div className={`shrink-0 border-b border-[#DDD4C6]/75 px-2.5 py-2 ${collapsed ? 'flex justify-center' : 'flex justify-end'}`}>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={collapsed ? 'Expand sidebar navigation' : 'Collapse sidebar navigation'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#DDD4C6] bg-[#FFFCF7] px-2 text-[11px] font-medium text-[#665E59] hover:bg-[#E5DDD1] hover:text-[#282321]"
            >
              {collapsed ? (
                <ChevronRight className="h-3.5 w-3.5 text-[#571C2C]" />
              ) : (
                <>
                  <ChevronLeft className="h-3.5 w-3.5 text-[#571C2C]" />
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
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    if (isMobile) setSidebarOpen(false);
                  }}
                  className={`group relative flex items-center rounded-lg py-2.5 text-sm font-medium ${
                    collapsed ? 'justify-center px-2' : 'gap-3 px-3'
                  } ${
                    active
                      ? 'bg-[#571C2C] text-[#FFFCF7] shadow-[0_1px_3px_rgba(56,18,31,0.22)]'
                      : 'text-[#665E59] hover:bg-[#E5DDD1]/80 hover:text-[#282321]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                      active ? 'text-[#FFFCF7]' : 'text-[#7D746D] group-hover:text-[#571C2C]'
                    }`}
                  />
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    collapsed ? (
                      <span
                        aria-label={`${item.badgeCount} unread`}
                        className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#C47760]"
                      />
                    ) : (
                      <span
                        className={`font-mono text-[11px] font-semibold tabular-nums ${
                          active ? 'text-[#FFFCF7]' : 'text-[#571C2C]'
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
            <div className="space-y-1 border-t border-[#DDD4C6] pt-4">
              {!collapsed && (
                <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-[#72283D]">
                  Administration
                </p>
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
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      if (isMobile) setSidebarOpen(false);
                    }}
                    className={`group flex items-center rounded-lg py-2.5 text-sm font-medium ${
                      collapsed ? 'justify-center px-2' : 'gap-3 px-3'
                    } ${
                      active
                        ? 'bg-[#72283D] text-[#FFFCF7] shadow-[0_1px_3px_rgba(56,18,31,0.2)]'
                        : 'text-[#665E59] hover:bg-[#E5DDD1]/80 hover:text-[#282321]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors duration-150 ${
                        active ? 'text-[#FFFCF7]' : 'text-[#7D746D] group-hover:text-[#72283D]'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          )}
        </nav>

        {/* Pinned Account & Sign Out Footer */}
        <div
          className={`shrink-0 border-t border-[#DDD4C6] bg-[#EEE7DD] ${
            collapsed ? 'p-2 flex flex-col items-center gap-2' : 'space-y-3 p-4'
          }`}
        >
          {!collapsed && (
            <div className="px-1">
              <p className="truncate text-sm font-medium text-[#282321]">
                {profile?.full_name || firebaseUser.displayName || 'Verified User'}
              </p>
              <p className="truncate text-xs text-[#665E59]">{firebaseUser.email}</p>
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
            className={`flex items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] py-2 text-sm font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#F8F4ED] ${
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
    <div className="oriva-print-root flex h-[100dvh] w-full overflow-hidden bg-[#F8F4ED] text-[#282321] lg:h-screen">
      {/* Stationary Full-Height Collapsible Desktop Sidebar */}
      <aside
        className={`no-print hidden shrink-0 border-r border-[#DDD4C6] bg-[#EEE7DD]/95 ${
          sidebarTransitionReady ? 'transition-[width] duration-200 ease-out' : ''
        } lg:flex lg:h-screen lg:flex-col ${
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
            className="oriva-modal-overlay fixed inset-0 bg-[#282321]/45 backdrop-blur-[2px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="oriva-drawer-panel relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[#DDD4C6] bg-[#EEE7DD] shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}

      {/* Independently Scrolling Main Workspace Pane */}
      <div className="oriva-print-root flex h-[100dvh] min-w-0 flex-1 flex-col overflow-hidden lg:h-screen">
        <header className="no-print shrink-0 border-b border-[#DDD4C6] bg-[#F8F4ED]/95 backdrop-blur-sm shadow-[0_1px_2px_rgba(40,35,33,0.03)]">
          <div
            className="h-[2px] w-full bg-[#571C2C]"
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] text-[#282321] hover:bg-[#EEE7DD] lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                {breadcrumb && (
                  <p className="truncate text-[11px] sm:text-xs text-[#665E59]">{breadcrumb}</p>
                )}
                <h1 className="truncate font-display text-base sm:text-lg font-semibold text-[#282321]">
                  {title}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Global workspace search"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 sm:px-3 text-xs font-medium text-[#665E59] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#EEE7DD] hover:text-[#282321]"
              >
                <Search className="h-3.5 w-3.5 text-[#571C2C]" />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden md:inline-block rounded border border-[#DDD4C6] bg-[#F8F4ED] px-1.5 py-0.5 font-mono text-[10px] text-[#665E59]">
                  Ctrl K
                </kbd>
              </button>

              <Link
                href="/dashboard/notifications"
                aria-label="Notification Centre"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 text-xs font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#EEE7DD]"
              >
                <Bell className="h-3.5 w-3.5 text-[#571C2C]" />
                {unreadNotificationsCount > 0 && (
                  <span className="font-mono text-[11px] font-semibold text-[#571C2C] tabular-nums">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </Link>

              {actions}

              <Link
                href="/events"
                className="hidden sm:inline-flex h-9 items-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#EEE7DD] whitespace-nowrap shrink-0"
              >
                Public Portal
              </Link>
            </div>
          </div>
        </header>

        <div ref={mainScrollRef} className="oriva-print-root flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
          {syncError && (
            <div className="no-print border-b border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 sm:px-6 py-3">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-[#9B2C2C]">Database Sync Issue</p>
                  <p className="text-xs text-[#9B2C2C]">{syncError}</p>
                </div>
                <button
                  type="button"
                  disabled={retryingSync}
                  onClick={handleRetrySync}
                  className="rounded-lg bg-[#9B2C2C] px-3.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#571C2C] disabled:opacity-60"
                >
                  {retryingSync ? 'Retrying...' : 'Retry Sync'}
                </button>
              </div>
            </div>
          )}

          {!syncError && superAdminEmailMismatch && (
            <div className="no-print border-b border-[#8A5618]/30 bg-[#FAF4E8] px-4 sm:px-6 py-3">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#8A5618]">
                  A designated Super Admin email is configured, and your signed-in account ({firebaseUser.email}) does not match it. Sign in with the designated administrator account.
                </p>
                <button
                  type="button"
                  disabled={retryingSync}
                  onClick={handleRetrySync}
                  className="rounded-lg border border-[#8A5618]/40 bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#8A5618] hover:bg-[#EEE7DD] disabled:opacity-60"
                >
                  {retryingSync ? 'Checking...' : 'Re-check Role'}
                </button>
              </div>
            </div>
          )}

          {canClaimInitialSuperAdmin && (
            <div className="no-print border-b border-[#C5A36B]/40 bg-[#EEE7DD] px-4 sm:px-6 py-3">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[#282321]">
                  No Super Admin is assigned yet in this ORIVA instance. Provision initial Super Admin stewardship and Digital ID for your verified account ({firebaseUser.email}).
                </p>
                <button
                  type="button"
                  disabled={claimingAdmin}
                  onClick={handleClaimSuperAdmin}
                  className="rounded-lg bg-[#571C2C] px-3.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                >
                  {claimingAdmin ? 'Provisioning...' : 'Provision Initial Super Admin'}
                </button>
              </div>
            </div>
          )}

          <main key={pathname} className="oriva-page-enter mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            {children}
          </main>
        </div>
      </div>

      {/* Global Permission-Aware Search Modal */}
      {searchOpen && (
        <div
          className="oriva-modal-overlay no-print fixed inset-0 z-[80] flex items-start justify-center bg-[#282321]/50 p-4 pt-16 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Global workspace search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="oriva-modal-panel w-full max-w-2xl overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] shadow-[0_16px_40px_rgba(40,35,33,0.16)]">
            <div className="flex items-center gap-3 border-b border-[#DDD4C6] px-4 py-3.5">
              <Search className="h-4 w-4 text-[#571C2C]" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  if (val.trim().length < 2) {
                    searchSeqRef.current += 1;
                    setSearchResults([]);
                    setSearching(false);
                  }
                }}
                placeholder="Search members, departments, tasks, events, tickets, applications, documents..."
                className="flex-1 bg-transparent text-sm text-[#282321] placeholder:text-[#665E59] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="rounded-md p-1 text-[#665E59] hover:bg-[#EEE7DD]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto p-3">
              {searchQuery.trim().length < 2 ? (
                <p className="px-3 py-6 text-center text-xs text-[#665E59]">
                  Type at least 2 characters to search records authorized for your account.
                </p>
              ) : searching ? (
                <p className="px-3 py-6 text-center text-xs text-[#665E59]">
                  Searching authorized records...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-[#665E59]">
                  No matching records found for &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-[#DDD4C6]">
                  {searchResults.map((item) => (
                    <Link
                      key={`${item.type}-${item.id}`}
                      href={item.href}
                      onClick={() => setSearchOpen(false)}
                      className="flex items-center justify-between gap-4 rounded-lg px-3 py-2.5 transition-colors hover:bg-[#F8F4ED]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#282321]">{item.title}</p>
                        <p className="truncate text-xs text-[#665E59]">{item.subtitle}</p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-medium capitalize text-[#571C2C]">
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
