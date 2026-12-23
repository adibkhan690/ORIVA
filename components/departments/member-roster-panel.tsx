'use client';

import React, { useState } from 'react';
import {
  ArrowRightLeft,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hash,
  History,
  Instagram,
  Mail,
  Phone,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { StatusText } from '@/components/ui/status-text';
import type { DirectorySortMode, DirectoryStatusFilter } from '@/lib/department-directory';
import type { DeptMemberDetail } from '@/lib/types';

export interface DirectoryDataPayload {
  departmentId: string;
  items: DeptMemberDetail[];
  onLeaveMembers: DeptMemberDetail[];
  counts: {
    active: number;
    onLeave: number;
    formerOrInactive: number;
    total: number;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  statusFilter: DirectoryStatusFilter;
  sortBy: DirectorySortMode;
  canInspectMemberDetails: boolean;
}

interface MemberRosterPanelProps {
  departmentName: string;
  activeCount: number;
  pendingAppsCount: number;
  completedTasksCount: number;
  totalTasksCount: number;
  directoryData: DirectoryDataPayload | null;
  search: string;
  onSearchChange: (val: string) => void;
  statusFilter: DirectoryStatusFilter;
  onStatusFilterChange: (val: DirectoryStatusFilter) => void;
  sortBy: DirectorySortMode;
  onSortByChange: (val: DirectorySortMode) => void;
  onPageChange: (page: number) => void;
  canManageRoster?: boolean;
  onTransferMember?: (member: DeptMemberDetail) => void;
  onRemoveMember?: (member: DeptMemberDetail) => void;
}

function getInitials(name: string): string {
  const parts = (name || 'M').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export function MemberRosterPanel({
  departmentName,
  activeCount,
  pendingAppsCount,
  completedTasksCount,
  totalTasksCount,
  directoryData,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortByChange,
  onPageChange,
  canManageRoster = false,
  onTransferMember,
  onRemoveMember,
}: MemberRosterPanelProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showOnLeaveSection, setShowOnLeaveSection] = useState(true);

  const canInspectDetails = Boolean(directoryData?.canInspectMemberDetails);
  const items = directoryData?.items || [];
  const onLeaveMembers = directoryData?.onLeaveMembers || [];
  const counts = directoryData?.counts || { active: 0, onLeave: 0, formerOrInactive: 0, total: 0 };
  const pagination = directoryData?.pagination || {
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 1,
  };

  const toggleExpanded = (id: string) => {
    if (!canInspectDetails) return;
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderMemberRow = (m: DeptMemberDetail) => {
    const isExpanded = canInspectDetails && Boolean(expandedIds[m.id]);
    const panelId = `member-detail-panel-${m.id}`;

    return (
      <div key={m.id} className="py-3.5 first:pt-2 last:pb-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            {canInspectDetails && (
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={panelId}
                aria-label={`Toggle details for ${m.profile.full_name}`}
                onClick={() => toggleExpanded(m.id)}
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] text-[#571C2C] hover:bg-[#E9E1D5] focus:outline-none focus:ring-2 focus:ring-[#571C2C]/40"
              >
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-sm font-semibold text-[#282321] truncate">
                  {m.profile.full_name}
                </p>
                <span
                  className={`text-[11px] font-medium ${
                    m.hierarchy_rank === 1
                      ? 'text-[#571C2C]'
                      : m.hierarchy_rank <= 3
                        ? 'text-[#72283D]'
                        : m.hierarchy_rank === 5
                          ? 'text-[#8A5618]'
                          : 'text-[#665E59]'
                  }`}
                >
                  · {m.hierarchy_label}
                </span>
                {m.member_code && (
                  <span className="font-mono text-[11px] text-[#665E59] tabular-nums">
                    ({m.member_code})
                  </span>
                )}
              </div>

              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#665E59]">
                <span>{m.role_title}</span>
                {m.membership_status !== 'active' && (
                  <>
                    <span>·</span>
                    <StatusText status={m.membership_status} />
                  </>
                )}
                {canInspectDetails && m.profile.email && (
                  <>
                    <span>·</span>
                    <span className="truncate">{m.profile.email}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 pl-0 sm:pl-2">
            {canInspectDetails && (
              <button
                type="button"
                onClick={() => toggleExpanded(m.id)}
                className="text-xs font-medium text-[#571C2C] hover:underline"
              >
                {isExpanded ? 'Hide Details' : 'Details'}
              </button>
            )}
            {canManageRoster && onTransferMember && (
              <button
                type="button"
                onClick={() => onTransferMember(m)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#72283D] hover:underline"
              >
                <ArrowRightLeft className="h-3 w-3" />
                Transfer
              </button>
            )}
            {canManageRoster && onRemoveMember && (
              <button
                type="button"
                onClick={() => onRemoveMember(m)}
                className="text-xs font-medium text-[#9B2C2C] hover:underline"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        {/* Authorized Member Inspection Panel */}
        {isExpanded && canInspectDetails && (
          <div
            id={panelId}
            className="mt-3 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/75 p-4 space-y-4 sm:ml-10"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#571C2C]/30 bg-[#571C2C] font-display text-xs font-bold text-[#F8F4ED]">
                  {getInitials(m.profile.full_name)}
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#282321]">{m.profile.full_name}</p>
                  <p className="text-xs text-[#665E59]">
                    {m.profile.organization_title || m.role_title} · {departmentName}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <StatusText status={m.membership_status} />
                {m.tier && (
                  <span className="font-mono text-[11px] uppercase text-[#72283D]">
                    Tier: {m.tier}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <p className="font-medium text-[#571C2C]">Contact &amp; Identity</p>
                <p className="flex items-center gap-1.5 text-[#282321]">
                  <Mail className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span className="truncate">{m.profile.email || 'Not recorded'}</span>
                </p>
                <p className="flex items-center gap-1.5 text-[#282321]">
                  <Phone className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span className="font-mono">
                    {m.profile.phone || 'Not provided'}
                  </span>
                </p>
                <p className="flex items-center gap-1.5 text-[#282321]">
                  <Instagram className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span>{m.profile.instagram_handle || 'Not provided'}</span>
                </p>
                <p className="flex items-center gap-1.5 text-[#665E59]">
                  <Hash className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono">{m.member_code || 'No Member ID'}</span>
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="font-medium text-[#571C2C]">Governance &amp; Roles</p>
                <p className="flex items-center gap-1.5 text-[#282321]">
                  <Shield className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span>
                    {m.role_title} ({m.hierarchy_label})
                  </span>
                </p>
                <p className="flex items-center gap-1.5 text-[#665E59]">
                  <Calendar className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Joined{' '}
                    {m.joined_at ? new Date(m.joined_at).toLocaleDateString() : 'N/A'}
                  </span>
                </p>
                <div className="text-[#665E59]">
                  <span className="font-medium text-[#282321]">Assigned Roles: </span>
                  {m.assigned_roles && m.assigned_roles.length > 0
                    ? m.assigned_roles.join(', ')
                    : 'Standard Departmental Role'}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="font-medium text-[#571C2C]">Operational Summary</p>
                <p className="flex items-center gap-1.5 text-[#282321] tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span>
                    Attendance:{' '}
                    {m.attendance_summary
                      ? `${m.attendance_summary.rate_percent}% (${m.attendance_summary.present}P / ${m.attendance_summary.late}L / ${m.attendance_summary.absent}A)`
                      : 'No sessions'}
                  </span>
                </p>
                <p className="flex items-center gap-1.5 text-[#282321] tabular-nums">
                  <CheckSquare className="h-3.5 w-3.5 text-[#665E59] shrink-0" />
                  <span>
                    Tasks:{' '}
                    {m.task_summary
                      ? `${m.task_summary.completed}/${m.task_summary.total} done (${m.task_summary.overdue} overdue)`
                      : '0 assigned'}
                  </span>
                </p>
              </div>
            </div>

            {m.membership_history && m.membership_history.length > 0 && (
              <div className="border-t border-[#DDD4C6] pt-3 space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[#571C2C]">
                  <History className="h-3.5 w-3.5" />
                  Recent Membership History
                </p>
                <div className="space-y-1">
                  {m.membership_history.slice(0, 4).map((hist, idx) => (
                    <div
                      key={`${m.id}-hist-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#665E59]"
                    >
                      <span>
                        <strong className="text-[#282321]">
                          {hist.previous_status || 'new'} → {hist.new_status}
                        </strong>
                        {hist.reason ? ` — ${hist.reason}` : ''}
                      </span>
                      <span className="font-mono tabular-nums">
                        {new Date(hist.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
            <Users className="h-4 w-4 text-[#571C2C]" />
            {departmentName} Roster
          </h2>
          <p className="mt-0.5 text-xs text-[#665E59] tabular-nums">
            Active Verified: <strong className="text-[#571C2C]">{activeCount}</strong> · On Leave:{' '}
            <strong>{counts.onLeave}</strong> · Former/Inactive:{' '}
            <strong>{counts.formerOrInactive}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-48">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#665E59]" />
            <input
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search name, role, ID..."
              className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-3 py-1.5 text-xs text-[#282321]"
            />
          </div>
          <select
            aria-label="Member standing filter"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as DirectoryStatusFilter)}
            className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs text-[#282321]"
          >
            <option value="active">Active ({counts.active})</option>
            <option value="on_leave">On Leave ({counts.onLeave})</option>
            <option value="archived_former">Former / Inactive ({counts.formerOrInactive})</option>
            <option value="all">All ({counts.total})</option>
          </select>
          <select
            aria-label="Member sort order"
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as DirectorySortMode)}
            className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs text-[#282321]"
          >
            <option value="hierarchy_name">Role Hierarchy + Name</option>
            <option value="hierarchy_joined">Role Hierarchy + Join Date</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-center">
        <div>
          <p className="text-[11px] text-[#665E59]">Active Verified</p>
          <p className="font-mono text-base font-bold text-[#571C2C] tabular-nums">{activeCount}</p>
        </div>
        <div>
          <p className="text-[11px] text-[#665E59]">Pending Apps</p>
          <p className="font-mono text-base font-semibold text-[#282321] tabular-nums">
            {pendingAppsCount}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#665E59]">Dept Tasks Done</p>
          <p className="font-mono text-base font-semibold text-[#282321] tabular-nums">
            {completedTasksCount}/{totalTasksCount}
          </p>
        </div>
      </div>

      {!canInspectDetails && (
        <p className="text-[11px] text-[#665E59]">
          Contact info and personal history details are restricted to Super Admin and authorized HR officers.
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-[#665E59] py-6 text-center">
          No department members match the current filter.
        </p>
      ) : (
        <div className="divide-y divide-[#DDD4C6]">{items.map(renderMemberRow)}</div>
      )}

      {/* Pagination Bar */}
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-[#DDD4C6] pt-3 text-xs text-[#665E59]">
          <span className="tabular-nums">
            Page {pagination.page} of {pagination.totalPages} ({pagination.totalItems} shown)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => onPageChange(pagination.page - 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs font-medium text-[#282321] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => onPageChange(pagination.page + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs font-medium text-[#282321] disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Separated On Temporary Leave Section when viewing Active members */}
      {statusFilter === 'active' && onLeaveMembers.length > 0 && (
        <div className="border-t border-[#DDD4C6] pt-4 space-y-2">
          <button
            type="button"
            onClick={() => setShowOnLeaveSection((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#8A5618]"
          >
            <span>Members Currently on Temporary Leave ({onLeaveMembers.length})</span>
            {showOnLeaveSection ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
          {showOnLeaveSection && (
            <div className="divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50 px-3">
              {onLeaveMembers.map(renderMemberRow)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
