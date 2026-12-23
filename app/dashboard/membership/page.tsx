'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  History,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { StatusText } from '@/components/ui/status-text';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  COUNTRY_CALLING_CODES,
  hasNonWhitespaceText,
  normalizeInstagramAccount,
  normalizePhoneNumber,
  type EligibilityResult,
} from '@/lib/validation/membership';
import type {
  ApplicationCircular,
  Department,
  MembershipApplication,
  MembershipHistoryRecord,
  MembershipRequestRecord,
} from '@/lib/types';

interface DeptMembershipRow {
  id: string;
  role_title: string;
  joined_at: string;
  department?: { id: string; name: string; slug: string; status?: string } | null;
}

interface AssignedRoleRow {
  id: string;
  custom_role?: { id: string; name: string; slug: string; description: string } | null;
}

const APP_STEPS = [
  'Personal Info',
  'Contact Info',
  'Background',
  'Skills & Time',
  'Department',
  'CV (Optional)',
  'Review & Submit',
];

export default function DashboardMembershipPage() {
  const { profile, membership, role, accountState, authFetch, refreshSession, firebaseUser } = useAuth();
  const notify = useNotify();

  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deptMemberships, setDeptMemberships] = useState<DeptMembershipRow[]>([]);
  const [assignedRoles, setAssignedRoles] = useState<AssignedRoleRow[]>([]);
  const [history, setHistory] = useState<MembershipHistoryRecord[]>([]);
  const [requests, setRequests] = useState<MembershipRequestRecord[]>([]);
  const [openCirculars, setOpenCirculars] = useState<ApplicationCircular[]>([]);
  const [selectedCircularId, setSelectedCircularId] = useState('');
  const [eligibility, setEligibility] = useState<EligibilityResult | null>(null);
  const [loading, setLoading] = useState(true);

  // 7-step Application State
  const [step, setStep] = useState(0);
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState<string | null>(null);
  const fullName = fullNameDraft ?? profile?.full_name ?? '';
  const email = emailDraft ?? profile?.email ?? firebaseUser?.email ?? '';
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [cityCountry, setCityCountry] = useState('');
  const [phoneCountryCode, setPhoneCountryCode] = useState('+880');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [instagramInput, setInstagramInput] = useState('');
  const [educationBackground, setEducationBackground] = useState('');
  const [currentOccupation, setCurrentOccupation] = useState('');
  const [skills, setSkills] = useState('');
  const [availabilityHours, setAvailabilityHours] = useState('');
  const [preferredDeptId, setPreferredDeptId] = useState('');
  const [motivation, setMotivation] = useState('');
  const [experience, setExperience] = useState('');
  const [cvOptionalPath, setCvOptionalPath] = useState('');
  const [docPaths, setDocPaths] = useState<string[]>([]);
  const [accuracyConfirmed, setAccuracyConfirmed] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [submittingApp, setSubmittingApp] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<MembershipApplication | null>(null);

  // Membership Services State
  const [activeServiceTab, setActiveServiceTab] = useState<
    'leave' | 'extension' | 'resignation' | 'rejoining'
  >('leave');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveReturnDate, setLeaveReturnDate] = useState('');
  const [leaveExplanation, setLeaveExplanation] = useState('');
  const [leaveDocPath, setLeaveDocPath] = useState('');

  const [extReason, setExtReason] = useState('');
  const [extReturnDate, setExtReturnDate] = useState('');
  const [extExplanation, setExtExplanation] = useState('');

  const [resignReason, setResignReason] = useState('');
  const [resignEffectiveDate, setResignEffectiveDate] = useState('');
  const [resignExplanation, setResignExplanation] = useState('');

  const [rejoinReason, setRejoinReason] = useState('');
  const [rejoinDeptId, setRejoinDeptId] = useState('');
  const [rejoinExplanation, setRejoinExplanation] = useState('');

  const [serviceSubmitting, setServiceSubmitting] = useState(false);
  const [confirmServiceAction, setConfirmServiceAction] = useState<
    'temporary_leave' | 'leave_extension' | 'resignation' | 'rejoining' | null
  >(null);

  const loadData = useCallback(async () => {
    try {
      const [appRes, svcRes, pubRes, circRes] = await Promise.all([
        authFetch('/api/applications?scope=mine'),
        authFetch('/api/membership/services'),
        fetch('/api/public/overview'),
        authFetch('/api/circulars'),
      ]);
      const [appData, svcData, pubData, circData] = await Promise.all([
        appRes.json(),
        svcRes.json(),
        pubRes.json(),
        circRes.json().catch(() => ({})),
      ]);
      if (Array.isArray(appData.applications)) setApplications(appData.applications);
      if (svcData.eligibility) setEligibility(svcData.eligibility);
      else if (appData.eligibility) setEligibility(appData.eligibility);

      if (Array.isArray(svcData.departmentMemberships)) {
        setDeptMemberships(svcData.departmentMemberships);
      }
      if (Array.isArray(svcData.assignedRoles)) setAssignedRoles(svcData.assignedRoles);
      if (Array.isArray(svcData.history)) setHistory(svcData.history);
      if (Array.isArray(svcData.requests)) setRequests(svcData.requests);

      if (Array.isArray(svcData.departments) && svcData.departments.length > 0) {
        setDepartments(svcData.departments);
      } else if (Array.isArray(pubData.departments)) {
        setDepartments(pubData.departments);
      }
      if (Array.isArray(circData.circulars)) {
        const activeCirculars = (circData.circulars as ApplicationCircular[]).filter(
          (c) => c.status === 'open'
        );
        setOpenCirculars(activeCirculars);
        if (activeCirculars.length > 0) {
          setSelectedCircularId((prev) => {
            const nextId =
              prev && activeCirculars.some((c) => c.id === prev) ? prev : activeCirculars[0].id;
            const matched = activeCirculars.find((c) => c.id === nextId);
            if (matched?.department_id) {
              setPreferredDeptId(matched.department_id);
            }
            return nextId;
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, loadData]);

  useOrivaRealtime(
    ['membership_applications', 'memberships', 'membership_requests', 'membership_history'],
    () => {
      void loadData();
      void refreshSession(false);
    },
    Boolean(firebaseUser?.emailVerified)
  );

  // Sync default service tab when membership status changes
  const memStatus = membership?.status || '';
  useEffect(() => {
    void Promise.resolve().then(() => {
      if (memStatus === 'on_leave') setActiveServiceTab('extension');
      else if (['former_member', 'inactive', 'expired'].includes(memStatus)) {
        setActiveServiceTab('rejoining');
      } else {
        setActiveServiceTab('leave');
      }
    });
  }, [memStatus]);

  const handleUploadFile = async (file: File, target: 'cv' | 'extra' | 'leave_doc') => {
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'application-documents');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document upload failed.');

      if (target === 'cv') {
        setCvOptionalPath(data.path);
      } else if (target === 'leave_doc') {
        setLeaveDocPath(data.path);
      } else {
        setDocPaths((prev) => [...prev, data.path]);
      }
      notify.success('Document uploaded', file.name);
    } catch (err) {
      notify.error('Upload failed', err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const validateStep = (targetStep: number): boolean => {
    const errs: Record<string, string> = {};
    if (targetStep === 0 || targetStep === 6) {
      if (!hasNonWhitespaceText(fullName, 2)) {
        errs.fullName = 'Full name is mandatory (min. 2 characters).';
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        errs.email = 'A valid email address is mandatory.';
      }
      if (!dateOfBirth) {
        errs.dateOfBirth = 'Date of birth is mandatory.';
      }
      if (!hasNonWhitespaceText(cityCountry, 2)) {
        errs.cityCountry = 'City and country are mandatory.';
      }
    }
    if (targetStep === 1 || targetStep === 6) {
      const phoneCheck = normalizePhoneNumber(phoneCountryCode, phoneNumber);
      if (!phoneCheck.valid) {
        errs.phoneNumber = phoneCheck.error || 'Valid contact phone number is mandatory.';
      }
      const ig = normalizeInstagramAccount(instagramInput);
      if (!ig.valid) {
        errs.instagramInput = ig.error || 'Valid Instagram account is mandatory.';
      }
    }
    if (targetStep === 2 || targetStep === 6) {
      if (!hasNonWhitespaceText(educationBackground, 2)) {
        errs.educationBackground = 'Educational background is mandatory.';
      }
      if (!hasNonWhitespaceText(currentOccupation, 2)) {
        errs.currentOccupation = 'Current occupation or role is mandatory.';
      }
    }
    if (targetStep === 3 || targetStep === 6) {
      if (!hasNonWhitespaceText(skills, 2)) {
        errs.skills = 'Skills and competencies are mandatory.';
      }
      if (!hasNonWhitespaceText(availabilityHours, 1)) {
        errs.availabilityHours = 'Weekly availability is mandatory.';
      }
    }
    if (targetStep === 4 || targetStep === 6) {
      const selectedCircular =
        openCirculars.find((c) => c.id === selectedCircularId) || openCirculars[0] || null;
      const lockedDept = selectedCircular?.department_id || null;
      if (!(lockedDept || preferredDeptId)) {
        errs.preferredDepartmentId = 'Preferred department selection is mandatory.';
      }
      if (!hasNonWhitespaceText(motivation, 10)) {
        errs.motivation = 'Statement of motivation must be at least 10 characters.';
      }
      if (!hasNonWhitespaceText(experience, 5)) {
        errs.experienceSummary = 'Relevant experience summary is mandatory (min. 5 characters).';
      }
    }
    if (targetStep === 6 && !accuracyConfirmed) {
      errs.accuracyConfirmed = 'Please confirm that all submitted details are accurate.';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleNextStep = () => {
    if (validateStep(step)) {
      setStep((prev) => Math.min(APP_STEPS.length - 1, prev + 1));
    } else {
      notify.warning('Required fields missing', 'Please complete all mandatory fields marked with *.');
    }
  };

  const handleSubmitApp = async (action: 'save_draft' | 'submit') => {
    if (action === 'submit' && !validateStep(6)) {
      notify.error('Validation error', 'Please complete all mandatory fields before submitting.');
      return;
    }
    const activeCircular =
      openCirculars.find((c) => c.id === selectedCircularId) || openCirculars[0] || null;
    const effectivePreferredDeptId = activeCircular?.department_id || preferredDeptId || null;

    setSubmittingApp(true);
    try {
      const res = await authFetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingDraftId,
          circularId: activeCircular?.id || null,
          fullName,
          email,
          dateOfBirth,
          cityCountry,
          phoneCountryCode,
          phoneNumber,
          instagramInput,
          educationBackground,
          currentOccupation,
          skills,
          availabilityHours,
          preferredDepartmentId: effectivePreferredDeptId,
          motivation,
          experienceSummary: experience,
          cvOptionalPath,
          documentPaths: docPaths,
          accuracyConfirmed,
          action,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        notify.error('Application failed', data.error || 'Please check required fields.');
      } else {
        notify.success(
          action === 'submit' ? 'Application submitted successfully' : 'Draft saved',
          action === 'submit'
            ? 'Your membership application has been queued for administrative review.'
            : 'Your progress has been saved.'
        );
        if (action === 'submit') {
          setEditingDraftId(undefined);
          setStep(0);
          setMotivation('');
          setExperience('');
          setCvOptionalPath('');
          setDocPaths([]);
          setAccuracyConfirmed(false);
        } else if (data.application?.id) {
          setEditingDraftId(data.application.id);
        }
        await loadData();
      }
    } catch {
      notify.error('Network connection error', 'Please try submitting again.');
    } finally {
      setSubmittingApp(false);
    }
  };

  const resumeDraft = (app: MembershipApplication) => {
    setEditingDraftId(app.id);
    setFullNameDraft(app.full_name);
    setEmailDraft(app.email);
    setDateOfBirth(app.date_of_birth || '');
    setCityCountry(app.city_country || '');
    const rawPhone = (app.phone || '').trim();
    const matchedCode = COUNTRY_CALLING_CODES.find((c) => rawPhone.startsWith(c.code));
    if (matchedCode) {
      setPhoneCountryCode(matchedCode.code);
      setPhoneNumber(rawPhone.slice(matchedCode.code.length));
    } else {
      setPhoneCountryCode('+880');
      setPhoneNumber(rawPhone);
    }
    setInstagramInput(app.instagram_input || app.instagram_handle || '');
    setEducationBackground(app.education_background || '');
    setCurrentOccupation(app.current_occupation || '');
    setSkills(app.skills || '');
    setAvailabilityHours(app.availability_hours || '');
    setPreferredDeptId(app.preferred_department_id || '');
    setMotivation(app.motivation || '');
    setExperience(app.experience_summary || '');
    setCvOptionalPath(app.cv_optional_path || '');
    setDocPaths(app.document_paths || []);
    setAccuracyConfirmed(Boolean(app.accuracy_confirmed));
    setStep(0);
  };

  const handleWithdraw = async () => {
    if (!withdrawTarget) return;
    const res = await authFetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: withdrawTarget.id,
        action: 'withdraw',
      }),
    });
    if (res.ok) {
      notify.info('Application withdrawn', 'Your application has been withdrawn.');
      setWithdrawTarget(null);
      await loadData();
    } else {
      notify.error('Could not withdraw', 'Unable to withdraw application.');
    }
  };

  const handleRequestRenewal = async () => {
    const res = await authFetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: profile?.full_name || fullName || 'Member',
        requestRenewal: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      notify.success('Renewal requested', 'Membership renewal submitted to the Approvals Hub.');
      await Promise.all([refreshSession(false), loadData()]);
    } else {
      notify.error('Renewal failed', data.error || 'Unable to submit renewal request.');
    }
  };

  const submitServiceRequest = async (
    requestType: 'temporary_leave' | 'leave_extension' | 'resignation' | 'rejoining'
  ) => {
    setServiceSubmitting(true);
    try {
      let payload: Record<string, unknown> = { requestType };
      if (requestType === 'temporary_leave') {
        payload = {
          requestType,
          reason: leaveReason,
          startDate: leaveStartDate,
          expectedReturnDate: leaveReturnDate,
          additionalExplanation: leaveExplanation,
          supportingDocPath: leaveDocPath,
        };
      } else if (requestType === 'leave_extension') {
        payload = {
          requestType,
          reason: extReason,
          expectedReturnDate: extReturnDate,
          additionalExplanation: extExplanation,
        };
      } else if (requestType === 'resignation') {
        payload = {
          requestType,
          reason: resignReason,
          effectiveDate: resignEffectiveDate,
          additionalExplanation: resignExplanation,
        };
      } else {
        payload = {
          requestType,
          reason: rejoinReason,
          requestedDepartmentId: rejoinDeptId,
          additionalExplanation: rejoinExplanation,
        };
      }

      const res = await authFetch('/api/membership/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Request rejected', data.error || 'Could not submit request.');
      } else {
        notify.success(
          'Request submitted',
          'Your membership service request has been sent to Super Admin for review.'
        );
        setLeaveReason('');
        setLeaveStartDate('');
        setLeaveReturnDate('');
        setLeaveExplanation('');
        setLeaveDocPath('');
        setExtReason('');
        setExtReturnDate('');
        setExtExplanation('');
        setResignReason('');
        setResignEffectiveDate('');
        setResignExplanation('');
        setRejoinReason('');
        setRejoinExplanation('');
        await Promise.all([loadData(), refreshSession(false)]);
      }
    } catch {
      notify.error('Network connection error', 'Please try submitting again.');
    } finally {
      setServiceSubmitting(false);
      setConfirmServiceAction(null);
    }
  };

  const phonePreview = normalizePhoneNumber(phoneCountryCode, phoneNumber);
  const igPreview = normalizeInstagramAccount(instagramInput);

  const canUseLeaveServices =
    membership && ['active', 'pending_renewal', 'on_leave', 'resignation_pending'].includes(membership.status);
  const canUseRejoinService =
    membership && ['former_member', 'inactive', 'expired', 'rejoining_pending'].includes(membership.status);

  return (
    <WorkspaceShell title="Membership & Lifecycle Portal" breadcrumb="ORIVA / Workspace / Membership">
      <div className="space-y-8">
        {/* Separated Centralized Account, Digital ID & Restriction Status Summary */}
        {accountState && (
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
              <div>
                <p className="text-[#665E59]">Account Classification</p>
                <div className="mt-1">
                  <StatusText status={accountState.accountClassification} />
                </div>
              </div>
              <div>
                <p className="text-[#665E59]">Customer Entitlement</p>
                <p className="mt-1 font-medium text-[#282321]">
                  {accountState.isGuestCustomer ? 'Guest Customer Active' : 'None'}
                </p>
              </div>
              <div>
                <p className="text-[#665E59]">Membership Standing</p>
                <div className="mt-1">
                  <StatusText status={accountState.membershipStatus} />
                </div>
              </div>
              <div>
                <p className="text-[#665E59]">Digital ORIVA ID Status</p>
                <div className="mt-1">
                  <StatusText status={accountState.digitalIdStatus} />
                </div>
              </div>
              <div>
                <p className="text-[#665E59]">Account Restriction</p>
                <div className="mt-1">
                  <StatusText status={accountState.restrictionStatus} />
                </div>
              </div>
            </div>

            {accountState.restrictionStatus !== 'normal' && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] p-3 text-xs text-[#7D2020]">
                <strong>Access Notice:</strong>{' '}
                {accountState.restrictionReason || 'Your account currently has an administrative restriction applied.'}
                {accountState.restrictionExpiresAt && (
                  <span className="ml-1 font-mono">
                    (Scheduled lift: {new Date(accountState.restrictionExpiresAt).toLocaleString()})
                  </span>
                )}
              </div>
            )}

            {accountState.digitalIdStatus === 'on_hold' && (
              <div className="rounded-lg border border-[#C5A36B]/50 bg-[#F8F4ED] p-3 text-xs text-[#665E59]">
                <strong className="text-[#571C2C]">3-Month Digital ORIVA ID Hold Active:</strong>{' '}
                Your original credential (<span className="font-mono">{accountState.memberCode}</span>) is reserved for rejoining
                {accountState.holdDaysRemaining !== null
                  ? ` with ${accountState.holdDaysRemaining} day(s) remaining`
                  : ''}
                {accountState.holdExpiresAt
                  ? ` (until ${new Date(accountState.holdExpiresAt).toLocaleDateString()}).`
                  : '.'}{' '}
                Your Guest Customer ticket &amp; order access remains independently available.
              </div>
            )}

            {accountState.digitalIdStatus === 'retired' && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#F8F4ED] p-3 text-xs text-[#665E59]">
                <strong className="text-[#9B2C2C]">Digital ORIVA ID Retired:</strong>{' '}
                The 3-month post-resignation hold window for <span className="font-mono">{accountState.memberCode}</span> has expired and the ID is archived for audit preservation. Your historical contribution and Guest Customer records remain intact.
              </div>
            )}
          </section>
        )}

        {/* Current Standing & Digital ORIVA ID Summary */}
        {membership && (
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-[#9C4E39]">
                  {role === 'super_admin' ? 'Executive Super Admin Credential' : 'Membership Standing'}
                </p>
                <h2 className="font-display text-xl font-bold text-[#282321]">
                  Digital ORIVA ID{' '}
                  <span className="font-mono text-[#571C2C] tabular-nums">
                    {membership.member_code}
                  </span>
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#665E59]">
                  <StatusText status={membership.status} />
                  <span aria-hidden="true">·</span>
                  <span>Tier: {membership.tier}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Joined {new Date(membership.joined_at).toLocaleDateString()}
                  </span>
                  {membership.expires_at && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Expires {new Date(membership.expires_at).toLocaleDateString()}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/dashboard/id-card"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#571C2C]" />
                  <span>View Digital ID Card</span>
                </Link>
                {role !== 'super_admin' &&
                  membership.renewal_enabled &&
                  ['active', 'expired'].includes(membership.status) && (
                    <button
                      type="button"
                      onClick={handleRequestRenewal}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Request Renewal</span>
                    </button>
                  )}
                {membership.status === 'pending_renewal' && (
                  <span className="text-xs font-medium text-[#82612E]">
                    Renewal submitted — awaiting admin approval in Approvals Hub
                  </span>
                )}
              </div>
            </div>

            {(deptMemberships.length > 0 || assignedRoles.length > 0) && (
              <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 sm:grid-cols-2 text-xs">
                <div>
                  <p className="font-medium text-[#282321]">Assigned Departments</p>
                  {deptMemberships.length === 0 ? (
                    <p className="mt-1 text-[#665E59]">No active department assignment.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-[#665E59]">
                      {deptMemberships.map((dm) => (
                        <li key={dm.id}>
                          {dm.department?.name || 'Department'} — {dm.role_title}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="font-medium text-[#282321]">Organizational Roles</p>
                  {assignedRoles.length === 0 ? (
                    <p className="mt-1 text-[#665E59]">Standard Role ({role.replace('_', ' ')})</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-[#665E59]">
                      {assignedRoles.map((ar) => (
                        <li key={ar.id}>{ar.custom_role?.name || 'Assigned Role'}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Eligibility Gate OR Multi-Step Application Form */}
        {role === 'super_admin' ? (
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-2">
            <h2 className="font-display text-lg font-semibold text-[#282321]">
              Super Admin Provisioned Verification
            </h2>
            <p className="text-sm text-[#665E59]">
              Your Super Admin account is automatically verified through secure server-side
              provisioning and does not require submitting membership applications.
            </p>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-7">
              {eligibility && !eligibility.eligibleForNewApplication ? (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-3">
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#571C2C]" />
                    <div className="space-y-1">
                      <h2 className="font-display text-lg font-semibold text-[#282321]">
                        {eligibility.reasonCode === 'applications_disabled'
                          ? 'Membership Applications Temporarily Paused'
                          : eligibility.reasonCode === 'no_open_circular'
                            ? 'No Open Application Circular'
                            : eligibility.reasonCode === 'active_guest_customer'
                              ? 'Active Guest Customer Event Access'
                              : eligibility.reasonCode === 'reapplication_blocked'
                                ? 'Reapplication Window Not Open Yet'
                                : 'Standard Membership Application Unavailable'}
                      </h2>
                      <p className="text-sm text-[#665E59]">{eligibility.message}</p>
                    </div>
                  </div>
                </section>
              ) : (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
                  {openCirculars.length > 0 && (() => {
                    const currentCircular =
                      openCirculars.find((c) => c.id === selectedCircularId) || openCirculars[0];
                    const fixedDeptName =
                      currentCircular?.department?.name ||
                      departments.find((d) => d.id === currentCircular?.department_id)?.name ||
                      '';
                    return (
                      <div className="rounded-lg border border-[#C5A36B]/50 bg-[#F8F4ED] p-3.5 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#571C2C]">
                            Open Application Circular
                          </span>
                          <StatusText status="open" />
                        </div>
                        {openCirculars.length === 1 ? (
                          <p className="text-[#282321]">
                            <strong>{openCirculars[0].title}</strong>
                            {(openCirculars[0].custom_category || openCirculars[0].recruitment_cycle) && (
                              <span className="ml-2 text-[#571C2C] font-medium">
                                · {openCirculars[0].custom_category || openCirculars[0].recruitment_cycle}
                              </span>
                            )}{' '}
                            · Closes{' '}
                            <span className="font-mono tabular-nums">
                              {new Date(openCirculars[0].closes_at).toLocaleDateString()}
                            </span>
                            {openCirculars[0].max_applicants ? (
                              <span className="ml-2 font-mono text-[#665E59]">
                                ({Math.max(0, openCirculars[0].max_applicants - (openCirculars[0].application_count || 0))} seat(s) left)
                              </span>
                            ) : null}
                          </p>
                        ) : (
                          <select
                            value={selectedCircularId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setSelectedCircularId(nextId);
                              const chosen = openCirculars.find((c) => c.id === nextId);
                              if (chosen?.department_id) {
                                setPreferredDeptId(chosen.department_id);
                              }
                            }}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs"
                          >
                            {openCirculars.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title}
                                {c.department?.name ? ` — ${c.department.name}` : ''} (Closes{' '}
                                {new Date(c.closes_at).toLocaleDateString()})
                              </option>
                            ))}
                          </select>
                        )}
                        {fixedDeptName && (
                          <p className="text-[11px] font-medium text-[#571C2C]">
                            Target Department Locked: <strong>{fixedDeptName}</strong> (automatically assigned by this circular).
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#282321]">
                        Membership Application
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        All fields marked with <span className="text-[#9B2C2C]">*</span> are mandatory. CV / Resume is optional.
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#571C2C]">
                      Step {step + 1} of {APP_STEPS.length}
                    </span>
                  </div>

                  {/* Step Progress Bar */}
                  <div className="grid grid-cols-7 gap-1.5">
                    {APP_STEPS.map((label, idx) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          if (idx <= step || validateStep(step)) setStep(idx);
                        }}
                        className={`rounded px-1.5 py-1.5 text-center text-[10px] font-medium transition-colors ${
                          idx === step
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : idx < step
                            ? 'bg-[#F8F4ED] text-[#571C2C] border border-[#571C2C]/30'
                            : 'bg-[#F8F4ED] text-[#665E59]'
                        }`}
                      >
                        <span className="hidden sm:inline">{label}</span>
                        <span className="sm:hidden">{idx + 1}</span>
                      </button>
                    ))}
                  </div>

                  {/* Step 1: Personal Info */}
                  {step === 0 && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Full Name <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            value={fullName}
                            onChange={(e) => setFullNameDraft(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                          {fieldErrors.fullName && (
                            <p className="text-xs text-[#9B2C2C]">{fieldErrors.fullName}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Email Address <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            type="email"
                            value={email}
                            onChange={(e) => setEmailDraft(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                          {fieldErrors.email && (
                            <p className="text-xs text-[#9B2C2C]">{fieldErrors.email}</p>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Date of Birth <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            type="date"
                            value={dateOfBirth}
                            onChange={(e) => setDateOfBirth(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                          {fieldErrors.dateOfBirth && (
                            <p className="text-xs text-[#9B2C2C]">{fieldErrors.dateOfBirth}</p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            City / Country <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            value={cityCountry}
                            onChange={(e) => setCityCountry(e.target.value)}
                            placeholder="e.g. Dhaka, Bangladesh"
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                          {fieldErrors.cityCountry && (
                            <p className="text-xs text-[#9B2C2C]">{fieldErrors.cityCountry}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Step 2: Mandatory Phone & Instagram */}
                  {step === 1 && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Contact Phone Number <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <select
                            value={phoneCountryCode}
                            onChange={(e) => setPhoneCountryCode(e.target.value)}
                            className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm sm:w-44"
                          >
                            {COUNTRY_CALLING_CODES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="tel"
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber(e.target.value)}
                            placeholder="1712345678"
                            className="flex-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                        </div>
                        {phoneNumber.trim() && phonePreview.valid && (
                          <p className="text-xs text-[#245C3E]">
                            Verified format: <span className="font-mono">{phonePreview.normalized}</span>
                          </p>
                        )}
                        {fieldErrors.phoneNumber && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.phoneNumber}</p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Instagram Username or Profile URL <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          value={instagramInput}
                          onChange={(e) => setInstagramInput(e.target.value)}
                          placeholder="@username or https://www.instagram.com/username/"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                        <p className="text-[11px] text-[#665E59]">
                          Provide your public handle or profile link only — ORIVA never asks for your Instagram password.
                        </p>
                        {instagramInput.trim() && igPreview.valid && (
                          <p className="text-xs text-[#245C3E]">
                            Normalized profile: <span className="font-mono">{igPreview.handle}</span>
                          </p>
                        )}
                        {fieldErrors.instagramInput && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.instagramInput}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 3: Educational & Professional Background */}
                  {step === 2 && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Educational Background <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          value={educationBackground}
                          onChange={(e) => setEducationBackground(e.target.value)}
                          placeholder="e.g. B.Sc. in Computer Science, University of Dhaka"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                        {fieldErrors.educationBackground && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.educationBackground}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Current Occupation / Role <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          value={currentOccupation}
                          onChange={(e) => setCurrentOccupation(e.target.value)}
                          placeholder="e.g. Undergraduate Student / Operations Coordinator"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                        {fieldErrors.currentOccupation && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.currentOccupation}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 4: Skills & Availability */}
                  {step === 3 && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Core Skills &amp; Competencies <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <AutoResizeTextarea
                          minRows={3}
                          value={skills}
                          onChange={(e) => setSkills(e.target.value)}
                          placeholder="Event coordination, editorial writing, graphic design, community outreach..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                        {fieldErrors.skills && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.skills}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Weekly Availability (Hours / Schedule) <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          value={availabilityHours}
                          onChange={(e) => setAvailabilityHours(e.target.value)}
                          placeholder="e.g. 6-8 hours/week (evenings & weekends)"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                        {fieldErrors.availabilityHours && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.availabilityHours}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 5: Department & Motivation */}
                  {step === 4 && (() => {
                    const currentCircular =
                      openCirculars.find((c) => c.id === selectedCircularId) || openCirculars[0] || null;
                    const lockedDeptId = currentCircular?.department_id || null;
                    const displayedDeptId = lockedDeptId || preferredDeptId;
                    const lockedDeptName =
                      currentCircular?.department?.name ||
                      departments.find((d) => d.id === lockedDeptId)?.name ||
                      'Target Department';
                    return (
                      <div className="space-y-4">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Preferred Department <span className="text-[#9B2C2C]">*</span>
                          </label>
                          {lockedDeptId && (
                            <p className="rounded-lg border border-[#C5A36B]/50 bg-[#F8F4ED] px-3 py-2 text-xs text-[#571C2C]">
                              This circular exclusively recruits for <strong>{lockedDeptName}</strong> — department selection is automatically assigned and locked.
                            </p>
                          )}
                          <select
                            value={displayedDeptId}
                            disabled={Boolean(lockedDeptId)}
                            onChange={(e) => setPreferredDeptId(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-75"
                          >
                            <option value="">Select a department...</option>
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                          {fieldErrors.preferredDepartmentId && (
                            <p className="text-xs text-[#9B2C2C]">{fieldErrors.preferredDepartmentId}</p>
                          )}
                        </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Statement of Motivation (min. 10 characters) <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <AutoResizeTextarea
                          minRows={4}
                          value={motivation}
                          onChange={(e) => setMotivation(e.target.value)}
                          placeholder="Why do you wish to join ORIVA and how will you contribute?"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                        {fieldErrors.motivation && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.motivation}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Relevant Experience Summary (min. 5 characters) <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <AutoResizeTextarea
                          minRows={3}
                          value={experience}
                          onChange={(e) => setExperience(e.target.value)}
                          placeholder="Summarize relevant volunteer, leadership, or organizational work..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                        {fieldErrors.experienceSummary && (
                          <p className="text-xs text-[#9B2C2C]">{fieldErrors.experienceSummary}</p>
                        )}
                      </div>
                      </div>
                    );
                  })()}

                  {/* Step 6: CV / Resume (Optional) */}
                  {step === 5 && (
                    <div className="space-y-4">
                      <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 space-y-2">
                        <h3 className="text-sm font-semibold text-[#282321]">
                          CV / Resume (Optional)
                        </h3>
                        <p className="text-xs text-[#665E59]">
                          Uploading a CV or portfolio is completely optional. You may skip this step and submit your application without attaching files.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <label className="block text-xs font-medium text-[#282321]">
                          CV / Resume (Optional) — PDF, DOCX, PNG, or JPG (max 10MB)
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-xs text-[#665E59] hover:border-[#571C2C]">
                          <Upload className="h-4 w-4 text-[#571C2C]" />
                          <span>
                            {uploadingDoc
                              ? 'Uploading...'
                              : cvOptionalPath
                              ? `Replace CV (${cvOptionalPath.split('/').pop()})`
                              : 'Upload CV / Resume (Optional)'}
                          </span>
                          <input
                            type="file"
                            accept=".pdf,.docx,image/jpeg,image/png"
                            disabled={uploadingDoc}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleUploadFile(f, 'cv');
                            }}
                          />
                        </label>
                        {cvOptionalPath && (
                          <div className="flex items-center justify-between text-xs text-[#245C3E]">
                            <span className="truncate font-mono">
                              Attached CV: {cvOptionalPath.split('/').pop()}
                            </span>
                            <button
                              type="button"
                              onClick={() => setCvOptionalPath('')}
                              className="text-[#9B2C2C] hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 7: Review & Confirmation */}
                  {step === 6 && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs sm:grid-cols-2">
                        <div>
                          <span className="font-semibold text-[#282321]">Full Name: </span>
                          <span className="text-[#665E59]">{fullName}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Email: </span>
                          <span className="text-[#665E59]">{email}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Date of Birth: </span>
                          <span className="text-[#665E59]">{dateOfBirth}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Location: </span>
                          <span className="text-[#665E59]">{cityCountry}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Phone: </span>
                          <span className="font-mono text-[#665E59]">
                            {phonePreview.valid ? phonePreview.normalized : `${phoneCountryCode} ${phoneNumber}`}
                          </span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Instagram: </span>
                          <span className="font-mono text-[#665E59]">
                            {igPreview.valid ? igPreview.handle : instagramInput}
                          </span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Education: </span>
                          <span className="text-[#665E59]">{educationBackground}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Occupation: </span>
                          <span className="text-[#665E59]">{currentOccupation}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Availability: </span>
                          <span className="text-[#665E59]">{availabilityHours}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#282321]">Preferred Dept: </span>
                          <span className="text-[#665E59]">
                            {departments.find((d) => d.id === preferredDeptId)?.name || 'Not selected'}
                          </span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="font-semibold text-[#282321]">CV / Resume (Optional): </span>
                          <span className="text-[#665E59]">
                            {cvOptionalPath ? cvOptionalPath.split('/').pop() : 'Not uploaded (Optional)'}
                          </span>
                        </div>
                      </div>

                      <label className="flex items-start gap-2.5 text-xs text-[#282321]">
                        <input
                          type="checkbox"
                          checked={accuracyConfirmed}
                          onChange={(e) => setAccuracyConfirmed(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#571C2C]"
                        />
                        <span>
                          I confirm that all details provided in this application, including my phone contact and Instagram handle, are accurate and belong to me.{' '}
                          <span className="text-[#9B2C2C]">*</span>
                        </span>
                      </label>
                      {fieldErrors.accuracyConfirmed && (
                        <p className="text-xs text-[#9B2C2C]">{fieldErrors.accuracyConfirmed}</p>
                      )}
                    </div>
                  )}

                  {/* Step Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DDD4C6] pt-4">
                    <div className="flex items-center gap-2">
                      {step > 0 && (
                        <button
                          type="button"
                          onClick={() => setStep((s) => Math.max(0, s - 1))}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          <span>Back</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={submittingApp}
                        onClick={() => handleSubmitApp('save_draft')}
                        className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-60"
                      >
                        Save Draft
                      </button>
                    </div>

                    {step < APP_STEPS.length - 1 ? (
                      <button
                        type="button"
                        onClick={handleNextStep}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                      >
                        <span>Continue</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={submittingApp}
                        onClick={() => handleSubmitApp('submit')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{submittingApp ? 'Submitting...' : 'Submit Application'}</span>
                      </button>
                    )}
                  </div>
                </section>
              )}

              {/* Membership Services Hub (Leave / Extension / Resignation / Rejoining) */}
              {(canUseLeaveServices || canUseRejoinService) && (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#282321]">
                      Membership Services
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Submit leave, extension, resignation, or former-member rejoining requests. All transitions require Super Admin review and preserve your Digital ORIVA ID.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 border-b border-[#DDD4C6] pb-3">
                    {['active', 'pending_renewal'].includes(memStatus) && (
                      <button
                        type="button"
                        onClick={() => setActiveServiceTab('leave')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                          activeServiceTab === 'leave'
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'bg-[#F8F4ED] text-[#282321]'
                        }`}
                      >
                        <CalendarClock className="h-3.5 w-3.5" />
                        <span>Temporary Leave</span>
                      </button>
                    )}
                    {memStatus === 'on_leave' && (
                      <button
                        type="button"
                        onClick={() => setActiveServiceTab('extension')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                          activeServiceTab === 'extension'
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'bg-[#F8F4ED] text-[#282321]'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        <span>Leave Extension</span>
                      </button>
                    )}
                    {['active', 'on_leave', 'pending_renewal'].includes(memStatus) && (
                      <button
                        type="button"
                        onClick={() => setActiveServiceTab('resignation')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                          activeServiceTab === 'resignation'
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'bg-[#F8F4ED] text-[#282321]'
                        }`}
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Permanent Resignation</span>
                      </button>
                    )}
                    {['former_member', 'inactive', 'expired'].includes(memStatus) && (
                      <button
                        type="button"
                        onClick={() => setActiveServiceTab('rejoining')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                          activeServiceTab === 'rejoining'
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'bg-[#F8F4ED] text-[#282321]'
                        }`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Rejoining Request</span>
                      </button>
                    )}
                  </div>

                  {memStatus === 'resignation_pending' && (
                    <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs text-[#665E59]">
                      Your permanent resignation request is currently pending Super Admin review.
                    </div>
                  )}
                  {memStatus === 'rejoining_pending' && (
                    <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs text-[#665E59]">
                      Your former-member rejoining request ({membership?.member_code}) is awaiting Super Admin review.
                    </div>
                  )}

                  {/* Temporary Leave Form */}
                  {activeServiceTab === 'leave' && ['active', 'pending_renewal'].includes(memStatus) && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Start Date <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            type="date"
                            value={leaveStartDate}
                            onChange={(e) => setLeaveStartDate(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Expected Return Date <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            type="date"
                            value={leaveReturnDate}
                            onChange={(e) => setLeaveReturnDate(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Reason for Leave <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <AutoResizeTextarea
                          minRows={3}
                          value={leaveReason}
                          onChange={(e) => setLeaveReason(e.target.value)}
                          placeholder="Academic exams, medical recovery, family commitments..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Additional Explanation (Optional)
                        </label>
                        <AutoResizeTextarea
                          minRows={2}
                          value={leaveExplanation}
                          onChange={(e) => setLeaveExplanation(e.target.value)}
                          placeholder="Handover contacts or expected availability during leave..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs text-[#665E59]">
                        <Upload className="h-3.5 w-3.5 text-[#571C2C]" />
                        <span>
                          {leaveDocPath
                            ? `Attached: ${leaveDocPath.split('/').pop()}`
                            : 'Attach Supporting Document (Optional)'}
                        </span>
                        <input
                          type="file"
                          accept=".pdf,image/jpeg,image/png"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadFile(f, 'leave_doc');
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={serviceSubmitting}
                        onClick={() => setConfirmServiceAction('temporary_leave')}
                        className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        Submit Temporary Leave Request
                      </button>
                    </div>
                  )}

                  {/* Leave Extension Form */}
                  {activeServiceTab === 'extension' && memStatus === 'on_leave' && (
                    <div className="space-y-4">
                      <p className="rounded-lg bg-[#F8F4ED] p-3 text-xs text-[#665E59]">
                        Your standing is currently <strong>On Leave</strong>. Reactivation always requires Super Admin return confirmation. If you need extra time before returning, submit an extension request below.
                      </p>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          New Expected Return Date <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          type="date"
                          value={extReturnDate}
                          onChange={(e) => setExtReturnDate(e.target.value)}
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Reason for Extension <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <AutoResizeTextarea
                          minRows={3}
                          value={extReason}
                          onChange={(e) => setExtReason(e.target.value)}
                          placeholder="Explain why additional leave time is needed..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Additional Notes (Optional)
                        </label>
                        <input
                          value={extExplanation}
                          onChange={(e) => setExtExplanation(e.target.value)}
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={serviceSubmitting}
                        onClick={() => setConfirmServiceAction('leave_extension')}
                        className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        Request Leave Extension
                      </button>
                    </div>
                  )}

                  {/* Resignation Form */}
                  {activeServiceTab === 'resignation' &&
                    ['active', 'on_leave', 'pending_renewal'].includes(memStatus) && (
                      <div className="space-y-4">
                        <p className="rounded-lg border border-[#9B2C2C]/30 bg-[#F8F4ED] p-3 text-xs text-[#665E59]">
                          Submitting a permanent resignation sets your status to <strong>Resignation Pending</strong>. Once approved, your standing moves to <strong>Former Member</strong>, active roles are revoked, and your original Digital ORIVA ID and contribution records are permanently archived.
                        </p>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Effective Date <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <input
                            type="date"
                            value={resignEffectiveDate}
                            onChange={(e) => setResignEffectiveDate(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Reason for Resignation <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <AutoResizeTextarea
                            minRows={3}
                            value={resignReason}
                            onChange={(e) => setResignReason(e.target.value)}
                            placeholder="Share your primary reason for stepping down..."
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Handover Notes (Optional)
                          </label>
                          <AutoResizeTextarea
                            minRows={2}
                            value={resignExplanation}
                            onChange={(e) => setResignExplanation(e.target.value)}
                            placeholder="Any ongoing tasks, credentials, or files to transfer..."
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={serviceSubmitting}
                          onClick={() => setConfirmServiceAction('resignation')}
                          className="rounded-lg bg-[#9B2C2C] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          Submit Resignation Request
                        </button>
                      </div>
                    )}

                  {/* Rejoining Form */}
                  {activeServiceTab === 'rejoining' &&
                    ['former_member', 'inactive', 'expired'].includes(memStatus) && (
                      <div className="space-y-4">
                        <p className="rounded-lg bg-[#F8F4ED] p-3 text-xs text-[#665E59]">
                          As a former member, you can request reactivation here. Upon Super Admin approval, your exact original Digital ORIVA ID (<span className="font-mono font-semibold text-[#571C2C]">{membership?.member_code}</span>) and historical records will be preserved.
                        </p>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Requested Department <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <select
                            value={rejoinDeptId}
                            onChange={(e) => setRejoinDeptId(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          >
                            <option value="">Select department...</option>
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Reason for Rejoining <span className="text-[#9B2C2C]">*</span>
                          </label>
                          <AutoResizeTextarea
                            minRows={3}
                            value={rejoinReason}
                            onChange={(e) => setRejoinReason(e.target.value)}
                            placeholder="Share how you plan to contribute upon reactivation..."
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Additional Context (Optional)
                          </label>
                          <AutoResizeTextarea
                            minRows={2}
                            value={rejoinExplanation}
                            onChange={(e) => setRejoinExplanation(e.target.value)}
                            placeholder="Updated availability or relevant experience since your departure..."
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={serviceSubmitting}
                          onClick={() => setConfirmServiceAction('rejoining')}
                          className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                        >
                          Submit Rejoining Request
                        </button>
                      </div>
                    )}
                </section>
              )}
            </div>

            {/* Right Column: Applications, Service Requests & Lifecycle History */}
            <div className="space-y-6 lg:col-span-5">
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#571C2C]" />
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    My Applications
                  </h2>
                </div>
                {loading ? (
                  <p className="text-sm text-[#665E59]">Loading records...</p>
                ) : applications.length === 0 ? (
                  <p className="text-xs text-[#665E59]">No applications recorded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {applications.map((app) => (
                      <div key={app.id} className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[#282321]">
                            {app.department?.name || 'General Membership'}
                          </p>
                          <StatusText status={app.status} />
                        </div>
                        <p className="text-xs text-[#665E59] line-clamp-2">{app.motivation}</p>
                        <p className="font-mono text-[11px] text-[#665E59] tabular-nums">
                          Updated {new Date(app.updated_at).toLocaleDateString()}
                        </p>
                        {app.review_notes && (
                          <p className="rounded bg-[#FFFCF7] p-2 text-xs text-[#282321]">
                            Reviewer Note: {app.review_notes}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-3">
                          {app.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() => resumeDraft(app)}
                              className="text-xs font-medium text-[#571C2C] hover:underline"
                            >
                              Resume Draft
                            </button>
                          )}
                          {['draft', 'submitted'].includes(app.status) && (
                            <button
                              type="button"
                              onClick={() => setWithdrawTarget(app)}
                              className="text-xs font-medium text-[#9B2C2C] hover:underline"
                            >
                              Withdraw
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {requests.length > 0 && (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-3">
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    Leave, Resignation &amp; Rejoining Requests
                  </h2>
                  <div className="space-y-2.5">
                    {requests.map((reqItem) => (
                      <div key={reqItem.id} className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#282321] capitalize">
                            {reqItem.request_type.replace(/_/g, ' ')}
                          </span>
                          <StatusText status={reqItem.status} />
                        </div>
                        <p className="text-[#665E59]">{reqItem.reason}</p>
                        {reqItem.start_date && reqItem.expected_return_date && (
                          <p className="font-mono text-[11px] text-[#665E59]">
                            {reqItem.start_date} to {reqItem.expected_return_date}
                          </p>
                        )}
                        {reqItem.decision_note && (
                          <p className="rounded bg-[#FFFCF7] p-2 text-[#282321]">
                            Admin Note: {reqItem.decision_note}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {history.length > 0 && (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-[#571C2C]" />
                    <h2 className="font-display text-base font-semibold text-[#282321]">
                      Membership Standing History
                    </h2>
                  </div>
                  <div className="space-y-2">
                    {history.map((h) => (
                      <div key={h.id} className="border-l-2 border-[#571C2C] pl-3 py-1 text-xs space-y-0.5">
                        <p className="font-medium text-[#282321]">
                          {h.previous_status} → {h.new_status.replace(/_/g, ' ')}
                        </p>
                        {h.reason && <p className="text-[#665E59]">{h.reason}</p>}
                        <p className="font-mono text-[11px] text-[#665E59]">
                          {new Date(h.created_at).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
      </div>

      {withdrawTarget && (
        <ConfirmDialog
          open={Boolean(withdrawTarget)}
          title="Withdraw Application"
          description="Are you sure you want to withdraw this membership application? You can apply again later if eligible."
          confirmLabel="Withdraw Application"
          variant="warning"
          onConfirm={handleWithdraw}
          onClose={() => setWithdrawTarget(null)}
        />
      )}

      {confirmServiceAction && (
        <ConfirmDialog
          open={Boolean(confirmServiceAction)}
          title={`Confirm ${confirmServiceAction.replace(/_/g, ' ')}`}
          description={
            confirmServiceAction === 'resignation'
              ? 'This submits a permanent resignation request for Super Admin approval. Once approved, your active roles will be revoked while your Digital ORIVA ID and history remain preserved.'
              : 'Submit this membership service request to ORIVA Super Admin for approval?'
          }
          confirmLabel="Confirm & Submit"
          variant={confirmServiceAction === 'resignation' ? 'danger' : 'primary'}
          onConfirm={() => submitServiceRequest(confirmServiceAction)}
          onClose={() => setConfirmServiceAction(null)}
        />
      )}
    </WorkspaceShell>
  );
}
