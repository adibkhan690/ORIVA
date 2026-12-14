'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Globe,
  MapPin,
  Monitor,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Smartphone,
  Tablet,
  Ticket,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ScopedCategorySelect } from '@/components/ui/scoped-category-select';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import { formatEventScheduleInTimezone } from '@/lib/events/upcoming-popup';
import { validateScopedCategoryInput } from '@/lib/validation/scoped-category';
import type { EventCategory, OrivaEvent, TicketRecord } from '@/lib/types';

interface TicketTierDraft {
  id?: string;
  name: string;
  description: string;
  priceAmount: number;
  currency: string;
  quantityTotal: number;
  maxPerOrder: number;
  membersOnly: boolean;
  availableFrom: string;
  availableUntil: string;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface GuestTicketEntry {
  id: string;
  ticketNumber: string;
  status: string;
  checkedInAt: string | null;
}

interface GuestRegEntry {
  orderId: string;
  orderNumber: string;
  eventId: string;
  eventTitle: string;
  eventStartAt: string | null;
  ticketCategory: string;
  quantity: number;
  totalAmount: number;
  currency: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  tickets: GuestTicketEntry[];
  createdAt: string;
}

interface GuestDirectoryItem {
  key: string;
  id: string | null;
  userId: string | null;
  accountRef: string;
  fullName: string;
  email: string;
  phone: string;
  organizationAffiliation: string;
  notes: string;
  status: 'active' | 'archived';
  totalOrders: number;
  totalTickets: number;
  checkedInCount: number;
  registrations: GuestRegEntry[];
}

export default function AdminEventsPage() {
  const { authFetch, firebaseUser, role, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [canManageEventsServer, setCanManageEventsServer] = useState(false);
  const isSuperAdmin = role === 'super_admin';
  const canManageEvents = isSuperAdmin || canManageEventsServer;
  const canCreateEvents = canManageEvents;
  const canEditEvents = canManageEvents;
  const canVerifyCheckIn = isSuperAdmin || hasPermission('events.verify');
  const canViewEventsPanel =
    canManageEvents ||
    canVerifyCheckIn ||
    hasPermission('events.manage') ||
    hasPermission('events.create') ||
    hasPermission('events.edit');
  const canViewGuests = isSuperAdmin || hasPermission('guests.view') || hasPermission('events.manage');
  const canEditGuests = isSuperAdmin || hasPermission('guests.edit');
  const canAccessPage = canViewEventsPanel || canViewGuests;

  const [activeTab, setActiveTab] = useState<'events' | 'guests'>('events');
  const effectiveTab: 'events' | 'guests' =
    !canViewEventsPanel && canViewGuests ? 'guests' : activeTab;

  // Events state
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [previewMode, setPreviewMode] = useState<'card' | 'detail'>('detail');
  const [isFormDirty, setIsFormDirty] = useState(false);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [timezone, setTimezone] = useState('Asia/Dhaka');
  const [showGoogleMaps, setShowGoogleMaps] = useState(false);
  const [ticketingMode, setTicketingMode] = useState<'manual' | 'external'>('manual');
  const [externalTicketUrl, setExternalTicketUrl] = useState('');
  const [imageUrl, setImageUrl] = useState('/images/event-summit.jpg');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [deadline, setDeadline] = useState('');
  const [capacity, setCapacity] = useState(150);
  const [isPublished, setIsPublished] = useState(true);
  const [ticketTiers, setTicketTiers] = useState<TicketTierDraft[]>([
    {
      name: 'General Admission',
      description: '',
      priceAmount: 25,
      currency: 'BDT',
      quantityTotal: 100,
      maxPerOrder: 5,
      membersOnly: false,
      availableFrom: '',
      availableUntil: '',
    },
  ]);

  const [cancelTarget, setCancelTarget] = useState<OrivaEvent | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<OrivaEvent | null>(null);

  const [checkinCode, setCheckinCode] = useState('');

  // Guest Management state
  const [guests, setGuests] = useState<GuestDirectoryItem[]>([]);
  const [guestSummary, setGuestSummary] = useState({
    totalGuests: 0,
    totalRegistrations: 0,
    totalIssuedTickets: 0,
    totalCheckedIn: 0,
  });
  const [guestPagination, setGuestPagination] = useState({
    page: 1,
    pageSize: 15,
    totalItems: 0,
    totalPages: 1,
  });
  const [guestSearch, setGuestSearch] = useState('');
  const [guestEventFilter, setGuestEventFilter] = useState('');
  const [guestStatusFilter, setGuestStatusFilter] = useState('all');
  const [guestPage, setGuestPage] = useState(1);
  const [guestMigrationPending, setGuestMigrationPending] = useState(false);
  const [expandedGuestKeys, setExpandedGuestKeys] = useState<Record<string, boolean>>({});

  // Create/Edit Guest modal
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [editingGuestId, setEditingGuestId] = useState<string | null>(null);
  const [guestFullName, setGuestFullName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestAffiliation, setGuestAffiliation] = useState('');
  const [guestNotes, setGuestNotes] = useState('');
  const [guestStatus, setGuestStatus] = useState<'active' | 'archived'>('active');
  const [savingGuest, setSavingGuest] = useState(false);

  const loadEventsData = useCallback(async () => {
    if (!canViewEventsPanel && !canViewGuests) return;
    const res = await authFetch('/api/admin/events');
    if (res.ok) {
      const data = await res.json();
      setEvents(data.events || []);
      setCategories(data.categories || []);
      setTickets(data.tickets || []);
      setCanManageEventsServer(Boolean(data.canManageEvents));
    }
  }, [authFetch, canViewEventsPanel, canViewGuests]);

  const loadGuestsData = useCallback(async () => {
    if (!canViewGuests) return;
    const qs = new URLSearchParams();
    if (guestSearch.trim()) qs.set('search', guestSearch.trim());
    if (guestEventFilter) qs.set('eventId', guestEventFilter);
    if (guestStatusFilter !== 'all') qs.set('status', guestStatusFilter);
    qs.set('page', String(guestPage));
    qs.set('pageSize', '15');

    const res = await authFetch(`/api/admin/guests?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setGuests(data.guests || []);
      if (data.summary) setGuestSummary(data.summary);
      if (data.pagination) setGuestPagination(data.pagination);
      setGuestMigrationPending(Boolean(data.migrationPending));
    }
  }, [authFetch, canViewGuests, guestSearch, guestEventFilter, guestStatusFilter, guestPage]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccessPage) {
      void Promise.resolve().then(() => loadEventsData());
      if (canViewGuests) {
        void Promise.resolve().then(() => loadGuestsData());
      }
    }
  }, [firebaseUser, canAccessPage, canViewGuests, loadEventsData, loadGuestsData]);

  useOrivaRealtime(
    ['events', 'tickets', 'event_checkins', 'orders', 'payments', 'guest_customers'],
    () => {
      void loadEventsData();
      if (canViewGuests) void loadGuestsData();
    },
    Boolean(firebaseUser?.emailVerified && canAccessPage)
  );

  const resetEventForm = () => {
    setEditingEventId(null);
    setTitle('');
    setSummary('');
    setDescription('');
    setCategoryId('');
    setUseCustomCategory(false);
    setCustomCategory('');
    setVenueName('');
    setVenueAddress('');
    setTimezone('Asia/Dhaka');
    setShowGoogleMaps(false);
    setTicketingMode('manual');
    setExternalTicketUrl('');
    setImageUrl('/images/event-summit.jpg');
    setStartAt('');
    setEndAt('');
    setDeadline('');
    setCapacity(150);
    setIsPublished(true);
    setTicketTiers([
      {
        name: 'General Admission',
        description: '',
        priceAmount: 25,
        currency: 'BDT',
        quantityTotal: 100,
        maxPerOrder: 5,
        membersOnly: false,
        availableFrom: '',
        availableUntil: '',
      },
    ]);
    setIsFormDirty(false);
    setShowCreate(false);
  };

  const openEditEvent = (ev: OrivaEvent) => {
    setEditingEventId(ev.id);
    setTitle(ev.title);
    setSummary(ev.summary || '');
    setDescription(ev.description || '');
    if (ev.custom_category) {
      setUseCustomCategory(true);
      setCustomCategory(ev.custom_category);
      setCategoryId('');
    } else {
      setUseCustomCategory(false);
      setCustomCategory('');
      setCategoryId(ev.category_id || '');
    }
    setVenueName(ev.venue_name);
    setVenueAddress(ev.venue_address || '');
    setTimezone(ev.timezone || 'Asia/Dhaka');
    setShowGoogleMaps(Boolean(ev.show_google_maps));
    setTicketingMode(ev.ticketing_mode === 'external' ? 'external' : 'manual');
    setExternalTicketUrl(ev.external_ticket_url || '');
    setImageUrl(ev.image_url || '/images/event-summit.jpg');
    setStartAt(toDatetimeLocalValue(ev.start_at));
    setEndAt(toDatetimeLocalValue(ev.end_at));
    setDeadline(toDatetimeLocalValue(ev.registration_deadline));
    setCapacity(ev.total_capacity);
    setIsPublished(Boolean(ev.is_published));
    const mappedTiers: TicketTierDraft[] = (ev.ticket_types || []).map((tt) => ({
      id: tt.id,
      name: tt.name,
      description: tt.description || '',
      priceAmount: Number(tt.price_amount),
      currency: tt.currency || 'BDT',
      quantityTotal: tt.quantity_total,
      maxPerOrder: tt.max_per_order || 5,
      membersOnly: Boolean(tt.members_only),
      availableFrom: toDatetimeLocalValue(tt.available_from),
      availableUntil: toDatetimeLocalValue(tt.available_until),
    }));
    setTicketTiers(
      mappedTiers.length > 0
        ? mappedTiers
        : [
            {
              name: 'General Admission',
              description: '',
              priceAmount: 0,
              currency: 'BDT',
              quantityTotal: 100,
              maxPerOrder: 5,
              membersOnly: false,
              availableFrom: '',
              availableUntil: '',
            },
          ]
    );
    setIsFormDirty(false);
    setShowCreate(true);
  };

  const handleCoverUpload = async (file: File) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      notify.error('Invalid cover format', 'Upload a JPEG, PNG, or WebP image file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notify.error('Cover image too large', 'Cover image must be 5 MB or smaller.');
      return;
    }
    setUploadingCover(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'public-assets');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (res.ok && data.publicUrl) {
        setImageUrl(data.publicUrl);
        setIsFormDirty(true);
        notify.success('Event cover uploaded', file.name);
      } else {
        notify.error('Upload failed', data.error || 'Could not upload event cover image.');
      }
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticketingMode === 'external' && !externalTicketUrl.trim()) {
      notify.warning('External URL required', 'Provide the external registration/ticket URL.');
      return;
    }
    if (useCustomCategory) {
      const catCheck = validateScopedCategoryInput({
        customCategory,
        presetLabels: categories.map((c) => c.name),
        required: true,
      });
      if (!catCheck.valid) {
        notify.warning('Invalid category', catCheck.error || 'Enter a valid scoped category.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingEventId ? { id: editingEventId } : {}),
          title,
          summary,
          description,
          categoryId: useCustomCategory ? null : categoryId || null,
          customCategory: useCustomCategory ? customCategory.trim() : null,
          venueName,
          venueAddress,
          timezone: timezone.trim() || 'Asia/Dhaka',
          showGoogleMaps,
          ticketingMode,
          externalTicketUrl: ticketingMode === 'external' ? externalTicketUrl.trim() : '',
          startAt: new Date(startAt).toISOString(),
          endAt: new Date(endAt).toISOString(),
          registrationDeadline: new Date(deadline).toISOString(),
          totalCapacity: Number(capacity),
          imageUrl: imageUrl.trim() || '/images/event-summit.jpg',
          isPublished,
          ticketTypes:
            ticketingMode === 'external'
              ? []
              : ticketTiers.map((t) => ({
                  ...(t.id ? { id: t.id } : {}),
                  name: t.name.trim(),
                  description: t.description.trim(),
                  priceAmount: Number(t.priceAmount),
                  currency: t.currency.trim() || 'BDT',
                  quantityTotal: Number(t.quantityTotal),
                  maxPerOrder: Number(t.maxPerOrder || 5),
                  membersOnly: Boolean(t.membersOnly),
                  availableFrom: t.availableFrom ? new Date(t.availableFrom).toISOString() : null,
                  availableUntil: t.availableUntil ? new Date(t.availableUntil).toISOString() : null,
                })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not save event', data.error || 'Check required fields.');
      } else {
        notify.success(
          editingEventId ? 'Event updated' : 'Event created',
          `${title} is saved and ready.`
        );
        resetEventForm();
        await loadEventsData();
      }
    } catch {
      notify.error('Network connection error', 'Unable to save event.');
    } finally {
      setSubmitting(false);
    }
  };

  const runEventStatusAction = async (
    ev: OrivaEvent,
    action: 'publish' | 'unpublish' | 'cancel' | 'restore',
    reason = ''
  ) => {
    const res = await authFetch('/api/admin/events', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ev.id, action, reason }),
    });
    const data = await res.json();
    if (res.ok) {
      notify.info(
        action === 'cancel'
          ? 'Event cancelled'
          : action === 'restore'
            ? 'Event restored'
            : action === 'publish'
              ? 'Event published'
              : 'Event unpublished',
        `${ev.title} status updated.`
      );
      await loadEventsData();
    } else {
      notify.error('Update failed', data.error || 'Unable to change event status.');
    }
  };

  const handleDeleteEvent = async () => {
    if (!deleteTarget) return;
    const res = await authFetch(`/api/admin/events?id=${encodeURIComponent(deleteTarget.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (res.ok) {
      notify.success('Event deleted', `${deleteTarget.title} was permanently deleted.`);
      setDeleteTarget(null);
      await loadEventsData();
    } else {
      notify.error('Delete blocked', data.error || 'Could not delete event.');
      setDeleteTarget(null);
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/tickets/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: checkinCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify.error('Check-in failed', data.error || 'Invalid or already used ticket.');
    } else {
      notify.success(
        'Attendee checked in',
        `${data.ticket.holder_name} (${data.ticket.ticket_number})`
      );
      setCheckinCode('');
      await Promise.all([loadEventsData(), loadGuestsData()]);
    }
  };

  const openCreateGuest = () => {
    setEditingGuestId(null);
    setGuestFullName('');
    setGuestEmail('');
    setGuestPhone('');
    setGuestAffiliation('');
    setGuestNotes('');
    setGuestStatus('active');
    setGuestModalOpen(true);
  };

  const openEditGuest = (g: GuestDirectoryItem) => {
    setEditingGuestId(g.id);
    setGuestFullName(g.fullName);
    setGuestEmail(g.email);
    setGuestPhone(g.phone);
    setGuestAffiliation(g.organizationAffiliation);
    setGuestNotes(g.notes);
    setGuestStatus(g.status);
    setGuestModalOpen(true);
  };

  const handleSaveGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGuest(true);
    try {
      const payload = editingGuestId
        ? {
            action: 'update_guest',
            id: editingGuestId,
            fullName: guestFullName,
            email: guestEmail,
            phone: guestPhone,
            organizationAffiliation: guestAffiliation,
            notes: guestNotes,
            status: guestStatus,
          }
        : {
            action: 'create_guest',
            fullName: guestFullName,
            email: guestEmail,
            phone: guestPhone,
            organizationAffiliation: guestAffiliation,
            notes: guestNotes,
          };

      const res = await authFetch('/api/admin/guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Guest save failed', data.error || 'Unable to save guest record.');
      } else {
        notify.success(
          editingGuestId ? 'Guest updated' : 'Guest created',
          `${guestFullName} saved in Guest Directory.`
        );
        setGuestModalOpen(false);
        await loadGuestsData();
      }
    } catch {
      notify.error('Connection error', 'Could not save guest profile.');
    } finally {
      setSavingGuest(false);
    }
  };

  return (
    <WorkspaceShell
      title="Event Operations & Guest Management"
      breadcrumb="ORIVA / Admin / Events & Guests"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {effectiveTab === 'events' && canCreateEvents && (
            <button
              type="button"
              onClick={() => {
                if (showCreate) resetEventForm();
                else setShowCreate(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showCreate ? 'Close Form' : 'Create Event'}</span>
            </button>
          )}
          {effectiveTab === 'guests' && canEditGuests && (
            <button
              type="button"
              onClick={openCreateGuest}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Guest Profile</span>
            </button>
          )}
        </div>
      }
    >
      {!authLoading && !canAccessPage ? (
        <AccessDeniedPanel message="Event operations and Guest Customer directories require explicit event management or guest directory permissions." />
      ) : (
        <div className="space-y-6">
          {/* Sub-navigation Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-[#E3D4B7] pb-3">
            {canViewEventsPanel && (
              <button
                type="button"
                onClick={() => setActiveTab('events')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                  effectiveTab === 'events'
                    ? 'bg-[#8A112C] text-[#FAF1DF]'
                    : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#5E514F] hover:text-[#1E1617]'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                Events &amp; QR Check-In
              </button>
            )}
            {canViewGuests && (
              <button
                type="button"
                onClick={() => setActiveTab('guests')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                  effectiveTab === 'guests'
                    ? 'bg-[#8A112C] text-[#FAF1DF]'
                    : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#5E514F] hover:text-[#1E1617]'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Guest &amp; Customer Directory ({guestSummary.totalGuests})
              </button>
            )}
          </div>

          {effectiveTab === 'events' && canViewEventsPanel && (
            <div className="space-y-8">
              {!canManageEvents && (
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
                  Only Super Admin can create, edit, publish, cancel, or delete events. Authorized staff may operate the Attendee QR Check-In Scanner and inspect the Event Directory below.
                </div>
              )}

              {showCreate && canManageEvents && (() => {
                const previewCategoryName =
                  (useCustomCategory
                    ? customCategory.trim()
                    : categories.find((c) => c.id === categoryId)?.name) || 'Assembly';
                const previewSchedule = startAt
                  ? formatEventScheduleInTimezone(new Date(startAt).toISOString(), timezone)
                  : { dateLabel: 'Date TBA', timeLabel: 'Time TBA', tzLabel: timezone || 'Asia/Dhaka' };
                const previewEndSchedule = endAt
                  ? formatEventScheduleInTimezone(new Date(endAt).toISOString(), timezone)
                  : null;
                const previewFrameClass =
                  previewViewport === 'mobile'
                    ? 'mx-auto max-w-[340px]'
                    : previewViewport === 'tablet'
                      ? 'mx-auto max-w-[520px]'
                      : 'w-full';
                const safePreviewImg =
                  imageUrl.trim() && (imageUrl.startsWith('/') || imageUrl.startsWith('http'))
                    ? imageUrl.trim()
                    : '/images/event-summit.jpg';

                return (
                <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
                <form
                  onSubmit={handleSaveEvent}
                  onChange={() => setIsFormDirty(true)}
                  className="xl:col-span-7 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-semibold text-[#1E1617]">
                        {editingEventId
                          ? 'Edit Event & Ticket Tiers'
                          : 'Create Event & Ticket Categories'}
                      </h2>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          isPublished
                            ? 'bg-[#DCFCE7] text-[#166534]'
                            : 'bg-[#FEF3C7] text-[#92400E]'
                        }`}
                      >
                        {isPublished ? 'Will Publish Live' : 'Draft — Hidden from Public'}
                      </span>
                      {isFormDirty && (
                        <span className="text-[11px] font-medium text-[#D05D48]">
                          · Unsaved changes
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={resetEventForm}
                      className="text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#5E514F]">Event Title *</label>
                      <input
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g., ORIVA Annual Policy Symposium"
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                      />
                    </div>
                    <ScopedCategorySelect
                      label="Event Category"
                      options={categories.map((c) => ({ value: c.id, label: c.name }))}
                      selectedPreset={categoryId}
                      customCategory={customCategory}
                      useCustom={useCustomCategory}
                      canAddNew={canManageEvents}
                      onSelectPreset={(val) => {
                        setCategoryId(val);
                        setIsFormDirty(true);
                      }}
                      onToggleCustom={(enabled) => {
                        setUseCustomCategory(enabled);
                        setIsFormDirty(true);
                      }}
                      onCustomChange={(val) => {
                        setCustomCategory(val);
                        setIsFormDirty(true);
                      }}
                      emptyOptionLabel="Select event category..."
                      placeholder="e.g., Executive Round Table"
                    />
                    <input
                      required
                      value={venueName}
                      onChange={(e) => setVenueName(e.target.value)}
                      placeholder="Venue name *"
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                    />
                    <input
                      value={venueAddress}
                      onChange={(e) => setVenueAddress(e.target.value)}
                      placeholder="Venue street address / city"
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                    />
                    <div>
                      <label className="block text-[11px] text-[#5E514F]">Event Timezone *</label>
                      <input
                        list="oriva-event-timezones"
                        required
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        placeholder="Asia/Dhaka"
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                      />
                      <datalist id="oriva-event-timezones">
                        <option value="Asia/Dhaka" />
                        <option value="UTC" />
                        <option value="Asia/Kolkata" />
                        <option value="Asia/Singapore" />
                        <option value="Europe/London" />
                        <option value="America/New_York" />
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5E514F]">Total Venue Capacity *</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={capacity}
                        onChange={(e) => setCapacity(Number(e.target.value))}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5E514F]">Start Date &amp; Time *</label>
                      <input
                        type="datetime-local"
                        required
                        value={startAt}
                        onChange={(e) => setStartAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5E514F]">End Date &amp; Time *</label>
                      <input
                        type="datetime-local"
                        required
                        value={endAt}
                        onChange={(e) => setEndAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5E514F]">Registration Deadline *</label>
                      <input
                        type="datetime-local"
                        required
                        value={deadline}
                        onChange={(e) => setDeadline(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#5E514F]">Cover Image URL or Upload</label>
                      <div className="flex gap-2">
                        <input
                          value={imageUrl}
                          onChange={(e) => setImageUrl(e.target.value)}
                          placeholder="/images/event-summit.jpg"
                          className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-mono"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]">
                          <Upload className="h-3.5 w-3.5 text-[#8A112C]" />
                          <span>{uploadingCover ? '...' : 'Upload'}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            disabled={uploadingCover}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleCoverUpload(f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-4 sm:grid-cols-2 text-xs">
                    <div className="space-y-2">
                      <label className="block font-semibold text-[#1E1617]">Ticketing Mode</label>
                      <select
                        value={ticketingMode}
                        onChange={(e) =>
                          setTicketingMode(e.target.value as 'manual' | 'external')
                        }
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-xs"
                      >
                        <option value="manual">ORIVA Manual Receipt Checkout</option>
                        <option value="external">External Ticketing Partner URL</option>
                      </select>
                      {ticketingMode === 'external' && (
                        <input
                          required
                          type="url"
                          value={externalTicketUrl}
                          onChange={(e) => setExternalTicketUrl(e.target.value)}
                          placeholder="https://tickets.example.com/oriva-event"
                          className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-xs"
                        />
                      )}
                    </div>
                    <div className="flex flex-col justify-center gap-2">
                      <label className="flex items-start gap-2 text-xs text-[#1E1617] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showGoogleMaps}
                          onChange={(e) => setShowGoogleMaps(e.target.checked)}
                          className="mt-0.5 accent-[#8A112C]"
                        />
                        <span>
                          <strong className="block">Show Google Maps Embed &amp; Directions Link</strong>
                          <span className="text-[11px] text-[#5E514F]">
                            Displays interactive Google Maps preview on the public event page when venue location is set.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[#1E1617]">
                      One-Line Summary
                    </label>
                    <input
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      placeholder="Concise highlight displayed on event cards and previews"
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[#1E1617]">
                      Full Agenda &amp; Event Details
                    </label>
                    <AutoResizeTextarea
                      minRows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Share program schedule, speaker bios, dress code, or attendee instructions..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                    />
                  </div>

                  {ticketingMode === 'manual' && (
                    <div className="space-y-3 border-t border-[#E3D4B7] pt-4">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-[#1E1617]">
                          Ticket Categories &amp; Availability Windows
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setTicketTiers((prev) => [
                              ...prev,
                              {
                                name: '',
                                description: '',
                                priceAmount: 0,
                                currency: 'BDT',
                                quantityTotal: 50,
                                maxPerOrder: 5,
                                membersOnly: false,
                                availableFrom: '',
                                availableUntil: '',
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-xs font-medium text-[#8A112C]"
                        >
                          <Plus className="h-3 w-3" /> Add Tier
                        </button>
                      </div>

                      {ticketTiers.map((tier, idx) => (
                        <div
                          key={tier.id || idx}
                          className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/50 p-3 space-y-2.5 text-xs"
                        >
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                            <input
                              required
                              value={tier.name}
                              onChange={(e) =>
                                setTicketTiers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, name: e.target.value } : item
                                  )
                                )
                              }
                              placeholder="Tier Name *"
                              className="rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5"
                            />
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              required
                              value={tier.priceAmount}
                              onChange={(e) =>
                                setTicketTiers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, priceAmount: Number(e.target.value) }
                                      : item
                                  )
                                )
                              }
                              placeholder="Price"
                              className="rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 font-mono"
                            />
                            <input
                              value={tier.currency}
                              onChange={(e) =>
                                setTicketTiers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, currency: e.target.value } : item
                                  )
                                )
                              }
                              placeholder="BDT"
                              className="rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 font-mono"
                            />
                            <input
                              type="number"
                              min={1}
                              required
                              value={tier.quantityTotal}
                              onChange={(e) =>
                                setTicketTiers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, quantityTotal: Number(e.target.value) }
                                      : item
                                  )
                                )
                              }
                              placeholder="Qty"
                              className="rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 font-mono"
                            />
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1.5 text-[#1E1617]">
                                <input
                                  type="checkbox"
                                  checked={tier.membersOnly}
                                  onChange={(e) =>
                                    setTicketTiers((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, membersOnly: e.target.checked } : item
                                      )
                                    )
                                  }
                                />
                                <span>Members Only</span>
                              </label>
                              {ticketTiers.length > 1 && !tier.id && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTicketTiers((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-[#B91C1C]"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <label className="block text-[11px] text-[#5E514F]">
                                Sales Open (Optional)
                              </label>
                              <input
                                type="datetime-local"
                                value={tier.availableFrom}
                                onChange={(e) =>
                                  setTicketTiers((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, availableFrom: e.target.value } : item
                                    )
                                  )
                                }
                                className="w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#5E514F]">
                                Sales Close (Optional)
                              </label>
                              <input
                                type="datetime-local"
                                value={tier.availableUntil}
                                onChange={(e) =>
                                  setTicketTiers((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, availableUntil: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                className="w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1 text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs text-[#1E1617]">
                      <input
                        type="checkbox"
                        checked={isPublished}
                        onChange={(e) => {
                          setIsPublished(e.target.checked);
                          setIsFormDirty(true);
                        }}
                      />
                      Publish immediately to public Events page
                    </label>
                    <button
                      type="submit"
                      disabled={submitting || uploadingCover}
                      className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
                    >
                      {submitting ? 'Saving...' : editingEventId ? 'Update Event' : 'Save Event'}
                    </button>
                  </div>
                </form>

                {/* Real-Time Event Preview */}
                <aside className="xl:col-span-5 xl:sticky xl:top-6 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3D4B7] pb-3">
                    <div className="flex items-center gap-2">
                      <Eye className="h-4 w-4 text-[#8A112C]" />
                      <h3 className="font-display text-sm font-semibold text-[#1E1617]">
                        Live Public Preview
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setPreviewMode('card')}
                          className={`rounded-md px-2 py-1 font-medium ${
                            previewMode === 'card'
                              ? 'bg-[#8A112C] text-[#FAF1DF]'
                              : 'text-[#5E514F]'
                          }`}
                        >
                          Card
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewMode('detail')}
                          className={`rounded-md px-2 py-1 font-medium ${
                            previewMode === 'detail'
                              ? 'bg-[#8A112C] text-[#FAF1DF]'
                              : 'text-[#5E514F]'
                          }`}
                        >
                          Detail
                        </button>
                      </div>
                      <div className="inline-flex rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('desktop')}
                          aria-label="Desktop preview width"
                          className={`rounded-md p-1 ${
                            previewViewport === 'desktop'
                              ? 'bg-[#8A112C] text-[#FAF1DF]'
                              : 'text-[#5E514F]'
                          }`}
                        >
                          <Monitor className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('tablet')}
                          aria-label="Tablet preview width"
                          className={`rounded-md p-1 ${
                            previewViewport === 'tablet'
                              ? 'bg-[#8A112C] text-[#FAF1DF]'
                              : 'text-[#5E514F]'
                          }`}
                        >
                          <Tablet className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('mobile')}
                          aria-label="Mobile preview width"
                          className={`rounded-md p-1 ${
                            previewViewport === 'mobile'
                              ? 'bg-[#8A112C] text-[#FAF1DF]'
                              : 'text-[#5E514F]'
                          }`}
                        >
                          <Smartphone className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#FAF1DF] p-3">
                    <div className={`${previewFrameClass} overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-sm`}>
                      <div className="relative h-40 w-full bg-[#E3D4B7]/40">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={safePreviewImg}
                          alt={title || 'Event cover preview'}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                        <span
                          className={`absolute left-3 top-3 rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            isPublished
                              ? 'bg-[#166534] text-white'
                              : 'bg-[#1E1617]/85 text-[#FAF1DF]'
                          }`}
                        >
                          {isPublished ? 'Published' : 'Draft Preview'}
                        </span>
                      </div>

                      <div className="space-y-3 p-4">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5E514F]">
                          <span className="font-medium text-[#8A112C]">{previewCategoryName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {previewSchedule.dateLabel} · {previewSchedule.timeLabel}
                          </span>
                        </div>

                        <h4 className="font-display text-lg font-bold leading-snug text-[#1E1617]">
                          {title.trim() || 'Untitled ORIVA Event'}
                        </h4>

                        <p className="text-xs leading-relaxed text-[#5E514F]">
                          {summary.trim() || 'Add a concise one-line summary to introduce attendees to this assembly.'}
                        </p>

                        <div className="space-y-1 border-t border-[#E3D4B7] pt-2.5 text-xs text-[#5E514F]">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#8A112C]" />
                            <span className="truncate">
                              {venueName.trim() || 'Venue Name'}
                              {venueAddress.trim() ? ` — ${venueAddress.trim()}` : ''}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px]">
                            <span className="inline-flex items-center gap-1">
                              <Globe className="h-3 w-3 text-[#D05D48]" />
                              {previewSchedule.tzLabel}
                            </span>
                            <span>
                              Capacity: <strong className="font-mono">{capacity || 0}</strong> seats
                            </span>
                            {showGoogleMaps && (
                              <span className="font-medium text-[#166534]">Maps Embed Active</span>
                            )}
                          </div>
                        </div>

                        {previewMode === 'detail' && (
                          <div className="space-y-3 border-t border-[#E3D4B7] pt-3">
                            {previewEndSchedule && (
                              <p className="text-[11px] text-[#5E514F]">
                                Ends:{' '}
                                <span className="font-mono">
                                  {previewEndSchedule.dateLabel} · {previewEndSchedule.timeLabel}
                                </span>
                              </p>
                            )}
                            {description.trim() && (
                              <p className="whitespace-pre-line text-xs leading-relaxed text-[#1E1617]/85 line-clamp-4">
                                {description.trim()}
                              </p>
                            )}

                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8A112C]">
                                {ticketingMode === 'external' ? 'External Registration' : 'Ticket Tiers'}
                              </p>
                              {ticketingMode === 'external' ? (
                                <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-2.5 text-xs">
                                  <p className="font-medium text-[#1E1617]">External Partner Checkout</p>
                                  <p className="mt-0.5 truncate font-mono text-[11px] text-[#5E514F]">
                                    {externalTicketUrl.trim() || 'https://...'}
                                  </p>
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  {ticketTiers.map((t, idx) => (
                                    <div
                                      key={t.id || idx}
                                      className="flex items-center justify-between rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                                    >
                                      <div>
                                        <span className="font-medium text-[#1E1617]">
                                          {t.name.trim() || `Tier ${idx + 1}`}
                                        </span>
                                        {t.membersOnly && (
                                          <span className="ml-1.5 text-[10px] font-medium text-[#8A112C]">
                                            (Members Only)
                                          </span>
                                        )}
                                      </div>
                                      <span className="font-mono font-semibold text-[#1E1617]">
                                        {t.priceAmount <= 0
                                          ? 'Free'
                                          : `${t.currency || 'BDT'} ${t.priceAmount}`}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </aside>
                </div>
                );
              })()}

              {canVerifyCheckIn && (
                <form
                  onSubmit={handleCheckIn}
                  className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <QrCode className="h-4 w-4 text-[#8A112C]" />
                    <h2 className="font-display text-sm font-semibold text-[#1E1617]">
                      Attendee Check-In Scanner
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <input
                      required
                      value={checkinCode}
                      onChange={(e) => setCheckinCode(e.target.value)}
                      placeholder="ORV-TKT-... or ORVQR-..."
                      className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF]"
                    >
                      Validate Check-In
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-xs font-medium text-[#5E514F]">
                    <tr>
                      <th className="px-4 py-3">Event</th>
                      <th className="px-4 py-3">Date, Timezone &amp; Venue</th>
                      <th className="px-4 py-3">Sales / Ticketing</th>
                      <th className="px-4 py-3">Status</th>
                      {canEditEvents && <th className="px-4 py-3">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3D4B7]">
                    {events.map((ev) => {
                      const sold = (ev.ticket_types || []).reduce((a, t) => a + t.quantity_sold, 0);
                      return (
                        <tr key={ev.id}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#1E1617]">{ev.title}</p>
                            {ev.show_google_maps && (
                              <p className="text-[11px] text-[#5E514F]">Google Maps enabled</p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#5E514F] font-mono tabular-nums">
                            {new Date(ev.start_at).toLocaleDateString()} ({ev.timezone || 'Asia/Dhaka'}) ·{' '}
                            {ev.venue_name}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs tabular-nums">
                            {ev.ticketing_mode === 'external'
                              ? 'External Link'
                              : `${sold} / ${ev.total_capacity}`}
                          </td>
                          <td className="px-4 py-3 text-xs space-y-1">
                            <div>{ev.is_published ? 'Published' : 'Draft'}</div>
                            {ev.is_cancelled && <StatusText status="cancelled" />}
                          </td>
                          {canEditEvents && (
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                <button
                                  type="button"
                                  onClick={() => openEditEvent(ev)}
                                  className="inline-flex items-center gap-1 font-medium text-[#1E1617] hover:text-[#8A112C]"
                                >
                                  <Edit3 className="h-3 w-3" /> Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    runEventStatusAction(
                                      ev,
                                      ev.is_published ? 'unpublish' : 'publish'
                                    )
                                  }
                                  className="font-medium text-[#8A112C] hover:underline"
                                >
                                  {ev.is_published ? 'Unpublish' : 'Publish'}
                                </button>
                                {ev.is_cancelled ? (
                                  <button
                                    type="button"
                                    onClick={() => runEventStatusAction(ev, 'restore')}
                                    className="inline-flex items-center gap-1 font-medium text-[#166534] hover:underline"
                                  >
                                    <RotateCcw className="h-3 w-3" /> Restore
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCancelTarget(ev);
                                      setCancelReason('');
                                    }}
                                    className="inline-flex items-center gap-1 font-medium text-[#B45309] hover:underline"
                                  >
                                    <Ban className="h-3 w-3" /> Cancel
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(ev)}
                                  className="inline-flex items-center gap-1 font-medium text-[#B91C1C] hover:underline"
                                >
                                  <Trash2 className="h-3 w-3" /> Delete
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-3">
                <h2 className="font-display text-base font-semibold text-[#1E1617]">
                  Issued Attendee Tickets ({tickets.length})
                </h2>
                {tickets.length === 0 ? (
                  <p className="text-sm text-[#5E514F]">No tickets issued yet.</p>
                ) : (
                  <div className="divide-y divide-[#E3D4B7]">
                    {tickets.slice(0, 20).map((t) => (
                      <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <span className="font-mono font-semibold text-[#8A112C]">{t.ticket_number}</span>{' '}
                          · <span className="font-medium text-[#1E1617]">{t.holder_name}</span> ({t.holder_email})
                        </div>
                        <StatusText status={t.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {effectiveTab === 'guests' && canViewGuests && (
            <div className="space-y-6">
              {guestMigrationPending && (
                <div className="rounded-xl border border-[#B45309]/40 bg-[#FFFDF8] p-4 text-xs text-[#92400E]">
                  Database migration <code className="font-mono">0005_oriva_rbac_directory_audit.sql</code> has not been applied in Supabase yet. Guest event orders are shown below, while standalone guest CRM edits require running the migration.
                </div>
              )}

              {!canEditGuests && (
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
                  Read-only Guest &amp; Customer visibility: your role can inspect guest event registrations, ticket numbers, and check-in statuses without modifying profiles or payment orders.
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#5E514F]">Guest Customers</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-[#8A112C] tabular-nums">
                    {guestSummary.totalGuests}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#5E514F]">Event Orders</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-[#1E1617] tabular-nums">
                    {guestSummary.totalRegistrations}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#5E514F]">Issued Guest Tickets</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-[#633056] tabular-nums">
                    {guestSummary.totalIssuedTickets}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                  <p className="text-xs text-[#5E514F]">Checked-In Guests</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-[#166534] tabular-nums">
                    {guestSummary.totalCheckedIn}
                  </p>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-4">
                <div className="relative sm:col-span-2">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
                  <input
                    value={guestSearch}
                    onChange={(e) => {
                      setGuestSearch(e.target.value);
                      setGuestPage(1);
                    }}
                    placeholder="Search guest name, email, order #, or ticket #..."
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
                  />
                </div>
                <select
                  value={guestEventFilter}
                  onChange={(e) => {
                    setGuestEventFilter(e.target.value);
                    setGuestPage(1);
                  }}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                >
                  <option value="">All Events</option>
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title}
                    </option>
                  ))}
                </select>
                <select
                  value={guestStatusFilter}
                  onChange={(e) => {
                    setGuestStatusFilter(e.target.value);
                    setGuestPage(1);
                  }}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="verified">Verified Order</option>
                  <option value="pending">Pending Payment</option>
                  <option value="checked_in">Checked In</option>
                  <option value="active">Active Profile</option>
                  <option value="archived">Archived Profile</option>
                </select>
              </div>

              {/* Guest Directory List */}
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] divide-y divide-[#E3D4B7]">
                {guests.length === 0 ? (
                  <p className="p-8 text-center text-sm text-[#5E514F]">
                    No guest customer records match the selected filters.
                  </p>
                ) : (
                  guests.map((g) => {
                    const expanded = Boolean(expandedGuestKeys[g.key]);
                    return (
                      <div key={g.key} className="p-4 space-y-3">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-start gap-3 min-w-0">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedGuestKeys((prev) => ({
                                  ...prev,
                                  [g.key]: !prev[g.key],
                                }))
                              }
                              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] text-[#8A112C]"
                            >
                              {expanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-[#1E1617]">
                                  {g.fullName}
                                </p>
                                <span className="font-mono text-[11px] text-[#633056]">
                                  {g.accountRef}
                                </span>
                                <StatusText status={g.status} />
                              </div>
                              <p className="text-xs text-[#5E514F] truncate">
                                {g.email}
                                {g.phone ? ` · ${g.phone}` : ''}
                                {g.organizationAffiliation ? ` · ${g.organizationAffiliation}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
                            <span className="inline-flex items-center gap-1 text-[#1E1617] tabular-nums">
                              <Ticket className="h-3.5 w-3.5 text-[#8A112C]" />
                              {g.totalOrders} orders · {g.totalTickets} tickets
                            </span>
                            <span className="inline-flex items-center gap-1 text-[#166534] tabular-nums">
                              <UserCheck className="h-3.5 w-3.5" />
                              {g.checkedInCount} checked in
                            </span>
                            {canEditGuests && g.id && (
                              <button
                                type="button"
                                onClick={() => openEditGuest(g)}
                                className="inline-flex items-center gap-1 font-medium text-[#8A112C] hover:underline"
                              >
                                <Edit3 className="h-3 w-3" />
                                Edit
                              </button>
                            )}
                          </div>
                        </div>

                        {expanded && (
                          <div className="sm:ml-10 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/70 p-4 space-y-3">
                            {g.notes && (
                              <p className="text-xs text-[#5E514F]">
                                <strong className="text-[#1E1617]">Notes:</strong> {g.notes}
                              </p>
                            )}
                            {g.registrations.length === 0 ? (
                              <p className="text-xs text-[#5E514F]">
                                Standalone guest profile with no ticket orders recorded yet.
                              </p>
                            ) : (
                              <div className="space-y-2.5">
                                {g.registrations.map((reg) => (
                                  <div
                                    key={reg.orderId}
                                    className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] p-3 text-xs space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div>
                                        <span className="font-mono font-semibold text-[#8A112C]">
                                          {reg.orderNumber}
                                        </span>{' '}
                                        · <strong className="text-[#1E1617]">{reg.eventTitle}</strong> (
                                        {reg.ticketCategory} × {reg.quantity})
                                      </div>
                                      <div className="flex items-center gap-3">
                                        <span>
                                          Order: <StatusText status={reg.orderStatus} />
                                        </span>
                                        <span>
                                          Payment: <StatusText status={reg.paymentStatus} />
                                        </span>
                                      </div>
                                    </div>
                                    {reg.tickets.length > 0 && (
                                      <div className="flex flex-wrap gap-3 border-t border-[#E3D4B7] pt-2">
                                        {reg.tickets.map((t) => (
                                          <div
                                            key={t.id}
                                            className="flex items-center gap-1.5 text-[11px]"
                                          >
                                            <span className="font-mono text-[#1E1617]">
                                              {t.ticketNumber}
                                            </span>
                                            <StatusText status={t.status} />
                                            {t.checkedInAt && (
                                              <span className="text-[#5E514F] font-mono">
                                                ({new Date(t.checkedInAt).toLocaleString()})
                                              </span>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {guestPagination.totalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-[#5E514F]">
                  <span className="tabular-nums">
                    Page {guestPagination.page} of {guestPagination.totalPages} (
                    {guestPagination.totalItems} guests)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={guestPagination.page <= 1}
                      onClick={() => setGuestPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={guestPagination.page >= guestPagination.totalPages}
                      onClick={() =>
                        setGuestPage((p) => Math.min(guestPagination.totalPages, p + 1))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Guest Modal (Super Admin & explicit guests.edit only) */}
      {guestModalOpen && canEditGuests && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveGuest}
            className="w-full max-w-md rounded-2xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#1E1617]">
                {editingGuestId ? 'Edit Guest Profile' : 'Add Guest Profile'}
              </h3>
              <button
                type="button"
                onClick={() => setGuestModalOpen(false)}
                className="rounded-lg p-1 text-[#5E514F] hover:bg-[#FAF1DF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">Full Name *</label>
              <input
                required
                value={guestFullName}
                onChange={(e) => setGuestFullName(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">Email *</label>
              <input
                type="email"
                required
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#1E1617] mb-1">Phone</label>
                <input
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
              </div>
              {editingGuestId && (
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Status</label>
                  <select
                    value={guestStatus}
                    onChange={(e) => setGuestStatus(e.target.value as 'active' | 'archived')}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">
                Organization / Affiliation
              </label>
              <input
                value={guestAffiliation}
                onChange={(e) => setGuestAffiliation(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">Notes</label>
              <AutoResizeTextarea
                minRows={2}
                value={guestNotes}
                onChange={(e) => setGuestNotes(e.target.value)}
                placeholder="Dietary preferences, accessibility notes, or VIP coordination..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGuestModalOpen(false)}
                className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingGuest}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
              >
                {savingGuest ? 'Saving...' : 'Save Guest'}
              </button>
            </div>
          </form>
        </div>
      )}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-semibold text-[#1E1617]">
              Cancel Event: {cancelTarget.title}
            </h3>
            <p className="text-xs text-[#5E514F]">
              Cancelling this event stops ticket registration, marks it cancelled on the public events directory, and notifies existing ticket buyers.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">
                Cancellation Notice (shown publicly)
              </label>
              <AutoResizeTextarea
                minRows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason or rescheduling note for attendees..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs focus:border-[#8A112C] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
              >
                Keep Active
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = cancelTarget;
                  setCancelTarget(null);
                  void runEventStatusAction(target, 'cancel', cancelReason);
                }}
                className="rounded-lg bg-[#B45309] px-4 py-2 text-xs font-medium text-white hover:bg-[#92400E]"
              >
                Confirm Cancel Event
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Event"
          description={`Permanently delete "${deleteTarget.title}"? Events with existing ticket orders cannot be deleted and must be cancelled instead.`}
          confirmLabel="Delete Event"
          variant="danger"
          onConfirm={handleDeleteEvent}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
