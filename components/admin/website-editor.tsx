'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  Globe,
  History,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Monitor,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Share2,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import {
  DEFAULT_WEBSITE_CONFIG,
  SOCIAL_PLATFORM_OPTIONS,
  getWebsiteThemeTokens,
  mergeWebsiteConfig,
  sanitizeCmsUrl,
  sanitizeMediaUrl,
  validateSocialMediaUrl,
} from '@/lib/cms/website-config';
import type {
  SiteCmsPageRecord,
  SiteCmsSectionBlock,
  SiteCmsVersionRecord,
  SiteMediaAssetRecord,
  SocialPlatform,
  WebsiteConfig,
} from '@/lib/types';

type EditorTab =
  | 'overview'
  | 'homepage'
  | 'pages'
  | 'navigation'
  | 'media'
  | 'theme'
  | 'history';

type PreviewDevice = 'desktop' | 'tablet' | 'mobile';

const SYSTEM_PAGE_SLUGS = ['about', 'departments', 'events', 'membership', 'contact'] as const;

let cmsClientIdSeq = 0;
function nextCmsId(prefix: string): string {
  cmsClientIdSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${cmsClientIdSeq}`;
}

export function WebsiteEditor() {
  const { authFetch, role, hasPermission } = useAuth();
  const notify = useNotify();

  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [activeTab, setActiveTab] = useState<EditorTab>('overview');
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('desktop');
  const [showPreviewPane, setShowPreviewPane] = useState(true);

  const [draftConfig, setDraftConfig] = useState<WebsiteConfig>(DEFAULT_WEBSITE_CONFIG);
  const [publishedConfig, setPublishedConfig] = useState<WebsiteConfig>(DEFAULT_WEBSITE_CONFIG);
  const [draftVersion, setDraftVersion] = useState(1);
  const [publishedVersion, setPublishedVersion] = useState(1);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<string | null>(null);
  const [publishedUpdatedAt, setPublishedUpdatedAt] = useState<string | null>(null);

  const [pages, setPages] = useState<SiteCmsPageRecord[]>([]);
  const [versions, setVersions] = useState<SiteCmsVersionRecord[]>([]);
  const [media, setMedia] = useState<SiteMediaAssetRecord[]>([]);

  const [hasUnsavedDraftChanges, setHasUnsavedDraftChanges] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [publishSummary, setPublishSummary] = useState('Updated ORIVA public website content');

  const [revertTarget, setRevertTarget] = useState<SiteCmsVersionRecord | null>(null);
  const [reverting, setReverting] = useState(false);

  // Page editor state
  const [selectedPageKey, setSelectedPageKey] = useState<string>('about');
  const [pageTitleInput, setPageTitleInput] = useState('');
  const [pageSubtitleInput, setPageSubtitleInput] = useState('');
  const [pageSlugInput, setPageSlugInput] = useState('');
  const [pageStatusInput, setPageStatusInput] = useState<'draft' | 'published' | 'archived'>('published');
  const [pageShowInNav, setPageShowInNav] = useState(false);
  const [pageNavOrder, setPageNavOrder] = useState(100);
  const [pageSectionsDraft, setPageSectionsDraft] = useState<SiteCmsSectionBlock[]>([]);
  const [creatingNewPage, setCreatingNewPage] = useState(false);
  const [savingPage, setSavingPage] = useState(false);
  const [deletePageTarget, setDeletePageTarget] = useState<SiteCmsPageRecord | null>(null);

  // Media upload & guarded deletion state
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaAltInput, setMediaAltInput] = useState('');
  const [mediaCategoryInput, setMediaCategoryInput] = useState('hero');
  const [mediaDeleteTarget, setMediaDeleteTarget] = useState<{
    asset: SiteMediaAssetRecord;
    forceNeeded: boolean;
  } | null>(null);

  // Social links draft form state
  const [newSocialPlatform, setNewSocialPlatform] = useState<SocialPlatform>('instagram');
  const [newSocialLabel, setNewSocialLabel] = useState('');
  const [newSocialUrl, setNewSocialUrl] = useState('');
  const [newSocialError, setNewSocialError] = useState('');

  const canEdit = role === 'super_admin' || hasPermission('website.edit');
  const canPublish = role === 'super_admin' || hasPermission('website.publish');
  const canManageMedia =
    role === 'super_admin' || hasPermission('website.media') || hasPermission('website.edit');

  const applyPageRecordToForm = useCallback((record: SiteCmsPageRecord | null) => {
    if (!record) {
      setPageTitleInput('');
      setPageSubtitleInput('');
      setPageSlugInput('');
      setPageStatusInput('draft');
      setPageShowInNav(true);
      setPageNavOrder(60);
      setPageSectionsDraft([]);
      return;
    }
    setPageTitleInput(record.title || '');
    setPageSubtitleInput(record.subtitle || '');
    setPageSlugInput(record.slug || '');
    setPageStatusInput(record.status || 'published');
    setPageShowInNav(Boolean(record.show_in_nav));
    setPageNavOrder(Number(record.nav_order || 100));
    setPageSectionsDraft(
      Array.isArray(record.draft_sections) ? record.draft_sections : []
    );
  }, []);

  const selectedPageRecord = useMemo(
    () => (creatingNewPage ? null : pages.find((p) => p.slug === selectedPageKey) || null),
    [creatingNewPage, pages, selectedPageKey]
  );

  const loadWebsiteCms = useCallback(async (syncSlug?: string) => {
    try {
      const res = await authFetch('/api/admin/website');
      const data = await res.json();
      if (!res.ok) {
        notify.error('Website CMS access error', data.error || 'Could not load website editor.');
        return;
      }
      setMigrationPending(Boolean(data.migrationPending));
      setDraftConfig(mergeWebsiteConfig(data.draftState?.config));
      setPublishedConfig(mergeWebsiteConfig(data.publishedState?.config));
      setDraftVersion(Number(data.draftState?.version_number || 1));
      setPublishedVersion(Number(data.publishedState?.version_number || 1));
      setDraftUpdatedAt(data.draftState?.updated_at || null);
      setPublishedUpdatedAt(data.publishedState?.updated_at || null);
      const loadedPages: SiteCmsPageRecord[] = Array.isArray(data.pages) ? data.pages : [];
      setPages(loadedPages);
      setVersions(Array.isArray(data.versions) ? data.versions : []);
      setMedia(Array.isArray(data.media) ? data.media : []);
      setHasUnsavedDraftChanges(false);

      const targetSlug = syncSlug || 'about';
      const matchingPage = loadedPages.find((p) => p.slug === targetSlug) || null;
      if (matchingPage) {
        applyPageRecordToForm(matchingPage);
      }
    } catch {
      notify.error('Connection error', 'Could not load website editor data.');
    } finally {
      setLoading(false);
    }
  }, [applyPageRecordToForm, authFetch, notify]);

  useEffect(() => {
    void Promise.resolve().then(() => loadWebsiteCms('about'));
  }, [loadWebsiteCms]);

  const handleSelectPageSlug = (slug: string) => {
    setCreatingNewPage(false);
    setSelectedPageKey(slug);
    const matching = pages.find((p) => p.slug === slug) || null;
    applyPageRecordToForm(matching);
  };

  const handleStartCreatingPage = () => {
    setCreatingNewPage(true);
    applyPageRecordToForm(null);
  };

  const updateDraft = (updater: (prev: WebsiteConfig) => WebsiteConfig) => {
    setDraftConfig((prev) => updater(prev));
    setHasUnsavedDraftChanges(true);
  };

  const handleSaveDraftConfig = async (): Promise<boolean> => {
    if (!canEdit) return false;
    const links = draftConfig.navigation.socialLinks || [];
    const seenUrls = new Set<string>();
    for (const sLink of links) {
      const check = validateSocialMediaUrl(sLink.url);
      if (!check.valid) {
        notify.error(
          'Invalid social media URL',
          `${sLink.label || sLink.platform}: ${check.error}`
        );
        return false;
      }
      const normKey = check.url.replace(/\/+$/, '').toLowerCase();
      if (seenUrls.has(normKey)) {
        notify.error(
          'Duplicate social media link',
          `Duplicate URL detected: ${check.url}. Remove duplicate entries before saving.`
        );
        return false;
      }
      seenUrls.add(normKey);
    }

    setSavingDraft(true);
    try {
      const res = await authFetch('/api/admin/website', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_draft_config',
          config: draftConfig,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Save draft failed', data.error || 'Unable to save website draft.');
        return false;
      }
      setHasUnsavedDraftChanges(false);
      notify.success('Draft saved', 'Website draft updated. Use Open Preview or Publish Changes.');
      await loadWebsiteCms();
      return true;
    } catch {
      notify.error('Network error', 'Failed to save website draft.');
      return false;
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublishWebsite = async () => {
    if (!canPublish) return;
    setPublishing(true);
    try {
      if (hasUnsavedDraftChanges) {
        const savedOk = await handleSaveDraftConfig();
        if (!savedOk) {
          setPublishing(false);
          return;
        }
      }
      const res = await authFetch('/api/admin/website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'publish',
          summary: publishSummary.trim() || 'Published live public website update',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Publish failed', data.error || 'Unable to publish changes.');
        return;
      }
      notify.success(
        'Website published',
        `Live public website updated to v${data.versionNumber}.`
      );
      setPublishConfirmOpen(false);
      await loadWebsiteCms();
    } catch {
      notify.error('Network error', 'Could not publish website.');
    } finally {
      setPublishing(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (!canEdit) return;
    setSavingDraft(true);
    try {
      const res = await authFetch('/api/admin/website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset_draft' }),
      });
      if (res.ok) {
        notify.info('Draft discarded', 'Draft reverted to match currently published website.');
        await loadWebsiteCms();
      } else {
        notify.error('Reset failed', 'Could not reset draft.');
      }
    } finally {
      setSavingDraft(false);
    }
  };

  const handleRevertVersion = async () => {
    if (!revertTarget || !canPublish) return;
    setReverting(true);
    try {
      const res = await authFetch('/api/admin/website', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'revert',
          versionId: revertTarget.id,
          publishImmediately: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Revert failed', data.error || 'Could not revert to version.');
        return;
      }
      notify.success(
        'Website reverted',
        `Restored snapshot v${revertTarget.version_number} as live v${data.versionNumber}.`
      );
      setRevertTarget(null);
      await loadWebsiteCms();
    } finally {
      setReverting(false);
    }
  };

  const handleSavePage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingPage(true);
    try {
      // Save draft pageOverrides along with page blocks if system page
      if (hasUnsavedDraftChanges) {
        await authFetch('/api/admin/website', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'save_draft_config', config: draftConfig }),
        });
      }

      const res = await authFetch('/api/admin/website', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_page',
          id: selectedPageRecord?.id,
          slug: selectedPageRecord?.is_system_page
            ? selectedPageRecord.slug
            : pageSlugInput.trim().toLowerCase(),
          title: pageTitleInput.trim() || 'Untitled Page',
          subtitle: pageSubtitleInput.trim(),
          draft_sections: pageSectionsDraft,
          status: pageStatusInput,
          show_in_nav: pageShowInNav,
          nav_order: Number(pageNavOrder || 100),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Page save failed', data.error || 'Unable to save page draft.');
        return;
      }
      notify.success('Page draft saved', `Saved draft for /${data.page.slug}.`);
      setCreatingNewPage(false);
      setSelectedPageKey(data.page.slug);
      setHasUnsavedDraftChanges(false);
      await loadWebsiteCms(data.page.slug);
    } finally {
      setSavingPage(false);
    }
  };

  const handleDeleteCustomPage = async () => {
    if (!deletePageTarget || !canEdit) return;
    const res = await authFetch('/api/admin/website', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_page', pageId: deletePageTarget.id }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify.error('Delete blocked', data.error || 'Unable to delete page.');
    } else {
      notify.success('Page deleted', `Removed /p/${deletePageTarget.slug}.`);
      setSelectedPageKey('about');
      await loadWebsiteCms('about');
    }
    setDeletePageTarget(null);
  };

  const handleUploadMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canManageMedia) return;
    setUploadingMedia(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'public-assets');
      fd.append('purpose', 'website-media');
      fd.append('file', file);
      fd.append('altText', mediaAltInput.trim() || file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', mediaCategoryInput);

      const res = await authFetch('/api/storage/upload', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Upload failed', data.error || 'Could not upload media file.');
        return;
      }
      setMediaAltInput('');
      notify.success('Media uploaded', `${file.name} added to Media Library.`);
      await loadWebsiteCms();
    } finally {
      setUploadingMedia(false);
      e.target.value = '';
    }
  };

  const handleDeleteMedia = async () => {
    if (!mediaDeleteTarget) return;
    const { asset, forceNeeded } = mediaDeleteTarget;
    const res = await authFetch(
      `/api/admin/website?mediaId=${encodeURIComponent(asset.id)}${forceNeeded ? '&force=true' : ''}`,
      { method: 'DELETE' }
    );
    const data = await res.json();
    if (res.status === 409 && data.inUse && !forceNeeded) {
      setMediaDeleteTarget({ asset, forceNeeded: true });
      return;
    }
    if (!res.ok) {
      notify.error('Delete failed', data.error || 'Could not delete media asset.');
    } else {
      notify.success('Media deleted', `${asset.file_name} removed from Media Library.`);
      await loadWebsiteCms();
    }
    setMediaDeleteTarget(null);
  };

  const addSectionBlock = (type: SiteCmsSectionBlock['type']) => {
    const id = nextCmsId('sec');
    const base: SiteCmsSectionBlock = {
      id,
      type,
      title:
        type === 'faq_list'
          ? 'Frequently Asked Questions'
          : type === 'feature_list'
            ? 'Key Highlights'
            : type === 'cta_band'
              ? 'Get Involved with ORIVA'
              : 'New Section Title',
      body: 'Add clear, concise organizational information for public visitors.',
      imageUrl: type === 'hero_banner' || type === 'image_callout' ? '/images/dept-atelier.jpg' : '',
      imageAlt: 'ORIVA illustration',
      ctaLabel: type === 'cta_band' || type === 'hero_banner' ? 'Explore Membership' : '',
      ctaHref: type === 'cta_band' || type === 'hero_banner' ? '/membership' : '',
      items:
        type === 'feature_list' || type === 'faq_list'
          ? [
              {
                id: `${id}-1`,
                title: type === 'faq_list' ? 'How are applications reviewed?' : 'Structured Review',
                detail: 'All submissions pass through verified departmental oversight.',
              },
            ]
          : undefined,
      visible: true,
    };
    setPageSectionsDraft((prev) => [...prev, base]);
  };

  const moveSectionBlock = (idx: number, dir: -1 | 1) => {
    setPageSectionsDraft((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target]!, next[idx]!];
      return next;
    });
  };

  const themeTokens = getWebsiteThemeTokens(draftConfig.theme);
  const previewFrameWidthClass =
    previewDevice === 'mobile'
      ? 'max-w-[390px]'
      : previewDevice === 'tablet'
        ? 'max-w-[768px]'
        : 'w-full';

  const draftDiffersFromPublished = useMemo(
    () => JSON.stringify(draftConfig) !== JSON.stringify(publishedConfig),
    [draftConfig, publishedConfig]
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-16 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
        <div className="h-80 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {migrationPending && (
        <div className="rounded-xl border border-[#C5A36B] bg-[#F8F4ED] p-4 text-xs text-[#282321]">
          <p className="font-semibold text-[#571C2C]">Database Migration 0008 Pending</p>
          <p className="mt-1 text-[#665E59]">
            Run <span className="font-mono">supabase/migrations/0008_oriva_authority_matrix_deletion_cms.sql</span> in Supabase SQL Editor to persist draft edits, custom pages, media assets, and version snapshots.
          </p>
        </div>
      )}

      {/* Top Sticky Editor Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-semibold text-[#282321] flex items-center gap-1.5">
              <Globe className="h-4 w-4 text-[#571C2C]" />
              <span>Interactive Public Website Editor</span>
            </span>
            <span className="text-[#DDD4C6]">·</span>
            <span className="font-mono tabular-nums text-[#665E59]">
              Published v{publishedVersion}
            </span>
            <span className="text-[#DDD4C6]">·</span>
            <span className="font-mono tabular-nums text-[#665E59]">Draft v{draftVersion}</span>
            {(hasUnsavedDraftChanges || draftDiffersFromPublished) && (
              <>
                <span className="text-[#DDD4C6]">·</span>
                <span className="font-medium text-[#82612E]">
                  {hasUnsavedDraftChanges ? 'Unsaved Editor Changes' : 'Unpublished Draft Ahead of Live'}
                </span>
              </>
            )}
          </div>
          <p className="text-[11px] text-[#665E59]">
            Safe structured CMS editing with draft preview, live responsive canvas, and versioned rollback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-0.5">
            {(
              [
                ['desktop', Monitor, 'Desktop'],
                ['tablet', Tablet, 'Tablet'],
                ['mobile', Smartphone, 'Mobile'],
              ] as const
            ).map(([dev, Icon, label]) => (
              <button
                key={dev}
                type="button"
                onClick={() => {
                  setPreviewDevice(dev);
                  setShowPreviewPane(true);
                }}
                title={`${label} preview`}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  previewDevice === dev && showPreviewPane
                    ? 'bg-[#FFFCF7] text-[#571C2C] shadow-xs'
                    : 'text-[#665E59] hover:text-[#282321]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowPreviewPane((p) => !p)}
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#F8F4ED] whitespace-nowrap shrink-0"
          >
            {showPreviewPane ? 'Hide Preview' : 'Show Preview'}
          </button>

          <Link
            href="/?preview=draft"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#F8F4ED] whitespace-nowrap shrink-0"
          >
            <Eye className="h-3.5 w-3.5 text-[#571C2C]" />
            <span>Open Preview Mode</span>
            <ExternalLink className="h-3 w-3 text-[#665E59]" />
          </Link>

          {canEdit && (
            <button
              type="button"
              disabled={savingDraft}
              onClick={() => void handleSaveDraftConfig()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#571C2C]/40 bg-[#F8F4ED] px-3.5 py-1.5 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingDraft ? 'Saving...' : 'Save Draft'}</span>
            </button>
          )}

          {canPublish && (
            <button
              type="button"
              disabled={publishing}
              onClick={() => setPublishConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{publishing ? 'Publishing...' : 'Publish Changes'}</span>
            </button>
          )}
        </div>
      </div>

      {/* CMS Section Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-1.5">
        {(
          [
            ['overview', 'Overview', Globe],
            ['homepage', 'Homepage Editor', LayoutTemplate],
            ['pages', 'Public Pages', Layers],
            ['navigation', 'Navigation Manager', ExternalLink],
            ['media', 'Media Library', ImageIcon],
            ['theme', 'Theme & Layout', Palette],
            ['history', 'Publish History', History],
          ] as const
        ).map(([tabKey, label, Icon]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setActiveTab(tabKey)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === tabKey
                ? 'bg-[#571C2C] text-[#F8F4ED]'
                : 'text-[#665E59] hover:bg-[#FFFCF7] hover:text-[#282321]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Editor Panels + Live Preview Split */}
      <div className={`grid grid-cols-1 gap-6 ${showPreviewPane ? 'xl:grid-cols-12' : ''}`}>
        <div className={showPreviewPane ? 'xl:col-span-7 space-y-6' : 'space-y-6'}>
          {/* 1. OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6">
              <div className="space-y-1">
                <h3 className="font-display text-lg font-semibold text-[#282321]">
                  Public Website Status &amp; Publishing Controls
                </h3>
                <p className="text-xs text-[#665E59]">
                  Edit copy, homepage sections, public pages, navigation menus, media assets, and theme settings safely in Draft before publishing live.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 p-4 space-y-1">
                  <p className="text-[#665E59]">Published Live Version</p>
                  <p className="font-mono text-xl font-bold tabular-nums text-[#245C3E]">
                    v{publishedVersion}
                  </p>
                  <p className="text-[11px] text-[#665E59]">
                    {publishedUpdatedAt
                      ? `Updated ${new Date(publishedUpdatedAt).toLocaleString()}`
                      : 'Default baseline active'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 p-4 space-y-1">
                  <p className="text-[#665E59]">Current Draft Version</p>
                  <p className="font-mono text-xl font-bold tabular-nums text-[#571C2C]">
                    v{draftVersion}
                  </p>
                  <p className="text-[11px] text-[#665E59]">
                    {draftUpdatedAt
                      ? `Edited ${new Date(draftUpdatedAt).toLocaleString()}`
                      : 'Synced with live'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 p-4 space-y-1">
                  <p className="text-[#665E59]">Pages &amp; Media Assets</p>
                  <p className="font-mono text-xl font-bold tabular-nums text-[#282321]">
                    {pages.length} / {media.length}
                  </p>
                  <p className="text-[11px] text-[#665E59]">Managed pages / public-assets</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DDD4C6] pt-4">
                <div className="flex flex-wrap gap-2 text-xs">
                  {(['/', '/about', '/departments', '/events', '/membership', '/contact'] as const).map(
                    (route) => (
                      <Link
                        key={route}
                        href={`${route}?preview=draft`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 font-medium text-[#282321] hover:border-[#571C2C]"
                      >
                        <span>Preview {route === '/' ? 'Home' : route}</span>
                        <ExternalLink className="h-3 w-3 text-[#665E59]" />
                      </Link>
                    )
                  )}
                </div>

                {canEdit && (draftDiffersFromPublished || hasUnsavedDraftChanges) && (
                  <button
                    type="button"
                    onClick={() => void handleDiscardDraft()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#9B2C2C]/30 px-3 py-1.5 text-xs font-medium text-[#9B2C2C] hover:bg-[#FBF2F1]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Discard Draft Changes</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 2. HOMEPAGE EDITOR */}
          {activeTab === 'homepage' && (
            <div className="space-y-6">
              {/* Announcement Banner */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold text-[#282321]">
                    Announcement Banner
                  </h3>
                  <label className="flex items-center gap-2 text-xs font-medium text-[#282321]">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={draftConfig.announcementBanner.enabled}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          announcementBanner: { ...p.announcementBanner, enabled: e.target.checked },
                        }))
                      }
                      className="accent-[#571C2C]"
                    />
                    <span>Show Top Banner</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="font-medium text-[#282321]">Banner Message</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.announcementBanner.text}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          announcementBanner: { ...p.announcementBanner, text: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Banner Tone</label>
                    <select
                      disabled={!canEdit}
                      value={draftConfig.announcementBanner.tone}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          announcementBanner: {
                            ...p.announcementBanner,
                            tone: e.target.value as 'burgundy' | 'terracotta' | 'plum',
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    >
                      <option value="burgundy">Burgundy</option>
                      <option value="terracotta">Terracotta</option>
                      <option value="plum">Deep Plum</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Link Label</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.announcementBanner.linkLabel}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          announcementBanner: { ...p.announcementBanner, linkLabel: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <label className="font-medium text-[#282321]">Link Destination</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.announcementBanner.linkHref}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          announcementBanner: { ...p.announcementBanner, linkHref: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                    />
                  </div>
                </div>
              </section>

              {/* Hero Section */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
                <h3 className="font-display text-base font-semibold text-[#282321]">
                  Homepage Hero Section
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-medium text-[#282321]">Eyebrow Kicker</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.kicker}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, kicker: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-medium text-[#282321]">Hero Headline</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.headline}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, headline: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-medium text-[#282321]">Subheadline</label>
                    <textarea
                      rows={3}
                      disabled={!canEdit}
                      value={draftConfig.hero.subheadline}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, subheadline: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Primary CTA Label</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.primaryCtaLabel}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, primaryCtaLabel: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Primary CTA Link</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.primaryCtaHref}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, primaryCtaHref: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Secondary CTA Label</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.secondaryCtaLabel}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, secondaryCtaLabel: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium text-[#282321]">Secondary CTA Link</label>
                    <input
                      disabled={!canEdit}
                      value={draftConfig.hero.secondaryCtaHref}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, secondaryCtaHref: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-medium text-[#282321]">Hero Image URL (or pick from Media Library)</label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        disabled={!canEdit}
                        value={draftConfig.hero.heroImageUrl}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            hero: { ...p.hero, heroImageUrl: e.target.value },
                          }))
                        }
                        className="flex-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                      />
                      {media.length > 0 && (
                        <select
                          disabled={!canEdit}
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const chosen = media.find((m) => m.public_url === e.target.value);
                            updateDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                heroImageUrl: e.target.value,
                                heroImageAlt: chosen?.alt_text || p.hero.heroImageAlt,
                              },
                            }));
                          }}
                          className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-2"
                        >
                          <option value="">Insert Uploaded Media...</option>
                          {media.map((m) => (
                            <option key={m.id} value={m.public_url}>
                              {m.file_name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Modules Showcase */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold text-[#282321]">
                    Six Core Organizational Modules Showcase
                  </h3>
                  <label className="flex items-center gap-2 text-xs font-medium text-[#282321]">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={draftConfig.theme.showModulesSection}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          theme: { ...p.theme, showModulesSection: e.target.checked },
                        }))
                      }
                      className="accent-[#571C2C]"
                    />
                    <span>Display on Homepage</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <input
                    disabled={!canEdit}
                    value={draftConfig.pillars.kicker}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        pillars: { ...p.pillars, kicker: e.target.value },
                      }))
                    }
                    placeholder="Section Kicker"
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                  <input
                    disabled={!canEdit}
                    value={draftConfig.pillars.heading}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        pillars: { ...p.pillars, heading: e.target.value },
                      }))
                    }
                    placeholder="Section Heading"
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  {draftConfig.pillars.items.map((item, idx) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#571C2C]">
                          Module {item.number}
                        </span>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={item.visible}
                            onChange={(e) =>
                              updateDraft((p) => {
                                const next = [...p.pillars.items];
                                next[idx] = { ...item, visible: e.target.checked };
                                return { ...p, pillars: { ...p.pillars, items: next } };
                              })
                            }
                            className="accent-[#571C2C]"
                          />
                          <span>Visible</span>
                        </label>
                      </div>
                      <input
                        disabled={!canEdit}
                        value={item.title}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.pillars.items];
                            next[idx] = { ...item, title: e.target.value };
                            return { ...p, pillars: { ...p.pillars, items: next } };
                          })
                        }
                        className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-medium"
                      />
                      <textarea
                        rows={2}
                        disabled={!canEdit}
                        value={item.description}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.pillars.items];
                            next[idx] = { ...item, description: e.target.value };
                            return { ...p, pillars: { ...p.pillars, items: next } };
                          })
                        }
                        className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                      />
                    </div>
                  ))}
                </div>
              </section>

              {/* Bottom CTA Band */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-semibold text-[#282321]">
                    Homepage Call-to-Action Band
                  </h3>
                  <label className="flex items-center gap-2 text-xs font-medium text-[#282321]">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={draftConfig.ctaSection.enabled}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          ctaSection: { ...p.ctaSection, enabled: e.target.checked },
                        }))
                      }
                      className="accent-[#571C2C]"
                    />
                    <span>Show CTA Band</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <input
                    disabled={!canEdit}
                    value={draftConfig.ctaSection.heading}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        ctaSection: { ...p.ctaSection, heading: e.target.value },
                      }))
                    }
                    placeholder="Heading"
                    className="sm:col-span-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                  <textarea
                    rows={2}
                    disabled={!canEdit}
                    value={draftConfig.ctaSection.body}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        ctaSection: { ...p.ctaSection, body: e.target.value },
                      }))
                    }
                    placeholder="Supporting text"
                    className="sm:col-span-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                  <input
                    disabled={!canEdit}
                    value={draftConfig.ctaSection.primaryLabel}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        ctaSection: { ...p.ctaSection, primaryLabel: e.target.value },
                      }))
                    }
                    placeholder="Primary Label"
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                  <input
                    disabled={!canEdit}
                    value={draftConfig.ctaSection.primaryHref}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        ctaSection: { ...p.ctaSection, primaryHref: e.target.value },
                      }))
                    }
                    placeholder="Primary Link"
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                  />
                </div>
              </section>
            </div>
          )}

          {/* 3. PUBLIC PAGES EDITOR */}
          {activeTab === 'pages' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <div className="flex flex-wrap gap-1.5">
                  {SYSTEM_PAGE_SLUGS.map((slug) => (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => handleSelectPageSlug(slug)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                        !creatingNewPage && selectedPageKey === slug
                          ? 'bg-[#571C2C] text-[#F8F4ED]'
                          : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321]'
                      }`}
                    >
                      /{slug}
                    </button>
                  ))}
                  {pages
                    .filter((p) => !p.is_system_page)
                    .map((cp) => (
                      <button
                        key={cp.id}
                        type="button"
                        onClick={() => handleSelectPageSlug(cp.slug)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                          !creatingNewPage && selectedPageKey === cp.slug
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321]'
                        }`}
                      >
                        /p/{cp.slug}
                      </button>
                    ))}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleStartCreatingPage}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-3 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New Custom Page</span>
                  </button>
                )}
              </div>

              {/* System Page Copy Overrides */}
              {!creatingNewPage &&
                (selectedPageKey === 'about' ||
                  selectedPageKey === 'departments' ||
                  selectedPageKey === 'events' ||
                  selectedPageKey === 'membership' ||
                  selectedPageKey === 'contact') && (
                  <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
                    <h3 className="font-display text-base font-semibold text-[#282321] capitalize">
                      /{selectedPageKey} Header &amp; Copy Settings
                    </h3>
                    <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div className="space-y-1">
                        <label className="font-medium text-[#282321]">Kicker</label>
                        <input
                          disabled={!canEdit}
                          value={draftConfig.pageOverrides[selectedPageKey].kicker}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              pageOverrides: {
                                ...p.pageOverrides,
                                [selectedPageKey]: {
                                  ...p.pageOverrides[selectedPageKey],
                                  kicker: e.target.value,
                                },
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-medium text-[#282321]">Page Title</label>
                        <input
                          disabled={!canEdit}
                          value={draftConfig.pageOverrides[selectedPageKey].title}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              pageOverrides: {
                                ...p.pageOverrides,
                                [selectedPageKey]: {
                                  ...p.pageOverrides[selectedPageKey],
                                  title: e.target.value,
                                },
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <label className="font-medium text-[#282321]">Introduction Text</label>
                        <textarea
                          rows={2}
                          disabled={!canEdit}
                          value={draftConfig.pageOverrides[selectedPageKey].intro}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              pageOverrides: {
                                ...p.pageOverrides,
                                [selectedPageKey]: {
                                  ...p.pageOverrides[selectedPageKey],
                                  intro: e.target.value,
                                },
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                        />
                      </div>

                      {selectedPageKey === 'contact' && (
                        <>
                          <div className="space-y-1">
                            <label className="font-medium text-[#282321]">Official Email</label>
                            <input
                              disabled={!canEdit}
                              value={draftConfig.pageOverrides.contact.officialEmail}
                              onChange={(e) =>
                                updateDraft((p) => ({
                                  ...p,
                                  pageOverrides: {
                                    ...p.pageOverrides,
                                    contact: {
                                      ...p.pageOverrides.contact,
                                      officialEmail: e.target.value,
                                    },
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="font-medium text-[#282321]">Office Hours</label>
                            <input
                              disabled={!canEdit}
                              value={draftConfig.pageOverrides.contact.officeHours}
                              onChange={(e) =>
                                updateDraft((p) => ({
                                  ...p,
                                  pageOverrides: {
                                    ...p.pageOverrides,
                                    contact: {
                                      ...p.pageOverrides.contact,
                                      officeHours: e.target.value,
                                    },
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-2">
                            <label className="font-medium text-[#282321]">Location Note</label>
                            <input
                              disabled={!canEdit}
                              value={draftConfig.pageOverrides.contact.locationNote}
                              onChange={(e) =>
                                updateDraft((p) => ({
                                  ...p,
                                  pageOverrides: {
                                    ...p.pageOverrides,
                                    contact: {
                                      ...p.pageOverrides.contact,
                                      locationNote: e.target.value,
                                    },
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

              {/* Structured Sections Builder (works for both system pages & custom /p/[slug] pages) */}
              <form
                onSubmit={handleSavePage}
                className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD4C6] pb-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#282321]">
                      {creatingNewPage
                        ? 'Create New Public Page'
                        : `Page Sections (${selectedPageRecord?.is_system_page ? `/${selectedPageKey}` : `/p/${pageSlugInput}`})`}
                    </h3>
                    <p className="text-[11px] text-[#665E59]">
                      Add structured, responsive content blocks (Hero Banner, Text, Feature Cards, Image Callout, CTA Band, FAQ).
                    </p>
                  </div>
                  {selectedPageRecord && !selectedPageRecord.is_system_page && canEdit && (
                    <button
                      type="button"
                      onClick={() => setDeletePageTarget(selectedPageRecord)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#9B2C2C]/30 px-2.5 py-1 text-xs font-medium text-[#9B2C2C] hover:bg-[#FBF2F1]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Page</span>
                    </button>
                  )}
                </div>

                {(creatingNewPage || (selectedPageRecord && !selectedPageRecord.is_system_page)) && (
                  <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="font-medium text-[#282321]">Page Title *</label>
                      <input
                        required
                        disabled={!canEdit}
                        value={pageTitleInput}
                        onChange={(e) => setPageTitleInput(e.target.value)}
                        placeholder="Annual Impact Report"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium text-[#282321]">URL Slug (/p/slug) *</label>
                      <input
                        required
                        disabled={!canEdit || Boolean(selectedPageRecord?.is_system_page)}
                        value={pageSlugInput}
                        onChange={(e) =>
                          setPageSlugInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))
                        }
                        placeholder="annual-impact"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="font-medium text-[#282321]">Subtitle</label>
                      <input
                        disabled={!canEdit}
                        value={pageSubtitleInput}
                        onChange={(e) => setPageSubtitleInput(e.target.value)}
                        placeholder="Summary subtitle displayed beneath page headline"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium text-[#282321]">Publication Status</label>
                      <select
                        disabled={!canEdit}
                        value={pageStatusInput}
                        onChange={(e) =>
                          setPageStatusInput(e.target.value as 'draft' | 'published' | 'archived')
                        }
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                      >
                        <option value="draft">Draft</option>
                        <option value="published">Published (upon site publish)</option>
                        <option value="archived">Archived</option>
                      </select>
                    </div>
                    <div className="flex items-end gap-4 pb-1">
                      <label className="flex items-center gap-2 font-medium text-[#282321]">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={pageShowInNav}
                          onChange={(e) => setPageShowInNav(e.target.checked)}
                          className="accent-[#571C2C]"
                        />
                        <span>Show in Top Navigation</span>
                      </label>
                    </div>
                  </div>
                )}

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#665E59]">Add Block:</span>
                    {(
                      [
                        ['rich_text', 'Rich Text'],
                        ['hero_banner', 'Banner'],
                        ['feature_list', 'Feature Grid'],
                        ['image_callout', 'Image Callout'],
                        ['faq_list', 'FAQ List'],
                        ['cta_band', 'CTA Band'],
                      ] as const
                    ).map(([typeKey, label]) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => addSectionBlock(typeKey)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1 text-[11px] font-medium text-[#282321] hover:border-[#571C2C]"
                      >
                        <FilePlus2 className="h-3 w-3 text-[#571C2C]" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-3">
                  {pageSectionsDraft.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-[#DDD4C6] p-4 text-center text-xs text-[#665E59]">
                      No custom section blocks on this page yet. Add a structured block above.
                    </p>
                  ) : (
                    pageSectionsDraft.map((block, idx) => (
                      <div
                        key={block.id}
                        className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#571C2C] uppercase">
                            {idx + 1}. {block.type.replace(/_/g, ' ')}
                          </span>
                          <div className="flex items-center gap-2">
                            <label className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={block.visible !== false}
                                onChange={(e) =>
                                  setPageSectionsDraft((prev) =>
                                    prev.map((b, i) =>
                                      i === idx ? { ...b, visible: e.target.checked } : b
                                    )
                                  )
                                }
                              />
                              <span>Visible</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => moveSectionBlock(idx, -1)}
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1"
                              title="Move up"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveSectionBlock(idx, 1)}
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1"
                              title="Move down"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPageSectionsDraft((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="rounded border border-[#9B2C2C]/30 bg-[#FFFCF7] p-1 text-[#9B2C2C]"
                              title="Remove block"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            value={block.title}
                            onChange={(e) =>
                              setPageSectionsDraft((prev) =>
                                prev.map((b, i) =>
                                  i === idx ? { ...b, title: e.target.value } : b
                                )
                              )
                            }
                            placeholder="Section Title"
                            className="sm:col-span-2 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-medium"
                          />
                          <textarea
                            rows={2}
                            value={block.body}
                            onChange={(e) =>
                              setPageSectionsDraft((prev) =>
                                prev.map((b, i) =>
                                  i === idx ? { ...b, body: e.target.value } : b
                                )
                              )
                            }
                            placeholder="Section Body Copy"
                            className="sm:col-span-2 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                          />
                          {(block.type === 'hero_banner' || block.type === 'image_callout') && (
                            <input
                              value={block.imageUrl || ''}
                              onChange={(e) =>
                                setPageSectionsDraft((prev) =>
                                  prev.map((b, i) =>
                                    i === idx ? { ...b, imageUrl: e.target.value } : b
                                  )
                                )
                              }
                              placeholder="Image URL (/images/... or Media Library URL)"
                              className="sm:col-span-2 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-mono"
                            />
                          )}
                          <input
                            value={block.ctaLabel || ''}
                            onChange={(e) =>
                              setPageSectionsDraft((prev) =>
                                prev.map((b, i) =>
                                  i === idx ? { ...b, ctaLabel: e.target.value } : b
                                )
                              )
                            }
                            placeholder="Optional Button Label"
                            className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                          />
                          <input
                            value={block.ctaHref || ''}
                            onChange={(e) =>
                              setPageSectionsDraft((prev) =>
                                prev.map((b, i) =>
                                  i === idx ? { ...b, ctaHref: e.target.value } : b
                                )
                              )
                            }
                            placeholder="Optional Button Link (/membership)"
                            className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-mono"
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {canEdit && (
                  <button
                    type="submit"
                    disabled={savingPage}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-50"
                  >
                    {savingPage ? 'Saving Page...' : 'Save Page Draft'}
                  </button>
                )}
              </form>
            </div>
          )}

          {/* 4. NAVIGATION MANAGER */}
          {activeTab === 'navigation' && (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6 text-xs">
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-[#282321]">
                  Header Links, Primary CTA &amp; Footer Manager
                </h3>
                <p className="text-[#665E59]">
                  Internal administrative paths (/admin, /dashboard) are automatically blocked from public menus.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Guest Primary Button Label</label>
                  <input
                    disabled={!canEdit}
                    value={draftConfig.navigation.primaryActionLabel}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        navigation: { ...p.navigation, primaryActionLabel: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Guest Primary Button Link</label>
                  <input
                    disabled={!canEdit}
                    value={draftConfig.navigation.primaryActionHref}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        navigation: { ...p.navigation, primaryActionHref: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-[#282321]">Header Navigation Links</p>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft((p) => ({
                          ...p,
                          navigation: {
                            ...p.navigation,
                            headerLinks: [
                              ...p.navigation.headerLinks,
                              {
                                id: nextCmsId('nav'),
                                label: 'New Link',
                                href: '/about',
                                visible: true,
                                openInNewTab: false,
                              },
                            ],
                          },
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1 font-medium text-[#571C2C]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Nav Link</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {draftConfig.navigation.headerLinks.map((link, idx) => (
                    <div
                      key={link.id}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3 sm:grid-cols-12 sm:items-center"
                    >
                      <input
                        disabled={!canEdit}
                        value={link.label}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.navigation.headerLinks];
                            next[idx] = { ...link, label: e.target.value };
                            return { ...p, navigation: { ...p.navigation, headerLinks: next } };
                          })
                        }
                        className="sm:col-span-4 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                      />
                      <input
                        disabled={!canEdit}
                        value={link.href}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.navigation.headerLinks];
                            next[idx] = { ...link, href: e.target.value };
                            return { ...p, navigation: { ...p.navigation, headerLinks: next } };
                          })
                        }
                        className="sm:col-span-5 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-mono"
                      />
                      <div className="sm:col-span-3 flex items-center justify-end gap-2">
                        <label className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={link.visible}
                            onChange={(e) =>
                              updateDraft((p) => {
                                const next = [...p.navigation.headerLinks];
                                next[idx] = { ...link, visible: e.target.checked };
                                return {
                                  ...p,
                                  navigation: { ...p.navigation, headerLinks: next },
                                };
                              })
                            }
                          />
                          <span>Show</span>
                        </label>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                navigation: {
                                  ...p.navigation,
                                  headerLinks: p.navigation.headerLinks.filter(
                                    (_, i) => i !== idx
                                  ),
                                },
                              }))
                            }
                            className="text-[#9B2C2C] hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Official Social Media Links Manager */}
              <div className="space-y-4 border-t border-[#DDD4C6] pt-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <Share2 className="h-3.5 w-3.5 text-[#571C2C]" />
                    <p className="font-semibold text-[#282321]">Official Social Media Links</p>
                  </div>
                  <p className="text-[#665E59]">
                    Displayed in the public website footer. Only valid external <span className="font-mono">https://</span> links without duplicates are permitted.
                  </p>
                </div>

                <div className="space-y-2">
                  {(draftConfig.navigation.socialLinks || []).length === 0 ? (
                    <p className="rounded-lg border border-dashed border-[#DDD4C6] bg-[#F8F4ED]/40 p-3 text-center text-[#665E59]">
                      No social links configured. Add one below.
                    </p>
                  ) : (
                    (draftConfig.navigation.socialLinks || []).map((sLink, idx, arr) => {
                      const urlValidation = validateSocialMediaUrl(sLink.url);
                      const normKey = urlValidation.valid
                        ? urlValidation.url.replace(/\/+$/, '').toLowerCase()
                        : '';
                      const isDuplicate =
                        Boolean(normKey) &&
                        arr.some(
                          (other, oIdx) =>
                            oIdx !== idx &&
                            validateSocialMediaUrl(other.url).valid &&
                            validateSocialMediaUrl(other.url).url.replace(/\/+$/, '').toLowerCase() ===
                              normKey
                        );

                      return (
                        <div
                          key={sLink.id}
                          className="space-y-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3"
                        >
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                            <select
                              disabled={!canEdit}
                              value={sLink.platform}
                              onChange={(e) => {
                                const nextPlatform = e.target.value as SocialPlatform;
                                const optLabel =
                                  SOCIAL_PLATFORM_OPTIONS.find((o) => o.value === nextPlatform)?.label ||
                                  'Social';
                                updateDraft((p) => {
                                  const next = [...(p.navigation.socialLinks || [])];
                                  const prevOptLabel =
                                    SOCIAL_PLATFORM_OPTIONS.find((o) => o.value === sLink.platform)
                                      ?.label || '';
                                  next[idx] = {
                                    ...sLink,
                                    platform: nextPlatform,
                                    label:
                                      !sLink.label || sLink.label === prevOptLabel
                                        ? optLabel
                                        : sLink.label,
                                  };
                                  return {
                                    ...p,
                                    navigation: { ...p.navigation, socialLinks: next },
                                  };
                                });
                              }}
                              className="sm:col-span-3 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                            >
                              {SOCIAL_PLATFORM_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            <input
                              disabled={!canEdit}
                              value={sLink.label}
                              placeholder="Display Label"
                              onChange={(e) =>
                                updateDraft((p) => {
                                  const next = [...(p.navigation.socialLinks || [])];
                                  next[idx] = { ...sLink, label: e.target.value };
                                  return {
                                    ...p,
                                    navigation: { ...p.navigation, socialLinks: next },
                                  };
                                })
                              }
                              className="sm:col-span-3 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                            />

                            <input
                              disabled={!canEdit}
                              value={sLink.url}
                              placeholder="https://..."
                              onChange={(e) =>
                                updateDraft((p) => {
                                  const next = [...(p.navigation.socialLinks || [])];
                                  next[idx] = { ...sLink, url: e.target.value };
                                  return {
                                    ...p,
                                    navigation: { ...p.navigation, socialLinks: next },
                                  };
                                })
                              }
                              className="sm:col-span-4 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-mono"
                            />

                            <div className="sm:col-span-2 flex items-center justify-end gap-1">
                              {canEdit && (
                                <>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    title="Move up"
                                    onClick={() =>
                                      updateDraft((p) => {
                                        const next = [...(p.navigation.socialLinks || [])];
                                        if (idx <= 0) return p;
                                        [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                                        return {
                                          ...p,
                                          navigation: { ...p.navigation, socialLinks: next },
                                        };
                                      })
                                    }
                                    className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1 text-[#665E59] hover:text-[#282321] disabled:opacity-35"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === arr.length - 1}
                                    title="Move down"
                                    onClick={() =>
                                      updateDraft((p) => {
                                        const next = [...(p.navigation.socialLinks || [])];
                                        if (idx >= next.length - 1) return p;
                                        [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
                                        return {
                                          ...p,
                                          navigation: { ...p.navigation, socialLinks: next },
                                        };
                                      })
                                    }
                                    className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1 text-[#665E59] hover:text-[#282321] disabled:opacity-35"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title={sLink.visible !== false ? 'Hide from footer' : 'Show in footer'}
                                    onClick={() =>
                                      updateDraft((p) => {
                                        const next = [...(p.navigation.socialLinks || [])];
                                        next[idx] = { ...sLink, visible: sLink.visible === false };
                                        return {
                                          ...p,
                                          navigation: { ...p.navigation, socialLinks: next },
                                        };
                                      })
                                    }
                                    className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1 text-[#665E59] hover:text-[#571C2C]"
                                  >
                                    {sLink.visible !== false ? (
                                      <Eye className="h-3.5 w-3.5 text-[#245C3E]" />
                                    ) : (
                                      <EyeOff className="h-3.5 w-3.5 text-[#665E59]" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    title="Remove social link"
                                    onClick={() =>
                                      updateDraft((p) => ({
                                        ...p,
                                        navigation: {
                                          ...p.navigation,
                                          socialLinks: (p.navigation.socialLinks || []).filter(
                                            (_, i) => i !== idx
                                          ),
                                        },
                                      }))
                                    }
                                    className="rounded border border-[#9B2C2C]/30 bg-[#FFFCF7] p-1 text-[#9B2C2C] hover:bg-[#FBF2F1]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {!urlValidation.valid && (
                            <p className="text-[11px] font-medium text-[#9B2C2C]">
                              {urlValidation.error}
                            </p>
                          )}
                          {isDuplicate && (
                            <p className="text-[11px] font-medium text-[#9B2C2C]">
                              Duplicate URL detected — remove or edit one entry.
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {canEdit && (
                  <div className="space-y-2 rounded-lg border border-dashed border-[#DDD4C6] bg-[#F8F4ED]/40 p-3">
                    <p className="font-medium text-[#282321]">Add Social Media Channel</p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                      <select
                        value={newSocialPlatform}
                        onChange={(e) => {
                          setNewSocialPlatform(e.target.value as SocialPlatform);
                          setNewSocialError('');
                        }}
                        className="sm:col-span-3 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                      >
                        {SOCIAL_PLATFORM_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        value={newSocialLabel}
                        onChange={(e) => setNewSocialLabel(e.target.value)}
                        placeholder="Label (optional)"
                        className="sm:col-span-3 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5"
                      />
                      <input
                        value={newSocialUrl}
                        onChange={(e) => {
                          setNewSocialUrl(e.target.value);
                          setNewSocialError('');
                        }}
                        placeholder="https://www.instagram.com/..."
                        className="sm:col-span-4 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const check = validateSocialMediaUrl(newSocialUrl);
                          if (!check.valid) {
                            setNewSocialError(check.error || 'Enter a valid https:// URL.');
                            return;
                          }
                          const existing = draftConfig.navigation.socialLinks || [];
                          const normKey = check.url.replace(/\/+$/, '').toLowerCase();
                          const dup = existing.some((item) => {
                            const itemCheck = validateSocialMediaUrl(item.url);
                            return (
                              itemCheck.valid &&
                              itemCheck.url.replace(/\/+$/, '').toLowerCase() === normKey
                            );
                          });
                          if (dup) {
                            setNewSocialError('This social media URL is already configured.');
                            return;
                          }
                          const defaultLabel =
                            SOCIAL_PLATFORM_OPTIONS.find((o) => o.value === newSocialPlatform)
                              ?.label || 'Social';
                          updateDraft((p) => ({
                            ...p,
                            navigation: {
                              ...p.navigation,
                              socialLinks: [
                                ...(p.navigation.socialLinks || []),
                                {
                                  id: nextCmsId('social'),
                                  platform: newSocialPlatform,
                                  label: newSocialLabel.trim() || defaultLabel,
                                  url: check.url,
                                  visible: true,
                                },
                              ],
                            },
                          }));
                          setNewSocialLabel('');
                          setNewSocialUrl('');
                          setNewSocialError('');
                        }}
                        className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#571C2C] px-3 py-1.5 font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add</span>
                      </button>
                    </div>
                    {newSocialError && (
                      <p className="text-[11px] font-medium text-[#9B2C2C]">{newSocialError}</p>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Footer Tagline</label>
                  <textarea
                    rows={2}
                    disabled={!canEdit}
                    value={draftConfig.navigation.footerTagline}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        navigation: { ...p.navigation, footerTagline: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Footer Copyright Notice</label>
                  <input
                    disabled={!canEdit}
                    value={draftConfig.navigation.copyrightText}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        navigation: { ...p.navigation, copyrightText: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 5. MEDIA LIBRARY */}
          {activeTab === 'media' && (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6 text-xs">
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-[#282321]">
                  Public Website Media Library
                </h3>
                <p className="text-[#665E59]">
                  Upload verified JPEG, PNG, or WebP assets (max 5 MB) into Supabase <span className="font-mono">public-assets</span>. Referenced media cannot be accidentally removed without confirmation.
                </p>
              </div>

              {canManageMedia && (
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-5 space-y-1">
                    <label className="font-medium text-[#282321]">Alt Text Description</label>
                    <input
                      value={mediaAltInput}
                      onChange={(e) => setMediaAltInput(e.target.value)}
                      placeholder="ORIVA annual summit hall..."
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2"
                    />
                  </div>
                  <div className="sm:col-span-3 space-y-1">
                    <label className="font-medium text-[#282321]">Category</label>
                    <select
                      value={mediaCategoryInput}
                      onChange={(e) => setMediaCategoryInput(e.target.value)}
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2"
                    >
                      <option value="hero">Hero Banner</option>
                      <option value="page">Page Visual</option>
                      <option value="brand">Brand Asset</option>
                      <option value="general">General</option>
                    </select>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#571C2C] px-4 py-2 font-medium text-[#F8F4ED] hover:bg-[#38121F]">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{uploadingMedia ? 'Uploading...' : 'Upload Image'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploadingMedia}
                        onChange={(e) => void handleUploadMedia(e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              )}

              {media.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[#DDD4C6] p-8 text-center text-[#665E59]">
                  No uploaded website media assets yet. Upload an image above to use across your Homepage and Public Pages.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {media.map((asset) => (
                    <div
                      key={asset.id}
                      className="overflow-hidden rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50"
                    >
                      <div className="relative h-36 w-full bg-[#EEE7DD]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={sanitizeMediaUrl(asset.public_url, '/images/hero-oriva.jpg')}
                          alt={asset.alt_text || asset.file_name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="space-y-2 p-3">
                        <p className="font-medium text-[#282321] truncate">{asset.file_name}</p>
                        <p className="text-[11px] text-[#665E59]">
                          {asset.category} ·{' '}
                          <span className="font-mono tabular-nums">
                            {Math.round(asset.file_size_bytes / 1024)} KB
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                updateDraft((p) => ({
                                  ...p,
                                  hero: {
                                    ...p.hero,
                                    heroImageUrl: asset.public_url,
                                    heroImageAlt: asset.alt_text || asset.file_name,
                                  },
                                }));
                                notify.success('Applied to Hero', 'Hero image updated in draft.');
                              }}
                              className="rounded border border-[#571C2C]/40 bg-[#FFFCF7] px-2.5 py-1 font-medium text-[#571C2C] hover:bg-[#EEE7DD]"
                            >
                              Set as Hero Image
                            </button>
                          )}
                          {canManageMedia && (
                            <button
                              type="button"
                              onClick={() =>
                                setMediaDeleteTarget({ asset, forceNeeded: false })
                              }
                              className="ml-auto inline-flex items-center gap-1 text-[#9B2C2C] hover:underline"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. THEME & LAYOUT */}
          {activeTab === 'theme' && (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6 text-xs">
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-[#282321]">
                  Theme Tokens &amp; Section Visibility
                </h3>
                <p className="text-[#665E59]">
                  Configure accessible surface tones, accent shades, spacing density, and which institutional bands render on the Homepage.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Canvas Surface Tone</label>
                  <select
                    disabled={!canEdit}
                    value={draftConfig.theme.surfaceTone}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        theme: {
                          ...p.theme,
                          surfaceTone: e.target.value as 'cream_warm' | 'alabaster' | 'parchment',
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  >
                    <option value="cream_warm">ORIVA Warm Cream (#F8F4ED)</option>
                    <option value="alabaster">Crisp Alabaster (#FCFBF8)</option>
                    <option value="parchment">Editorial Parchment (#F2ECE2)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Primary Accent Tone</label>
                  <select
                    disabled={!canEdit}
                    value={draftConfig.theme.accentTone}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        theme: {
                          ...p.theme,
                          accentTone: e.target.value as
                            | 'burgundy_classic'
                            | 'terracotta_warm'
                            | 'plum_deep',
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  >
                    <option value="burgundy_classic">ORIVA Classic Burgundy (#571C2C)</option>
                    <option value="terracotta_warm">Warm Terracotta (#9C4E39)</option>
                    <option value="plum_deep">Deep Institutional Plum (#72283D)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Header Behavior</label>
                  <select
                    disabled={!canEdit}
                    value={draftConfig.theme.headerStyle}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        theme: {
                          ...p.theme,
                          headerStyle: e.target.value as 'sticky_clean' | 'static_clean',
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  >
                    <option value="sticky_clean">Sticky Top Bar</option>
                    <option value="static_clean">Static Top Bar</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-[#282321]">Section Rhythm Density</label>
                  <select
                    disabled={!canEdit}
                    value={draftConfig.theme.density}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        theme: {
                          ...p.theme,
                          density: e.target.value as 'editorial' | 'compact',
                        },
                      }))
                    }
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2"
                  >
                    <option value="editorial">Editorial Breathing Room</option>
                    <option value="compact">Compact Institutional</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 border-t border-[#DDD4C6] pt-4">
                <p className="font-semibold text-[#282321]">Homepage Section Visibility</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      ['showStatsBand', 'Live Institutional Stats Strip'],
                      ['showModulesSection', 'Six Organizational Modules Grid'],
                      ['showDepartmentsSection', 'Four Core Departments Showcase'],
                      ['showEventsSection', 'Upcoming Published Events Grid'],
                    ] as const
                  ).map(([field, label]) => (
                    <label
                      key={field}
                      className="flex items-center gap-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3 font-medium text-[#282321]"
                    >
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={draftConfig.theme[field]}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            theme: { ...p.theme, [field]: e.target.checked },
                          }))
                        }
                        className="accent-[#571C2C]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 7. PUBLISH HISTORY */}
          {activeTab === 'history' && (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-[#282321]">
                  Publish Snapshots &amp; Version Rollback
                </h3>
                <p className="text-xs text-[#665E59]">
                  Every publish or revert event creates an immutable snapshot you can restore cleanly.
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[#DDD4C6]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] font-medium text-[#665E59]">
                    <tr>
                      <th className="px-3 py-2.5">Version</th>
                      <th className="px-3 py-2.5">Type</th>
                      <th className="px-3 py-2.5">Summary &amp; Actor</th>
                      <th className="px-3 py-2.5">Published At</th>
                      <th className="px-3 py-2.5">Restore</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDD4C6]">
                    {versions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-[#665E59]">
                          No publish snapshots recorded yet.
                        </td>
                      </tr>
                    ) : (
                      versions.map((ver) => (
                        <tr key={ver.id}>
                          <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-[#571C2C]">
                            v{ver.version_number}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusText
                              status={ver.action_type === 'revert' ? 'warning' : 'completed'}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-[#282321]">{ver.summary}</p>
                            <p className="text-[11px] text-[#665E59]">{ver.actor_email}</p>
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-[#665E59]">
                            {new Date(ver.created_at).toLocaleString()}
                          </td>
                          <td className="px-3 py-2.5">
                            {canPublish && (
                              <button
                                type="button"
                                onClick={() => setRevertTarget(ver)}
                                className="inline-flex items-center gap-1 font-medium text-[#571C2C] hover:underline"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>Revert</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* RESPONSIVE LIVE PREVIEW PANEL */}
        {showPreviewPane && (
          <div className="xl:col-span-5">
            <div className="sticky top-6 rounded-xl border border-[#DDD4C6] bg-[#EEE7DD]/60 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#282321]">
                  Live Draft Canvas ({previewDevice.toUpperCase()})
                </span>
                <span className="font-mono text-[11px] text-[#665E59]">
                  {activeTab === 'pages' ? `/p/${pageSlugInput || selectedPageKey}` : 'Homepage'}
                </span>
              </div>

              <div className="flex justify-center overflow-x-auto">
                <div
                  className={`${previewFrameWidthClass} w-full overflow-hidden rounded-xl border border-[#DDD4C6] ${themeTokens.canvasClass} transition-[max-width,width] duration-200`}
                >
                  {/* Simulated Announcement Banner */}
                  {draftConfig.announcementBanner.enabled && (
                    <div className="bg-[#571C2C] px-3 py-1.5 text-center text-[10px] font-medium text-[#F8F4ED]">
                      {draftConfig.announcementBanner.text}
                    </div>
                  )}

                  {/* Simulated Top Nav */}
                  <div className="flex items-center justify-between border-b border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2.5 text-[11px]">
                    <span className="font-display font-bold text-[#571C2C]">
                      {draftConfig.navigation.brandTitle || 'ORIVA'}
                    </span>
                    <div className="hidden sm:flex items-center gap-3 text-[#665E59]">
                      {draftConfig.navigation.headerLinks
                        .filter((l) => l.visible)
                        .slice(0, 4)
                        .map((l) => (
                          <span key={l.id}>{l.label}</span>
                        ))}
                    </div>
                    <span
                      className={`rounded px-2 py-1 text-[10px] font-medium text-[#F8F4ED] ${themeTokens.accentBgClass}`}
                    >
                      {draftConfig.navigation.primaryActionLabel}
                    </span>
                  </div>

                  {/* Preview Body */}
                  {activeTab === 'pages' ? (
                    <div className="p-5 space-y-5 max-h-[540px] overflow-y-auto">
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-[#9C4E39]">
                          {!creatingNewPage &&
                          (selectedPageKey === 'about' ||
                            selectedPageKey === 'departments' ||
                            selectedPageKey === 'events' ||
                            selectedPageKey === 'membership' ||
                            selectedPageKey === 'contact')
                            ? draftConfig.pageOverrides[selectedPageKey].kicker
                            : 'ORIVA Public Page'}
                        </p>
                        <h4 className="font-display text-lg font-bold text-[#282321]">
                          {!creatingNewPage &&
                          (selectedPageKey === 'about' ||
                            selectedPageKey === 'departments' ||
                            selectedPageKey === 'events' ||
                            selectedPageKey === 'membership' ||
                            selectedPageKey === 'contact')
                            ? draftConfig.pageOverrides[selectedPageKey].title
                            : pageTitleInput || 'Custom Page Title'}
                        </h4>
                        <p className="text-xs text-[#665E59]">
                          {!creatingNewPage &&
                          (selectedPageKey === 'about' ||
                            selectedPageKey === 'departments' ||
                            selectedPageKey === 'events' ||
                            selectedPageKey === 'membership' ||
                            selectedPageKey === 'contact')
                            ? draftConfig.pageOverrides[selectedPageKey].intro
                            : pageSubtitleInput}
                        </p>
                      </div>
                      <CmsSectionsRenderer
                        sections={pageSectionsDraft}
                        surfaceClass={themeTokens.surfaceClass}
                        accentBgClass={themeTokens.accentBgClass}
                        accentTextClass={themeTokens.accentTextClass}
                      />
                    </div>
                  ) : (
                    <div className="p-5 space-y-5 max-h-[540px] overflow-y-auto">
                      <div className="space-y-2.5">
                        <p className="text-[11px] font-medium text-[#9C4E39]">
                          {draftConfig.hero.kicker}
                        </p>
                        <h4 className="font-display text-xl font-bold leading-snug text-[#282321]">
                          {draftConfig.hero.headline}
                        </h4>
                        <p className="text-xs leading-relaxed text-[#665E59]">
                          {draftConfig.hero.subheadline}
                        </p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <span
                            className={`rounded-md px-3 py-1.5 text-[11px] font-medium text-[#F8F4ED] ${themeTokens.accentBgClass}`}
                          >
                            {draftConfig.hero.primaryCtaLabel}
                          </span>
                          {draftConfig.hero.secondaryCtaLabel && (
                            <span className="rounded-md border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-[11px] font-medium text-[#282321]">
                              {draftConfig.hero.secondaryCtaLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="relative h-36 overflow-hidden rounded-lg border border-[#DDD4C6] bg-[#EEE7DD]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={sanitizeMediaUrl(
                            draftConfig.hero.heroImageUrl,
                            '/images/hero-oriva.jpg'
                          )}
                          alt={draftConfig.hero.heroImageAlt}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>

                      {draftConfig.theme.showModulesSection && (
                        <div className="space-y-2 border-t border-[#DDD4C6] pt-4">
                          <p className="text-[11px] font-semibold text-[#282321]">
                            {draftConfig.pillars.heading}
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            {draftConfig.pillars.items
                              .filter((i) => i.visible)
                              .slice(0, 4)
                              .map((i) => (
                                <div
                                  key={i.id}
                                  className={`rounded-lg border border-[#DDD4C6] ${themeTokens.surfaceClass} p-2.5`}
                                >
                                  <p className="font-mono text-[10px] text-[#82612E]">{i.number}</p>
                                  <p className="text-[11px] font-semibold text-[#282321] truncate">
                                    {i.title}
                                  </p>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}

                      {draftConfig.ctaSection.enabled && (
                        <div className="rounded-lg bg-[#571C2C] p-4 text-[#F8F4ED] space-y-1.5">
                          <p className="font-display text-sm font-semibold">
                            {draftConfig.ctaSection.heading}
                          </p>
                          <p className="text-[11px] text-[#F8F4ED]/85">
                            {draftConfig.ctaSection.body}
                          </p>
                        </div>
                      )}

                      <div className="space-y-1.5 border-t border-[#DDD4C6] pt-3 text-[10px] text-[#665E59]">
                        {(draftConfig.navigation.socialLinks || []).some(
                          (s) => s.visible !== false && validateSocialMediaUrl(s.url).valid
                        ) && (
                          <div className="flex flex-wrap items-center gap-2 text-[#571C2C]">
                            <span className="text-[#665E59]">Social:</span>
                            {(draftConfig.navigation.socialLinks || [])
                              .filter((s) => s.visible !== false && validateSocialMediaUrl(s.url).valid)
                              .map((s) => (
                                <span key={s.id} className="font-medium underline">
                                  {s.label}
                                </span>
                              ))}
                          </div>
                        )}
                        <p>
                          © {new Date().getFullYear()} {draftConfig.navigation.copyrightText}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Publish Confirmation Dialog */}
      {publishConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
            <h3 className="font-display text-lg font-semibold text-[#282321]">
              Publish Public Website Changes
            </h3>
            <p className="text-xs text-[#665E59]">
              This immediately updates the live ORIVA public website and records an immutable version snapshot for future rollback.
            </p>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#282321]">
                Publish Summary Note
              </label>
              <input
                value={publishSummary}
                onChange={(e) => setPublishSummary(e.target.value)}
                placeholder="Updated homepage announcement and department copy"
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={publishing}
                onClick={() => setPublishConfirmOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublishWebsite()}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
              >
                {publishing ? 'Publishing...' : 'Publish Live'}
              </button>
            </div>
          </div>
        </div>
      )}

      {revertTarget && (
        <ConfirmDialog
          open={Boolean(revertTarget)}
          title={`Revert Public Website to v${revertTarget.version_number}?`}
          description={`Restore the public website configuration and page sections captured on ${new Date(revertTarget.created_at).toLocaleString()} (${revertTarget.summary}).`}
          impactNote="Reverting updates both Draft and Published live states immediately and records a new snapshot entry."
          confirmLabel={reverting ? 'Reverting...' : 'Revert & Publish Snapshot'}
          variant="warning"
          onConfirm={handleRevertVersion}
          onClose={() => setRevertTarget(null)}
        />
      )}

      {deletePageTarget && (
        <ConfirmDialog
          open={Boolean(deletePageTarget)}
          title={`Delete Custom Page /p/${deletePageTarget.slug}?`}
          description={`Permanently delete custom page "${deletePageTarget.title}" and remove it from public navigation.`}
          confirmLabel="Delete Page"
          variant="danger"
          onConfirm={handleDeleteCustomPage}
          onClose={() => setDeletePageTarget(null)}
        />
      )}

      {mediaDeleteTarget && (
        <ConfirmDialog
          open={Boolean(mediaDeleteTarget)}
          title={
            mediaDeleteTarget.forceNeeded
              ? 'Media Asset Currently Referenced!'
              : `Delete ${mediaDeleteTarget.asset.file_name}?`
          }
          description={
            mediaDeleteTarget.forceNeeded
              ? `"${mediaDeleteTarget.asset.file_name}" is currently referenced by your draft or published website. Removing it may cause fallback imagery to show until replaced.`
              : `Remove "${mediaDeleteTarget.asset.file_name}" from ORIVA public-assets storage and Media Library.`
          }
          confirmLabel={mediaDeleteTarget.forceNeeded ? 'Force Delete Asset' : 'Delete Media'}
          variant="danger"
          onConfirm={handleDeleteMedia}
          onClose={() => setMediaDeleteTarget(null)}
        />
      )}
    </div>
  );
}
